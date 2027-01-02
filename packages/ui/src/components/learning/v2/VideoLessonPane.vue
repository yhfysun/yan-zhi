<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Clock3, ExternalLink, FileText, ImagePlus, Network, PenLine, Play, Pause, Plus, Share2, Sparkles, Table2, X, PictureInPicture2, Maximize2, Minimize2 } from 'lucide-vue-next';
import { openChildWindow, putChildWindowPayload, isChildWindowContext, setSelfFullScreen } from '../../../utils/childWindow';
import type { LearningV2VideoRef } from '@yan-zhi/shared/learning/v2-types';
import { formatVideoClock, parseVideoClock, videoPlatformLabel } from '@yan-zhi/shared/learning/video-source';
import BlockNoteEditor from '../../notes/BlockNoteEditor.vue';
import { makeNoteTableFence } from '../../../utils/note-table-block';
import { api } from '../../../api/client';

/**
 * 视频课工作台（P0.1）：左视频、右笔记文档的画布分隔。
 * - channel=browser（Electron）：内嵌 <webview> 开平台原页；播放器读控走
 *   learning:video:eval（固定模板脚本，见 apps/desktop/main.cjs）。
 * - channel=local：原生 <video> 播直链/本地文件。
 * - 非 Electron（web/PWA）：降级为外链卡片，笔记文档仍可用（手动时间点）。
 * 右栏是完整的 Markdown 笔记文档：多文档 tab、编辑/预览、时间戳回跳链接、
 * 插入图片（/notes/media）、墨迹标注层、mermaid 思维导图，一键存入笔记模块。
 */
const props = defineProps<{
  video: LearningV2VideoRef;
  /** 文档分桶键，课时级：`${subjectKey}:${courseId|courseName}`。 */
  storageKey: string;
  /** 当前步骤标题，新建文档默认名。 */
  defaultTitle?: string;
  /** 跑在独立 OS 窗口里：隐藏「独立窗口」按钮与内置关闭×（窗口控制由 ChildWindowFrame 管），并持续同步合并载荷 */
  standalone?: boolean;
  /** 只渲染笔记栏（笔记独立 OS 窗口）：复用同一套文档读写/时间点/插入逻辑，视频仍留在主窗 */
  notesOnly?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  /** 「存入我的笔记」：整篇文档交给父层笔记模块。 */
  exportNotes: [markdown: string, title: string];
}>();

const PROGRESS_KEY = 'yz.learning.v2.video-progress.v1';
const DOCS_KEY = 'yz.learning.v2.video-docs.v1';
const SEEK_KEY = 'yz.learning.v2.video-seek.v1';
const RATE_OPTIONS = [1, 1.25, 1.5, 2];
const INK_COLORS = ['#ff5a5a', '#ffd84d', '#7ee2a8', '#8ec8ff', '#ffffff'];

const isElectron = typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
const useWebview = computed(() => props.video.channel === 'browser' && isElectron);
const useNativeVideo = computed(() => props.video.channel === 'local');

type VideoDoc = { id: string; title: string; content: string; updatedAt: number };
const docs = ref<VideoDoc[]>([]);
const activeDocId = ref('');
const playerTime = ref<number | null>(null);
const playerDuration = ref(0);
const playerPaused = ref(true);
const hasPlayer = ref(false);
const pageTitle = ref(props.video.title || videoPlatformLabel(props.video.platform));
const jumpSec = ref('');
const rate = ref(1);

const webviewEl = ref<any>(null);
const nativeEl = ref<HTMLVideoElement | null>(null);
const stageEl = ref<HTMLElement | null>(null);
const mediaEl = ref<HTMLElement | null>(null);
const inkCanvas = ref<HTMLCanvasElement | null>(null);
const inkOn = ref(false);
const inkColor = ref(INK_COLORS[0]);
const uploadingImg = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
const rneRef = ref<InstanceType<typeof BlockNoteEditor> | null>(null);

// 独立 OS 窗口：主窗点「独立窗口」时把**笔记本**单独开成独立窗（视频仍在主窗继续播），
// 笔记独立窗与工作台通过同源 localStorage(storage 事件) 双向同步文档、播放进度与时间点回跳。
const isStandalone = computed(() => props.standalone || props.notesOnly || isChildWindowContext());
let lastSyncedGuestUrl = '';
type FocusMode = 'video' | 'notes' | null;
const focusMode = ref<FocusMode>(null);

function toggleFocus(mode: 'video' | 'notes') {
  const next = focusMode.value === mode ? null : mode;
  focusMode.value = next;
  setSelfFullScreen(!!next);
  if (next === 'video') void nextTick(fitWebviewWidth);
}
function exitFocus() {
  if (!focusMode.value) return;
  focusMode.value = null;
  setSelfFullScreen(false);
}

/** 跨窗口同步：文档双向更新、独立笔记窗读主窗播放进度、点时间点回跳主窗视频 */
function onStorage(ev: StorageEvent) {
  if (ev.key === DOCS_KEY) {
    const bucket = readJsonBucket(DOCS_KEY) as Record<string, VideoDoc[]>;
    const stored = Array.isArray(bucket[props.storageKey]) ? bucket[props.storageKey] : [];
    if (!stored.length) return;
    docs.value = stored.filter((d) => d && typeof d.id === 'string');
    if (!docs.value.some((d) => d.id === activeDocId.value)) {
      activeDocId.value = docs.value[docs.value.length - 1].id;
    }
  } else if (ev.key === PROGRESS_KEY && props.notesOnly && ev.newValue) {
    try {
      const bucket = JSON.parse(ev.newValue) as Record<string, { lastSec?: number }>;
      const sec = Number(bucket[props.storageKey]?.lastSec);
      if (Number.isFinite(sec)) playerTime.value = sec;
    } catch { /* ignore */ }
  } else if (ev.key === SEEK_KEY && !props.notesOnly && ev.newValue) {
    try {
      const msg = JSON.parse(ev.newValue) as { storageKey?: string; sec?: number; ts?: number };
      if (msg.storageKey === props.storageKey && msg.ts && Date.now() - msg.ts < 3000) {
        void seekTo(Number(msg.sec) || 0);
      }
    } catch { /* ignore */ }
  }
}

function currentVideoRef(): LearningV2VideoRef {
  // ★ webview 未 dom-ready 时 getURL() 会抛「The WebView must be attached...」，
  //   中断 onMounted 里的 syncMergePayload → 关窗合并载荷丢失。只在 wcId 就绪后读。
  let guestUrl = '';
  try {
    if (wcId && typeof webviewEl.value?.getURL === 'function') guestUrl = webviewEl.value.getURL() || '';
  } catch { /* webview 尚未就绪，回落到初始 video */ }
  if (guestUrl && /^https?:\/\//i.test(guestUrl) && guestUrl !== props.video.url) {
    return { ...props.video, url: guestUrl };
  }
  return props.video;
}

function syncMergePayload(force = false) {
  // 笔记独立窗不写视频工作台的合并载荷，避免覆盖 /standalone/video 关窗合并状态
  if (!isStandalone.value || props.notesOnly) return;
  const video = currentVideoRef();
  if (!force && video.url === lastSyncedGuestUrl) return;
  lastSyncedGuestUrl = video.url;
  putChildWindowPayload('learning-video-state', {
    video,
    storageKey: props.storageKey,
    defaultTitle: props.defaultTitle,
  });
}

async function detachNotesToWindow() {
  const opened = await openChildWindow({
    key: 'learning-video-notes',
    route: '/standalone/video-notes',
    payload: {
      video: currentVideoRef(),
      storageKey: props.storageKey,
      defaultTitle: props.defaultTitle,
    },
    width: 560,
    height: 820,
    rememberBounds: true,
  });
  // 主窗视频继续播放，不 emit('close')
  void opened;
}

let wcId = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let lastTickAt = 0;
let watchedSec = 0;
let drawing = false;

// 视频/笔记可拖拽分栏（2026-12-29 用户实报「左右拖动没有」）：宽度持久化，默认给导图留足空间。
const NOTES_W_KEY = 'yz.learning.v2.video-notes-w.v1';
const bodyEl = ref<HTMLElement | null>(null);
const notesWidth = ref(clampNotesWidth(Number(localStorage.getItem(NOTES_W_KEY)) || 480));
let draggingSplit = false;
function clampNotesWidth(w: number): number {
  return Math.max(320, Math.min(820, Math.round(w)));
}
function startSplitDrag(event: PointerEvent) {
  draggingSplit = true;
  (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
  const onMove = (e: PointerEvent) => {
    if (!draggingSplit || !bodyEl.value) return;
    const rect = bodyEl.value.getBoundingClientRect();
    notesWidth.value = clampNotesWidth(rect.right - e.clientX);
  };
  const onUp = () => {
    draggingSplit = false;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    try {
      localStorage.setItem(NOTES_W_KEY, String(notesWidth.value));
    } catch { /* 内存态 */ }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

const activeDoc = computed(() => docs.value.find((d) => d.id === activeDocId.value) || null);

function evalVideo(action: 'state' | 'seek' | 'play' | 'pause' | 'rate' | 'frame' | 'autofill' | 'hide-scroll' | 'zoom', arg?: number | Record<string, string>) {
  return (window as any).electronAPI?.browser?.learningVideoEval?.(wcId, action, arg) as Promise<
    { ok: boolean; data?: unknown; error?: string } | undefined
  >;
}

function readJsonBucket(key: string): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}') as Record<string, unknown>;
  } catch {
    return {};
  }
}

// ── 文档管理 ──────────────────────────────────────────────
function migrateLegacyNotes(): string {
  // 旧「时间点笔记列表」桶（P0 初版）迁移为文档正文，不丢用户数据
  try {
    const bucket = readJsonBucket('yz.learning.v2.video-notes.v1') as Record<string, Array<{ atSec: number; text: string }>>;
    const legacy = bucket?.[props.storageKey] || bucket?.[`${props.storageKey}:0`];
    if (!Array.isArray(legacy) || legacy.length === 0) return '';
    return legacy.map((n) => `- ⏱${formatVideoClock(n.atSec)} ${n.text}`).join('\n');
  } catch {
    return '';
  }
}

function loadDocs() {
  const bucket = readJsonBucket(DOCS_KEY) as Record<string, VideoDoc[]>;
  const stored = Array.isArray(bucket[props.storageKey]) ? bucket[props.storageKey] : [];
  docs.value = stored.filter((d) => d && typeof d.id === 'string');
  if (docs.value.length === 0) createDoc();
  activeDocId.value = docs.value[docs.value.length - 1].id;
}

function persistDocs() {
  const bucket = readJsonBucket(DOCS_KEY);
  bucket[props.storageKey] = docs.value.slice(-20);
  try {
    localStorage.setItem(DOCS_KEY, JSON.stringify(bucket));
  } catch { /* 内存态仍可用 */ }
}

function createDoc() {
  const seq = docs.value.length + 1;
  const doc: VideoDoc = {
    id: `d${Date.now().toString(36)}${seq}`,
    title: props.defaultTitle ? `${props.defaultTitle} · 笔记${seq > 1 ? ` ${seq}` : ''}` : `视频笔记 ${seq}`,
    content: migrateLegacyNotes(),
    updatedAt: Date.now(),
  };
  docs.value = [...docs.value, doc];
  activeDocId.value = doc.id;
  persistDocs();
}

function renameDoc(doc: VideoDoc) {
  const next = window.prompt('文档标题', doc.title);
  if (next && next.trim()) {
    doc.title = next.trim();
    doc.updatedAt = Date.now();
    persistDocs();
  }
}

function removeDoc(id: string) {
  if (docs.value.length <= 1) return;
  docs.value = docs.value.filter((d) => d.id !== id);
  if (activeDocId.value === id) {
    activeDocId.value = docs.value[docs.value.length - 1].id;
  }
  persistDocs();
}

function updateContent(value: string) {
  const doc = activeDoc.value;
  if (!doc) return;
  doc.content = value;
  doc.updatedAt = Date.now();
  persistDocs();
}

// ── 播放器读控 ────────────────────────────────────────────
// #31：加载**原视频页**（真站点，页内可点推荐切换视频）；不再切 player.bilibili.com 外链壳。
// 滚动条问题交给 hide-scroll 只隐藏视觉（#27），页面滚动能力保留。
const webviewSrc = computed(() => props.video.url || '');

// 等比例缩放：按播放区宽度把真站点整体等比缩放到面板内，避免桌面版网站
// 在窄面板里横向溢出/反复滚动（用户"左边没有等比例缩放？怎么还要滚动？"）。
const WEBVIEW_BASE_WIDTH = 1280;
let fitZoomTimer: ReturnType<typeof setTimeout> | null = null;
let mediaObs: ResizeObserver | null = null;
function fitWebviewWidth() {
  if (!useWebview.value || !wcId) return;
  const width = mediaEl.value?.clientWidth || 700;
  const factor = Math.min(1.25, Math.max(0.4, width / WEBVIEW_BASE_WIDTH));
  void evalVideo('zoom', Number(factor.toFixed(3)));
}

async function onWebviewDomReady() {
  const el = webviewEl.value;
  if (!el || typeof el.getWebContentsId !== 'function') return;
  try {
    wcId = el.getWebContentsId() || 0;
  } catch { wcId = 0; }
  if (wcId) {
    void evalVideo('hide-scroll');
    fitWebviewWidth();
  }
  startPolling();
}

// #33：站点里点「进入哔哩哔哩观看更高清」等会开新窗口——拦截为当前 webview 内跳转，
// 不再弹裸标题的独立窗口（用户"还弹个这个窗干嘛啊离谱"）。
function onWebviewNewWindow(event: Event) {
  event.preventDefault();
  const url = (event as Event & { url?: string }).url;
  const el = webviewEl.value as unknown as { loadURL?: (u: string) => void; src?: string } | null;
  if (url && el) {
    if (typeof el.loadURL === 'function') el.loadURL(url);
    else el.src = url;
  }
}

function startPolling() {
  if (pollTimer) return;
  lastTickAt = Date.now();
  pollTimer = setInterval(pollPlayer, 1500);
  void pollPlayer();
}

async function pollPlayer() {
  if (useNativeVideo.value) {
    const v = nativeEl.value;
    if (!v) return;
    applyState({ hasVideo: true, currentTime: v.currentTime, duration: isFinite(v.duration) ? v.duration : 0, paused: !!v.paused });
    return;
  }
  if (!useWebview.value || !wcId) return;
  const result = await evalVideo('state').catch(() => undefined);
  syncMergePayload();
  if (result?.ok && result.data) {
    // 从平台首页点进视频页是新 document，insertCSS / zoomFactor 需重新注入（#27/#31）
    if ((result.data as Record<string, unknown>).hasVideo && !hasPlayer.value) {
      void evalVideo('hide-scroll');
      fitWebviewWidth();
    }
    applyState(result.data as Record<string, unknown>);
  }
}

function applyState(data: Record<string, unknown>) {
  const now = Date.now();
  const delta = Math.min((now - lastTickAt) / 1000, 10);
  lastTickAt = now;
  if (!data.hasVideo) { hasPlayer.value = false; return; }
  hasPlayer.value = true;
  const nextTime = Number(data.currentTime) || 0;
  if (data.title) pageTitle.value = String(data.title);
  playerDuration.value = Number(data.duration) || playerDuration.value;
  playerPaused.value = !!data.paused;
  const prevTime = playerTime.value;
  if (!data.paused && playerTime.value != null && nextTime > playerTime.value) watchedSec += delta;
  playerTime.value = nextTime;
  if (nextTime !== prevTime) persistProgress();
}

async function togglePlay() {
  if (useNativeVideo.value) {
    const v = nativeEl.value;
    if (!v) return;
    if (v.paused) void v.play().catch(() => { /* 需用户手势 */ }); else v.pause();
    return;
  }
  if (!wcId) return;
  await evalVideo(playerPaused.value ? 'play' : 'pause');
  void pollPlayer();
}

async function seekTo(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return;
  if (useNativeVideo.value) {
    const v = nativeEl.value;
    if (v) { v.currentTime = sec; void v.play().catch(() => { /* ignore */ }); }
    return;
  }
  if (!wcId) return;
  await evalVideo('seek', sec);
  playerTime.value = sec;
}

function onJumpToSec(sec: number) {
  // 笔记独立窗没有播放器：把回跳请求交给主窗（同源 storage 事件）
  if (props.notesOnly) {
    try {
      localStorage.setItem(SEEK_KEY, JSON.stringify({ storageKey: props.storageKey, sec, ts: Date.now() }));
    } catch { /* ignore */ }
    return;
  }
  void seekTo(sec);
}

function onJump() {
  const raw = jumpSec.value.trim();
  if (!raw) return;
  const parts = raw.split(':').map((p) => Number(p));
  if (parts.some((p) => !Number.isFinite(p))) return;
  const sec = parts.length >= 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2]
    : parts.length === 2 ? parts[0] * 60 + parts[1]
    : parts[0];
  void seekTo(sec);
  jumpSec.value = '';
}

async function setRate(value: number) {
  rate.value = value;
  if (useNativeVideo.value) {
    if (nativeEl.value) nativeEl.value.playbackRate = value;
    return;
  }
  if (wcId) await evalVideo('rate', value);
}

// ── 编辑动作 ──────────────────────────────────────────────
function timestampLink(): string {
  const sec = Math.round(playerTime.value ?? 0);
  return `⏱${formatVideoClock(sec)}`;
}

function insertAtCursor(text: string) {
  const doc = activeDoc.value;
  if (!doc) return;
  // 单一渲染态：走块编辑器 insert（文本段光标处 / 无文本段则追加），不静默丢内容
  if (rneRef.value?.insert?.(text)) return;
  updateContent(`${doc.content}${doc.content && !doc.content.endsWith('\n') ? '\n' : ''}${text}`);
}

function insertTimestamp() {
  insertAtCursor(`${timestampLink()} `);
}

// 表格插入：与图片/时间点/导图一样落进同一份文档正文，生成可编辑表格块，下方仍可继续打字
function insertTable() {
  insertAtCursor(makeNoteTableFence('table'));
}

async function uploadImageFile(file: File) {
  uploadingImg.value = true;
  try {
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    const r = await api.post<{ url: string }>('/notes/media', { name: file.name || 'frame.png', base64 });
    const url = (r as { url?: string })?.url || (r as { data?: { url?: string } })?.data?.url || '';
    if (url) insertAtCursor(`\n![${file.name}](${url})\n`);
  } catch { /* 上传失败保持文档不变 */ } finally {
    uploadingImg.value = false;
  }
}

function onPickImage(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) void uploadImageFile(file);
  input.value = '';
}

// 粘贴图片直接入笔记（用户实报"粘贴图片也放不进去"）：任何截图工具 Ctrl+V 即用
function onEditorPaste(event: ClipboardEvent) {
  const items = event.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        event.preventDefault();
        void uploadImageFile(file);
        return;
      }
    }
  }
}

function onEditorDrop(event: DragEvent) {
  const file = event.dataTransfer?.files?.[0];
  if (file && file.type.startsWith('image/')) {
    event.preventDefault();
    void uploadImageFile(file);
  }
}

// 面板级兜底：焦点不在编辑框（预览态/字幕页签）时 Ctrl+V 截图也能进笔记
function onWindowPaste(event: ClipboardEvent) {
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable)) return; // 编辑器自己处理
  const items = event.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        event.preventDefault();
        void uploadImageFile(file);
        return;
      }
    }
  }
}

// ── 墨迹标注（覆盖在视频上的手绘层）────────────────────────
function toggleInk() {
  inkOn.value = !inkOn.value;
  if (inkOn.value) {
    void (async () => {
      await Promise.resolve();
      const canvas = inkCanvas.value;
      const stage = stageEl.value;
      if (canvas && stage) {
        canvas.width = stage.clientWidth;
        canvas.height = stage.clientHeight;
      }
    })();
  }
}

function inkPoint(event: PointerEvent) {
  const canvas = inkCanvas.value;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function onInkDown(event: PointerEvent) {
  const canvas = inkCanvas.value;
  const point = inkPoint(event);
  if (!canvas || !point) return;
  drawing = true;
  const ctx = canvas.getContext('2d');
  ctx?.beginPath();
  ctx?.moveTo(point.x, point.y);
  canvas.setPointerCapture(event.pointerId);
}

function onInkMove(event: PointerEvent) {
  if (!drawing) return;
  const canvas = inkCanvas.value;
  const point = inkPoint(event);
  if (!canvas || !point) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.strokeStyle = inkColor.value;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineTo(point.x, point.y);
  ctx.stroke();
}

function onInkUp() {
  drawing = false;
}

function clearInk() {
  const canvas = inkCanvas.value;
  const ctx = canvas?.getContext('2d');
  if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
}

async function saveInk() {
  const canvas = inkCanvas.value;
  if (!canvas) return;
  const dataUrl = canvas.toDataURL('image/png');
  if (!dataUrl.includes(',') || dataUrl.length < 2000) return;
  await uploadImageBase64(dataUrl.split(',')[1], 'ink-annotation.png');
}

async function uploadImageBase64(base64: string, name: string) {
  uploadingImg.value = true;
  try {
    const r = await api.post<{ url: string }>('/notes/media', { name, base64 });
    const url = (r as { url?: string })?.url || (r as { data?: { url?: string } })?.data?.url || '';
    if (url) insertAtCursor(`\n![手写标注](${url})\n`);
  } catch { /* 保持文档不变 */ } finally {
    uploadingImg.value = false;
  }
}

// ── P1-A 看懂这一帧：截帧 → 服务端 OCR 板书文字 + 就地讲解 ────────
const railTab = ref<'notes' | 'subs' | 'acct'>('notes');
const analyzing = ref(false);
const frameResult = ref<{ text: string; explanation: string; atSec: number } | null>(null);

function nativeFrame(): string | null {
  const v = nativeEl.value;
  if (!v || !v.videoWidth) return null;
  const canvas = document.createElement('canvas');
  canvas.width = v.videoWidth;
  canvas.height = v.videoHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(v, 0, 0);
  try {
    return canvas.toDataURL('image/jpeg', 0.75);
  } catch {
    return null; // 跨域源画布被污染
  }
}

async function analyzeFrame() {
  if (analyzing.value) return;
  analyzing.value = true;
  frameResult.value = null;
  try {
    let dataUrl = '';
    if (useNativeVideo.value) dataUrl = nativeFrame() || '';
    else {
      const cap = await evalVideo('frame');
      if (cap?.ok && typeof cap.data === 'string') dataUrl = cap.data;
    }
    if (!dataUrl) {
      frameResult.value = { text: '', explanation: '这一帧取图失败（页面可能受保护），换个暂停点再试。', atSec: Math.round(playerTime.value ?? 0) };
      return;
    }
    const r = await api.post('/learning/video/frame-analyze', { image: dataUrl, atSec: playerTime.value ?? 0 });
    const d = (r as any)?.data ?? r;
    frameResult.value = {
      text: String(d?.text || ''),
      explanation: String(d?.explanation || (d?.hasModel ? '' : '未配置模型，只返回了识别文字。')),
      atSec: Math.round(playerTime.value ?? 0),
    };
  } catch (e: unknown) {
    frameResult.value = { text: '', explanation: `识别失败：${String((e as Error)?.message || e).slice(0, 80)}`, atSec: Math.round(playerTime.value ?? 0) };
  } finally {
    analyzing.value = false;
  }
}

function insertFrameResult() {
  const fr = frameResult.value;
  if (!fr) return;
  const lines = [`> **⏱${formatVideoClock(fr.atSec)} 看懂这一帧**`];
  if (fr.text) lines.push('', '**板书文字**', ...fr.text.split('\n').map((l) => `> ${l}`));
  if (fr.explanation) lines.push('', `讲解：${fr.explanation}`);
  insertAtCursor(`\n${lines.join('\n')}\n`);
  frameResult.value = null;
}

// ── P1-B whisper 字幕轨：生成（异步 job）+ 点字幕跳转 ─────────────
type SubCue = { text: string; start: number; end: number };
const cues = ref<SubCue[]>([]);
const subState = ref<'idle' | 'loading' | 'running' | 'ready' | 'error'>('loading');
const subMessage = ref('');
let subPoll: ReturnType<typeof setInterval> | null = null;

/** 字幕/下载源：B站用规范页 URL（player 顶层页只是播放壳）。 */
function mediaSourceUrl(): string {
  const u = props.video.url;
  if (props.video.platform === 'bilibili' && u.includes('player.bilibili.com')) {
    const bvid = u.match(/bvid=(BV[0-9A-Za-z]{10})/i)?.[1];
    const page = u.match(/[?&]page=(\d+)/i)?.[1] || props.video.part || '1';
    if (bvid) return `https://www.bilibili.com/video/${bvid}?p=${page}`;
  }
  return u;
}

async function loadSubtitles() {
  if (!useWebview.value && !useNativeVideo.value) { subState.value = 'idle'; return; }
  subState.value = 'loading';
  const r = await api.get(`/learning/video/subtitles?url=${encodeURIComponent(mediaSourceUrl())}`).catch(() => null);
  const d = (r as any)?.data ?? r;
  if (d?.ready && Array.isArray(d.cues) && d.cues.length) {
    cues.value = d.cues;
    subState.value = 'ready';
  } else {
    cues.value = [];
    subState.value = 'idle';
  }
}

async function startTranscribe() {
  subState.value = 'running';
  subMessage.value = '排队中…';
  try {
    const r = await api.post('/learning/video/transcribe', { url: mediaSourceUrl() });
    const d = (r as any)?.data ?? r;
    if (d?.cached) { await loadSubtitles(); return; }
    const jobId = String(d?.jobId || '');
    if (!jobId) throw new Error('任务未创建');
    if (subPoll) clearInterval(subPoll);
    subPoll = setInterval(async () => {
      const s = await api.get(`/learning/video/transcribe/${jobId}`).catch(() => null);
      const sd = (s as any)?.data ?? s;
      if (!sd) return;
      if (sd.message) subMessage.value = String(sd.message);
      if (sd.state === 'done') {
        if (subPoll) clearInterval(subPoll);
        subPoll = null;
        cues.value = Array.isArray(sd.cues) ? sd.cues : [];
        subState.value = cues.value.length ? 'ready' : 'idle';
        if (!cues.value.length) subMessage.value = '转写完成但没识别到语音';
      } else if (sd.state === 'error') {
        if (subPoll) clearInterval(subPoll);
        subPoll = null;
        subState.value = 'error';
        subMessage.value = String(sd.error || sd.message || '转写失败');
      }
    }, 3000);
  } catch (e: unknown) {
    subState.value = 'error';
    subMessage.value = String((e as Error)?.message || e).slice(0, 140);
  }
}

const activeCueIdx = computed(() => {
  if (playerTime.value == null) return -1;
  return cues.value.findIndex((c) => playerTime.value! >= c.start && playerTime.value! < c.end);
});

// ── P1-C 平台账号托管 + 一键登录（验证码留给用户）────────────────
const platformKey = computed(() => {
  try {
    return new URL(props.video.url).hostname;
  } catch {
    return props.video.platform;
  }
});
const acct = ref({ username: '', password: '', saved: false });
const acctBusy = ref(false);
const acctMsg = ref('');

async function loadAccount() {
  const r = await api.get('/learning/video/accounts').catch(() => null);
  const list = ((r as any)?.data ?? r ?? []) as Array<{ platform: string; username: string }>;
  const hit = Array.isArray(list) ? list.find((a) => a.platform === platformKey.value) : null;
  acct.value = { username: hit?.username || '', password: '', saved: !!hit };
}

async function saveAccount() {
  if (!acct.value.username.trim() || !acct.value.password) {
    acctMsg.value = '用户名和密码都要填';
    return;
  }
  acctBusy.value = true;
  const r = await api.put('/learning/video/accounts', {
    platform: platformKey.value,
    username: acct.value.username.trim(),
    password: acct.value.password,
  }).catch((e: Error) => ({ error: e.message }));
  acctBusy.value = false;
  acctMsg.value = (r as any)?.error ? `保存失败：${(r as any).error}` : '已加密存入保管箱 ✓';
  if (!(r as any)?.error) { acct.value.saved = true; acct.value.password = ''; }
}

async function removeAccount() {
  acctBusy.value = true;
  await api.delete(`/learning/video/accounts/${encodeURIComponent(platformKey.value)}`).catch(() => null);
  acctBusy.value = false;
  acct.value = { username: '', password: '', saved: false };
  acctMsg.value = '已删除';
}

async function autofillLogin() {
  if (!wcId) { acctMsg.value = '先等页面加载完成'; return; }
  acctBusy.value = true;
  acctMsg.value = '';
  try {
    const r = await api.post('/learning/video/accounts/reveal', { platform: platformKey.value });
    const d = (r as any)?.data ?? r;
    if (!d?.password && !d?.username) throw new Error((r as any)?.error || '没有已存账号');
    const res = await evalVideo('autofill', { username: String(d.username || ''), password: String(d.password || '') });
    const f = res?.data as { user?: boolean; pass?: boolean; hasPwdField?: boolean; hasCaptcha?: boolean } | undefined;
    if (!res?.ok) throw new Error(res?.error || '注入失败');
    if (!f?.hasPwdField) acctMsg.value = '当前页面没看到登录框：先在页面里点开「登录」窗口，再按一次一键登录';
    else if (f.hasCaptcha) acctMsg.value = '已填好账号密码，检测到验证码——请手动完成验证后点登录';
    else acctMsg.value = `已填充${f.user && f.pass ? '用户名和密码' : f.pass ? '密码' : '用户名'}，请核对后自己点登录`;
  } catch (e: unknown) {
    acctMsg.value = String((e as Error)?.message || e).slice(0, 120);
  } finally {
    acctBusy.value = false;
  }
}

// ── 图表模板（思维导图/时间线/流程/统计/问题清单/康奈尔 + 自定义模板）──
type NoteRow = { sec: number; time: string; text: string; tags: string[] };

function extractNotes(): NoteRow[] {
  const doc = activeDoc.value;
  if (!doc) return [];
  return doc.content
    .split('\n')
    .map((l) => {
      // 新格式：`- ⏱5:01 内容`；兼容旧格式 `- [⏱5:01](#t=301) 内容`
      const plain = l.match(/^\s*[-*]?\s*⏱(\d{1,2}(?::\d{1,2}){1,2})\s+(.*)$/);
      if (plain) {
        const sec = parseVideoClock(plain[1]);
        return Number.isFinite(sec) ? { sec, time: plain[1], text: plain[2].trim() } : null;
      }
      const legacy = l.match(/^\s*[-*]?\s*\[⏱([^\]]+)\]\(#t=(\d+)\)\s*(.*)$/);
      if (legacy) return { sec: Number(legacy[2]), time: legacy[1], text: legacy[3].trim() };
      return null;
    })
    .filter((r): r is { sec: number; time: string; text: string } => r !== null)
    .map((r) => {
      const tags = [...r.text.matchAll(/#([\u4e00-\u9fa5A-Za-z0-9_-]+)/g)].map((t) => t[1]);
      return { ...r, text: r.text.replace(/#([\u4e00-\u9fa5A-Za-z0-9_-]+)/g, '').trim() || r.text, tags };
    });
}

function groupBy10m(rows: NoteRow[]): Map<string, NoteRow[]> {
  const groups = new Map<string, NoteRow[]>();
  for (const row of rows) {
    const bucket = `${Math.floor(row.sec / 600) * 10}–${Math.floor(row.sec / 600) * 10 + 10} 分钟`;
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket)!.push(row);
  }
  return new Map([...groups.entries()].sort((a, b) => parseInt(a[0]) - parseInt(b[0])));
}

// 「思维导图」按钮：把笔记大纲转成 ```mind 围栏块**插进笔记正文**（光标处）。
// #29：编辑态的 BlockNoteEditor 会把围栏解析成常驻可编辑画布，围栏源码永不露出，也无需切预览。
function openMindFromNotes() {
  const rows = extractNotes();
  const root = pageTitle.value.replace(/\s+/g, ' ').trim().slice(0, 40) || '视频课';
  let body = `# ${root}\n`;
  if (rows.length === 0) {
    body += '\n## 起步\n- 双击节点改字，Tab 加子节点\n';
  } else {
    for (const [bucket, items] of groupBy10m(rows)) {
      body += `\n## ${bucket}\n`;
      for (const item of items.slice(0, 10)) body += `- ${item.time} ${item.text}\n`;
    }
  }
  const fence = `\n\`\`\`mind\n${body}\`\`\`\n`;
  // 直接落到文档，避免走编辑器 insert 的异步竞态；已有导图就**就地替换**，
  // 不再每点一次追加一个独立导图块（与普通笔记同一画布）。
  const doc = activeDoc.value;
  if (doc) {
    const hadMind = /```mind\n[\s\S]*?```/.test(doc.content);
    doc.content = hadMind
      ? doc.content.replace(/```mind\n[\s\S]*?```/, fence.trim())
      : `${doc.content}${doc.content && !doc.content.endsWith('\n') ? '\n' : ''}${fence}`;
    doc.updatedAt = Date.now();
    persistDocs();
  } else {
    insertAtCursor(fence);
  }
  // 导图插入后光标直接落到画布下方的空文本段，换行即可继续写正文
  void nextTick(() => void nextTick(() => rneRef.value?.focus?.()));
}

function exportDocument() {
  const doc = activeDoc.value;
  if (!doc) return;
  const head = `# ${pageTitle.value}\n\n> 来自视频课工作台 · ${new Date().toLocaleString('zh-CN')}\n\n`;
  emit('exportNotes', head + doc.content, doc.title);
}

function persistProgress() {
  const bucket = readJsonBucket(PROGRESS_KEY);
  bucket[props.storageKey] = {
    lastSec: playerTime.value ?? 0,
    watchedSec,
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(bucket));
  } catch { /* best-effort */ }
}

function openExternal() {
  const url = props.video.url;
  if (isElectron) void (window as any).electronAPI?.shell?.openExternal?.(url);
  else window.open(url, '_blank', 'noopener');
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    // 全屏态 Esc 先退出全屏，不直接关工作台/笔记窗
    if (focusMode.value) { exitFocus(); event.preventDefault(); return; }
    close();
  }
}

function close() {
  if (!props.notesOnly) persistProgress();
  setSelfFullScreen(false);
  emit('close');
}

onMounted(() => {
  loadDocs();
  document.addEventListener('keydown', onKeydown);
  document.addEventListener('paste', onWindowPaste);
  window.addEventListener('storage', onStorage);
  syncMergePayload(true);
  if (useWebview.value || useNativeVideo.value) {
    startPolling();
    void loadSubtitles();
    void loadAccount();
  } else {
    subState.value = 'idle';
  }
  if (useWebview.value && mediaEl.value && typeof ResizeObserver !== 'undefined') {
    mediaObs = new ResizeObserver(() => {
      if (fitZoomTimer) clearTimeout(fitZoomTimer);
      fitZoomTimer = setTimeout(fitWebviewWidth, 180);
    });
    mediaObs.observe(mediaEl.value);
  }
});

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  mediaObs?.disconnect();
  mediaObs = null;
  if (fitZoomTimer) clearTimeout(fitZoomTimer);
  fitZoomTimer = null;
  if (subPoll) clearInterval(subPoll);
  subPoll = null;
  document.removeEventListener('keydown', onKeydown);
  document.removeEventListener('paste', onWindowPaste);
  window.removeEventListener('storage', onStorage);
  syncMergePayload(true);
  if (!props.notesOnly) persistProgress();
});

const timeLabel = computed(() => (playerTime.value == null ? '--:--' : formatVideoClock(playerTime.value)));
const watchedLabel = computed(() => `已记录观看 ${formatVideoClock(watchedSec)}`);
</script>

<template>
  <div class="lv2-video-pane" :class="{ 'is-focus-video': focusMode === 'video', 'is-focus-notes': focusMode === 'notes', 'is-notes-only': notesOnly }" role="dialog" aria-modal="true" :aria-label="`视频课工作台 · ${pageTitle}`">
    <header class="lvp-head">
      <span class="lvp-badge">{{ videoPlatformLabel(video.platform) }}</span>
      <b class="lvp-title">{{ pageTitle }}</b>
      <span class="lvp-clock"><Clock3 :size="13" />{{ timeLabel }}<template v-if="playerDuration"> / {{ formatVideoClock(playerDuration) }}</template></span>
      <button v-if="!isStandalone" type="button" class="lvp-detach" title="笔记独立窗口（视频继续留在主窗）" data-notes-detach @click="detachNotesToWindow"><PictureInPicture2 :size="14" />独立窗口</button>
      <button v-if="!isStandalone" type="button" class="lvp-close" aria-label="关闭视频工作台（Esc）" @click="close"><X :size="16" /></button>
    </header>

    <div ref="bodyEl" class="lvp-body">
      <section v-if="!notesOnly && focusMode !== 'notes'" ref="stageEl" class="lvp-stage">
        <div ref="mediaEl" class="lvp-media">
          <webview
            v-if="useWebview"
            ref="webviewEl"
            class="lvp-webview"
            :src="webviewSrc"
            partition="persist:learning-video"
            allowpopups
            @dom-ready="onWebviewDomReady"
            @new-window="onWebviewNewWindow"
          ></webview>
          <video
            v-else-if="useNativeVideo"
            ref="nativeEl"
            class="lvp-native"
            controls
            :src="video.url"
          ></video>
          <div v-else class="lvp-fallback">
            <b>{{ video.title || '外部视频课' }}</b>
            <p>桌面版支持内嵌播放器与时间点笔记；当前环境请直接打开原页面学习，笔记里手动补时间点。</p>
            <p v-if="video.entryHint" class="lvp-hint">{{ video.entryHint }}</p>
            <button type="button" class="lvp-open" @click="openExternal"><ExternalLink :size="14" />在浏览器打开</button>
          </div>
          <canvas
            v-if="inkOn"
            ref="inkCanvas"
            class="lvp-ink"
            @pointerdown="onInkDown"
            @pointermove="onInkMove"
            @pointerup="onInkUp"
            @pointercancel="onInkUp"
          ></canvas>
        </div>

        <div class="lvp-toolbar">
          <button type="button" :disabled="!hasPlayer" @click="togglePlay">
            <Play v-if="playerPaused" :size="14" />
            <Pause v-else :size="14" />
            {{ playerPaused ? '播放' : '暂停' }}
          </button>
          <span class="lvp-sep" />
          <input v-model="jumpSec" class="lvp-jump" type="text" placeholder="跳到 12:30" aria-label="跳转到时间点" @keydown.enter="onJump" />
          <button type="button" :disabled="!jumpSec.trim()" @click="onJump">跳转</button>
          <span class="lvp-sep" />
          <label class="lvp-rate">倍速
            <select :value="rate" @change="setRate(Number(($event.target as HTMLSelectElement).value))">
              <option v-for="option in RATE_OPTIONS" :key="option" :value="option">{{ option }}×</option>
            </select>
          </label>
          <span class="lvp-sep" />
          <button type="button" :disabled="(useWebview && !wcId && !hasPlayer) || analyzing" title="暂停帧 OCR：识别板书/PPT 文字并给讲解" @click="analyzeFrame">
            <Sparkles :size="14" />{{ analyzing ? '识别中…' : '看懂这一帧' }}
          </button>
          <span class="lvp-sep" />
          <button type="button" :class="{ on: inkOn }" title="在画面上手写圈画，可存为图片插入笔记" @click="toggleInk">
            <PenLine :size="14" />{{ inkOn ? '收笔' : '手写标注' }}
          </button>
          <template v-if="inkOn">
            <span class="lvp-inks">
              <button
                v-for="color in INK_COLORS"
                :key="color"
                type="button"
                class="lvp-ink-dot"
                :class="{ on: inkColor === color }"
                :style="{ background: color }"
                :aria-label="`颜色 ${color}`"
                @click="inkColor = color"
              />
            </span>
            <button type="button" @click="clearInk">清空</button>
            <button type="button" :disabled="uploadingImg" @click="saveInk">{{ uploadingImg ? '保存中…' : '存为笔记图片' }}</button>
          </template>
          <span class="lvp-sep" />
          <button type="button" :class="{ on: focusMode === 'video' }" :title="focusMode === 'video' ? '退出视频全屏（Esc）' : '视频全屏（Esc 退出）'" data-video-fullscreen @click="toggleFocus('video')">
            <Minimize2 v-if="focusMode === 'video'" :size="14" />
            <Maximize2 v-else :size="14" />{{ focusMode === 'video' ? '退出全屏' : '全屏' }}
          </button>
          <button type="button" @click="openExternal"><ExternalLink :size="14" />原页</button>
          <span class="lvp-watched">{{ watchedLabel }}</span>
        </div>
        <p v-if="useWebview && !hasPlayer && !inkOn" class="lvp-tip">未检测到播放器——页面可能还在加载或需要登录/点开始学习；笔记仍可手动补时间点，或点「原页」在新窗口操作。</p>
      </section>

      <div v-if="!notesOnly && focusMode !== 'notes'" class="lvp-split" role="separator" aria-orientation="vertical" aria-label="拖动调整视频与笔记宽度" @pointerdown="startSplitDrag"></div>

      <aside class="lvp-notes" :style="notesOnly || focusMode === 'notes' ? null : { width: notesWidth + 'px' }">
        <div class="lvp-rail-tabs" role="tablist" aria-label="工作台面板">
          <button type="button" role="tab" :class="{ on: railTab === 'notes' }" :aria-selected="railTab === 'notes'" @click="railTab = 'notes'">笔记</button>
          <button v-if="!notesOnly && (useWebview || useNativeVideo)" type="button" role="tab" :class="{ on: railTab === 'subs' }" :aria-selected="railTab === 'subs'" data-rail-subs @click="railTab = 'subs'">
            字幕<template v-if="cues.length"> · {{ cues.length }}</template>
          </button>
          <button v-if="!notesOnly && (useWebview || useNativeVideo)" type="button" role="tab" :class="{ on: railTab === 'acct' }" :aria-selected="railTab === 'acct'" data-rail-acct @click="railTab = 'acct'">
            账号<template v-if="acct.saved"> · 已存</template>
          </button>
          <span class="lvp-rail-spacer" />
          <button type="button" class="lvp-notes-full" :class="{ on: focusMode === 'notes' }" :title="focusMode === 'notes' ? '退出笔记全屏（Esc）' : '笔记全屏（Esc 退出）'" data-notes-fullscreen @click="toggleFocus('notes')">
            <Minimize2 v-if="focusMode === 'notes'" :size="13" />
            <Maximize2 v-else :size="13" />
          </button>
        </div>

        <template v-if="railTab === 'notes'">
        <div v-if="frameResult" class="lvp-frame-card" data-frame-card>
          <header>
            <b><Clock3 :size="12" /> ⏱{{ formatVideoClock(frameResult.atSec) }} 这一帧</b>
            <button type="button" class="lvp-del" aria-label="关闭识别结果" @click="frameResult = null">×</button>
          </header>
          <pre v-if="frameResult.text" class="lvp-frame-text">{{ frameResult.text }}</pre>
          <p v-if="frameResult.explanation" class="lvp-frame-explain">{{ frameResult.explanation }}</p>
          <button type="button" class="lvp-frame-insert" @click="insertFrameResult">插入笔记</button>
        </div>
        <div class="lvp-doc-tabs" role="tablist" aria-label="笔记文档">
          <button
            v-for="doc in docs"
            :key="doc.id"
            type="button"
            role="tab"
            class="lvp-doc-tab"
            :class="{ active: doc.id === activeDocId }"
            :aria-selected="doc.id === activeDocId"
            @click="activeDocId = doc.id"
            @dblclick="renameDoc(doc)"
          >
            <FileText :size="12" /><span class="lvp-doc-name" :title="doc.title">{{ doc.title }}</span>
            <span v-if="docs.length > 1" class="lvp-doc-x" role="button" aria-label="关闭该文档" @click.stop="removeDoc(doc.id)">×</span>
          </button>
          <button type="button" class="lvp-doc-new" title="新建文档" aria-label="新建笔记文档" @click="createDoc"><Plus :size="13" /></button>
        </div>

        <div class="lvp-note-toolbar">
          <button type="button" :disabled="!hasPlayer && playerTime == null" title="在光标处插入当前视频时间点" @click="insertTimestamp"><Clock3 :size="13" />时间点</button>
          <button type="button" title="插入表格" @click="insertTable"><Table2 :size="13" />表格</button>
          <button type="button" :disabled="uploadingImg" title="插入图片（截图/照片）" @click="fileInput?.click()"><ImagePlus :size="13" />{{ uploadingImg ? '上传中…' : '图片' }}</button>
          <button type="button" title="把笔记大纲就地转成可编辑导图（与普通文字同一画布，无源码）" @click="openMindFromNotes"><Network :size="13" />思维导图</button>
          <input ref="fileInput" type="file" accept="image/*" class="lvp-file" @change="onPickImage" />
        </div>

        <!-- 单一状态：渲染即编辑，无「编辑/预览」双态切换、无围栏源码；
             文本段所见即所得，导图段与文本同画布就地改字，右键菜单含时间点/表格/图表/图片/手写。 -->
        <div class="lvp-vditor">
          <BlockNoteEditor
            ref="rneRef"
            compact
            :model-value="activeDoc?.content || ''"
            :timestamp="timestampLink"
            placeholder="直接写笔记：回车自动续编号；点「时间点」或右键插入 ⏱ 回跳标记；截图 Ctrl+V 直接贴…"
            @update:model-value="updateContent"
            @jump="onJumpToSec"
          />
        </div>

        <button type="button" class="lvp-export" :disabled="!activeDoc?.content.trim()" @click="exportDocument">
          <Share2 :size="14" />存入我的笔记
        </button>
        </template>

        <div v-else-if="railTab === 'subs'" class="lvp-subs">
          <div class="lvp-sub-bar">
            <template v-if="subState === 'ready'">
              <span class="lvp-sub-ok">字幕轨就绪 · {{ cues.length }} 句，点句子跳转</span>
              <button type="button" @click="startTranscribe">重新生成</button>
            </template>
            <button v-else-if="subState === 'running'" type="button" disabled>{{ subMessage || '转写中…' }}</button>
            <button v-else-if="subState === 'loading'" type="button" disabled>检查已存字幕…</button>
            <button v-else type="button" class="primary" data-sub-gen @click="startTranscribe">生成字幕（whisper 本地转写）</button>
          </div>
          <p v-if="subState === 'error'" class="lvp-sub-err">{{ subMessage }}</p>
          <p v-else-if="subState === 'idle'" class="lvp-sub-tip">把本段视频的语音转成字幕轨：点句子跳时间点，配合笔记更顺。DRM/登录墙内容暂不支持生成。</p>
          <ul v-if="subState === 'ready'" class="lvp-sub-list">
            <li v-for="(cue, index) in cues" :key="index" :class="{ active: index === activeCueIdx }">
              <button type="button" class="lvp-ts" :title="`跳到 ${formatVideoClock(cue.start)}`" @click="seekTo(cue.start)">{{ formatVideoClock(cue.start) }}</button>
              <span @click="seekTo(cue.start)">{{ cue.text }}</span>
            </li>
          </ul>
        </div>

        <div v-else class="lvp-acct">
          <p class="lvp-acct-tip">账号密码 AES 加密存入本机保管箱（永不进模型上下文）。之后打开 {{ platformKey }} 可「一键登录」自动填充；遇到短信/图形验证码时你手动完成即可。</p>
          <input v-model="acct.username" type="text" autocomplete="off" placeholder="用户名 / 手机号 / 邮箱" aria-label="账号用户名" />
          <input v-model="acct.password" type="password" autocomplete="new-password" :placeholder="acct.saved ? '密码（已存，重新输入以更新）' : '密码'" aria-label="账号密码" />
          <div class="lvp-acct-act">
            <button type="button" class="primary" :disabled="acctBusy" data-acct-save @click="saveAccount">{{ acct.saved ? '更新账号' : '保存账号' }}</button>
            <button type="button" :disabled="acctBusy || !acct.saved" data-acct-fill @click="autofillLogin">一键登录</button>
            <button v-if="acct.saved" type="button" class="ghost" data-acct-del @click="removeAccount">删除</button>
          </div>
          <p v-if="acctMsg" class="lvp-acct-msg">{{ acctMsg }}</p>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.lv2-video-pane {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  background: var(--lv2-surface, #fff);
  color: inherit;
}

.lvp-head {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--lv2-line, #d8ded9);
}

.lvp-badge {
  flex: none;
  padding: 2px 8px;
  border: 1px solid color-mix(in srgb, var(--lv2-accent, #3f8a67) 40%, transparent);
  border-radius: 999px;
  color: var(--lv2-accent, #3f8a67);
  font-size: 9.5px;
}

.lvp-title {
  min-width: 0;
  overflow: hidden;
  flex: 1;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lvp-clock {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  color: var(--lv2-muted, #748078);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.lvp-close {
  display: grid;
  width: 28px;
  height: 28px;
  flex: none;
  place-items: center;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.lvp-close:hover { border-color: var(--lv2-accent, #3f8a67); }
.lvp-detach {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 4px 9px; border: 1px solid var(--lv2-line, #d8ded9); border-radius: 6px;
  background: transparent; color: inherit; font-size: 11px; cursor: pointer;
}
.lvp-detach:hover { border-color: var(--lv2-accent, #3f8a67); color: var(--lv2-accent, #3f8a67); }

.lvp-body {
  display: flex;
  min-height: 0;
  flex: 1;
}

/* 视频全屏 / 笔记全屏 / 笔记独立窗：只显示对应区域，OS 全屏由 setSelfFullScreen 同步 */
.lv2-video-pane.is-focus-video .lvp-split,
.lv2-video-pane.is-focus-video .lvp-notes,
.lv2-video-pane.is-focus-notes .lvp-split,
.lv2-video-pane.is-focus-notes .lvp-stage,
.lv2-video-pane.is-notes-only .lvp-split,
.lv2-video-pane.is-notes-only .lvp-stage { display: none; }
.lv2-video-pane.is-focus-notes .lvp-notes,
.lv2-video-pane.is-notes-only .lvp-notes { display: flex; width: 100% !important; flex: 1 1 auto; }

.lvp-stage {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
}

.lvp-media {
  position: relative;
  min-height: 0;
  flex: 1;
  background: #000;
}

.lvp-webview,
.lvp-native {
  width: 100%;
  height: 100%;
}

.lvp-ink {
  position: absolute;
  inset: 0;
  z-index: 5;
  touch-action: none;
  cursor: crosshair;
}

.lvp-fallback {
  display: flex;
  height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px;
  color: var(--lv2-muted, #748078);
  text-align: center;
}

.lvp-fallback p { max-width: 460px; font-size: 10.5px; line-height: 1.7; }

.lvp-open {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 7px 14px;
  border: 1px solid var(--lv2-accent, #3f8a67);
  border-radius: 7px;
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 10%, transparent);
  color: var(--lv2-accent, #3f8a67);
  font-size: 11px;
  cursor: pointer;
}

.lvp-toolbar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  padding: 8px 12px;
  border-top: 1px solid var(--lv2-line, #d8ded9);
}

.lvp-toolbar button {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  padding: 5px 10px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 6px;
  background: var(--lv2-surface, #fff);
  color: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.lvp-toolbar button:disabled { opacity: 45%; cursor: default; }
.lvp-toolbar button:not(:disabled):hover { border-color: var(--lv2-accent, #3f8a67); }
.lvp-toolbar button.on {
  border-color: var(--lv2-accent, #3f8a67);
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 12%, transparent);
  color: var(--lv2-accent, #3f8a67);
}

.lvp-inks { display: inline-flex; gap: 4px; align-items: center; }

.lvp-ink-dot {
  width: 14px;
  height: 14px;
  padding: 0;
  border: 1.5px solid transparent;
  border-radius: 50%;
  cursor: pointer;
}

.lvp-ink-dot.on { border-color: var(--lv2-accent, #3f8a67); transform: scale(1.15); }

.lvp-jump {
  width: 96px;
  padding: 5px 8px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 6px;
  background: var(--lv2-surface, #fff);
  color: inherit;
  font-size: 10.5px;
}

.lvp-rate {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  color: var(--lv2-muted, #748078);
  font-size: 10px;
}

.lvp-rate select {
  padding: 4px 6px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 6px;
  background: var(--lv2-surface, #fff);
  color: inherit;
}

.lvp-sep {
  width: 1px;
  height: 18px;
  background: var(--lv2-line, #d8ded9);
}

.lvp-watched {
  margin-left: auto;
  color: var(--lv2-muted, #748078);
  font-size: 9.5px;
}

.lvp-tip {
  padding: 0 12px 8px;
  color: var(--lv2-muted, #748078);
  font-size: 9.5px;
  line-height: 1.6;
}

.lvp-notes {
  display: flex;
  width: 480px; /* 实际宽度由内联 notesWidth 绑定，可拖拽 */
  min-height: 0;
  flex: 0 0 auto;
  flex-direction: column;
}

.lvp-split {
  flex: 0 0 5px;
  cursor: col-resize;
  background: linear-gradient(to right, transparent 1px, var(--lv2-line, #d8ded9) 1px, var(--lv2-line, #d8ded9) 4px, transparent 4px);
  touch-action: none;
}

.lvp-split:hover,
.lvp-split:active { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 45%, transparent); }

.lvp-doc-tabs {
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 8px 10px 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.lvp-doc-tabs::-webkit-scrollbar { display: none; }

.lvp-doc-tab {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  min-width: 0;
  max-width: 168px;
  padding: 5px 8px;
  border: 1px solid transparent;
  border-radius: 6px 6px 0 0;
  background: transparent;
  color: var(--lv2-muted, #748078);
  font-size: 10px;
  cursor: pointer;
  white-space: nowrap;
}

.lvp-doc-tab.active {
  border-color: var(--lv2-line, #d8ded9);
  border-bottom-color: transparent;
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 8%, transparent);
  color: inherit;
  font-weight: 650;
}

/* 图标不收缩，标题可省略号（flex 里 min-width:0 才生效） */
.lvp-doc-tab svg { flex: 0 0 auto; }
.lvp-doc-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lvp-doc-x {
  flex: 0 0 auto;
  padding: 0 2px;
  color: var(--lv2-muted, #748078);
  font-size: 12px;
}

.lvp-doc-x:hover { color: #d05656; }

.lvp-doc-new {
  display: grid;
  width: 24px;
  height: 24px;
  flex: none;
  place-items: center;
  border: 1px dashed var(--lv2-line, #d8ded9);
  border-radius: 6px;
  background: transparent;
  color: var(--lv2-accent, #3f8a67);
  cursor: pointer;
}

.lvp-note-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  padding: 8px 10px;
  border-bottom: 1px solid var(--lv2-line, #d8ded9);
}

.lvp-modes {
  display: inline-flex;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 6px;
  overflow: hidden;
}

.lvp-modes button {
  padding: 4px 10px;
  border: none;
  background: transparent;
  color: var(--lv2-muted, #748078);
  font-size: 10px;
  cursor: pointer;
}

.lvp-modes button.on {
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 14%, transparent);
  color: var(--lv2-accent, #3f8a67);
  font-weight: 650;
}

.lvp-note-toolbar button {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  padding: 4px 8px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 6px;
  background: var(--lv2-surface, #fff);
  color: inherit;
  font-size: 10px;
  cursor: pointer;
}

.lvp-note-toolbar button:disabled { opacity: 45%; cursor: default; }
.lvp-note-toolbar button:not(:disabled):hover { border-color: var(--lv2-accent, #3f8a67); }
.lvp-file { display: none; }

.lvp-chart-wrap { position: relative; display: inline-flex; }
.lvp-chart-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 30;
  display: grid;
  width: 250px;
  max-height: 420px;
  gap: 10px;
  padding: 10px;
  overflow-y: auto;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 9px;
  background: var(--lv2-surface, #fff);
  box-shadow: 0 8px 24px rgba(15, 30, 22, 14%);
  scrollbar-width: none;
}
.lvp-chart-menu::-webkit-scrollbar { display: none; }
.lvp-chart-menu h5 { margin: 0 0 4px; color: var(--lv2-muted, #748078); font-size: 9px; font-weight: 600; }
.lvp-chart-item {
  display: grid !important;
  gap: 1px !important;
  margin-bottom: 2px;
  text-align: left !important;
}
.lvp-chart-item small { color: var(--lv2-muted, #748078); font-size: 8.5px; }
.lvp-tpl-row { display: flex; gap: 4px; align-items: center; margin-bottom: 3px; }
.lvp-tpl-row button:first-child { flex: 1; justify-content: flex-start; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lvp-tpl-del { width: 22px; justify-content: center; color: var(--lv2-muted, #748078); }
.lvp-tpl-del:hover { color: #d05656; }
.lvp-chart-menu input,
.lvp-chart-menu textarea {
  width: 100%;
  box-sizing: border-box;
  margin-bottom: 5px;
  padding: 6px 8px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 6px;
  background: var(--lv2-surface, #fff);
  color: inherit;
  font-family: inherit;
  font-size: 10px;
  resize: none;
}
.lvp-tpl-save { width: 100%; justify-content: center; }

.lvp-editor {
  min-height: 0;
  flex: 1;
  margin: 8px 10px;
  padding: 10px 12px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 8px;
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 3%, var(--lv2-surface, #fff));
  color: inherit;
  font-family: inherit;
  font-size: 12px;
  line-height: 1.8;
  resize: none;
}

.lvp-editor:focus { outline: none; }

.lvp-vditor {
  min-height: 0;
  flex: 1;
  margin: 8px 10px;
  overflow: hidden;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 8px;
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 3%, var(--lv2-surface, #fff));
}
.lvp-vditor :deep(.vditor) { height: 100% !important; }
.lvp-vditor :deep(.vditor-ir .vditor-reset) { font-size: 12.5px; line-height: 1.85; }

.lvp-export {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  margin: 8px 10px 12px;
  padding: 8px 10px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 7px;
  background: var(--lv2-surface, #fff);
  color: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.lvp-export:disabled { opacity: 45%; cursor: default; }
.lvp-export:not(:disabled):hover { border-color: var(--lv2-accent, #3f8a67); }

/* ── 右栏页签（笔记/字幕/账号）── */
.lvp-rail-tabs {
  display: flex;
  gap: 4px;
  padding: 8px 10px 0;
  border-bottom: 1px solid var(--lv2-line, #d8ded9);
}

.lvp-rail-tabs button {
  padding: 6px 12px;
  border: none;
  border-radius: 7px 7px 0 0;
  background: transparent;
  color: var(--lv2-muted, #748078);
  font-size: 10.5px;
  cursor: pointer;
}

.lvp-rail-tabs button.on {
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 10%, transparent);
  color: var(--lv2-accent, #3f8a67);
  font-weight: 650;
}
.lvp-rail-spacer { flex: 1; }
.lvp-rail-tabs button.lvp-notes-full {
  display: inline-flex;
  align-items: center;
  align-self: center;
  padding: 4px 8px;
  border-radius: 6px;
}

/* ── 帧识别结果卡 ── */
.lvp-frame-card {
  display: grid;
  gap: 6px;
  margin: 8px 10px 0;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--lv2-accent, #3f8a67) 35%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 5%, var(--lv2-surface, #fff));
}

.lvp-frame-card header { display: flex; align-items: center; justify-content: space-between; }
.lvp-frame-card header b { display: inline-flex; gap: 5px; align-items: center; font-size: 11px; }
.lvp-frame-text {
  max-height: 120px;
  margin: 0;
  padding: 7px 9px;
  overflow-y: auto;
  border-radius: 7px;
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 6%, transparent);
  font-family: inherit;
  font-size: 10.5px;
  line-height: 1.6;
  white-space: pre-wrap;
}
.lvp-frame-explain { margin: 0; font-size: 10.5px; line-height: 1.65; }
.lvp-frame-insert {
  justify-self: start;
  padding: 5px 12px;
  border: 1px solid var(--lv2-accent, #3f8a67);
  border-radius: 6px;
  background: var(--lv2-accent, #3f8a67);
  color: #fff;
  font-size: 10px;
  cursor: pointer;
}

/* ── 字幕轨 ── */
.lvp-subs {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

.lvp-sub-bar {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 10px;
}

.lvp-sub-bar button {
  padding: 6px 12px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 7px;
  background: var(--lv2-surface, #fff);
  color: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.lvp-sub-bar button.primary {
  border-color: var(--lv2-accent, #3f8a67);
  background: var(--lv2-accent, #3f8a67);
  color: #fff;
}

.lvp-sub-bar button:disabled { opacity: 60%; cursor: default; }
.lvp-sub-ok { color: var(--lv2-accent, #3f8a67); font-size: 10.5px; }
.lvp-sub-err { padding: 0 12px; margin: 0; color: #c04a4a; font-size: 10px; line-height: 1.6; }
.lvp-sub-tip { padding: 0 12px; margin: 0; color: var(--lv2-muted, #748078); font-size: 10px; line-height: 1.6; }

.lvp-sub-list {
  min-height: 0;
  flex: 1;
  padding: 4px 10px 12px;
  margin: 0;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: none;
}

.lvp-sub-list::-webkit-scrollbar { display: none; }

.lvp-sub-list li {
  display: flex;
  gap: 8px;
  align-items: baseline;
  padding: 4px 6px;
  border-radius: 6px;
  font-size: 10.5px;
  line-height: 1.55;
}

.lvp-sub-list li.active { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 10%, transparent); }
.lvp-sub-list li span { min-width: 0; cursor: pointer; overflow-wrap: anywhere; }
.lvp-sub-list li:hover span { color: var(--lv2-accent, #3f8a67); }

/* ── 账号托管 ── */
.lvp-acct {
  display: grid;
  gap: 8px;
  align-content: start;
  padding: 12px 12px 16px;
  overflow-y: auto;
}

.lvp-acct-tip { margin: 0; color: var(--lv2-muted, #748078); font-size: 10px; line-height: 1.65; }

.lvp-acct input {
  padding: 8px 10px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 7px;
  background: var(--lv2-surface, #fff);
  color: inherit;
  font-size: 11px;
}

.lvp-acct-act { display: flex; flex-wrap: wrap; gap: 7px; }

.lvp-acct-act button {
  padding: 6px 12px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 7px;
  background: var(--lv2-surface, #fff);
  color: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.lvp-acct-act .primary {
  border-color: var(--lv2-accent, #3f8a67);
  background: var(--lv2-accent, #3f8a67);
  color: #fff;
}

.lvp-acct-act .ghost { color: var(--lv2-muted, #748078); }
.lvp-acct-act button:disabled { opacity: 50%; cursor: default; }
.lvp-acct-msg { margin: 0; color: var(--lv2-accent, #3f8a67); font-size: 10px; line-height: 1.6; }
</style>

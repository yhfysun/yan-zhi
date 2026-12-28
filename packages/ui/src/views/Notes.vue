<script setup lang="ts">
// 笔记工作区（docs/笔记功能方案-2026-11-14.md §5）：独立功能页 /notes。
// ★ 布局以「记录和查看」为主舞台（2026-11-14 用户定调）：两栏——
//   左=窄导航（搜索/视图/分类/列表一体，宽度可拖），右=当前笔记满高编辑/阅读主区。
// 极简规范：无多余图标与 tip 文案；分类 = 既有项点击过滤 + 直接键入新名字（提交自动创建）。
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowLeft,
  BarChart3,
  CalendarDays,
  Check,
  Clock3,
  Columns2,
  Eye,
  FileText,
  FolderTree,
  ImagePlus,
  LayoutTemplate,
  LoaderCircle,
  Maximize2,
  Mic,
  Minimize2,
  NotebookPen,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  History,
  Save,
  Search,
  Square,
  Star,
  Trash2,
  X,
} from 'lucide-vue-next';
import {
  NOTE_BUILTIN_DICTIONARIES,
  NOTE_BUILTIN_TEMPLATES,
  type NoteDictionaryDefinition,
  type NoteTemplateData,
  type NoteTemplateDefinition,
  type NoteTemplateField,
} from '@yan-zhi/shared';
import { ElMessage } from 'element-plus';
import { api, apiFetch } from '../api/client';
import MarkdownPreview from '../components/code/MarkdownPreview.vue';
import NoteQuickCreate from '../components/notes/NoteQuickCreate.vue';
import NoteTemplateStudio from '../components/notes/NoteTemplateStudio.vue';
import NoteTemplateForm from '../components/notes/NoteTemplateForm.vue';
import NoteDirectorySheet from '../components/notes/NoteDirectorySheet.vue';
import NoteAnalyticsSheet from '../components/notes/NoteAnalyticsSheet.vue';
import MeetingArchaeologyDialog from '../components/notes/MeetingArchaeologyDialog.vue';
import NotesMobileHome, {
  type MobileNoteFilter,
  type MobileNoteTotals,
} from '../components/notes/NotesMobileHome.vue';
import {
  buildRecordPayload,
  fieldDisplayValue,
  templateForNote,
  type NoteViewItem,
} from '../components/notes/notes-view-model';
import { planChipState, planChipLabel, toLocalInputValue, fromLocalInputValue, noteTimeLabel } from '../utils/notePlan';
import { formatRecTime, pickRecorderMime, recordingFileName } from '../utils/clip-recording';
import {
  parseNoteRecordingRecovery,
  withNoteRecordingRecovery,
  withoutNoteRecordingRecovery,
  type NoteRecordingRecovery,
} from '../utils/noteRecordingRecovery';
import { useAuthStore } from '../stores/auth';
import { useMobileShell } from '../composables/useMobileShell';

type NoteItem = NoteViewItem;
type CategoryItem = {
  id: string;
  name: string;
  parentId: string | null;
  color?: string | null;
  path: string[];
  depth: number;
  sort: number;
  count: number;
};
type DueItem = { id: string; text: string };
type MeetingReviewDecision = { id: string; text: string; evidence: string };
type MeetingReviewAction = {
  id: string;
  text: string;
  owner: string;
  due: string;
  evidence: string;
  taskConversationId?: string;
  selected?: boolean;
};
type MeetingReviewQuestion = { id: string; text: string; evidence: string };
type MeetingReview = {
  version: 1;
  title: string;
  generatedAt: number;
  decisions: MeetingReviewDecision[];
  actions: MeetingReviewAction[];
  openQuestions: MeetingReviewQuestion[];
  committedAt?: number;
};

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const isMobileShell = useMobileShell();

function unwrap<T>(r: unknown): T | null {
  if (r && typeof r === 'object' && 'data' in r) return (r as { data: T }).data;
  return null;
}

// ── 数据 ──
const categories = ref<CategoryItem[]>([]);
const notes = ref<NoteItem[]>([]);
const dueItems = ref<DueItem[]>([]);
const loading = ref(true);
const templates = ref<NoteTemplateDefinition[]>([...NOTE_BUILTIN_TEMPLATES]);
const dictionaries = ref<NoteDictionaryDefinition[]>([...NOTE_BUILTIN_DICTIONARIES]);
const quickCreateOpen = ref(false);
const quickCreateTemplateId = ref('');
const templateStudioOpen = ref(false);
const directorySheetOpen = ref(false);
const analyticsOpen = ref(false);
const todayTotals = ref<MobileNoteTotals | null>(null);
const mobileFilter = ref<MobileNoteFilter>('today');
const mobileDetailOpen = ref(false);
const mobileEditing = ref(false);
const mobileDetailNote = ref<NoteItem | null>(null);
const mobileDetailData = ref<NoteTemplateData>({});
const mobileDetailTitle = ref('');
const mobileDetailContent = ref('');
const mobileDetailCategory = ref('');
const mobileDetailCategoryId = ref('');
const mobileDetailError = ref('');

// 视图：__all__ / __starred__ / __plan__ / __none__（未分类）/ 分类 id
const SHOW_PLAN_VIEW = false; // 已迁移到效率中心「任务」段；P2 删除视图代码
const leftSel = ref<string>('__all__');
const q = ref('');
const sort = ref<'updated' | 'created' | 'plan'>('updated');
// 回收站（软删笔记，30 天内可恢复）
const trashMode = ref(false);
const trashNotes = ref<NoteItem[]>([]);
// 决策考古（2026-12-28）：跨会议检索决议 / 行动项 / 未决问题
const archaeologyOpen = ref(false);

// 主区编辑副本（保存时才落库）
const draft = ref<NoteItem | null>(null);
// ★ 主区形态三态（2026-11-15 用户定调）：编辑（满宽写）/ 双栏（左写右预览）/ 查看（满宽读）
const viewMode = ref<'edit' | 'split' | 'view'>('view');
// editing 仅表示「有未落库的编辑会话」；形态由 viewMode 决定
const editing = ref(false);
const saving = ref(false);
const newCategoryName = ref('');
const creatingCategory = ref(false);

// ── 沉浸式记录/阅读（照学习模式沉浸台范式）：整屏只留当前笔记，Esc 或按钮退出 ──
const immersive = ref(false);
function toggleImmersive() { immersive.value = !immersive.value; }
function onGlobalKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && recordingState.value !== 'idle') {
    cancelNoteRecording();
    return;
  }
  if (e.key === 'Escape' && immersive.value) {
    immersive.value = false;
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && editing.value && draft.value) {
    e.preventDefault();
    void saveDraft();
  }
}
watch(immersive, (active) => {
  document.documentElement.classList.toggle('yz-notes-immersive', active);
}, { flush: 'sync' });
watch(() => draft.value?.id, () => hydrateMeetingReviewFromDraft());

// ── 双栏分隔拖拽：编辑/预览宽度比例可调（20%-80%）──
const splitRatio = ref(50); // 编辑区占 body 宽度百分比
const mainBodyRef = ref<HTMLElement | null>(null);

// ── 笔记插图（docs/音乐双方向重构方案-2026-11-15.md §3.5）：按钮 / 粘贴 / 拖拽三入口 ──
// 统一走 POST /notes/media（落 /api/generated/images），光标处插 Markdown 图片。
const editorRef = ref<HTMLTextAreaElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const scanInputRef = ref<HTMLInputElement | null>(null);
const uploadingImg = ref(false);
// 私密笔记 / 扫描入笔记 / 导出（2026-12-27）
const lockPassword = ref('');
const lockError = ref('');
const unlockedId = ref('');
const scanBusy = ref(false);
const exportBusy = ref(false);
const exportFormat = ref<'md' | 'pdf' | 'longimage'>('md');

// ── 录音笔记：工作区底部非阻塞录音条；停止后可试听，再落为 Markdown 内联音频 ──
type NoteRecordingState = 'idle' | 'requesting' | 'recording' | 'transcribing' | 'review' | 'saving' | 'error';
const recordingState = ref<NoteRecordingState>('idle');
const recordingMs = ref(0);
const recordingError = ref('');
const recordingPreviewUrl = ref('');
const recordingBlob = ref<Blob | null>(null);
const recordingMime = ref('');
const liveTranscript = ref('');
const recordingFinalAudioUrl = ref('');
const transcriptionSetupRunning = ref(false);
const needsTranscriptionSetup = computed(() => (
  /whisper|ffmpeg|语音转写|尚未安装|未就绪/i.test(recordingError.value)
));

// ── 「挂断即开工」（Teamily 对标 P0-2）：录音转写存进笔记后自动做的事 ──
// 默认「出纪要」——在一条独立新会话里后台跑结构化纪要+待办，不劫持当前聊天。
type HangupAction = 'off' | 'summary';
const HANGUP_ACTION_KEY = 'yz_note_hangup_action';
const hangupAction = ref<HangupAction>('summary');
try {
  if (localStorage.getItem(HANGUP_ACTION_KEY) === 'off') hangupAction.value = 'off';
} catch { /* 隐私模式等场景忽略，回落默认 */ }
function setHangupAction(v: HangupAction): void {
  hangupAction.value = v;
  try { localStorage.setItem(HANGUP_ACTION_KEY, v); } catch { /* 忽略 */ }
}
const hangupNotice = ref('');
let hangupNoticeTimer: ReturnType<typeof setTimeout> | null = null;
const meetingReview = ref<MeetingReview | null>(null);
const meetingReviewOpen = ref(false);
const meetingExtracting = ref(false);
const meetingCommitting = ref(false);
const meetingReviewError = ref('');
const meetingTaskResults = ref<Array<{ actionId: string; conversationId: string; title: string }>>([]);
const recoveryNoticeShown = ref(false);
const recoveredRecordingNote = computed(() => notes.value.find((note) => (
  !!parseNoteRecordingRecovery(note.data)
)));

const NOTE_RECORDING_MAX_MS = 2 * 60 * 60 * 1000;
const TRANSCRIBE_SEGMENT_MS = 20 * 1000;
let noteFullRecorder: MediaRecorder | null = null;
let noteSegmentRecorder: MediaRecorder | null = null;
let noteRecorderStream: MediaStream | null = null;
let noteRecorderTimer: ReturnType<typeof setInterval> | null = null;
let noteSegmentTimer: ReturnType<typeof setInterval> | null = null;
let noteRecorderStartedAt = 0;
let noteRecorderRequestId = 0;
let segmentIndex = 0;
let pendingSegmentCount = 0;
let segmentTranscriptionQueue: Promise<void> = Promise.resolve();
let liveDraftSaveQueue: Promise<void> = Promise.resolve();

function stopNoteRecorderClock(): void {
  if (noteRecorderTimer) {
    clearInterval(noteRecorderTimer);
    noteRecorderTimer = null;
  }
  if (noteSegmentTimer) {
    clearInterval(noteSegmentTimer);
    noteSegmentTimer = null;
  }
}

function stopNoteRecorderStream(): void {
  noteRecorderStream?.getTracks().forEach((track) => {
    try { track.stop(); } catch { /* 设备可能已被系统释放 */ }
  });
  noteRecorderStream = null;
}

function revokeRecordingPreview(): void {
  if (!recordingPreviewUrl.value) return;
  try { URL.revokeObjectURL(recordingPreviewUrl.value); } catch { /* ignore */ }
  recordingPreviewUrl.value = '';
}

function cleanupNoteRecording(): void {
  noteRecorderRequestId += 1;
  stopNoteRecorderClock();
  for (const recorder of [noteFullRecorder, noteSegmentRecorder]) {
    if (!recorder) continue;
    recorder.ondataavailable = null;
    recorder.onstop = null;
    recorder.onerror = null;
    try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* ignore */ }
  }
  noteFullRecorder = null;
  noteSegmentRecorder = null;
  stopNoteRecorderStream();
  revokeRecordingPreview();
  recordingBlob.value = null;
  recordingMime.value = '';
  recordingMs.value = 0;
  recordingError.value = '';
  liveTranscript.value = '';
  recordingFinalAudioUrl.value = '';
  segmentIndex = 0;
  pendingSegmentCount = 0;
  segmentTranscriptionQueue = Promise.resolve();
  liveDraftSaveQueue = Promise.resolve();
  recordingState.value = 'idle';
}

function cancelNoteRecording(): void {
  if (recordingState.value === 'saving' || recordingState.value === 'transcribing') return;
  const noteId = draft.value?.id || '';
  if (noteId) void setRecordingRecoveryMarker(noteId, null);
  cleanupNoteRecording();
}

function recordingTitle(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `录音笔记 ${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

async function setRecordingRecoveryMarker(
  noteId: string,
  marker: NoteRecordingRecovery | null,
): Promise<void> {
  if (!noteId) return;
  const target = draft.value?.id === noteId
    ? draft.value
    : notes.value.find((note) => note.id === noteId);
  if (!target) return;
  const data = marker
    ? withNoteRecordingRecovery(target.data, marker)
    : withoutNoteRecordingRecovery(target.data);
  try {
    const saved = unwrap<NoteItem>(await api.patch(`/notes/notes/${noteId}`, { data }));
    if (!saved) return;
    const row = notes.value.find((note) => note.id === noteId);
    if (row) row.data = { ...saved.data };
    if (draft.value?.id === noteId && recordingState.value !== 'saving') {
      draft.value.data = { ...saved.data };
    }
  } catch { /* 恢复标记是旁路，不阻断录音与保存 */ }
}

function recoveryMarker(segments = 0): NoteRecordingRecovery {
  return {
    version: 1,
    startedAt: noteRecorderStartedAt || Date.now(),
    updatedAt: Date.now(),
    segments: Math.max(0, segments),
  };
}

function openRecoveredRecording(): void {
  if (!recoveredRecordingNote.value) return;
  void selectNote(recoveredRecordingNote.value);
  setHangupNotice('已打开上次未正常收尾的录音笔记，已保存的转写仍在。', 6000);
}

function dismissRecoveredRecording(): void {
  const note = recoveredRecordingNote.value;
  if (!note) return;
  void setRecordingRecoveryMarker(note.id, null).then(() => {
    note.data = withoutNoteRecordingRecovery(note.data);
  });
}

function responseError(response: unknown): string {
  return response && typeof response === 'object' && 'error' in response
    ? String((response as { error: unknown }).error)
    : '';
}

async function ensureRecordingDraft(): Promise<boolean> {
  if (draft.value) {
    editing.value = true;
    viewMode.value = 'split';
    return true;
  }
  const created = unwrap<NoteItem>(await api.post('/notes/notes', {
    title: recordingTitle(),
    content: '',
    kind: 'note',
    source: 'manual',
  }));
  if (!created) return false;
  await loadNotes();
  draft.value = { ...created };
  editing.value = true;
  viewMode.value = 'split';
  return true;
}

function persistRecordingDraft(): void {
  const id = draft.value?.id;
  const content = draft.value?.content;
  const title = draft.value?.title;
  if (!id || content === undefined || title === undefined) return;
  liveDraftSaveQueue = liveDraftSaveQueue.then(async () => {
    const response = await api.patch(`/notes/notes/${id}`, {
      title,
      content,
      categoryName: draft.value?.categoryName || '',
      planAt: draft.value?.planAt,
      remindAt: draft.value?.remindAt,
    });
    const saved = unwrap<NoteItem>(response);
    if (saved) {
      const row = notes.value.find((note) => note.id === saved.id);
      if (row) Object.assign(row, saved);
    }
  }).catch((error) => {
    recordingError.value = `实时转写暂存失败：${error instanceof Error ? error.message : String(error)}`;
  });
}

function appendLiveTranscript(text: string): void {
  const clean = text.trim();
  if (!clean) return;
  liveTranscript.value = [liveTranscript.value.trim(), clean].filter(Boolean).join('\n');
  if (!draft.value) return;
  draft.value.content = [draft.value.content.trim(), clean].filter(Boolean).join('\n\n');
  editing.value = true;
  viewMode.value = 'split';
  persistRecordingDraft();
  void setRecordingRecoveryMarker(draft.value.id, recoveryMarker(segmentIndex));
}

async function uploadAudioChunk(blob: Blob, name: string): Promise<string> {
  const response = await apiFetch<{ url: string }>('/notes/media/audio', {
    method: 'POST',
    headers: {
      'Content-Type': blob.type || 'audio/webm',
      'X-Note-Filename': encodeURIComponent(name),
    },
    body: blob,
  });
  const error = responseError(response);
  if (error) throw new Error(error);
  const url = unwrap<{ url: string }>(response)?.url || '';
  if (!url) throw new Error('录音片段上传失败');
  return url;
}

function queueSegmentTranscription(blob: Blob): void {
  const index = ++segmentIndex;
  pendingSegmentCount += 1;
  const run = segmentTranscriptionQueue.then(async () => {
    const name = recordingFileName(new Date(), blob.type).replace(
      /(\.[a-z0-9]+)$/i,
      `-片段${index}$1`,
    );
    const audioUrl = await uploadAudioChunk(blob, name);
    const response = await apiFetch<{
      text: string;
      modelFallback?: string;
    }>('/notes/transcribe', {
      method: 'POST',
      body: JSON.stringify({
        url: audioUrl,
        language: 'zh',
        deleteAfter: true,
      }),
    });
    const error = responseError(response);
    if (error) throw new Error(error);
    const result = unwrap<{ text: string; modelFallback?: string }>(response);
    if (result?.modelFallback) recordingError.value = result.modelFallback;
    appendLiveTranscript(result?.text || '');
  }).catch((error) => {
    recordingError.value = `片段 ${index} 转写失败：${error instanceof Error ? error.message : String(error)}`;
  }).finally(() => {
    pendingSegmentCount = Math.max(0, pendingSegmentCount - 1);
  });
  segmentTranscriptionQueue = run;
}

function startSegmentRecorder(): void {
  const stream = noteRecorderStream;
  if (!stream || recordingState.value !== 'recording') return;
  const mime = pickRecorderMime((candidate) => MediaRecorder.isTypeSupported(candidate));
  const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  noteSegmentRecorder = recorder;
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data?.size) chunks.push(event.data);
  };
  recorder.onstop = () => {
    if (noteSegmentTimer) {
      clearInterval(noteSegmentTimer);
      noteSegmentTimer = null;
    }
    const type = recorder.mimeType || mime || 'audio/webm';
    const blob = new Blob(chunks, { type });
    if (blob.size) queueSegmentTranscription(blob);
    if (noteSegmentRecorder === recorder) noteSegmentRecorder = null;
    if (recordingState.value === 'recording') startSegmentRecorder();
  };
  recorder.onerror = () => {
    recordingError.value = '实时转写录音中断，原音频仍在保存';
  };
  recorder.start();
  noteSegmentTimer = setInterval(() => {
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch { /* ignore */ }
  }, TRANSCRIBE_SEGMENT_MS);
}

function stopCurrentSegment(): Promise<void> {
  const recorder = noteSegmentRecorder;
  if (!recorder || recorder.state === 'inactive') return Promise.resolve();
  return new Promise((resolve) => {
    const previousStop = recorder.onstop;
    recorder.onstop = (event) => {
      previousStop?.call(recorder, event);
      resolve();
    };
    try { recorder.stop(); } catch { resolve(); }
  });
}

function stopFullRecorder(): Promise<Blob | null> {
  const recorder = noteFullRecorder;
  noteFullRecorder = null;
  if (!recorder || recorder.state === 'inactive') return Promise.resolve(null);
  return new Promise((resolve) => {
    const previousStop = recorder.onstop;
    recorder.onstop = (event) => {
      previousStop?.call(recorder, event);
      resolve(recordingBlob.value);
    };
    try { recorder.stop(); } catch { resolve(null); }
  });
}

async function startNoteRecording(): Promise<void> {
  cleanupNoteRecording();
  recordingState.value = 'requesting';
  const requestId = noteRecorderRequestId;
  try {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('当前环境不支持录音');
    }
    const stream = await mediaDevices.getUserMedia({ audio: true });
    if (requestId !== noteRecorderRequestId || recordingState.value !== 'requesting') {
      stream.getTracks().forEach((track) => {
        try { track.stop(); } catch { /* ignore */ }
      });
      return;
    }
    noteRecorderStream = stream;
    if (!(await ensureRecordingDraft())) {
      stopNoteRecorderStream();
      throw new Error('无法创建录音笔记');
    }
    const mime = pickRecorderMime((candidate) => MediaRecorder.isTypeSupported(candidate));
    const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    noteFullRecorder = recorder;
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data?.size) chunks.push(event.data);
    };
    recorder.onstop = () => {
      const type = recorder.mimeType || mime || 'audio/webm';
      const blob = new Blob(chunks, { type });
      if (blob.size) {
        recordingBlob.value = blob;
        recordingMime.value = type;
        recordingPreviewUrl.value = URL.createObjectURL(blob);
      }
    };
    recorder.onerror = () => {
      recordingError.value = '录音中断，请检查麦克风设备后重试';
    };
    recorder.start(250);
    noteRecorderStartedAt = Date.now();
    if (draft.value?.id) void setRecordingRecoveryMarker(draft.value.id, recoveryMarker(0));
    recordingState.value = 'recording';
    startSegmentRecorder();
    noteRecorderTimer = setInterval(() => {
      recordingMs.value = Date.now() - noteRecorderStartedAt;
      if (recordingMs.value >= NOTE_RECORDING_MAX_MS) {
        recordingError.value = '已达到 2 小时录音上限';
        void stopNoteRecording();
      }
    }, 200);
  } catch (error) {
    stopNoteRecorderStream();
    noteFullRecorder = null;
    noteSegmentRecorder = null;
    recordingState.value = 'error';
    const err = error instanceof Error ? error : null;
    recordingError.value = err?.name === 'NotAllowedError' || err?.name === 'SecurityError'
      ? '麦克风权限被拒绝，请在系统设置中允许后重试'
      : `无法打开麦克风：${err?.message || String(error)}`;
  }
}

async function stopNoteRecording(): Promise<void> {
  if (recordingState.value !== 'recording') return;
  stopNoteRecorderClock();
  recordingState.value = 'transcribing';
  const segmentSettled = stopCurrentSegment();
  const fullBlob = await stopFullRecorder();
  if (fullBlob?.size) {
    recordingBlob.value = fullBlob;
    try {
      const name = recordingFileName(new Date(), recordingMime.value || fullBlob.type);
      recordingFinalAudioUrl.value = await uploadAudioChunk(fullBlob, name);
    } catch (error) {
      recordingError.value = `原音频保存失败：${error instanceof Error ? error.message : String(error)}`;
    }
  }
  await segmentSettled;
  await segmentTranscriptionQueue;
  await liveDraftSaveQueue;
  stopNoteRecorderStream();
  recordingState.value = recordingBlob.value?.size ? 'review' : 'error';
  if (!recordingBlob.value?.size && !recordingError.value) {
    recordingError.value = '没有录到声音，请检查麦克风输入后重试';
  }
}

async function saveRecordingToNote(): Promise<void> {
  if (recordingState.value === 'saving') return;
  recordingState.value = 'saving';
  recordingError.value = '';
  try {
    if (!draft.value) throw new Error('录音笔记尚未创建');
    await segmentTranscriptionQueue;
    await liveDraftSaveQueue;
    if (recordingFinalAudioUrl.value) {
      const duration = formatRecTime(recordingMs.value);
      const fragment = `{{audio ${recordingFinalAudioUrl.value} 会议录音 ${duration}}}`;
      draft.value.content = [draft.value.content.trim(), fragment].filter(Boolean).join('\n\n');
    }
    // 快照转写/标题：cleanupNoteRecording() 会把 liveTranscript 清空，必须在保存前取值。
    const firedTranscript = liveTranscript.value.trim();
    const firedTitle = String(draft.value.title || '').trim() || '会议记录';
    const firedAudio = recordingFinalAudioUrl.value || '';
    const shouldFollowup = hangupAction.value === 'summary' && !!firedTranscript;
    const firedNoteId = draft.value.id;
    await saveDraft();
    await setRecordingRecoveryMarker(firedNoteId, null);
    if (isMobileShell.value && draft.value) {
      mobileFilter.value = 'all';
      await loadNotes();
      const savedNote = notes.value.find((note) => note.id === draft.value?.id) || draft.value;
      openMobileNote(savedNote);
    }
    recordingState.value = 'idle';
    cleanupNoteRecording();
    if (shouldFollowup) {
      void runMeetingFollowup(firedTranscript, firedTitle, firedAudio);
      void runMeetingReviewExtraction(firedTranscript, firedTitle, firedNoteId);
    }
  } catch (error) {
    recordingState.value = 'review';
    recordingError.value = error instanceof Error ? error.message : String(error);
  }
}

// 挂断即开工：后台派发纪要任务，不阻塞保存、不切换当前会话。
// api.post 返回 {data} 或 {error}，不抛异常——用仓库既有的 responseError/unwrap 归一。
function setHangupNotice(message: string, clearAfterMs = 0): void {
  if (hangupNoticeTimer) {
    clearTimeout(hangupNoticeTimer);
    hangupNoticeTimer = null;
  }
  hangupNotice.value = message;
  if (message && clearAfterMs > 0) {
    hangupNoticeTimer = setTimeout(() => {
      hangupNotice.value = '';
      hangupNoticeTimer = null;
    }, clearAfterMs);
  }
}

async function runMeetingFollowup(transcript: string, title: string, audioUrl: string): Promise<void> {
  setHangupNotice('纪要正在后台生成…');
  try {
    const response = await api.post<{ conversationId?: string; title?: string }>(
      '/notes/meeting-followup',
      { transcript, title, audioUrl },
    );
    const error = responseError(response);
    if (error) {
      setHangupNotice(`纪要任务派发失败：${error}`, 8000);
    } else {
      const data = unwrap<{ conversationId?: string; title?: string }>(response);
      setHangupNotice(data?.conversationId
        ? `已建「${data.title || '会议纪要'}」，可在会话列表查看`
        : '', 8000);
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    setHangupNotice(`纪要任务派发失败：${msg}`, 8000);
  }
}

function hydrateMeetingReviewFromDraft(): void {
  meetingReviewError.value = '';
  meetingTaskResults.value = [];
  const raw = draft.value?.data?.meetingReviewJson;
  if (typeof raw !== 'string' || !raw.trim()) {
    meetingReview.value = null;
    return;
  }
  try {
    const parsed = JSON.parse(raw) as MeetingReview;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.actions)) {
      meetingReview.value = null;
      return;
    }
    parsed.actions = parsed.actions.map((action) => ({
      ...action,
      selected: !action.taskConversationId,
    }));
    meetingReview.value = parsed;
  } catch {
    meetingReview.value = null;
  }
}

async function runMeetingReviewExtraction(
  transcript: string,
  title: string,
  noteId: string,
): Promise<void> {
  meetingExtracting.value = true;
  meetingReviewError.value = '';
  meetingTaskResults.value = [];
  setHangupNotice('正在提取决议与行动项…');
  try {
    const response = await api.post<MeetingReview>(
      '/notes/meeting-extract',
      { transcript, title, noteId },
    );
    const error = responseError(response);
    if (error) throw new Error(error);
    const review = unwrap<MeetingReview>(response);
    if (!review) throw new Error('没有拿到会议行动项');
    review.actions = review.actions.map((action) => ({
      ...action,
      selected: !action.taskConversationId,
    }));
    meetingReview.value = review;
    const raw = JSON.stringify(review);
    const row = notes.value.find((note) => note.id === noteId);
    if (row) row.data = { ...row.data, meetingReviewJson: raw };
    if (draft.value?.id === noteId) {
      draft.value.data = { ...draft.value.data, meetingReviewJson: raw };
    }
    meetingReviewOpen.value = true;
    setHangupNotice(
      review.actions.length
        ? `已提取 ${review.actions.length} 个行动项，请确认后转为任务`
        : '已提取会议收口，没有发现明确行动项',
      8000,
    );
  } catch (error) {
    meetingReviewError.value = error instanceof Error ? error.message : String(error);
    setHangupNotice(`行动项提取失败：${meetingReviewError.value}`, 8000);
  } finally {
    meetingExtracting.value = false;
  }
}

const selectedMeetingActionCount = computed(() => (
  meetingReview.value?.actions.filter((action) => action.selected && !action.taskConversationId).length || 0
));

async function commitSelectedMeetingActions(): Promise<void> {
  if (!draft.value || !meetingReview.value || meetingCommitting.value) return;
  const actionIds = meetingReview.value.actions
    .filter((action) => action.selected && !action.taskConversationId)
    .map((action) => action.id);
  if (!actionIds.length) return;
  meetingCommitting.value = true;
  meetingReviewError.value = '';
  try {
    const response = await api.post<{
      review: MeetingReview;
      created: Array<{ actionId: string; conversationId: string; title: string }>;
      skipped: string[];
    }>(`/notes/meeting-review/${draft.value.id}/actions`, { actionIds });
    const error = responseError(response);
    if (error) throw new Error(error);
    const result = unwrap<{
      review: MeetingReview;
      created: Array<{ actionId: string; conversationId: string; title: string }>;
      skipped: string[];
    }>(response);
    if (!result) throw new Error('任务创建结果为空');
    result.review.actions = result.review.actions.map((action) => ({
      ...action,
      selected: !action.taskConversationId,
    }));
    meetingReview.value = result.review;
    meetingTaskResults.value = result.created;
    const raw = JSON.stringify(result.review);
    draft.value.data = { ...draft.value.data, meetingReviewJson: raw };
    const row = notes.value.find((note) => note.id === draft.value?.id);
    if (row) row.data = { ...row.data, meetingReviewJson: raw };
    setHangupNotice(
      result.created.length ? `已创建 ${result.created.length} 个办公任务` : '所选行动项已创建过任务',
      6000,
    );
  } catch (error) {
    meetingReviewError.value = error instanceof Error ? error.message : String(error);
  } finally {
    meetingCommitting.value = false;
  }
}

async function setupTranscriptionEngine(): Promise<void> {
  if (transcriptionSetupRunning.value) return;
  transcriptionSetupRunning.value = true;
  recordingError.value = '';
  try {
    const response = await api.post<{ ready: boolean }>('/notes/transcribe/setup', {
      model: 'small',
    });
    const error = responseError(response);
    if (error) throw new Error(error);
    recordingError.value = '语音转写引擎已就绪，下次录音会边录边写';
  } catch (error) {
    recordingError.value = error instanceof Error ? error.message : String(error);
  } finally {
    transcriptionSetupRunning.value = false;
  }
}

function insertAtCursor(text: string): void {
  const el = editorRef.value;
  if (!el || !draft.value) {
    if (draft.value) draft.value.content += text;
    return;
  }
  const s = el.selectionStart ?? el.value.length;
  const e = el.selectionEnd ?? s;
  draft.value.content = el.value.slice(0, s) + text + el.value.slice(e);
  requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = s + text.length; });
}

async function uploadAndInsertImage(file: File): Promise<void> {
  if (!file.type.startsWith('image/') || file.size > 10 * 1024 * 1024) return;
  const base64 = await new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] ?? '');
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
  uploadingImg.value = true;
  try {
    const r = await api.post<{ url: string }>('/notes/media', { name: file.name || 'image.png', base64 });
    const data = r && typeof r === 'object' && 'data' in r ? (r as { data?: { url?: string } }).data : null;
    if (data?.url) insertAtCursor(`\n![图片](${data.url})\n`);
  } catch { /* 上传失败静默，不打断记录 */ }
  finally { uploadingImg.value = false; }
}

// ── 扫描/照片入笔记：拍照或选图 → OCR 文本 + 原图附件（复用现有 OCR 栈） ──
async function onPickScan(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  scanBusy.value = true;
  try {
    const base64 = await new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] ?? '');
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(file);
    });
    const res: any = await api.post('/notes/scan', {
      name: file.name || `scan-${Date.now()}.png`,
      base64,
      create: true,
      categoryName: categoryInput.value || undefined,
    });
    if (res?.error) throw new Error(String(res.error));
    ElMessage.success(`已识别并写入笔记（${res?.data?.provider || 'OCR'}）`);
    await loadNotes();
    const created = res?.data?.note;
    if (created?.id) {
      unlockedId.value = created.id;
      selectNote(created as NoteItem);
    }
  } catch (e: any) {
    ElMessage.error('扫描入笔记失败：' + (e?.message || e));
  } finally {
    scanBusy.value = false;
  }
}

// ── 私密笔记：本地口令解锁（只解锁展示，不上云） ──
async function toggleDraftLock(): Promise<void> {
  if (!draft.value) return;
  const next = !draft.value.locked;
  try {
    if (next) {
      const status: any = await api.get('/notes/lock/status');
      if (!status?.data?.enabled) {
        const pwd = lockPassword.value.trim();
        if (pwd.length < 4) {
          ElMessage.warning('请先在下方输入应用锁口令（至少 4 位）');
          return;
        }
        const setup: any = await api.post('/notes/lock/setup', { password: pwd });
        if (setup?.error) throw new Error(String(setup.error));
      }
      const res: any = await api.post(`/notes/notes/${draft.value.id}/lock`, { locked: true });
      if (res?.error) throw new Error(String(res.error));
      draft.value.locked = true;
      unlockedId.value = '';
      ElMessage.success('已设为私密笔记');
    } else {
      const res: any = await api.post(`/notes/notes/${draft.value.id}/lock`, { locked: false });
      if (res?.error) throw new Error(String(res.error));
      draft.value.locked = false;
      unlockedId.value = draft.value.id;
      ElMessage.success('已取消私密标记');
    }
    await loadNotes();
  } catch (e: any) {
    ElMessage.error(e?.message || '设置私密失败');
  }
}

async function unlockDraft(): Promise<void> {
  if (!draft.value) return;
  lockError.value = '';
  try {
    const res: any = await api.post(`/notes/notes/${draft.value.id}/unlock`, { password: lockPassword.value });
    if (res?.error) throw new Error(String(res.error));
    draft.value = res.data as NoteItem;
    unlockedId.value = draft.value.id;
    lockPassword.value = '';
  } catch (e: any) {
    lockError.value = e?.message || '解锁失败';
  }
}

// ── 导出：Markdown / PDF / 长图 ──
async function exportDraft(): Promise<void> {
  if (!draft.value) return;
  if (draft.value.locked && unlockedId.value !== draft.value.id) {
    ElMessage.warning('请先解锁私密笔记再导出');
    return;
  }
  exportBusy.value = true;
  try {
    const res: any = await api.get(`/notes/notes/${draft.value.id}/export?format=${encodeURIComponent(exportFormat.value)}`);
    if (res?.error) throw new Error(String(res.error));
    const data = res.data as { filename: string; mime: string; content?: string; base64?: string };
    let blob: Blob;
    if (data.base64) {
      const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
      blob = new Blob([bytes], { type: data.mime });
    } else {
      blob = new Blob([data.content || ''], { type: data.mime });
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = data.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    ElMessage.success(`已导出 ${data.filename}`);
  } catch (e: any) {
    ElMessage.error('导出失败：' + (e?.message || e));
  } finally {
    exportBusy.value = false;
  }
}

function onEditorPaste(ev: ClipboardEvent): void {
  const file = [...(ev.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
  if (!file) return;
  ev.preventDefault();
  void uploadAndInsertImage(file);
}

function onEditorDrop(ev: DragEvent): void {
  const file = [...(ev.dataTransfer?.files ?? [])].find((f) => f.type.startsWith('image/'));
  if (!file) return;
  ev.preventDefault();
  void uploadAndInsertImage(file);
}

function onPickImage(ev: Event): void {
  const file = (ev.target as HTMLInputElement).files?.[0];
  if (file) void uploadAndInsertImage(file);
  (ev.target as HTMLInputElement).value = '';
}
let stopSplitResize: (() => void) | null = null;
function startSplitResize(event: PointerEvent) {
  if (event.button !== 0) return;
  event.preventDefault();
  stopSplitResize?.();
  const body = mainBodyRef.value;
  if (!body) return;
  const onMove = (moveEvent: PointerEvent) => {
    const rect = body.getBoundingClientRect();
    splitRatio.value = clamp(((moveEvent.clientX - rect.left) / rect.width) * 100, 20, 80);
  };
  const onUp = () => stopSplitResize?.();
  stopSplitResize = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    stopSplitResize = null;
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, { once: true });
}

// ── 栏宽拖拽：左导航可拖，主区 minmax(0,1fr) 吃满剩余 ──
const sideWidth = ref(300);
let stopColumnResize: (() => void) | null = null;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
function startColumnResize(event: PointerEvent) {
  if (event.button !== 0) return;
  event.preventDefault();
  stopColumnResize?.();
  const startX = event.clientX;
  const startWidth = sideWidth.value;
  const onMove = (moveEvent: PointerEvent) => {
    sideWidth.value = clamp(startWidth + moveEvent.clientX - startX, 260, 560);
  };
  const onUp = () => stopColumnResize?.();
  stopColumnResize = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    stopColumnResize = null;
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp, { once: true });
}
const gridStyle = computed(() => ({ '--np-side-w': `${sideWidth.value}px` }) as Record<string, string>);

const realCategories = computed(() => categories.value.filter((c) => c.id !== '__none__'));

async function loadCategories() {
  const data = unwrap<CategoryItem[]>(await api.get('/notes/categories'));
  categories.value = data || [];
}

async function loadNotes() {
  const params = new URLSearchParams();
  if (q.value.trim()) params.set('q', q.value.trim());
  if (leftSel.value === '__plan__') params.set('kind', 'plan');
  if (leftSel.value === '__starred__') params.set('starred', '1');
  if (leftSel.value !== '__all__' && leftSel.value !== '__starred__' && leftSel.value !== '__plan__') {
    params.set('category', leftSel.value === '__none__' ? 'none' : leftSel.value);
  }
  params.set('sort', sort.value);
  const data = unwrap<NoteItem[]>(await api.get(`/notes/notes?${params.toString()}`));
  notes.value = data || [];
  if (!recoveryNoticeShown.value && recoveredRecordingNote.value) {
    recoveryNoticeShown.value = true;
    setHangupNotice('检测到上次未正常收尾的录音，已保存的转写仍在笔记中。', 8000);
  }
}

async function loadDue() {
  // Web 端无系统通知：到期提醒以列表红点呈现；桌面端轮询走 drain，两端并存互不干扰
  const data = unwrap<{ items: DueItem[] }>(await api.get('/notes/reminders/due'));
  dueItems.value = data?.items || [];
}

async function loadTodayTotals() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const response = await api.get<{ totals: MobileNoteTotals }>(
    `/notes/analytics?from=${start.getTime()}&to=${Date.now()}`,
  );
  const data = unwrap<{ totals: MobileNoteTotals }>(response);
  todayTotals.value = data?.totals || null;
}

async function ackDue() {
  const ids = dueItems.value.map((d) => d.id);
  if (!ids.length) return;
  await api.post('/notes/reminders/ack', { ids });
  dueItems.value = [];
}

async function refreshAll() {
  await Promise.all([loadCategories(), loadNotes(), loadDue(), loadTodayTotals()]);
}

async function loadRecordConfig() {
  const [templateRows, dictionaryRows] = await Promise.all([
    api.get<NoteTemplateDefinition[]>('/notes/templates'),
    api.get<NoteDictionaryDefinition[]>('/notes/dictionaries'),
  ]);
  templates.value = unwrap<NoteTemplateDefinition[]>(templateRows) || [...NOTE_BUILTIN_TEMPLATES];
  dictionaries.value = unwrap<NoteDictionaryDefinition[]>(dictionaryRows) || [...NOTE_BUILTIN_DICTIONARIES];
}

const defaultQuickCategory = computed(() => {
  return categories.value.find((category) => category.id === leftSel.value)?.name || '';
});
const defaultQuickCategoryId = computed(() => (
  leftSel.value.startsWith('__') ? '' : leftSel.value
));

const mobileDetailTemplate = computed<NoteTemplateDefinition | undefined>(() => (
  mobileDetailNote.value ? templateForNote(mobileDetailNote.value, templates.value) : undefined
));

const mobileDetailOtherFields = computed<NoteTemplateField[]>(() => {
  const template = mobileDetailTemplate.value;
  if (!template) return [];
  return template.fields.filter((field) => (
    field.key !== template.titleField && field.key !== template.contentField
  ));
});

function openQuickCreate(templateId = ''): void {
  quickCreateTemplateId.value = templateId;
  quickCreateOpen.value = true;
}

let mobileSearchTimer: number | null = null;
function setMobileQuery(value: string): void {
  q.value = value;
  if (mobileSearchTimer) window.clearTimeout(mobileSearchTimer);
  mobileSearchTimer = window.setTimeout(() => { void loadNotes(); }, 220);
}

async function setMobileCategory(categoryId: string): Promise<void> {
  leftSel.value = categoryId;
  await loadNotes();
}

function openMobileNote(note: NoteItem): void {
  mobileDetailNote.value = note;
  mobileDetailData.value = { ...note.data };
  mobileDetailTitle.value = note.title;
  mobileDetailContent.value = note.content;
  mobileDetailCategory.value = note.categoryName || '';
  mobileDetailCategoryId.value = note.categoryId || '';
  mobileDetailError.value = '';
  mobileEditing.value = false;
  mobileDetailOpen.value = true;
}

function closeMobileNote(): void {
  if (saving.value) return;
  mobileDetailOpen.value = false;
  mobileDetailNote.value = null;
  mobileEditing.value = false;
  mobileDetailError.value = '';
}

function beginMobileEdit(): void {
  if (!mobileDetailNote.value) return;
  mobileEditing.value = true;
  mobileDetailError.value = '';
}

async function saveMobileRecord(): Promise<void> {
  const note = mobileDetailNote.value;
  const template = mobileDetailTemplate.value;
  if (!note || !template || saving.value) return;
  saving.value = true;
  mobileDetailError.value = '';
  try {
    const nextData: NoteTemplateData = {
      ...mobileDetailData.value,
      [template.titleField]: mobileDetailTitle.value,
    };
    if (template.contentField) nextData[template.contentField] = mobileDetailContent.value;
    const payload = buildRecordPayload(
      template,
      nextData,
      mobileDetailCategory.value,
    );
    const templateStillExists = templates.value.some((item) => item.id === template.id);
    const response = await api.patch(`/notes/notes/${note.id}`, {
      title: mobileDetailTitle.value.trim() || payload.title,
      content: mobileDetailContent.value,
      categoryId: mobileDetailCategoryId.value || null,
      ...(mobileDetailCategoryId.value ? {} : { categoryName: mobileDetailCategory.value }),
      ...(templateStillExists ? { templateId: template.id } : {}),
      data: nextData,
      occurredAt: payload.occurredAt,
      planAt: payload.planAt,
      remindAt: payload.remindAt,
    });
    if (response && typeof response === 'object' && 'error' in response) {
      mobileDetailError.value = String((response as { error: unknown }).error);
      return;
    }
    const saved = unwrap<NoteItem>(response);
    if (saved) {
      mobileDetailNote.value = saved;
      mobileDetailTitle.value = saved.title;
      mobileDetailContent.value = saved.content;
      mobileDetailData.value = { ...saved.data };
      mobileDetailCategory.value = saved.categoryName || '';
      mobileDetailCategoryId.value = saved.categoryId || '';
    }
    mobileEditing.value = false;
    await refreshAll();
  } finally {
    saving.value = false;
  }
}

async function deleteMobileRecord(): Promise<void> {
  const note = mobileDetailNote.value;
  if (!note) return;
  if (!window.confirm(`删除「${note.title}」？将移入回收站，30 天内可恢复。`)) return;
  await api.delete(`/notes/notes/${note.id}`);
  closeMobileNote();
  await refreshAll();
}

async function afterRecordConfigChanged(): Promise<void> {
  await loadRecordConfig();
}

async function afterDirectoriesChanged(): Promise<void> {
  await Promise.all([loadCategories(), loadNotes()]);
}

async function toggleTaskFromList(note: NoteItem): Promise<void> {
  const response = await api.post(`/notes/notes/${note.id}/task-done`);
  if (response && typeof response === 'object' && 'error' in response) return;
  await refreshAll();
}

// ── 左栏 ──
async function selectLeft(id: string) {
  trashMode.value = false;
  leftSel.value = id;
  await loadNotes();
}

async function loadTrash() {
  const data = unwrap<NoteItem[]>(await api.get('/notes/notes/trash'));
  trashNotes.value = data || [];
}

async function openTrash() {
  trashMode.value = true;
  await loadTrash();
}

async function restoreTrash(n: NoteItem) {
  const r = await api.post(`/notes/notes/${n.id}/restore`);
  if (r && typeof r === 'object' && 'error' in r) { window.alert(String((r as any).error)); return; }
  await Promise.all([loadTrash(), refreshAll()]);
}

async function purgeTrash(n: NoteItem) {
  if (!window.confirm(`永久删除「${n.title}」？此操作不可恢复。`)) return;
  const r = await api.delete(`/notes/notes/${n.id}/permanent`);
  if (r && typeof r === 'object' && 'error' in r) { window.alert(String((r as any).error)); return; }
  await loadTrash();
}

const CATEGORY_COLORS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899'];
async function cycleCategoryColor(c: CategoryItem) {
  const idx = c.color ? CATEGORY_COLORS.indexOf(c.color) : -1;
  const next = idx + 1 >= CATEGORY_COLORS.length ? null : CATEGORY_COLORS[idx + 1];
  const r = await api.patch(`/notes/categories/${c.id}`, { color: next });
  if (r && typeof r === 'object' && 'error' in r) { window.alert(String((r as any).error)); return; }
  await loadCategories();
}

async function createCategory() {
  const name = newCategoryName.value.trim();
  if (!name) { creatingCategory.value = false; return; }
  const cat = unwrap<CategoryItem>(await api.post('/notes/categories', { name }));
  newCategoryName.value = '';
  creatingCategory.value = false;
  if (cat) await loadCategories();
}

async function renameCategory(c: CategoryItem) {
  const name = window.prompt('重命名分类', c.name);
  if (!name || name.trim() === c.name) return;
  const r = await api.patch(`/notes/categories/${c.id}`, { name: name.trim() });
  if (r && 'error' in (r as object)) { window.alert(String((r as any).error)); return; }
  await refreshAll();
}

async function removeCategory(c: CategoryItem) {
  if (!window.confirm(`删除分类「${c.name}」？该分类下的笔记会移到「未分类」。`)) return;
  await api.delete(`/notes/categories/${c.id}`);
  if (leftSel.value === c.id) leftSel.value = '__all__';
  await refreshAll();
}

// ── 列表 ──
async function selectNote(n: NoteItem) {
  editing.value = false;
  viewMode.value = 'view';
  draft.value = { ...n };
  hydrateMeetingReviewFromDraft();
}

async function toggleStar(n: NoteItem) {
  const r = unwrap<{ starred: boolean }>(await api.post(`/notes/notes/${n.id}/star`));
  if (r) {
    n.starred = r.starred;
    if (draft.value?.id === n.id) draft.value.starred = r.starred;
  }
}

async function createNew(kind: 'note' | 'plan') {
  const created = unwrap<NoteItem>(await api.post('/notes/notes', {
    title: kind === 'plan' ? '新计划' : '新笔记',
    kind,
    source: 'manual',
  }));
  if (!created) return;
  await loadNotes();
  await selectNote(created);
  // 新建直接进双栏记录形态（写 + 实时预览）
  editing.value = true;
  viewMode.value = 'split';
}

/**
 * 从日历「在此日新建任务」深链进来（?plan=YYYY-MM-DD）：切到「计划」视图，
 * 直接建一条该日的计划（默认 09:00）并进入编辑。复用 createNew 的落库 + 选中链路，
 * 不另写一套表单，避免与计划字段（planAt/remindAt）漂移。
 */
async function createPlanOnDate(dateStr: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
  const [y, m, d] = dateStr.split('-').map(Number);
  const at = new Date(y, m - 1, d, 9, 0, 0).getTime();
  const created = unwrap<NoteItem>(await api.post('/notes/notes', {
    title: '新计划',
    kind: 'plan',
    source: 'manual',
    planAt: at,
  }));
  if (!created) return;
  await loadNotes();
  await selectNote(created);
  editing.value = true;
  viewMode.value = 'split';
}

// ── 主区形态三态切换 ──
/** 有未落库改动才真写库（切查看态自动保存时避免无谓 PATCH） */
function hasDraftChanges(): boolean {
  if (!draft.value) return false;
  const origin = notes.value.find((n) => n.id === draft.value!.id);
  if (!origin) return true;
  return origin.title !== draft.value.title
    || origin.content !== draft.value.content
    || (origin.categoryName || '') !== (draft.value.categoryName || '')
    || (origin.planAt ?? null) !== (draft.value.planAt ?? null)
    || (origin.remindAt ?? null) !== (draft.value.remindAt ?? null);
}

async function setViewMode(mode: 'edit' | 'split' | 'view') {
  if (!draft.value || mode === viewMode.value) return;
  if (mode === 'view') {
    // 切查看：未落库改动自动保存（记录不打断，也不丢字）
    if (editing.value && hasDraftChanges()) await saveDraft();
    editing.value = false;
  } else {
    editing.value = true;
  }
  viewMode.value = mode;
}

/** 取消编辑：丢弃未保存改动，回到该笔记已落库内容 */
function cancelEdit() {
  if (!draft.value) return;
  const origin = notes.value.find((n) => n.id === draft.value!.id);
  if (origin) draft.value = { ...origin };
  editing.value = false;
  viewMode.value = 'view';
}

function rowClass(n: NoteItem): string {
  const cls: string[] = [];
  if (n.pinned) cls.push('is-pinned');
  if (draft.value?.id === n.id) cls.push('is-active');
  if (dueItems.value.some((d) => d.id === n.id)) cls.push('is-due');
  if (planChipState(n.planAt) === 'overdue') cls.push('row-overdue');
  return cls.join(' ');
}

// ── 主区 ──
const planInput = computed({
  get: () => toLocalInputValue(draft.value?.planAt ?? null),
  set: (v: string) => { if (draft.value) draft.value.planAt = fromLocalInputValue(v); },
});
const remindOn = computed({
  get: () => draft.value?.remindAt != null,
  set: (v: boolean) => { if (draft.value) draft.value.remindAt = v ? (draft.value.planAt ?? Date.now()) : null; },
});
const categoryInput = computed({
  get: () => draft.value?.categoryName || '',
  set: (v: string) => { if (draft.value) draft.value.categoryName = v || null; },
});

async function saveDraft() {
  if (!draft.value) return;
  saving.value = true;
  try {
    const saved = unwrap<NoteItem>(await api.patch(`/notes/notes/${draft.value.id}`, {
      title: draft.value.title,
      content: draft.value.content,
      categoryName: draft.value.categoryName || '',
      planAt: draft.value.planAt,
      remindAt: draft.value.remindAt,
    }));
    if (saved) {
      const idx = notes.value.findIndex((n) => n.id === saved.id);
      if (idx >= 0) notes.value[idx] = saved;
      draft.value = { ...saved };
    }
    await loadCategories();
    editing.value = false;
    viewMode.value = 'view';
  } finally {
    saving.value = false;
  }
}

async function togglePinDraft() {
  if (!draft.value) return;
  const r = unwrap<{ pinned: boolean }>(await api.post(`/notes/notes/${draft.value.id}/pin`));
  if (r) {
    draft.value.pinned = r.pinned;
    const row = notes.value.find((n) => n.id === draft.value!.id);
    if (row) row.pinned = r.pinned;
  }
}

async function removeDraft() {
  if (!draft.value) return;
  if (!window.confirm(`删除「${draft.value.title}」？将移入回收站，30 天内可恢复。`)) return;
  await api.delete(`/notes/notes/${draft.value.id}`);
  draft.value = null;
  editing.value = false;
  await refreshAll();
}

// 桌面端：提醒通知点击 → notes:open → 跳到本页并定位该条
let offOpen: (() => void) | null = null;

async function focusNoteById(id: string) {
  if (!id) return;
  const hit = notes.value.find((n) => n.id === id);
  if (hit) await selectNote(hit);
}

// ★ 已在本页时 App.vue 再次 push 同路径，组件不重挂 —— query 变化必须 watch 才能定位
watch(() => String((route.query as Record<string, unknown>).noteId || ''), (id) => {
  if (!id) return;
  void focusNoteById(id);
  void router.replace({ path: '/notes' });
});

// 日历「在此日新建任务」深链：?plan=YYYY-MM-DD → 计划视图 + 建该日计划
async function handlePlanQuery(): Promise<boolean> {
  const plan = String((route.query as Record<string, unknown>).plan || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(plan)) return false;
  leftSel.value = '__plan__';
  await loadNotes();
  await createPlanOnDate(plan);
  void router.replace({ path: '/notes' });
  return true;
}
watch(() => String((route.query as Record<string, unknown>).plan || ''), (v) => {
  if (v) void handlePlanQuery();
});

// 日历「管理待办/行程」深链：?view=plan → 直接落在「计划」视图
function applyViewQuery(): boolean {
  if (String((route.query as Record<string, unknown>).view || '') !== 'plan') return false;
  leftSel.value = '__plan__';
  void loadNotes();
  void router.replace({ path: '/notes' });
  return true;
}
watch(() => String((route.query as Record<string, unknown>).view || ''), (v) => {
  if (v === 'plan') applyViewQuery();
});

onMounted(async () => {
  window.addEventListener('keydown', onGlobalKeydown);
  await Promise.all([refreshAll(), loadRecordConfig()]);
  loading.value = false;
  const noteId = String((route.query as Record<string, unknown>).noteId || '');
  if (noteId) {
    await focusNoteById(noteId);
    void router.replace({ path: '/notes' });
  }
  // 日历深链「在此日新建任务」：?plan=YYYY-MM-DD
  await handlePlanQuery();
  // 日历深链「管理待办/行程」：?view=plan
  applyViewQuery();
  // 桌面端 electronAPI.notes.onOpenRequest（Web 端不存在，静默跳过）
  const bridge = (window as unknown as { electronAPI?: { notes?: { onOpenRequest?: (cb: (p: { noteId?: string }) => void) => () => void } } }).electronAPI?.notes;
  if (bridge?.onOpenRequest) {
    offOpen = bridge.onOpenRequest(async (p) => {
      await focusNoteById(String(p?.noteId || ''));
    });
  }
});
onBeforeUnmount(() => {
  if (mobileSearchTimer) window.clearTimeout(mobileSearchTimer);
  window.removeEventListener('keydown', onGlobalKeydown);
  cleanupNoteRecording();
  document.documentElement.classList.remove('yz-notes-immersive');
  offOpen?.();
  stopColumnResize?.();
  stopSplitResize?.();
});

// 未登录（guest 路由防御）：页面仍渲染骨架，接口由 authMiddleware 拦
const isGuest = computed(() => !auth.isLoggedIn);
</script>

<template>
  <NotesMobileHome
    v-if="isMobileShell"
    :notes="notes"
    :categories="categories"
    :templates="templates"
    :dictionaries="dictionaries"
    :loading="loading"
    :query="q"
    :filter="mobileFilter"
    :category-id="leftSel"
    :today-totals="todayTotals"
    @update:query="setMobileQuery"
    @update:filter="mobileFilter = $event"
    @update:category-id="setMobileCategory"
    @create="openQuickCreate"
    @open="openMobileNote"
    @manage="templateStudioOpen = true"
    @manage-directories="directorySheetOpen = true"
    @analytics="analyticsOpen = true"
    @archaeology="archaeologyOpen = true"
    @toggle-task="toggleTaskFromList"
    @record="startNoteRecording"
  />

  <div v-else class="notes-page" :class="{ 'is-immersive': immersive }" :style="gridStyle">
    <!-- 左：窄导航（搜索 / 视图 / 分类 / 列表一体） -->
    <aside class="np-side np-card">
      <header class="np-side-head">
        <span class="np-brand-mark" aria-hidden="true"><NotebookPen :size="18" /></span>
        <div class="np-brand-copy">
          <h1>笔记</h1>
          <p>{{ loading ? '正在同步' : `${notes.length} 条记录` }}</p>
        </div>
        <button class="np-primary np-new-note" type="button" @click="createNew('note')">
          <Plus :size="15" /><span>记录</span>
        </button>
      </header>

      <div class="np-search-box">
        <Search :size="15" aria-hidden="true" />
        <input
          v-model="q"
          class="np-search"
          aria-label="搜索标题与内容"
          placeholder="搜索标题与内容"
          @keyup.enter="loadNotes"
          @input="loadNotes"
        />
        <button v-if="q" type="button" aria-label="清空搜索" @click="q = ''; loadNotes()">
          <X :size="13" />
        </button>
      </div>

      <nav class="np-quick-nav" aria-label="笔记视图">
        <button type="button" :class="{ active: leftSel === '__all__' }" @click="selectLeft('__all__')">
          <FileText :size="15" /><span>全部</span>
        </button>
        <button type="button" :class="{ active: leftSel === '__starred__' }" @click="selectLeft('__starred__')">
          <Star :size="15" /><span>收藏</span>
        </button>
        <button v-if="SHOW_PLAN_VIEW" type="button" :class="{ active: leftSel === '__plan__' }" @click="selectLeft('__plan__')">
          <CalendarDays :size="15" /><span>计划</span>
        </button>
      </nav>

      <div class="np-side-actions" aria-label="笔记工具">
        <button class="np-side-tool" type="button" title="模板" @click="templateStudioOpen = true">
          <LayoutTemplate :size="14" /><span>模板</span>
        </button>
        <button class="np-side-tool" type="button" title="目录" @click="directorySheetOpen = true">
          <FolderTree :size="14" /><span>目录</span>
        </button>
        <button class="np-side-tool" type="button" title="统计" @click="analyticsOpen = true">
          <BarChart3 :size="14" /><span>统计</span>
        </button>
        <button class="np-side-tool" type="button" title="录音笔记" :disabled="recordingState !== 'idle'" @click="startNoteRecording">
          <Mic :size="14" /><span>录音</span>
        </button>
        <button class="np-side-tool" type="button" title="扫描/照片入笔记" :disabled="scanBusy" data-notes-scan @click="scanInputRef?.click()">
          <ImagePlus :size="14" /><span>{{ scanBusy ? '识别中…' : '扫描' }}</span>
        </button>
        <input ref="scanInputRef" type="file" accept="image/png,image/jpeg,image/webp" capture="environment" class="np-img-input" data-notes-scan-input @change="onPickScan" />
        <button class="np-side-tool" type="button" title="回收站" :class="{ active: trashMode }" @click="openTrash">
          <Trash2 :size="14" /><span>回收站</span>
        </button>
        <button class="np-side-tool" type="button" title="决策考古：跨会议检索决议 / 行动项 / 未决问题" @click="archaeologyOpen = true">
          <History :size="14" /><span>考古</span>
        </button>
        <select v-model="sort" class="np-sort" aria-label="笔记排序" @change="loadNotes">
          <option value="updated">最近更新</option>
          <option value="created">创建时间</option>
          <option value="plan">计划时间</option>
        </select>
      </div>

      <section class="np-nav-section" aria-labelledby="np-category-label">
        <header>
          <span id="np-category-label">分类</span>
          <button type="button" aria-label="新建分类" title="新建分类" @click="creatingCategory = true">
            <Plus :size="13" />
          </button>
        </header>
        <div class="np-category-list">
          <div
            class="np-cat-item"
            :class="{ active: leftSel === '__none__' }"
            role="button"
            tabindex="0"
            @click="selectLeft('__none__')"
            @keydown.enter="selectLeft('__none__')"
            @keydown.space.prevent="selectLeft('__none__')"
          >
            <span class="np-cat-name">未分类</span>
          </div>
          <div
            v-for="c in realCategories"
            :key="c.id"
            class="np-cat-item"
            :class="{ active: leftSel === c.id }"
            :style="{ paddingLeft: `${10 + c.depth * 14}px` }"
            role="button"
            tabindex="0"
            @click="selectLeft(c.id)"
            @keydown.enter="selectLeft(c.id)"
            @keydown.space.prevent="selectLeft(c.id)"
          >
            <button
              class="np-cat-color"
              type="button"
              title="颜色标签"
              :style="{ background: c.color || 'transparent' }"
              @click.stop="cycleCategoryColor(c)"
            ></button>
            <span class="np-cat-name">{{ c.name }}</span>
            <span class="np-count">{{ c.count }}</span>
            <span class="np-cat-ops" @click.stop>
              <button class="np-ghost-btn" title="重命名" aria-label="重命名分类" @click="renameCategory(c)"><Pencil :size="11" /></button>
              <button class="np-ghost-btn" title="删除" aria-label="删除分类" @click="removeCategory(c)"><Trash2 :size="11" /></button>
            </span>
          </div>
          <div v-if="creatingCategory" class="np-cat-create">
            <input v-model="newCategoryName" placeholder="分类名" @keyup.enter="createCategory" @blur="createCategory" />
          </div>
        </div>
      </section>

      <div class="np-side-top">
        <div class="np-list-heading">
          <span>{{ trashMode ? '回收站' : '笔记列表' }}</span>
          <small>{{ trashMode ? trashNotes.length : notes.length }} 条</small>
          <button v-if="trashMode" class="np-mini" type="button" @click="trashMode = false">返回笔记</button>
        </div>
      </div>
      <div v-if="dueItems.length" class="np-due-bar">
        <span class="np-due-dot"></span>{{ dueItems.length }} 条到期提醒
        <button class="np-mini" @click="ackDue">知道了</button>
      </div>
      <div v-if="recoveredRecordingNote" class="np-due-bar np-recovery-bar">
        <span class="np-due-dot"></span>上次录音未正常收尾
        <button class="np-mini" @click="openRecoveredRecording">打开</button>
        <button class="np-mini" @click="dismissRecoveredRecording">忽略</button>
      </div>
      <div class="np-list">
        <template v-if="trashMode">
          <div v-if="!trashNotes.length" class="np-empty">回收站为空</div>
          <div v-for="n in trashNotes" :key="n.id" class="np-row is-trash">
            <div class="np-row-main">
              <div class="np-row-title">
                <span class="np-row-title-text">{{ n.title }}</span>
              </div>
              <div class="np-row-sub">
                <span class="np-row-summary">{{ n.content.slice(0, 50) || '（无正文）' }}</span>
              </div>
              <div class="np-row-chips">
                <button class="np-mini" type="button" @click="restoreTrash(n)">恢复</button>
                <button class="np-mini np-danger" type="button" @click="purgeTrash(n)">永久删除</button>
                <span class="np-row-time">{{ n.deletedAt ? noteTimeLabel(n.deletedAt) : '' }}</span>
              </div>
            </div>
          </div>
        </template>
        <template v-else>
        <div v-if="loading" class="np-empty">加载中…</div>
        <div v-else-if="!notes.length" class="np-empty">暂无笔记</div>
        <div
          v-for="n in notes"
          :key="n.id"
          class="np-row"
          :class="rowClass(n)"
          role="button"
          tabindex="0"
          @click="selectNote(n)"
          @keydown.enter="selectNote(n)"
          @keydown.space.prevent="selectNote(n)"
        >
          <div class="np-row-main">
            <div class="np-row-title">
              <button class="np-star" :class="{ on: n.starred }" title="收藏" aria-label="切换收藏" @click.stop="toggleStar(n)">
                <Star :size="14" :fill="n.starred ? 'currentColor' : 'none'" />
              </button>
              <span class="np-row-title-text">{{ n.title }}</span>
            </div>
            <div class="np-row-sub">
              <span class="np-row-summary">{{ n.content.slice(0, 50) || '（无正文）' }}</span>
            </div>
            <div class="np-row-chips">
              <span v-if="n.kind === 'plan'" class="np-chip np-chip-plan">计划</span>
              <span v-if="n.categoryName" class="np-chip">{{ n.categoryName }}</span>
              <span v-if="n.planAt" class="np-chip np-chip-time" :class="'np-chip-' + planChipState(n.planAt)">{{ planChipLabel(n.planAt) }}</span>
              <span class="np-row-time">{{ noteTimeLabel(n.updatedAt) }}</span>
            </div>
          </div>
        </div>
        </template>
      </div>
    </aside>

    <div class="np-col-resizer" aria-label="拖动调整导航栏宽度" @pointerdown="startColumnResize($event)"></div>

    <!-- 右：当前笔记 · 记录与查看主区（满高；沉浸态整屏只留当前笔记） -->
    <section class="np-main np-card" :class="{ immersive }" aria-label="当前笔记工作区">
      <header class="np-main-head">
        <div class="np-workspace-title">
          <span class="np-workspace-icon" aria-hidden="true"><FileText :size="16" /></span>
          <div>
            <span>{{ draft?.kind === 'plan' ? '计划' : '笔记工作区' }}</span>
            <strong>{{ draft?.categoryName || '未分类' }}</strong>
          </div>
          <span v-if="draft" class="np-save-state" :class="{ editing }">{{ editing ? '编辑中' : '已保存' }}</span>
        </div>
        <div v-if="draft" class="np-detail-ops">
          <div class="np-mode-switch" role="group" aria-label="笔记显示模式">
            <button class="np-mode-btn" :class="{ on: viewMode === 'edit' }" @click="setViewMode('edit')">
              <Pencil :size="13" /><span>编辑</span>
            </button>
            <button class="np-mode-btn" :class="{ on: viewMode === 'split' }" @click="setViewMode('split')">
              <Columns2 :size="13" /><span>双栏</span>
            </button>
            <button class="np-mode-btn" :class="{ on: viewMode === 'view' }" @click="setViewMode('view')">
              <Eye :size="13" /><span>查看</span>
            </button>
          </div>
          <template v-if="viewMode !== 'view'">
            <button class="np-primary np-save-button" :disabled="saving" @click="saveDraft">
              <Check :size="14" />{{ saving ? '保存中…' : '保存' }}
            </button>
            <button class="np-mini" @click="cancelEdit"><X :size="14" />取消</button>
          </template>
          <template v-else>
            <button class="np-mini" :class="{ on: draft.pinned }" @click="togglePinDraft">
              <Pin :size="14" />{{ draft.pinned ? '已置顶' : '置顶' }}
            </button>
            <button class="np-mini np-danger" @click="removeDraft"><Trash2 :size="14" />删除</button>
          </template>
          <button class="np-mini np-record-btn" type="button" :disabled="recordingState !== 'idle'" @click="startNoteRecording">
            <Mic :size="14" />录音
          </button>
          <button
            v-if="draft && meetingReview"
            class="np-mini np-record-btn"
            type="button"
            @click="meetingReviewOpen = true"
          >
            <Check :size="14" />会议收口
            <span v-if="meetingReview.actions.length"> · {{ meetingReview.actions.length }} 项</span>
          </button>
          <button class="np-mini" :class="{ on: draft.locked }" type="button" data-notes-lock @click="toggleDraftLock">
            {{ draft.locked ? '取消私密' : '设为私密' }}
          </button>
          <select v-model="exportFormat" class="np-mini" aria-label="导出格式" data-notes-export-format>
            <option value="md">Markdown</option>
            <option value="pdf">PDF</option>
            <option value="longimage">长图</option>
          </select>
          <button class="np-mini" type="button" :disabled="exportBusy" data-notes-export @click="exportDraft">
            {{ exportBusy ? '导出中…' : '导出' }}
          </button>
          <button class="np-mini np-focus-btn" @click="toggleImmersive">
            <Minimize2 v-if="immersive" :size="14" />
            <Maximize2 v-else :size="14" />
            {{ immersive ? '退出沉浸' : '沉浸' }}
          </button>
        </div>
      </header>

      <template v-if="draft && draft.locked && unlockedId !== draft.id">
        <div class="np-lock-gate" data-notes-lock-gate>
          <h2>🔒 私密笔记</h2>
          <p>输入本地应用锁口令后查看正文（仅解锁展示，不上云）。</p>
          <input
            v-model="lockPassword"
            type="password"
            class="np-cat-input"
            placeholder="应用锁口令"
            data-notes-lock-password
            @keyup.enter="unlockDraft"
          />
          <button type="button" class="np-primary" data-notes-unlock @click="unlockDraft">解锁查看</button>
          <p v-if="lockError" class="np-lock-error">{{ lockError }}</p>
          <p v-if="!draft.locked" class="np-lock-hint">如需首次设置口令，可先输入口令后点「设为私密」。</p>
        </div>
      </template>
      <template v-else-if="draft">
        <div class="np-doc-stage">
          <article class="np-doc-paper" :class="`view-mode-${viewMode}`">
            <header class="np-doc-titlebar">
              <div class="np-title-row">
                <input
                  v-if="viewMode !== 'view'"
                  v-model="draft.title"
                  class="np-title-input"
                  aria-label="笔记标题"
                  placeholder="无标题笔记"
                />
                <h1 v-else class="np-title-view">{{ draft.title || '无标题笔记' }}</h1>
              </div>
              <div class="np-doc-byline">
                <span><Clock3 :size="12" />更新于 {{ noteTimeLabel(draft.updatedAt) }}</span>
                <span>{{ draft.content.length }} 字</span>
              </div>
            </header>

            <div class="np-main-meta">
              <span class="np-meta-label">分类</span>
              <input
                v-model="categoryInput"
                class="np-cat-input"
                list="np-category-options"
                aria-label="笔记分类"
                placeholder="未分类（输入即建）"
                :disabled="!editing"
              />
              <datalist id="np-category-options">
                <option v-for="c in realCategories" :key="c.id" :value="c.name"></option>
              </datalist>
              <template v-if="draft.kind === 'plan'">
                <span class="np-meta-label">计划时间</span>
                <input v-model="planInput" type="datetime-local" class="np-cat-input" aria-label="计划时间" :disabled="!editing" />
                <label class="np-remind"><input v-model="remindOn" type="checkbox" :disabled="!editing" /> 到点提醒</label>
              </template>
              <span v-if="draft.source && draft.source !== 'manual'" class="np-chip np-chip-src">
                来自 {{ draft.source.startsWith('learning') ? '学习' : draft.source === 'chat' ? '对话' : draft.source }}
              </span>
              <button v-if="editing" class="np-mini np-image-btn" :disabled="uploadingImg" @click="fileInputRef?.click()">
                <ImagePlus :size="14" />{{ uploadingImg ? '上传中…' : '插入图片' }}
              </button>
              <input ref="fileInputRef" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" class="np-img-input" @change="onPickImage" />
            </div>

            <div
              ref="mainBodyRef"
              class="np-main-body"
              :class="'mode-' + viewMode"
              :style="viewMode === 'split' ? { gridTemplateColumns: `minmax(0, ${splitRatio}fr) 8px minmax(0, ${100 - splitRatio}fr)` } : undefined"
            >
              <div v-if="viewMode !== 'view'" class="np-editor-pane">
                <div v-if="viewMode === 'split'" class="np-pane-head">
                  <span>Markdown</span>
                  <small>支持粘贴图片</small>
                </div>
                <textarea
                  ref="editorRef"
                  v-model="draft.content"
                  class="np-editor"
                  :placeholder="viewMode === 'split' ? '在这里写下想法，右侧会实时预览…' : '开始写笔记…'"
                  @paste="onEditorPaste"
                  @drop="onEditorDrop"
                  @dragover.prevent
                ></textarea>
              </div>
              <div v-if="viewMode === 'split'" class="np-split-resizer" role="separator" aria-label="拖动调整编辑和预览宽度" @pointerdown="startSplitResize($event)"></div>
              <div v-if="viewMode !== 'edit'" class="np-preview-pane">
                <div v-if="viewMode === 'split'" class="np-pane-head">
                  <span>预览</span>
                  <small>实时渲染</small>
                </div>
                <MarkdownPreview :content="draft.content" class="np-editor-preview" />
              </div>
            </div>
          </article>
        </div>
      </template>
      <div v-else class="np-empty-main">
        <span class="np-empty-icon" aria-hidden="true"><NotebookPen :size="25" /></span>
        <h2>打开一条笔记</h2>
        <p>或者从空白笔记开始记录。</p>
        <div class="np-empty-actions">
          <button class="np-primary" @click="createNew('note')"><Plus :size="15" />记笔记</button>
          <button class="np-mini" :disabled="recordingState !== 'idle'" @click="startNoteRecording"><Mic :size="15" />录音速记</button>
          <button v-if="SHOW_PLAN_VIEW" class="np-mini" @click="createNew('plan')"><CalendarDays :size="15" />建计划</button>
        </div>
      </div>
    </section>
  </div>

  <Transition name="nr">
    <section
      v-if="recordingState !== 'idle'"
      class="note-recorder"
      role="status"
      aria-live="polite"
      aria-label="笔记录音"
    >
      <span class="nr-signal" :class="{ live: recordingState === 'recording' }">
        <Mic v-if="recordingState !== 'saving'" :size="18" />
        <LoaderCircle v-else :size="18" class="nr-spin" />
      </span>
      <div class="nr-copy">
        <strong>
          {{ recordingState === 'requesting' ? '正在打开麦克风'
            : recordingState === 'recording' ? '录音中'
              : recordingState === 'transcribing' ? '正在转写最后片段'
                : recordingState === 'saving' ? '正在保存录音'
                  : recordingState === 'error' ? '录音未完成'
                    : '试听录音' }}
        </strong>
        <small>{{ recordingError || (recordingState === 'review' ? '确认后保存到当前笔记'
          : recordingState === 'transcribing' ? `${pendingSegmentCount} 个片段排队转写`
            : `${formatRecTime(recordingMs)} · 边录边写` ) }}</small>
      </div>
      <p v-if="liveTranscript" class="nr-live">{{ liveTranscript }}</p>
      <audio v-if="recordingState === 'review'" class="nr-preview" :src="recordingPreviewUrl" controls preload="metadata"></audio>
      <div class="nr-actions">
        <template v-if="recordingState === 'recording'">
          <button type="button" class="nr-stop" @click="stopNoteRecording"><Square :size="13" />停止</button>
        </template>
        <template v-else-if="recordingState === 'review'">
          <label class="nr-hangup" title="保存录音后自动做什么">
            挂断后
            <select :value="hangupAction" @change="setHangupAction(($event.target as HTMLSelectElement).value as HangupAction)">
              <option value="summary">出纪要 + 行动项</option>
              <option value="off">不做</option>
            </select>
          </label>
          <button type="button" class="nr-ghost" @click="startNoteRecording"><RotateCcw :size="14" />重录</button>
          <button v-if="needsTranscriptionSetup" type="button" class="nr-ghost" :disabled="transcriptionSetupRunning" @click="setupTranscriptionEngine">
            <LoaderCircle v-if="transcriptionSetupRunning" :size="14" class="nr-spin" />
            <Mic v-else :size="14" />
            {{ transcriptionSetupRunning ? '正在准备' : '准备转写引擎' }}
          </button>
          <button type="button" class="nr-save" @click="saveRecordingToNote"><Check :size="14" />保存到笔记</button>
        </template>
        <template v-else-if="recordingState === 'error'">
          <button v-if="needsTranscriptionSetup" type="button" class="nr-ghost" :disabled="transcriptionSetupRunning" @click="setupTranscriptionEngine">
            <LoaderCircle v-if="transcriptionSetupRunning" :size="14" class="nr-spin" />
            <Mic v-else :size="14" />
            {{ transcriptionSetupRunning ? '正在准备' : '准备转写引擎' }}
          </button>
          <button type="button" class="nr-ghost" @click="startNoteRecording"><RotateCcw :size="14" />重试</button>
        </template>
        <button
          v-if="recordingState !== 'saving' && recordingState !== 'transcribing'"
          type="button"
          class="nr-close"
          aria-label="关闭录音"
          @click="cancelNoteRecording"
        >
          <X :size="16" />
        </button>
      </div>
    </section>
  </Transition>

  <div v-if="hangupNotice" class="nr-hangup-notice" role="status" aria-live="polite">{{ hangupNotice }}</div>

  <el-dialog v-model="meetingReviewOpen" title="会议收口 · 确认后才进入任务" width="760px" append-to-body>
    <div v-if="meetingExtracting" class="meeting-review-loading">
      <LoaderCircle :size="18" class="nr-spin" />正在从转写中提取决议与行动项…
    </div>
    <div v-else-if="meetingReviewError && !meetingReview" class="meeting-review-error">
      {{ meetingReviewError }}
    </div>
    <template v-else-if="meetingReview">
      <div class="meeting-review-head">
        <div>
          <strong>{{ meetingReview.title }}</strong>
          <span>决议 {{ meetingReview.decisions.length }} 条 · 行动项 {{ meetingReview.actions.length }} 个 · 未决 {{ meetingReview.openQuestions.length }} 个</span>
        </div>
        <span class="meeting-review-guard">行动项不会自动执行</span>
      </div>

      <section v-if="meetingReview.decisions.length" class="meeting-review-section">
        <h3>已形成的决议</h3>
        <div v-for="item in meetingReview.decisions" :key="item.id" class="meeting-review-row">
          <div>
            <strong>{{ item.text }}</strong>
            <blockquote v-if="item.evidence">{{ item.evidence }}</blockquote>
          </div>
        </div>
      </section>

      <section class="meeting-review-section">
        <h3>需要确认的行动项</h3>
        <div v-if="!meetingReview.actions.length" class="meeting-review-empty">没有发现明确的行动项。</div>
        <label
          v-for="action in meetingReview.actions"
          :key="action.id"
          class="meeting-review-action"
          :class="{ done: !!action.taskConversationId, picked: action.selected && !action.taskConversationId }"
        >
          <input v-model="action.selected" type="checkbox" :disabled="!!action.taskConversationId" />
          <div>
            <strong>{{ action.text }}</strong>
            <div class="meeting-review-meta">
              <span v-if="action.owner">负责人：{{ action.owner }}</span>
              <span v-if="action.due">时间：{{ action.due }}</span>
              <span v-if="!action.owner && !action.due">原话未明确负责人和时间</span>
              <span v-if="action.taskConversationId" class="meeting-review-created">已创建办公任务</span>
            </div>
            <blockquote v-if="action.evidence">{{ action.evidence }}</blockquote>
          </div>
        </label>
      </section>

      <section v-if="meetingReview.openQuestions.length" class="meeting-review-section">
        <h3>尚未决定</h3>
        <div v-for="item in meetingReview.openQuestions" :key="item.id" class="meeting-review-row">
          <div>
            <strong>{{ item.text }}</strong>
            <blockquote v-if="item.evidence">{{ item.evidence }}</blockquote>
          </div>
        </div>
      </section>

      <div v-if="meetingReviewError" class="meeting-review-error">{{ meetingReviewError }}</div>
      <div v-if="meetingTaskResults.length" class="meeting-review-result">
        已创建 {{ meetingTaskResults.length }} 个办公模式任务，可在任务列表继续处理。
      </div>
    </template>
    <template #footer>
      <el-button @click="meetingReviewOpen = false">关闭</el-button>
      <el-button
        type="primary"
        :loading="meetingCommitting"
        :disabled="selectedMeetingActionCount === 0 || meetingExtracting"
        @click="commitSelectedMeetingActions"
      >
        转为任务（{{ selectedMeetingActionCount }}）
      </el-button>
    </template>
  </el-dialog>

  <Transition name="nmd">
    <div v-if="isMobileShell && mobileDetailOpen && mobileDetailNote" class="nmd-mask" @click.self="closeMobileNote">
      <section class="nmd-sheet" role="dialog" aria-modal="true" aria-labelledby="nmd-title">
        <header class="nmd-head">
          <button type="button" aria-label="返回记录列表" @click="closeMobileNote"><ArrowLeft :size="19" /></button>
          <div>
            <small>{{ mobileDetailTemplate?.name || '记录详情' }}</small>
            <strong id="nmd-title">{{ mobileDetailNote.categoryName || '未分类' }}</strong>
          </div>
          <button v-if="!mobileEditing" type="button" aria-label="编辑记录" @click="beginMobileEdit"><Pencil :size="18" /></button>
          <button v-else type="button" aria-label="取消编辑" @click="mobileEditing = false; mobileDetailData = { ...mobileDetailNote.data }; mobileDetailTitle = mobileDetailNote.title; mobileDetailContent = mobileDetailNote.content; mobileDetailCategory = mobileDetailNote.categoryName || ''; mobileDetailCategoryId = mobileDetailNote.categoryId || ''">
            <X :size="18" />
          </button>
        </header>

        <template v-if="!mobileEditing">
          <div class="nmd-read">
            <h2>{{ mobileDetailTitle }}</h2>
            <div class="nmd-meta">
              <span>{{ noteTimeLabel(mobileDetailNote.occurredAt || mobileDetailNote.createdAt) }}</span>
              <span v-if="mobileDetailNote.starred">已收藏</span>
              <span v-if="mobileDetailNote.planAt">计划 {{ planChipLabel(mobileDetailNote.planAt) }}</span>
            </div>

            <dl v-if="mobileDetailOtherFields.length" class="nmd-values">
              <div v-for="field in mobileDetailOtherFields" :key="field.key">
                <dt>{{ field.label }}</dt>
                <dd>{{ fieldDisplayValue(field, mobileDetailData[field.key], dictionaries) || '未填写' }}</dd>
              </div>
            </dl>

            <MarkdownPreview
              v-if="mobileDetailContent"
              :content="mobileDetailContent"
              class="nmd-markdown"
            />
            <p v-else class="nmd-empty-content">这条记录没有正文。</p>
          </div>
          <footer class="nmd-actions">
            <button type="button" class="danger" @click="deleteMobileRecord"><Trash2 :size="16" />删除</button>
            <button type="button" class="primary" @click="beginMobileEdit"><Pencil :size="16" />编辑记录</button>
          </footer>
        </template>

        <template v-else>
          <div class="nmd-edit">
            <label class="nmd-field title">
              <span>{{ mobileDetailTemplate?.fields.find((field) => field.key === mobileDetailTemplate?.titleField)?.label || '标题' }}</span>
              <input v-model="mobileDetailTitle" type="text" placeholder="标题" />
            </label>

            <label v-if="mobileDetailTemplate?.contentField" class="nmd-field">
              <span>{{ mobileDetailTemplate.fields.find((field) => field.key === mobileDetailTemplate?.contentField)?.label || '正文' }}</span>
              <textarea v-model="mobileDetailContent" rows="7" placeholder="正文"></textarea>
            </label>

            <NoteTemplateForm
              v-if="mobileDetailTemplate"
              :template="mobileDetailTemplate"
              :model-value="mobileDetailData"
              :dictionaries="dictionaries"
              @update:model-value="mobileDetailData = $event"
            />

            <label class="nmd-field">
              <span>归档到</span>
              <select v-model="mobileDetailCategoryId">
                <option value="">未分类</option>
                <option v-for="category in realCategories" :key="category.id" :value="category.id">
                  {{ category.path.join(' / ') }}
                </option>
              </select>
            </label>
            <p v-if="mobileDetailError" class="nmd-error" role="alert">{{ mobileDetailError }}</p>
          </div>
          <footer class="nmd-actions">
            <button type="button" @click="mobileEditing = false">取消</button>
            <button type="button" class="primary" :disabled="saving" @click="saveMobileRecord">
              <Save :size="16" />{{ saving ? '保存中…' : '保存修改' }}
            </button>
          </footer>
        </template>
      </section>
    </div>
  </Transition>

  <NoteQuickCreate
    :visible="quickCreateOpen"
    :templates="templates"
    :dictionaries="dictionaries"
    :categories="realCategories"
    :default-category-name="defaultQuickCategory"
    :default-category-id="defaultQuickCategoryId"
    :initial-template-id="quickCreateTemplateId"
    @close="quickCreateOpen = false"
    @saved="refreshAll"
  />

  <NoteTemplateStudio
    :visible="templateStudioOpen"
    :templates="templates"
    :dictionaries="dictionaries"
    @close="templateStudioOpen = false"
    @changed="afterRecordConfigChanged"
  />

  <NoteDirectorySheet
    :visible="directorySheetOpen"
    :directories="categories"
    :selected-id="leftSel"
    @close="directorySheetOpen = false"
    @select="selectLeft"
    @changed="afterDirectoriesChanged"
  />

  <NoteAnalyticsSheet
    :visible="analyticsOpen"
    :dictionaries="dictionaries"
    @close="analyticsOpen = false"
  />
  <MeetingArchaeologyDialog v-model="archaeologyOpen" />
</template>

<style scoped>
/* 笔记插图入口（隐藏原生 file input，按钮触发） */
.np-img-input { display: none; }

.notes-page {
  --np-accent: var(--el-color-primary, #2f7a5c);
  --np-paper: color-mix(in srgb, var(--skin-surface-raised, var(--color-surface, #fff)) 90%, transparent);
  --np-panel: color-mix(in srgb, var(--skin-surface-raised, var(--color-surface, #fff)) 86%, transparent);
  --np-panel-strong: color-mix(in srgb, var(--skin-surface-raised, var(--color-surface, #fff)) 92%, transparent);
  --np-canvas: color-mix(in srgb, var(--skin-surface-sunken, var(--color-bg, #eef1ef)) 58%, transparent);
  --np-ink: var(--color-text, #17211e);
  --np-muted: var(--color-text-secondary, #69746f);
  --np-faint: var(--color-text-tertiary, #8b9590);
  --np-line: color-mix(in srgb, var(--color-border, #d9dfdc) 84%, var(--np-accent) 4%);
  --np-hover: color-mix(in srgb, var(--np-accent) 8%, var(--np-paper));
  --np-selected: color-mix(in srgb, var(--np-accent) 11%, var(--np-paper));
  display: grid;
  grid-template-columns: var(--np-side-w, 300px) 8px minmax(0, 1fr);
  gap: 0;
  height: 100%;
  min-height: 0;
  padding: 12px;
  overflow: hidden;
  background: var(--np-canvas);
  color: var(--np-ink);
}

.notes-page button,
.notes-page input,
.notes-page select,
.notes-page textarea {
  font: inherit;
}

.notes-page button:focus-visible,
.notes-page input:focus-visible,
.notes-page select:focus-visible,
.notes-page textarea:focus-visible,
.np-row:focus-visible {
  outline: 2px solid var(--np-accent);
  outline-offset: 2px;
}

.np-card {
  display: flex;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--np-line);
  border-radius: 8px;
  background: var(--np-panel);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--np-ink) 8%, transparent);
  backdrop-filter: var(--glass-filter, blur(18px));
  -webkit-backdrop-filter: var(--glass-filter, blur(18px));
}

.np-col-resizer {
  position: relative;
  width: 8px;
  cursor: col-resize;
  touch-action: none;
}

.np-col-resizer::after {
  content: "";
  position: absolute;
  top: 12px;
  bottom: 12px;
  left: 3px;
  width: 2px;
  border-radius: 2px;
  background: transparent;
  transition: background 150ms ease;
}

.np-col-resizer:hover::after,
.np-col-resizer:active::after {
  background: var(--np-accent);
}

.np-side {
  overflow: hidden;
  background: var(--np-panel-strong);
}

.np-side-head {
  display: grid;
  min-height: 64px;
  grid-template-columns: 36px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border-bottom: 1px solid var(--np-line);
}

.np-brand-mark {
  display: grid;
  width: 36px;
  height: 36px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--np-accent) 24%, var(--np-line));
  border-radius: 8px;
  background: color-mix(in srgb, var(--np-accent) 10%, var(--np-paper));
  color: var(--np-accent);
}

.np-brand-copy {
  min-width: 0;
}

.np-brand-copy h1 {
  margin: 0;
  font-size: 17px;
  line-height: 1.25;
}

.np-brand-copy p {
  margin: 2px 0 0;
  color: var(--np-faint);
  font-size: 10px;
}

.np-primary,
.np-mini,
.np-side-tool,
.np-mode-btn,
.np-new-note {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  white-space: nowrap;
  cursor: pointer;
}

.np-primary {
  min-height: 34px;
  padding: 0 12px;
  border: 1px solid var(--np-accent);
  border-radius: 7px;
  background: var(--np-accent);
  color: #fff;
  font-size: 12px;
  font-weight: 650;
}

.np-primary:hover {
  filter: brightness(1.04);
}

.np-primary:disabled {
  cursor: default;
  opacity: .6;
}

.np-mini {
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--np-line);
  border-radius: 7px;
  background: var(--np-paper);
  color: var(--np-muted);
  font-size: 12px;
}

.np-mini:hover {
  border-color: color-mix(in srgb, var(--np-accent) 34%, var(--np-line));
  background: var(--np-hover);
  color: var(--np-ink);
}

.np-mini.on {
  border-color: color-mix(in srgb, var(--np-accent) 44%, var(--np-line));
  background: var(--np-selected);
  color: var(--np-accent);
}

.np-new-note {
  min-width: 72px;
  padding-inline: 10px;
}

.np-search-box {
  display: grid;
  min-height: 38px;
  grid-template-columns: 18px minmax(0, 1fr) 24px;
  align-items: center;
  gap: 6px;
  margin: 10px 12px 8px;
  padding: 0 9px;
  border: 1px solid var(--np-line);
  border-radius: 7px;
  background: var(--np-paper);
  color: var(--np-faint);
}

.np-search-box:focus-within {
  border-color: color-mix(in srgb, var(--np-accent) 58%, var(--np-line));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--np-accent) 12%, transparent);
}

.np-search {
  min-width: 0;
  height: 36px;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--np-ink);
  font-size: 12px;
}

.np-search::placeholder {
  color: var(--np-faint);
}

.np-search-box > button {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--np-faint);
  cursor: pointer;
}

.np-search-box > button:hover {
  background: var(--np-hover);
  color: var(--np-ink);
}

.np-quick-nav {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 0 12px 8px;
}

.np-quick-nav button {
  display: flex;
  min-width: 0;
  min-height: 34px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--np-muted);
  font-size: 11px;
  cursor: pointer;
}

.np-quick-nav button:hover {
  background: var(--np-hover);
  color: var(--np-ink);
}

.np-quick-nav button.active {
  border-color: color-mix(in srgb, var(--np-accent) 20%, var(--np-line));
  background: var(--np-selected);
  color: var(--np-accent);
  font-weight: 650;
}

.np-side-actions {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  padding: 0 12px 10px;
  border-bottom: 1px solid var(--np-line);
}

.np-side-tool {
  min-width: 0;
  min-height: 30px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--np-muted);
  font-size: 10px;
}

.np-side-tool:hover {
  background: var(--np-hover);
  color: var(--np-ink);
}

.np-sort {
  grid-column: 1 / -1;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--np-line);
  border-radius: 6px;
  background: var(--np-paper);
  color: var(--np-muted);
  font-size: 11px;
}

.np-nav-section {
  flex: 0 1 auto;
  min-height: 0;
  padding: 9px 12px 8px;
  border-bottom: 1px solid var(--np-line);
}

.np-nav-section > header {
  display: flex;
  min-height: 24px;
  align-items: center;
  justify-content: space-between;
  padding: 0 4px 4px 8px;
  color: var(--np-faint);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: .04em;
  text-transform: uppercase;
}

.np-nav-section > header button {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--np-muted);
  cursor: pointer;
}

.np-nav-section > header button:hover {
  background: var(--np-hover);
  color: var(--np-accent);
}

.np-category-list {
  max-height: min(168px, 24vh);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}

.np-cat-item {
  display: flex;
  min-height: 30px;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  border-radius: 6px;
  color: var(--np-muted);
  font-size: 11.5px;
  cursor: pointer;
}

.np-cat-item:hover {
  background: var(--np-hover);
  color: var(--np-ink);
}

.np-cat-item.active {
  background: var(--np-selected);
  color: var(--np-accent);
  font-weight: 650;
}

.np-cat-color {
  flex: 0 0 auto;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  border: 1px solid var(--np-line);
  padding: 0;
  cursor: pointer;
}

.np-cat-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.np-count {
  color: var(--np-faint);
  font-size: 9px;
}

.np-cat-ops {
  display: none;
  gap: 1px;
}

.np-cat-item:hover .np-cat-ops,
.np-cat-item:focus-within .np-cat-ops {
  display: inline-flex;
}

.np-ghost-btn {
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--np-faint);
  cursor: pointer;
}

.np-ghost-btn:hover {
  background: var(--np-paper);
  color: var(--np-accent);
}

.np-cat-create input {
  width: 100%;
  height: 30px;
  margin-top: 3px;
  padding: 0 8px;
  border: 1px solid var(--np-accent);
  border-radius: 6px;
  background: var(--np-paper);
  color: var(--np-ink);
  outline: none;
  font-size: 11px;
}

.np-side-top {
  flex: none;
  padding: 0 12px;
}

.np-list-heading {
  display: flex;
  min-height: 38px;
  align-items: center;
  justify-content: space-between;
  color: var(--np-ink);
  font-size: 11px;
  font-weight: 650;
}

.np-list-heading small {
  color: var(--np-faint);
  font-size: 9px;
  font-weight: 500;
}

.np-due-bar {
  display: flex;
  min-height: 34px;
  flex-shrink: 0;
  align-items: center;
  gap: 7px;
  padding: 4px 12px;
  border-top: 1px solid color-mix(in srgb, #dc2626 24%, var(--np-line));
  border-bottom: 1px solid color-mix(in srgb, #dc2626 24%, var(--np-line));
  background: color-mix(in srgb, #fef2f2 80%, var(--np-paper));
  color: #a61b1b;
  font-size: 10px;
}

.np-due-dot {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  border-radius: 50%;
  background: #dc2626;
}

.np-due-bar .np-mini {
  min-height: 24px;
  margin-left: auto;
  padding-inline: 7px;
  border-color: color-mix(in srgb, #dc2626 24%, var(--np-line));
  background: transparent;
  color: #a61b1b;
  font-size: 9px;
}

.np-recovery-bar {
  border-color: color-mix(in srgb, #d97706 28%, var(--np-line));
  background: color-mix(in srgb, #fffbeb 82%, var(--np-paper));
  color: #92400e;
}

.np-recovery-bar .np-due-dot { background: #d97706; }
.np-recovery-bar .np-mini {
  border-color: color-mix(in srgb, #d97706 28%, var(--np-line));
  color: #92400e;
}

.np-recovery-bar .np-mini + .np-mini {
  margin-left: 0;
}

.np-list {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}

.np-empty {
  padding: 36px 16px;
  color: var(--np-faint);
  font-size: 11px;
  text-align: center;
}

.np-row {
  position: relative;
  padding: 10px 12px 11px;
  border-top: 1px solid color-mix(in srgb, var(--np-line) 72%, transparent);
  color: var(--np-ink);
  cursor: pointer;
}

.np-row:hover {
  background: var(--np-hover);
}

.np-row.is-pinned {
  background: color-mix(in srgb, var(--np-accent) 3%, transparent);
}

.np-row.is-active {
  background: var(--np-selected);
}

.np-row.is-active::before,
.np-row.is-due::before {
  content: "";
  position: absolute;
  top: 9px;
  bottom: 9px;
  left: 0;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--np-accent);
}

.np-row.is-due:not(.is-active)::before {
  background: #dc2626;
}

.np-row-title {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  font-weight: 650;
}

.np-row-title-text {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.np-row-sub {
  margin: 4px 1px 0 21px;
  color: var(--np-faint);
  font-size: 10px;
}

.np-row-summary {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.np-row-chips {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 5px;
  margin: 6px 0 0 21px;
  flex-wrap: wrap;
}

.np-row-time {
  margin-left: auto;
  color: var(--np-faint);
  font-size: 9px;
  white-space: nowrap;
}

.np-star {
  display: grid;
  width: 17px;
  height: 17px;
  flex-shrink: 0;
  place-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--np-faint);
  cursor: pointer;
}

.np-star.on {
  color: #d9901a;
}

.np-chip {
  max-width: 118px;
  flex-shrink: 0;
  overflow: hidden;
  padding: 2px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--np-faint) 10%, transparent);
  color: var(--np-muted);
  font-size: 9px;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.np-chip-plan {
  background: color-mix(in srgb, #2563eb 9%, transparent);
  color: #2456b8;
}

.np-chip-src {
  background: color-mix(in srgb, #15803d 9%, transparent);
  color: #157243;
}

.np-chip-overdue {
  background: color-mix(in srgb, #dc2626 10%, transparent);
  color: #b42318;
}

.np-chip-today {
  background: color-mix(in srgb, #ea580c 10%, transparent);
  color: #b54708;
}

.np-chip-future {
  background: color-mix(in srgb, var(--np-faint) 10%, transparent);
  color: var(--np-muted);
}

.np-main {
  overflow: hidden;
  background: var(--np-panel-strong);
}

.np-main-head {
  display: flex;
  min-height: 62px;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--np-line);
  background: var(--np-panel-strong);
}

.np-workspace-title {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 9px;
}

.np-workspace-icon {
  display: grid;
  width: 32px;
  height: 32px;
  flex: none;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--np-accent) 20%, var(--np-line));
  border-radius: 7px;
  background: color-mix(in srgb, var(--np-accent) 8%, var(--np-paper));
  color: var(--np-accent);
}

.np-workspace-title > div {
  min-width: 0;
}

.np-workspace-title > div > span,
.np-workspace-title > div > strong {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.np-workspace-title > div > span {
  color: var(--np-faint);
  font-size: 9px;
}

.np-workspace-title > div > strong {
  margin-top: 1px;
  font-size: 12px;
}

.np-save-state {
  flex: none;
  padding: 3px 7px;
  border-radius: 4px;
  background: color-mix(in srgb, #15803d 9%, transparent);
  color: #157243;
  font-size: 9px;
}

.np-save-state.editing {
  background: color-mix(in srgb, #d9901a 12%, transparent);
  color: #9a650c;
}

.np-detail-ops {
  display: flex;
  min-width: 0;
  flex-shrink: 0;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
}

.np-mode-switch {
  display: inline-flex;
  flex: none;
  align-items: center;
  overflow: hidden;
  border: 1px solid var(--np-line);
  border-radius: 7px;
  background: var(--np-paper);
}

.np-mode-btn {
  min-height: 30px;
  padding: 0 9px;
  border: 0;
  background: transparent;
  color: var(--np-muted);
  font-size: 10.5px;
}

.np-mode-btn + .np-mode-btn {
  border-left: 1px solid var(--np-line);
}

.np-mode-btn:hover {
  background: var(--np-hover);
  color: var(--np-ink);
}

.np-mode-btn.on {
  background: var(--np-selected);
  color: var(--np-accent);
  font-weight: 650;
}

.np-save-button {
  min-width: 70px;
}

.np-focus-btn {
  margin-left: 2px;
}

.np-danger:hover {
  border-color: color-mix(in srgb, #b91c1c 40%, var(--np-line));
  background: color-mix(in srgb, #fef2f2 68%, var(--np-paper));
  color: #b91c1c;
}

.np-doc-stage {
  display: flex;
  min-height: 0;
  flex: 1;
  overflow: auto;
  padding: 18px 20px 22px;
  background: var(--np-canvas);
}

.np-doc-paper {
  display: flex;
  width: min(100%, 1280px);
  height: 100%;
  min-height: 520px;
  margin: 0 auto;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--np-line);
  border-radius: 8px;
  background: var(--np-paper);
  box-shadow: 0 8px 24px color-mix(in srgb, var(--np-ink) 7%, transparent);
}

.np-doc-paper.view-mode-view {
  width: min(100%, 980px);
}

.np-doc-titlebar {
  flex: none;
  padding: 24px 30px 12px;
}

.np-title-row {
  display: flex;
  min-height: 44px;
  align-items: center;
}

.np-title-input,
.np-title-view {
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 2px 0;
  border: 0;
  border-radius: 0;
  outline: none;
  background: transparent;
  color: var(--np-ink);
  font-size: clamp(28px, 2.3vw, 36px);
  font-weight: 720;
  line-height: 1.18;
  letter-spacing: -.015em;
  overflow-wrap: anywhere;
}

.np-title-input::placeholder {
  color: color-mix(in srgb, var(--np-faint) 48%, transparent);
}

.np-title-input:focus {
  box-shadow: inset 0 -2px var(--np-accent);
}

.np-doc-byline {
  display: flex;
  min-height: 22px;
  align-items: center;
  gap: 12px;
  margin-top: 4px;
  color: var(--np-faint);
  font-size: 10px;
}

.np-doc-byline span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.np-main-meta {
  display: flex;
  min-height: 42px;
  flex-shrink: 0;
  align-items: center;
  gap: 7px;
  padding: 0 30px 12px;
  border-bottom: 1px solid var(--np-line);
  flex-wrap: wrap;
}

.np-meta-label {
  color: var(--np-faint);
  font-size: 10px;
}

.np-cat-input {
  min-width: 130px;
  height: 29px;
  padding: 0 8px;
  border: 1px solid var(--np-line);
  border-radius: 6px;
  background: color-mix(in srgb, var(--np-paper) 86%, var(--np-canvas));
  color: var(--np-ink);
  outline: none;
  font-size: 10.5px;
}

.np-cat-input:disabled {
  border-color: transparent;
  background: transparent;
  color: var(--np-muted);
}

.np-remind {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--np-muted);
  font-size: 10px;
}

.np-image-btn {
  margin-left: auto;
}

.np-main-body {
  display: grid;
  min-height: 0;
  flex: 1;
  grid-template-rows: minmax(0, 1fr);
  margin: 0 28px 24px;
  overflow: hidden;
  border: 1px solid var(--np-line);
  border-radius: 8px;
  background: var(--np-paper);
}

.np-main-body.mode-edit {
  grid-template-columns: minmax(0, 1fr);
}

.np-main-body.mode-split {
  grid-template-columns: minmax(0, 1fr) 8px minmax(0, 1fr);
}

.np-main-body.mode-view {
  grid-template-columns: minmax(0, 1fr);
  margin: 0 32px 28px;
  border: 0;
}

.np-editor-pane,
.np-preview-pane {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
}

.np-pane-head {
  display: flex;
  min-height: 34px;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  border-bottom: 1px solid var(--np-line);
  background: color-mix(in srgb, var(--np-paper) 88%, var(--np-canvas));
  color: var(--np-muted);
  font-size: 9px;
  font-weight: 650;
  letter-spacing: .04em;
  text-transform: uppercase;
}

.np-pane-head small {
  color: var(--np-faint);
  font-size: 9px;
  font-weight: 400;
  letter-spacing: 0;
  text-transform: none;
}

.np-split-resizer {
  position: relative;
  cursor: col-resize;
  touch-action: none;
  background: color-mix(in srgb, var(--np-paper) 88%, var(--np-canvas));
}

.np-split-resizer::after {
  content: "";
  position: absolute;
  top: 8px;
  bottom: 8px;
  left: 3px;
  width: 2px;
  border-radius: 2px;
  background: var(--np-line);
  transition: background 150ms ease;
}

.np-split-resizer:hover::after,
.np-split-resizer:active::after {
  background: var(--np-accent);
}

.np-editor {
  display: block;
  width: 100%;
  min-height: 0;
  flex: 1;
  resize: none;
  padding: 22px 24px 60px;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--np-ink);
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Consolas, monospace);
  font-size: 13px;
  line-height: 1.78;
}

.np-editor::placeholder {
  color: var(--np-faint);
}

.np-editor-preview {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  padding: 26px 32px 60px;
  font-size: 14px;
  line-height: 1.78;
}

.np-empty-main {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  color: var(--np-faint);
  text-align: center;
}

.np-empty-icon {
  display: grid;
  width: 52px;
  height: 52px;
  place-items: center;
  border: 1px solid var(--np-line);
  border-radius: 8px;
  background: var(--np-paper);
  color: var(--np-accent);
}

.np-empty-main h2 {
  margin: 4px 0 0;
  color: var(--np-ink);
  font-size: 17px;
}

.np-empty-main p {
  margin: 0 0 7px;
  font-size: 11px;
}

.np-empty-actions {
  display: flex;
  gap: 7px;
}

.np-main.immersive {
  position: fixed;
  inset: 0;
  z-index: 5000;
  border: 0;
  border-radius: 0;
  background: var(--np-canvas);
  backdrop-filter: none;
}

.notes-page.is-immersive {
  display: block;
  padding: 0;
}

.notes-page.is-immersive .np-side,
.notes-page.is-immersive .np-col-resizer {
  display: none;
}

.np-main.immersive .np-main-head {
  min-height: 64px;
  padding: 10px 24px;
  background: var(--np-panel-strong);
}

.np-main.immersive .np-doc-stage {
  padding: 22px 28px 30px;
}

.np-main.immersive .np-doc-paper {
  width: min(100%, 1320px);
}

.np-main.immersive .np-editor,
.np-main.immersive .np-editor-preview {
  font-size: 14px;
}

.note-recorder {
  position: fixed;
  left: 50%;
  bottom: calc(34px + env(safe-area-inset-bottom, 0px));
  z-index: 7200;
  display: flex;
  width: min(860px, calc(100vw - 32px));
  min-height: 62px;
  align-items: center;
  gap: 11px;
  padding: 8px 9px 8px 10px;
  transform: translateX(-50%);
  border: 1px solid var(--np-line);
  border-radius: 8px;
  background: var(--np-paper);
  color: var(--np-ink);
  box-shadow: 0 14px 40px color-mix(in srgb, var(--np-ink) 22%, transparent);
}

.nr-signal {
  display: grid;
  width: 38px;
  height: 38px;
  flex: none;
  place-items: center;
  border-radius: 8px;
  background: color-mix(in srgb, var(--np-accent) 10%, var(--np-paper));
  color: var(--np-accent);
}

.nr-signal.live {
  background: color-mix(in srgb, #dc2626 10%, var(--np-paper));
  color: #c02626;
}

.nr-copy {
  min-width: 112px;
  flex: none;
}

.nr-copy strong,
.nr-copy small {
  display: block;
}

.nr-copy strong {
  font-size: 12px;
}

.nr-copy small {
  max-width: 220px;
  margin-top: 2px;
  overflow: hidden;
  color: var(--np-faint);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nr-live {
  min-width: 120px;
  max-width: 230px;
  max-height: 42px;
  flex: 1;
  margin: 0;
  overflow-y: auto;
  padding-left: 10px;
  border-left: 1px solid var(--np-line);
  color: var(--np-muted);
  font-size: 10px;
  line-height: 1.45;
  white-space: pre-wrap;
}

.nr-preview {
  min-width: 180px;
  max-width: 310px;
  flex: 1;
  height: 34px;
}

.nr-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 5px;
  margin-left: auto;
}

.nr-actions button {
  display: inline-flex;
  min-height: 38px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 11px;
  border-radius: 7px;
  font-size: 11px;
  font-weight: 650;
  cursor: pointer;
}

.nr-stop {
  border: 1px solid color-mix(in srgb, #dc2626 40%, var(--np-line));
  background: color-mix(in srgb, #dc2626 9%, var(--np-paper));
  color: #b42323;
}

.nr-ghost {
  border: 1px solid var(--np-line);
  background: var(--np-paper);
  color: var(--np-muted);
}

.nr-save {
  border: 1px solid var(--np-accent);
  background: var(--np-accent);
  color: #fff;
}

.nr-hangup {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--np-muted);
}

.nr-hangup select {
  padding: 3px 6px;
  border: 1px solid var(--np-line);
  border-radius: 6px;
  background: var(--np-paper);
  color: var(--np-ink);
  font-size: 12px;
}

.nr-hangup-notice {
  position: fixed;
  left: 50%;
  bottom: calc(110px + env(safe-area-inset-bottom, 0px));
  z-index: 7200;
  max-width: min(860px, calc(100vw - 32px));
  padding: 7px 14px;
  transform: translateX(-50%);
  border: 1px solid var(--np-line);
  border-radius: 8px;
  background: var(--np-paper);
  color: var(--np-ink);
  font-size: 13px;
  box-shadow: 0 10px 30px color-mix(in srgb, var(--np-ink) 18%, transparent);
}

.nr-actions .nr-close {
  width: 38px;
  padding: 0;
  border: 1px solid transparent;
  background: transparent;
  color: var(--np-muted);
}

.nr-actions .nr-close:hover {
  border-color: var(--np-line);
  background: var(--np-hover);
}

.nr-spin {
  animation: nr-spin 900ms linear infinite;
}

.nr-enter-active,
.nr-leave-active {
  transition: opacity 160ms ease, transform 220ms cubic-bezier(0.16, 1, 0.3, 1);
}

.nr-enter-from,
.nr-leave-to {
  transform: translate(-50%, 16px);
  opacity: 0;
}

@keyframes nr-spin {
  to { transform: rotate(360deg); }
}

/* 窄屏：两栏改单列堆叠，拖拽把手隐藏 */
@media (max-width: 900px) {
  .notes-page { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
  .np-col-resizer { display: none; }
  .np-side { max-height: 45vh; }

  .note-recorder {
    bottom: calc(var(--mobile-tabbar-h, 60px) + 14px + env(safe-area-inset-bottom, 0px));
    display: grid;
    grid-template-columns: 38px minmax(0, 1fr) auto;
    align-items: center;
  }

  .nr-preview {
    width: 100%;
    max-width: none;
    grid-column: 1 / -1;
  }

  .nr-live {
    max-width: none;
    max-height: 54px;
    grid-column: 1 / -1;
    padding: 6px 0 0;
    border-top: 1px solid var(--np-line);
    border-left: 0;
  }

  .nr-actions {
    margin-left: 0;
  }

  .nr-copy small {
    max-width: none;
  }
}

/* ── 移动端记录详情 / 编辑 ── */
.nmd-mask {
  position: fixed;
  inset: 0;
  z-index: 6100;
  display: flex;
  background: var(--color-bg);
}

.nmd-sheet {
  display: flex;
  width: 100%;
  min-height: 0;
  flex-direction: column;
  padding-top: env(safe-area-inset-top, 0px);
  background: var(--surface-modal);
  color: var(--color-text);
}

.nmd-head {
  display: grid;
  min-height: 58px;
  grid-template-columns: 44px minmax(0, 1fr) 44px;
  align-items: center;
  gap: 9px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-bg) 92%, transparent);
  backdrop-filter: blur(14px);
}

.nmd-head > button {
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
  border: 0;
  border-radius: 11px;
  background: transparent;
  color: var(--color-text-secondary);
}

.nmd-head > button:active {
  background: var(--color-surface-hover);
}

.nmd-head > div {
  min-width: 0;
}

.nmd-head small,
.nmd-head strong {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nmd-head small {
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.nmd-head strong {
  margin-top: 1px;
  font-size: 13px;
}

.nmd-read,
.nmd-edit {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  padding: 18px 16px 96px;
}

.nmd-read h2 {
  margin: 0;
  font-size: 25px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.nmd-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.nmd-meta span {
  padding: 3px 7px;
  border-radius: 999px;
  background: var(--color-surface-hover);
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.nmd-values {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1px;
  margin: 20px 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-border);
}

.nmd-values > div {
  min-width: 0;
  padding: 11px 12px;
  background: var(--color-surface);
}

.nmd-values dt {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.nmd-values dd {
  margin: 4px 0 0;
  overflow-wrap: anywhere;
  font-size: 13px;
  font-weight: 650;
}

.nmd-markdown {
  font-size: 15px;
  line-height: 1.8;
}

.nmd-empty-content {
  margin: 24px 0;
  color: var(--color-text-tertiary);
  font-size: 13px;
}

.nmd-edit {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.nmd-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.nmd-field > span {
  color: var(--color-text-secondary);
  font-size: 11px;
  font-weight: 650;
}

.nmd-field input,
.nmd-field select,
.nmd-field textarea {
  width: 100%;
  min-height: 46px;
  padding: 10px 12px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  outline: none;
  resize: vertical;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: 14px;
}

.nmd-field.title input {
  min-height: 56px;
  padding: 6px 2px;
  border: 0;
  border-bottom: 1px solid var(--color-border);
  border-radius: 0;
  background: transparent;
  font-size: 23px;
  font-weight: 750;
}

.nmd-field input:focus,
.nmd-field select:focus,
.nmd-field textarea:focus {
  border-color: var(--color-primary);
}

.nmd-error {
  margin: 0;
  color: #b54737;
  font-size: 11px;
}

.nmd-actions {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  display: grid;
  grid-template-columns: minmax(0, 0.75fr) minmax(0, 1.25fr);
  gap: 9px;
  padding: 10px 14px calc(12px + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-bg) 94%, transparent);
  backdrop-filter: blur(14px);
}

.nmd-actions button {
  display: inline-flex;
  min-height: 50px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 13px;
  font-weight: 700;
}

.nmd-actions button.primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: #fff;
}

.nmd-actions button.danger {
  color: #a64a3c;
}

.nmd-actions button:disabled {
  opacity: 0.58;
}

.nmd-enter-active,
.nmd-leave-active {
  transition: opacity 160ms ease, transform 200ms ease;
}

.nmd-enter-from,
.nmd-leave-to {
  opacity: 0;
  transform: translateX(12px);
}

@media (max-width: 360px) {
  .nmd-values {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nmd-enter-active,
  .nmd-leave-active {
    transition: none;
  }
}
.meeting-review-loading,
.meeting-review-error {
  padding: 20px 4px;
  text-align: center;
  font-size: 13px;
  color: var(--color-text-secondary);
}
.meeting-review-loading { display: flex; align-items: center; justify-content: center; gap: 8px; }
.meeting-review-error { color: var(--el-color-danger); }
.meeting-review-head {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;
  padding: 12px 14px; border-radius: 8px;
  background: color-mix(in srgb, var(--el-color-primary) 7%, var(--color-surface));
}
.meeting-review-head strong { display: block; margin-bottom: 3px; font-size: 14px; }
.meeting-review-head span { font-size: 12px; color: var(--color-text-secondary); }
.meeting-review-guard { flex: 0 0 auto; }
.meeting-review-section { margin-top: 16px; }
.meeting-review-section h3 { margin: 0 0 8px; font-size: 13px; }
.meeting-review-row { padding: 9px 2px; border-bottom: 1px solid var(--color-border); }
.meeting-review-row strong, .meeting-review-action strong { font-size: 13px; line-height: 1.5; }
.meeting-review-row blockquote, .meeting-review-action blockquote {
  margin: 5px 0 0; padding-left: 9px; border-left: 2px solid var(--color-border);
  font-size: 11.5px; line-height: 1.5; color: var(--color-text-secondary);
}
.meeting-review-action {
  display: flex; align-items: flex-start; gap: 10px; margin-bottom: 7px; padding: 10px 11px;
  border: 1px solid var(--color-border); border-radius: 8px; cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}
.meeting-review-action.picked {
  border-color: color-mix(in srgb, var(--el-color-primary) 55%, var(--color-border));
  background: color-mix(in srgb, var(--el-color-primary) 6%, var(--color-surface));
}
.meeting-review-action.done {
  opacity: 0.72; cursor: default;
  background: color-mix(in srgb, #22c55e 6%, var(--color-surface));
}
.meeting-review-action input { margin-top: 3px; flex: 0 0 auto; }
.meeting-review-meta {
  display: flex; flex-wrap: wrap; gap: 5px 12px; margin-top: 4px;
  font-size: 11.5px; color: var(--color-text-secondary);
}
.meeting-review-created { color: #15803d; }
.meeting-review-empty { padding: 12px 2px; font-size: 12px; color: var(--color-text-secondary); }
.meeting-review-result {
  margin-top: 12px; padding: 9px 11px; border-radius: 7px; font-size: 12px;
  color: #15803d; background: rgba(34, 197, 94, 0.1);
}
.np-lock-gate {
  display: flex; flex-direction: column; align-items: center; gap: 10px;
  max-width: 420px; margin: 48px auto; padding: 24px; text-align: center;
  border: 1px solid var(--color-border); border-radius: 12px; background: var(--color-surface);
}
.np-lock-gate h2 { margin: 0; font-size: 18px; }
.np-lock-gate p { margin: 0; font-size: 12.5px; color: var(--color-text-secondary); }
.np-lock-gate input { width: 100%; }
.np-lock-error { color: #b91c1c !important; }
</style>

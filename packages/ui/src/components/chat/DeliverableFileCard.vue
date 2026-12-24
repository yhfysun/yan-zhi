<template>
  <div class="deliverable-grid" ref="gridRef" :style="gridStyle">
    <div
      v-for="f in visibleFiles"
      :key="f.id"
      class="deliverable-file-card"
      :class="{ 'has-thumb': hasThumb(f) }"
      @click="preview(f)"
      @contextmenu.prevent="openMenu($event, f)"
      v-on="bindLongPress((ev) => openMenu(ev, f))"
    >
      <!-- 视频交付物：静止显示首帧；hover 走 body 级浮层放大并静音自动播 5 秒；双击进灯箱播放 -->
      <video
        v-if="isVideo(f) && !missingFiles[f.id]"
        class="deliverable-thumb"
        :src="thumbSrc(f)"
        preload="metadata"
        muted
        playsinline
        @error="onThumbError(f)"
        @mouseenter="onThumbEnter($event, f)"
        @mouseleave="onThumbLeave"
        @dblclick.stop="zoom(f)"
      ></video>
      <!-- 图片交付物：同卡片尺寸缩略；hover 走同一套浮层放大；双击进灯箱（滚轮缩放） -->
      <img
        v-else-if="isImage(f) && !missingFiles[f.id]"
        class="deliverable-thumb"
        :src="thumbSrc(f)"
        :alt="f.name"
        loading="lazy"
        draggable="false"
        @error="onThumbError(f)"
        @mouseenter="onThumbEnter($event, f)"
        @mouseleave="onThumbLeave"
        @dblclick.stop="zoom(f)"
      />
      <!-- 文件已不存在占位：主源 404 + 回退不可用/回退也失败时显示（不再静默裂图/报 file:// 拦截） -->
      <div v-else-if="missingFiles[f.id]" class="deliverable-thumb missing-thumb">文件已不存在</div>
      <!-- 无缩略图的文档类交付物：给出「类型图标 + 扩展名」的实心块。
           之前这里直接留空 → 被网格拉到与视频卡同高，中间一片空白像坏卡。 -->
      <div v-else class="deliverable-thumb file-thumb" :class="`ft-${fileKind(f)}`">
        <el-icon class="file-thumb-icon"><component :is="fileIcon(f)" /></el-icon>
        <span class="file-thumb-ext">{{ extLabel(f) }}</span>
      </div>
      <span class="deliverable-file-name" :title="f.name">{{ f.name }}</span>
      <span v-if="f.generatorModel" class="deliverable-file-model" :title="`生成模型：${f.generatorModel}`">模型 {{ f.generatorModel }}</span>
      <div class="deliverable-file-bottom">
        <span class="deliverable-file-meta">{{ formatTime(f.createdAt) }}</span>
        <div class="deliverable-file-actions" @click.stop>
          <el-tooltip content="下载" placement="top"><el-button text size="small" circle @click="download(f)"><el-icon><Download /></el-icon></el-button></el-tooltip>
          <el-tooltip v-if="canReveal" content="打开文件夹" placement="top"><el-button text size="small" circle @click="reveal(f)"><el-icon><FolderOpened /></el-icon></el-button></el-tooltip>
        </div>
      </div>
    </div>
    <!-- 超过两行折叠：占一个格位的「更多 (N) / 收起」钮（与文件卡同宽同列） -->
    <button v-if="showToggle" type="button" class="deliverable-more-btn" @click="expanded = !expanded">
      {{ expanded ? '收起' : `更多 (${hiddenCount})` }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { Download, FolderOpened, Box, Document, Grid, Headset, Notebook, Tickets } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { computed, ref, onBeforeUnmount, onMounted, watch } from 'vue';
import type { ConversationFile } from '@yan-zhi/shared';
import { getPlatformAdapter } from '@yan-zhi/core';
import { useChatStore } from '../../stores/chat';
import { toWindowsPath } from '../../utils/file-open';
import { stampedFileName } from '../../utils/download-name';
import {
  openMediaMenu,
  openMediaViewer,
  openMediaHover,
  closeMediaHover,
} from '../../composables/useMediaPreview';
// 媒体寻址与失败回退：与「会话图片总览带」共用同一份实现（见 utils/conversation-file-media.ts）
import { isImage, isVideo, hasThumb, mediaOf, useConversationFileMedia } from '../../utils/conversation-file-media';
import { plainSrc } from '../../utils/conversation-file-media';
import { API_BASE, buildRequestHeaders, withMediaAuthQuery } from '../../api/client';
// 移动端：交付物卡片没有右键，长按即弹出「另存为 / 打开目录 / 复制」菜单
import { bindLongPress } from '../../composables/useLongPress';

const props = defineProps<{ files: ConversationFile[] }>();

const adapter = getPlatformAdapter();
const canReveal = computed(() => !!adapter.shell && adapter.platform === 'desktop');

/* ===== 宽度双因素 + 两行折叠（2026-10-18）=====
 * 缺陷：助手侧 .msg-body 是 shrink-to-fit（align-items:flex-start 且无 flex:1），
 * 正文短 → 整条消息收窄；而 auto-fill 网格在"可用宽度不确定"（内在尺寸阶段）下
 * 退化为单列 COL_MIN 级别 → 「正文短 + 文件多」= 一行一个、纵向爆长。
 * 修法（两方面考虑，不是简单脱钩）：
 *   · 正文长 → 消息本来就宽 → 网格 auto-fill 自然多列（文件数量决定行数）；
 *   · 正文短 → 网格按文件数量给 min-width 保底列数，自己把消息撑宽；
 *   · 任何时刻超过两行 → 折叠成「更多 (N)」钮，点开展开全部。
 * 100vw 兜底：min-width 里带 calc(100vw - 120px) 上限（聊天列 820px 居中 + 内边距/头像
 * 约 108px），窄窗口/移动端自动让位，不会横向溢出。本组件目前只在聊天列挂载。 */
const COL_MAX = 140;   // 单卡最大宽度：一行 5 个（736px 内容宽 ÷5≈140），与 <style> 列定义一致
const COL_MIN = 100;   // 单卡最小宽度（窄容器收缩下限）
const GRID_GAP = 6;    // 与 <style> gap 一致
const MAX_ROWS = 2;    // 折叠前最多展示行数

/** 按文件数量保底列数：≥5 个文件保 5 列（140×5+gap 恰好放进 736px 内容宽），少则按实际数保 */
const gridStyle = computed(() => {
  const n = props.files.length;
  if (!n) return undefined;
  const cols = Math.min(5, n);
  const w = cols * COL_MAX + (cols - 1) * GRID_GAP;
  return { minWidth: `min(${w}px, calc(100vw - 120px))` };
});

const gridRef = ref<HTMLElement | null>(null);
const expanded = ref(false);
/** 实测每行列数（容器宽度变化时跟随）；挂载前按桌面 3 列兜底 */
const perRow = ref(3);
let ro: ResizeObserver | null = null;
onMounted(() => {
  ro = new ResizeObserver((entries) => {
    const w = entries[0]?.contentRect.width || 0;
    if (w > 0) perRow.value = Math.max(1, Math.floor((w + GRID_GAP) / (COL_MAX + GRID_GAP)));
  });
  if (gridRef.value) ro.observe(gridRef.value);
});
onBeforeUnmount(() => { ro?.disconnect(); ro = null; });

/** 折叠容量：两行减去「更多」钮占的一个格位；每行 1 列的窄屏至少保 2 个 */
const collapseCap = computed(() => Math.max(2, perRow.value * MAX_ROWS - 1));
const isCollapsed = computed(() => !expanded.value && props.files.length > collapseCap.value);
const visibleFiles = computed(() => (isCollapsed.value ? props.files.slice(0, collapseCap.value) : props.files));
const hiddenCount = computed(() => Math.max(0, props.files.length - collapseCap.value));
const showToggle = computed(() => props.files.length > collapseCap.value);
// 换一轮消息（文件集合变化）时复位展开态，不把上一轮的展开带到下一轮
watch(() => props.files.map((f) => f.id).join('|'), () => { expanded.value = false; });

/* ===== 文档类交付物的类型标识（2026-10-30）=====
 * 无缩略图卡此前留空，网格拉伸后中间一坨空白；改为「按扩展名给图标 + 扩展名角标」。 */
type FileKind = 'doc' | 'pdf' | 'sheet' | 'slide' | 'audio' | 'archive' | 'code' | 'file';
const KIND_BY_EXT: Record<string, FileKind> = {
  doc: 'doc', docx: 'doc', rtf: 'doc', odt: 'doc', txt: 'doc', md: 'doc',
  pdf: 'pdf',
  xls: 'sheet', xlsx: 'sheet', csv: 'sheet', ods: 'sheet',
  ppt: 'slide', pptx: 'slide', odp: 'slide',
  mp3: 'audio', wav: 'audio', flac: 'audio', m4a: 'audio', aac: 'audio',
  zip: 'archive', rar: 'archive', '7z': 'archive', tar: 'archive', gz: 'archive',
  js: 'code', ts: 'code', json: 'code', html: 'code', css: 'code', py: 'code',
  go: 'code', rs: 'code', java: 'code', sh: 'code', sql: 'code', vue: 'code',
};
const ICON_BY_KIND = {
  doc: Document, pdf: Document, sheet: Grid, slide: Tickets,
  audio: Headset, archive: Box, code: Notebook, file: Document,
} as const;

function extOf(f: ConversationFile): string {
  const m = /\.([a-z0-9]+)$/i.exec((f.name || '').trim());
  return m ? m[1]!.toLowerCase() : '';
}
function fileKind(f: ConversationFile): FileKind {
  return KIND_BY_EXT[extOf(f)] ?? 'file';
}
function fileIcon(f: ConversationFile) {
  return ICON_BY_KIND[fileKind(f)];
}
function extLabel(f: ConversationFile): string {
  const ext = extOf(f);
  return ext ? ext.slice(0, 4).toUpperCase() : 'FILE';
}

// 缩略图地址 / 失败回退 / 媒体对象来自共享实现；本组件只持自己那份回退状态
const { missingFiles, thumbSrc, onThumbError } = useConversationFileMedia();

/* ===== hover：统一走 MediaHoverFloat（body 级浮层），卡内放大必被容器裁剪，故不在卡内做 transform ===== */
function onThumbEnter(ev: MouseEvent, f: ConversationFile) {
  const el = ev.currentTarget as HTMLElement | null;
  if (!el) return;
  openMediaHover(el, mediaOf(f));
}
function onThumbLeave() {
  closeMediaHover();
}
/** 双击进灯箱：图片放大查看（滚轮缩放），视频全屏播放 */
function zoom(f: ConversationFile) {
  openMediaViewer(mediaOf(f));
}
/** 右键 → 复用媒体菜单：放大查看 / 播放 · 另存为… · 打开所在目录 · 复制图片 · 复制路径 */
function openMenu(e: MouseEvent, f: ConversationFile) {
  openMediaMenu(e, mediaOf(f));
}
onBeforeUnmount(() => closeMediaHover());

/** 格式化修改时间：MM-DD HH:mm */
function formatTime(t: number | string | undefined): string {
  if (!t) return '';
  const d = typeof t === 'number' ? new Date(t) : new Date(t);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 单击卡片即预览（打开右侧预览窗 tab） */
function preview(f: ConversationFile) {
  const store = useChatStore();
  // ★ 必须带上 conversationId：FilePreview 的会话产物通道（file-stream，跨根探测+登记兜底）
  //   以它为前提 —— 漏传会退化到 workspace/file-stream，少一层兜底（2026-10-04）。
  store.openTab({
    kind: 'file',
    name: f.name,
    path: f.path,
    conversationId: f.conversationId,
    generatorModel: f.generatorModel,
  });
  store.showFilePopup = false;
}

async function download(f: ConversationFile) {
  try {
    let blob: Blob;
    if (adapter.platform === 'desktop') {
      const base64 = await adapter.fs.readFileBase64(f.path);
      const bin = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      blob = new Blob([bin], { type: f.mimeType || 'application/octet-stream' });
    } else {
      const mediaSrc = f.conversationId && f.name
        ? `${API_BASE}/conversations/${encodeURIComponent(f.conversationId)}/file-stream?name=${encodeURIComponent(f.name)}`
        : plainSrc(f);
      if (!mediaSrc) throw new Error('没有可下载的媒体地址');
      const res = await fetch(withMediaAuthQuery(mediaSrc), { headers: buildRequestHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      blob = await res.blob();
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = stampedFileName(f.name);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (e: any) {
    ElMessage.error('下载失败: ' + (e?.message || e));
  }
}

async function reveal(f: ConversationFile) {
  if (!adapter.shell) return;
  try {
    // ★ 必须转成纯反斜杠：登记路径可能是 `C:\a/03-output\b.mp4` 这种混合分隔符，
    //   explorer 对 /select 的混合路径会静默失败并退化成打开默认目录（用户报「跳到文档」）。
    const p = toWindowsPath(f.path);
    const isWin = /win/i.test(navigator.platform);
    const isMac = /mac/i.test(navigator.platform);
    if (isWin) {
      await adapter.shell.exec('explorer.exe', [`/select,${p}`]);
    } else if (isMac) {
      await adapter.shell.exec('open', ['-R', p]);
    } else {
      const sep = p.includes('/') ? '/' : '\\';
      const dir = p.slice(0, p.lastIndexOf(sep)) || p;
      await adapter.shell.exec('xdg-open', [dir]);
    }
  } catch (e: any) {
    ElMessage.error('打开文件夹失败: ' + (e?.message || e));
  }
}
</script>

<style scoped>
/* 卡片网格：一行 5 个（2026-10-18 用户拍板：密度优先，列宽回到 140px）；min-width 保底见脚本 gridStyle */
.deliverable-grid {
  margin-top: 8px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100px, 100%), 140px));
  gap: 6px;
  justify-content: start;
}
.deliverable-file-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 5px 7px;
  border: 1px solid var(--glass-border);
  border-radius: 8px;
  background: var(--glass-bg);
  cursor: pointer;
  transition: border-color .15s, box-shadow .15s, background .15s;
}
.deliverable-file-card:hover {
  border-color: var(--color-primary);
  background: var(--glass-bg-hover);
  box-shadow: 0 1px 6px color-mix(in srgb, var(--color-primary) 20%, transparent);
}
/* 图片 / 视频缩略：占卡片主体，底部压文件名条；放大交给 body 级浮层，卡内不改尺寸 */
.deliverable-thumb {
  width: 100%;
  height: 72px;
  object-fit: cover;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.35);
  display: block;
  user-select: none;
}
/* 文件已不存在占位：与缩略图同尺寸，灰底细字，不抢视觉 */
.missing-thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.45);
  cursor: default;
}
/* 文档类类型块：与缩略图同高（72px），浅色底 + 类型色图标 + 扩展名角标；
   颜色按 --ft-color 派生，亮/暗主题与皮肤下都跟着走 */
.file-thumb {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  background: color-mix(in srgb, var(--ft-color, var(--color-text-secondary)) 11%, transparent);
  border: 1px solid color-mix(in srgb, var(--ft-color, var(--color-text-secondary)) 20%, transparent);
  color: var(--ft-color, var(--color-text-secondary));
  box-sizing: border-box;
}
.file-thumb-icon {
  font-size: 24px;
}
.file-thumb-ext {
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: .6px;
  line-height: 1;
  opacity: .8;
}
.ft-doc { --ft-color: var(--color-primary); }
.ft-pdf { --ft-color: var(--color-danger); }
.ft-sheet { --ft-color: var(--color-success); }
.ft-slide { --ft-color: var(--color-warning); }
.ft-audio { --ft-color: var(--color-accent); }
.ft-archive { --ft-color: var(--color-text-secondary); }
.ft-code { --ft-color: var(--color-primary); }
.deliverable-file-card.has-thumb .deliverable-file-name {
  font-size: 11.5px;
}
/* 文件名：一行省略，hover 时展开完整显示 */
.deliverable-file-name {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--color-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;

}
/* 底部一行：修改时间 + 按钮组横向排列 */
.deliverable-file-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}
.deliverable-file-model {
  font-size: 10px;
  line-height: 14px;
  color: var(--color-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.deliverable-file-meta {
  font-size: 10.5px;
  color: var(--color-text-secondary);
  white-space: nowrap;
}
.deliverable-file-actions {
  display: flex;
  align-items: center;
  gap: 1px;
  opacity: 0.55;
  transition: opacity .15s;
}
.deliverable-file-card:hover .deliverable-file-actions {
  opacity: 1;
}
.deliverable-file-actions :deep(.el-button) {
  width: 15px;
  height: 15px;
  padding: 0;
}
.deliverable-file-actions :deep(.el-icon) {
  font-size: 10px;
}
/* 超两行折叠钮：与文件卡同格位，虚线边框弱化存在感，hover 才点亮 */
.deliverable-more-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 5px 7px;
  border: 1px dashed var(--glass-border);
  border-radius: 8px;
  background: transparent;
  font-size: 12px;
  color: var(--color-text-secondary);
  cursor: pointer;
  transition: border-color .15s, color .15s, background .15s;
}
.deliverable-more-btn:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
  background: var(--glass-bg-hover);
}
</style>

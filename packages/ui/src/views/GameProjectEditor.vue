<template>
  <Teleport to="body">
  <div class="gs-editor-overlay" role="dialog" aria-label="游戏工程编辑器">
    <header class="gs-editor-head">
      <div class="gs-editor-title">
        <el-button text @click="handleClose">
          <el-icon><ArrowLeft /></el-icon>返回
        </el-button>
        <strong>{{ project.title }}</strong>
        <span class="gs-editor-rev">rev {{ revision }}<template v-if="dirty"> · 未保存</template></span>
      </div>
      <div class="gs-editor-actions">
        <el-button :disabled="!dirty || saving" :loading="saving" type="primary" @click="saveCurrentFile">
          <el-icon><Check /></el-icon>保存
        </el-button>
        <el-button :disabled="dirty" :loading="previewLoading" @click="refreshPreview">
          <el-icon><Refresh /></el-icon>刷新预览
        </el-button>
      </div>
    </header>

    <div class="gs-editor-body">
      <aside class="gs-file-tree" aria-label="工程文件">
        <template v-for="group in fileGroups" :key="group.name">
          <div class="gs-tree-group">{{ group.name }}</div>
          <button
            v-for="file in group.files"
            :key="file.path"
            type="button"
            class="gs-tree-file"
            :class="{ 'is-active': file.path === activePath }"
            @click="openFile(file.path)"
          >{{ file.name }}</button>
        </template>
      </aside>

      <main class="gs-editor-main">
        <div v-if="!activePath" class="gs-editor-placeholder">选择左侧文件开始编辑</div>
        <div v-else-if="activeIsBinary" class="gs-editor-placeholder">
          <el-icon :size="22"><Picture /></el-icon>
          <strong>二进制文件不在文本编辑器中打开</strong>
          <span>{{ activePath }}（预览中直接引用）</span>
        </div>
        <template v-else>
          <CodeEditor v-model="activeContent" :language="activeLanguage" class="gs-code-editor" />
        </template>
      </main>

      <aside class="gs-preview-pane">
        <div class="gs-preview-toolbar">
          <span>{{ project.orientation === 'portrait' ? '竖屏 9:16' : '横屏 16:9' }}</span>
          <el-button size="small" text :loading="previewLoading" @click="openPreview">{{ previewUrl ? '重启预览' : '启动预览' }}</el-button>
        </div>
        <div class="gs-preview-frame-wrap" :class="{ 'is-portrait': project.orientation === 'portrait' }">
          <iframe
            v-if="previewUrl"
            :key="previewKey"
            :src="previewUrl"
            class="gs-preview-frame"
            sandbox="allow-scripts allow-pointer-lock"
            title="游戏预览"
          />
          <div v-else class="gs-preview-placeholder">启动预览后在此运行游戏</div>
        </div>
        <div class="gs-qa">
          <div class="gs-qa-toolbar">
            <strong>质量与证据</strong>
            <el-button size="small" :loading="qaRunning === 'validate'" :disabled="!!qaRunning" @click="runQa('validate')">静态校验</el-button>
            <el-button size="small" :loading="qaRunning === 'playtest'" :disabled="!!qaRunning" @click="runQa('playtest')">无头试玩</el-button>
            <el-button size="small" :loading="qaRunning === 'simulate'" :disabled="!!qaRunning" @click="runQa('simulate')">仿真</el-button>
            <el-button size="small" :loading="qaRunning === 'cover'" :disabled="!!qaRunning" @click="runQa('cover')">封面</el-button>
            <el-button size="small" :loading="qaRunning === 'trailer'" :disabled="!!qaRunning" @click="runQa('trailer')">预告片</el-button>
            <el-button size="small" :loading="exporting" :disabled="!!qaRunning" @click="exportPackage">导出 ZIP</el-button>
            <el-button v-if="!shareUrl" size="small" :loading="sharing" :disabled="!!qaRunning" @click="toggleShare(true)">开启分享</el-button>
            <el-button v-else size="small" type="warning" @click="toggleShare(false)">停止分享</el-button>
          </div>
          <div v-if="exportInfo" class="gs-share-info">已导出：{{ exportInfo }}</div>
          <div v-if="shareUrl" class="gs-share-info">
            分享地址（本机 loopback，令牌门禁）：
            <code class="gs-share-url">{{ shareUrl }}</code>
            <el-button size="small" text @click="copyShareUrl">复制</el-button>
          </div>
          <div class="gs-evidence-list" role="log">
            <div v-if="!evidenceList.length" class="gs-console-empty">还没有质量证据，点击上方按钮生成</div>
            <div v-for="ev in evidenceList.slice(0, 8)" :key="ev.id" class="gs-evidence-row" :class="`is-${ev.status}`">
              <span class="gs-evidence-kind">{{ evidenceKindLabel(ev.kind) }}</span>
              <span class="gs-evidence-status">{{ ev.status === 'passed' ? '通过' : ev.status === 'failed' ? '未通过' : ev.status }}</span>
              <span class="gs-evidence-rev">rev {{ ev.revision }}</span>
              <span v-if="ev.diagnostics.length" class="gs-evidence-diag">{{ ev.diagnostics.length }} 条诊断</span>
              <span v-if="ev.artifacts.length" class="gs-evidence-artifact">{{ ev.artifacts[0] }}</span>
            </div>
          </div>
        </div>
        <div class="gs-console">
          <div class="gs-console-head">
            <strong>运行诊断</strong>
            <span>{{ fpsDisplay }}</span>
            <el-button size="small" text @click="consoleLines = []">清空</el-button>
          </div>
          <div class="gs-console-list" role="log" aria-live="polite">
            <div v-if="!consoleLines.length" class="gs-console-empty">暂无运行时输出</div>
            <div
              v-for="(line, i) in consoleLines"
              :key="i"
              class="gs-console-line"
              :class="`is-${line.level}`"
            >{{ line.message }}</div>
          </div>
        </div>
      </aside>
    </div>
  </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { ArrowLeft, Check, Picture, Refresh } from '@element-plus/icons-vue';
import CodeEditor from '../components/CodeEditor.vue';
import { api } from '../api/client';

export interface GameProjectSummary {
  id: string;
  title: string;
  runtime: string;
  orientation: 'landscape' | 'portrait';
  status: string;
  currentRevision: number;
  createdAt: number;
  updatedAt: number;
}

const props = defineProps<{
  project: GameProjectSummary;
  onClose: () => void;
  onProjectUpdated?: (revision: number) => void;
}>();

interface WorkspaceFileInfo { path: string; size: number; updatedAt: number }
interface ConsoleLine { level: string; message: string; at: number }
interface GameEvidenceSummary {
  id: string;
  kind: string;
  status: string;
  revision: number;
  artifacts: string[];
  diagnostics: Array<{ code: string; message: string }>;
  createdAt: number;
}

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp',
  '.mp3', '.ogg', '.wav', '.m4a', '.mp4', '.webm',
  '.glb', '.gltf', '.bin', '.wasm', '.woff', '.woff2', '.ttf', '.otf',
]);

const LANG_BY_EXT: Record<string, 'javascript' | 'json' | 'markdown' | 'html' | 'css'> = {
  '.js': 'javascript', '.mjs': 'javascript', '.ts': 'javascript',
  '.json': 'json', '.md': 'markdown',
  '.html': 'html', '.htm': 'html',
  '.css': 'css',
};

const revision = ref(props.project.currentRevision);
const files = ref<WorkspaceFileInfo[]>([]);
const activePath = ref('');
const activeContent = ref('');
const savedContent = ref('');
const saving = ref(false);
const previewUrl = ref('');
const previewKey = ref(0);
const previewLoading = ref(false);
const consoleLines = ref<ConsoleLine[]>([]);
const fpsDisplay = ref('FPS —');
const qaRunning = ref('');
const evidenceList = ref<GameEvidenceSummary[]>([]);
const exporting = ref(false);
const sharing = ref(false);
const shareUrl = ref('');
const exportInfo = ref('');

const dirty = computed(() => activeContent.value !== savedContent.value);
const activeIsBinary = computed(() => BINARY_EXTS.has(extOf(activePath.value)));
const activeLanguage = computed(() => LANG_BY_EXT[extOf(activePath.value)] ?? null);

const fileGroups = computed(() => {
  const groups = new Map<string, Array<{ path: string; name: string }>>();
  for (const file of files.value) {
    const idx = file.path.lastIndexOf('/');
    const dir = idx >= 0 ? file.path.slice(0, idx) : '/';
    const name = idx >= 0 ? file.path.slice(idx + 1) : file.path;
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir)!.push({ path: file.path, name });
  }
  return Array.from(groups.entries())
    .sort((a, b) => (a[0] === '/' ? -1 : b[0] === '/' ? 1 : a[0] < b[0] ? -1 : 1))
    .map(([name, list]) => ({ name: name === '/' ? '工程根目录' : name, files: list.sort((x, y) => x.name.localeCompare(y.name)) }));
});

function extOf(path: string): string {
  const idx = path.lastIndexOf('.');
  return idx >= 0 ? path.slice(idx).toLowerCase() : '';
}

function apiError(result: unknown): string {
  const row = result as { error?: { message?: string }; data?: { error?: { message?: string }; message?: string } };
  return String(row?.data?.error?.message || row?.data?.message || row?.error?.message || '');
}

async function loadFiles(): Promise<void> {
  const result = await api.get<{ project: { currentRevision: number; entry?: string }; files: WorkspaceFileInfo[]; recentEvidence: GameEvidenceSummary[] }>(
    `/plugin/game-studio/projects/${props.project.id}`,
  );
  if ('data' in result && result.data) {
    files.value = result.data.files || [];
    revision.value = result.data.project?.currentRevision ?? revision.value;
    evidenceList.value = result.data.recentEvidence || [];
    // 首屏自动打开入口文件（默认 index.html），避免中栏大空白占位
    if (!activePath.value) {
      const entry = result.data.project?.entry || 'index.html';
      if (files.value.some((f) => f.path === entry)) await openFile(entry);
    }
  } else {
    ElMessage.error(apiError(result) || '读取工程文件失败');
  }
}

async function openFile(path: string): Promise<void> {
  if (dirty.value) {
    ElMessage.warning('当前文件有未保存修改，先保存或放弃');
    return;
  }
  activePath.value = path;
  if (BINARY_EXTS.has(extOf(path))) return; // 二进制：不进编辑器
  const result = await api.get<{ path: string; content: string }>(
    `/plugin/game-studio/projects/${props.project.id}/files/${path}`,
  );
  if ('data' in result && result.data) {
    activeContent.value = result.data.content;
    savedContent.value = result.data.content;
  } else {
    ElMessage.error(apiError(result) || '读取文件失败');
    activePath.value = '';
  }
}

async function saveCurrentFile(): Promise<void> {
  if (!activePath.value || !dirty.value) return;
  saving.value = true;
  try {
    const result = await api.put<{ created: boolean; revision: { revision: number } }>(
      `/plugin/game-studio/projects/${props.project.id}/files`,
      {
        expectedRevision: revision.value,
        summary: `编辑 ${activePath.value}`,
        requestId: `edit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        files: [{ path: activePath.value, content: activeContent.value }],
      },
    );
    if ('data' in result && result.data?.revision) {
      savedContent.value = activeContent.value;
      revision.value = result.data.revision.revision;
      props.onProjectUpdated?.(revision.value);
      ElMessage.success(`已保存 · rev ${revision.value}`);
      if (previewUrl.value) refreshPreview(); // 热刷新：保存成功才触发
    } else {
      ElMessage.error(apiError(result) || '保存失败');
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function openPreview(): Promise<void> {
  previewLoading.value = true;
  try {
    const result = await api.post<{ url: string }>(
      '/plugin/game-studio/preview/start',
      { projectId: props.project.id },
    );
    if ('data' in result && result.data?.url) {
      previewUrl.value = result.data.url;
      previewKey.value += 1;
      consoleLines.value = [];
    } else {
      ElMessage.error(apiError(result) || '启动预览失败');
    }
  } finally {
    previewLoading.value = false;
  }
}

const QA_ENDPOINT: Record<string, string> = {
  validate: 'validate',
  playtest: 'playtest',
  simulate: 'simulate',
  cover: 'cover',
  trailer: 'trailer',
};

function evidenceKindLabel(kind: string): string {
  const map: Record<string, string> = {
    validate: '静态校验', simulate: '仿真', playtest: '无头试玩',
    visual: '视觉', performance: '性能', cover: '封面', trailer: '预告片',
  };
  return map[kind] || kind;
}

async function exportPackage(): Promise<void> {
  if (dirty.value) {
    ElMessage.warning('有未保存修改，先保存再导出');
    return;
  }
  exporting.value = true;
  try {
    const result = await api.post<{ sha256: string; zipPath: string }>(
      `/plugin/game-studio/projects/${props.project.id}/export`, {},
    );
    if ('data' in result && result.data?.sha256) {
      exportInfo.value = `rev ${revision.value} · sha256 ${result.data.sha256.slice(0, 12)}…（${result.data.zipPath}）`;
      ElMessage.success('独立游戏包已导出');
    } else {
      ElMessage.error(apiError(result) || '导出失败');
    }
  } finally {
    exporting.value = false;
  }
}

async function toggleShare(enable: boolean): Promise<void> {
  sharing.value = true;
  try {
    if (enable) {
      const result = await api.post<{ url: string; token: string }>(
        `/plugin/game-studio/projects/${props.project.id}/share`, {},
      );
      if ('data' in result && result.data?.url) {
        shareUrl.value = result.data.url;
        ElMessage.success('分享已开启（仅本机可访问，令牌门禁）');
      } else {
        ElMessage.error(apiError(result) || '开启分享失败');
      }
    } else {
      await api.post(`/plugin/game-studio/projects/${props.project.id}/share/stop`, {});
      shareUrl.value = '';
      ElMessage.success('分享已停止');
    }
  } finally {
    sharing.value = false;
  }
}

function copyShareUrl(): void {
  void navigator.clipboard?.writeText(shareUrl.value)
    .then(() => ElMessage.success('已复制分享地址'))
    .catch(() => ElMessage.info(shareUrl.value));
}

async function runQa(kind: string): Promise<void> {
  if (qaRunning.value) return;
  if (dirty.value) {
    ElMessage.warning('有未保存修改，先保存再生成质量证据');
    return;
  }
  qaRunning.value = kind;
  try {
    const endpoint = QA_ENDPOINT[kind];
    const result = await api.post<GameEvidenceSummary>(`/plugin/game-studio/projects/${props.project.id}/${endpoint}`, {});
    if ('data' in result && result.data) {
      evidenceList.value = [result.data, ...evidenceList.value];
      if (result.data.status === 'passed') ElMessage.success(`${evidenceKindLabel(kind)}通过`);
      else {
        // 失败时 toast 带上首个诊断的 code + 原因；完整诊断列表在下方证据面板可查
        const first = result.data.diagnostics?.[0];
        ElMessage.warning(`${evidenceKindLabel(kind)}未通过${first ? ` [${first.code}] ${first.message.slice(0, 120)}` : ''}`);
      }
    } else {
      ElMessage.error(apiError(result) || `${evidenceKindLabel(kind)}执行失败`);
    }
  } catch (error) {
    ElMessage.error((error as Error)?.message || '质量检查执行失败');
  } finally {
    qaRunning.value = '';
  }
}

function refreshPreview(): void {
  if (!previewUrl.value) return;
  previewKey.value += 1; // 重设 key 强制 iframe 重载（no-store + rev 参数双保险）
}

function onMessage(event: MessageEvent): void {
  const data = event.data as { source?: string; level?: string; message?: string; at?: number };
  if (!data || data.source !== 'yz-game-console') return;
  if (data.level === 'fps') {
    fpsDisplay.value = `FPS ${data.message}`;
    return;
  }
  consoleLines.value.push({ level: data.level || 'log', message: data.message || '', at: data.at || Date.now() });
  if (consoleLines.value.length > 300) consoleLines.value.splice(0, consoleLines.value.length - 300);
}

function handleClose(): void {
  if (dirty.value) {
    ElMessage.warning('有未保存修改，请先保存');
    return;
  }
  props.onClose();
}

let underlayEl: HTMLElement | null = null;
let underlayPrevInert = false;

onMounted(async () => {
  window.addEventListener('message', onMessage);
  // 沉浸隔离：底层页面 hidden + inert，防止穿透与焦点泄漏
  underlayEl = document.querySelector<HTMLElement>('.game-studio-page');
  if (underlayEl) {
    underlayPrevInert = underlayEl.hasAttribute('inert');
    underlayEl.setAttribute('inert', '');
    underlayEl.setAttribute('aria-hidden', 'true');
  }
  document.body.classList.add('yz-game-editor-open');
  await loadFiles();
});

onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage);
  document.body.classList.remove('yz-game-editor-open');
  if (underlayEl) {
    underlayEl.removeAttribute('inert');
    underlayEl.removeAttribute('aria-hidden');
    void underlayPrevInert;
    underlayEl = null;
  }
});
</script>

<style scoped>
.gs-editor-overlay {
  position: fixed;
  inset: 0;
  z-index: 5000;
  display: flex;
  flex-direction: column;
  /* 不透明兜底：即使 CSS 变量缺失也绝不透出底层页面 */
  background: var(--el-fill-color-blank, #f7f8fa);
  /* 与 DramaProductionStudio 同款不透明配方：壁纸/皮肤主题下 --el-bg-color 是半透明
     玻璃色，直接用它会把壁纸透进来；--el-bg-color-overlay（→ --skin-dropdown-bg）
     在皮肤下是不透明表面色，始终实心。 */
  background: color-mix(in srgb, var(--el-bg-color-overlay, #f7f8fa) 96%, var(--el-color-primary, #64748b) 4%);
  isolation: isolate;
  /* Teleport 到 body 后显式可见：即使 body 隔离 class 误留也保证浮层本身显示 */
  visibility: visible;
}

/* 沉浸隔离：盖住底层游戏工作室页面（与 DramaProductionStudio 同方案） */
:global(body.yz-game-editor-open .game-studio-page) {
  visibility: hidden;
}
.gs-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.gs-editor-title { display: flex; align-items: center; gap: 10px; min-width: 0; }
.gs-editor-title strong { font-size: 15px; }
.gs-editor-rev { color: var(--el-text-color-secondary); font-size: 12px; }
.gs-editor-actions { display: flex; gap: 8px; flex: none; }
.gs-editor-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr) minmax(320px, 40%);
}
.gs-file-tree {
  overflow: auto;
  padding: 10px 8px;
  border-right: 1px solid var(--el-border-color-lighter);
}
.gs-tree-group {
  padding: 8px 6px 4px;
  color: var(--el-text-color-placeholder);
  font-size: 11px;
  font-weight: 700;
}
.gs-tree-file {
  display: block;
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--el-text-color-primary);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gs-tree-file:hover { background: var(--el-fill-color-light); }
.gs-tree-file.is-active { background: color-mix(in srgb, #0f9f8f 12%, transparent); color: #0f766e; font-weight: 600; }
.gs-editor-main { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.gs-code-editor { flex: 1; }
.gs-editor-placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.gs-editor-placeholder strong { color: var(--el-text-color-primary); font-size: 13px; }
.gs-editor-placeholder span { font-size: 12px; }
.gs-preview-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-left: 1px solid var(--el-border-color-lighter);
}
.gs-preview-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  border-bottom: 1px solid var(--el-border-color-extra-light);
}
.gs-preview-frame-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #101418;
  overflow: hidden;
}
.gs-preview-frame { width: 100%; height: 100%; border: 0; }
.gs-preview-frame-wrap.is-portrait .gs-preview-frame { width: auto; aspect-ratio: 9 / 16; }
.gs-preview-placeholder { color: rgba(255, 255, 255, 0.55); font-size: 12px; }
.gs-console { height: 180px; display: flex; flex-direction: column; border-top: 1px solid var(--el-border-color-lighter); }
.gs-console-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  font-size: 12px;
  border-bottom: 1px solid var(--el-border-color-extra-light);
}
.gs-console-head strong { font-size: 12px; }
.gs-console-head span { color: var(--el-text-color-secondary); }
.gs-console-list { flex: 1; overflow: auto; padding: 4px 0; font-size: 12px; }
.gs-console-empty { padding: 10px 12px; color: var(--el-text-color-placeholder); }
.gs-console-line { padding: 3px 12px; word-break: break-all; }
.gs-console-line.is-error { color: var(--el-color-danger); }
.gs-console-line.is-warn, .gs-console-line.is-resource, .gs-console-line.is-csp { color: var(--el-color-warning); }
.gs-qa { border-top: 1px solid var(--el-border-color-lighter); }
.gs-qa-toolbar { display: flex; align-items: center; gap: 6px; padding: 6px 12px; flex-wrap: wrap; }
.gs-qa-toolbar strong { font-size: 12px; margin-right: 4px; }
.gs-evidence-list { max-height: 110px; overflow: auto; font-size: 11px; }
.gs-evidence-row { display: flex; align-items: center; gap: 10px; padding: 3px 12px; }
.gs-evidence-kind { color: var(--el-text-color-primary); flex: none; }
.gs-evidence-row.is-passed .gs-evidence-status { color: #0f966e; }
.gs-evidence-row.is-failed .gs-evidence-status { color: var(--el-color-danger); }
.gs-evidence-rev, .gs-evidence-diag { color: var(--el-text-color-secondary); }
.gs-evidence-artifact { color: var(--el-text-color-placeholder); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gs-share-info {
  padding: 4px 12px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
  word-break: break-all;
}
.gs-share-url { font-size: 10px; }
@media (max-width: 1100px) {
  .gs-editor-body { grid-template-columns: 180px minmax(0, 1fr) minmax(280px, 45%); }
}
</style>

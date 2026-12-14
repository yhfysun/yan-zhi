<!--
  ChatTaskChangeSummary.vue — 任务结束后的「本次改了哪些文件」汇总卡

  ★ 为什么存在（2026-10-21 用户实报）：「开发模式修改文件最后不会统计修改了哪些文件、
    哪些内容，人工可以回退确认，就像 trae 一样」。

  ★★ 交互形态（2026-10-21 用户第二次实报：「这个交互模式不太好，应该是预览编辑页面
    看文件修改情况，聊天框只是有文件路径、修改行数；点击预览页面打开文件，还要有个
    全部保存按钮」）：
      · 聊天流里**只做指针**：每行 = 路径 + `+N −M`（+ 写入次数 / 时间），不放 diff；
      · 点一行 → 交给代码工作台的编辑器打开该文件并直接进 diff 视图
        （code.openDiff → CodeEditorArea 里 showDiff=true，复用 AiDiffView 的应用/回退）；
      · 「全部保存」= 把所有待审改动标记为已接受（保留磁盘现状，不重写文件），
        「全部撤销」= 逐个写回 before —— 两者都留在卡片头部（全局操作）。
      · 非代码模式（普通聊天 / 办公模式）没有编辑器可跳转 → 兜底保留原地展开 diff，
        避免"能力倒退"（旧版能看 diff，新版点了没反应是最糟的体验）。

  数据通路：GET /workspace/changes/summary?conversationId=
    → 按路径聚合的 pending 快照（文件数 / 写入次数 / 最新 id / 增删行数）
    → 兜底展开时才取 /workspace/changes/content?id=（大文件正文不进汇总响应）
    → 接受/撤销复用 /changes/:id/{apply,revert}

  ★ 按步骤回滚（2026-12-14）：卡头新增「按步骤回滚」入口 —— 长任务跑偏时用户要的是
    「退回第 N 步重来」，而不是把几十个文件一个个点回退。
      · 入口只在**能确定 taskId** 时出现：组件只有 conversationId，taskId 走
        `GET /llm/conversations/:id/task-status`（活任务优先，否则库里该会话最近一条；
        仓内先例 views/TaskRunWindow.vue:144）。拿不到就不显示，绝不猜任务。
      · 弹窗列出 checkpoints（第 N 步 · 改动 M 处 · 文件 K 个），选中后**二次确认**
        才调 POST /workspace/tasks/:taskId/rollback（回退是危险操作，不能单击即执行）。
      · 成功后刷新汇总，并明确报告 fileCount / changeCount 与失败项（不静默）。
-->
<template>
  <!-- 回滚后待审清单被清空、但仍有失败项时，卡片不能整块消失（否则失败详情没处看） -->
  <div v-if="items.length || showRollbackReport" class="tcs">
    <div v-if="items.length" class="tcs-head">
      <span class="tcs-head-icon" aria-hidden="true">
        <el-icon :size="14"><CircleCheck /></el-icon>
      </span>
      <span class="tcs-heading">
        <span class="tcs-title">本次修改 {{ totalFiles }} 个文件</span>
        <span class="tcs-sub">{{ totalWrites }} 次写入 · 已完成，待确认</span>
      </span>
      <span class="tcs-stat" aria-label="本次代码改动行数">
        <em class="tcs-add">+{{ totalAdded }}</em>
        <em class="tcs-del">−{{ totalDeleted }}</em>
      </span>
      <span class="tcs-spacer" />
      <!-- 操作区独立成组：窄屏时整组换到下一行右对齐，不与标题挤在半行里溢出 -->
      <span class="tcs-actions">
        <el-button size="small" text :loading="loading" @click="load">刷新</el-button>
        <!-- 按步骤回滚：只有拿到本会话最近任务的 taskId 时才出现（接口是任务级的，不能瞎猜） -->
        <el-button
          v-if="taskId"
          size="small"
          :disabled="!!acting || rollingBack"
          :loading="checkpointsLoading"
          @click="openRollback"
        >按步骤回滚</el-button>
        <el-button size="small" type="primary" :loading="savingAll" :disabled="!!acting || rollingBack" @click="saveAll">全部保存</el-button>
        <el-button size="small" :loading="revertingAll" :disabled="!!acting || rollingBack" @click="revertAll">全部撤销</el-button>
      </span>
    </div>

    <div v-if="!items.length && showRollbackReport" class="tcs-rb-bar">
      <el-icon :size="14"><WarningFilled /></el-icon>
      <span class="tcs-rb-bar-text">按步骤回滚有 {{ rollbackResult?.failed.length }} 个文件失败</span>
      <el-button size="small" @click="rollbackOpen = true">查看详情</el-button>
      <el-button size="small" text @click="dismissRollbackReport">知道了</el-button>
    </div>

    <template v-for="it in visibleItems" :key="it.id">
      <div class="tcs-row-wrap">
        <button
          type="button"
          class="tcs-row"
          :title="rowTitle(it)"
          @click="onRowClick(it)"
        >
          <el-icon :size="12" class="tcs-chevron">
            <ArrowDown v-if="!canOpenEditor && expandedId === it.id" />
            <ArrowRight v-else />
          </el-icon>
          <!-- 路径拆成「目录 + 文件名」：窄屏时目录先省略（视觉上省略中段），文件名始终可读 -->
          <code class="tcs-path">
            <span class="tcs-path-dir">{{ splitPath(it.path).dir }}</span>
            <span class="tcs-path-base">{{ splitPath(it.path).base }}</span>
          </code>
          <span class="tcs-stat">
            <em v-if="it.truncated" class="tcs-approx" :title="TRUNCATED_HINT">大改动</em>
            <template v-else>
              <em class="tcs-add">+{{ it.added }}</em>
              <em class="tcs-del">−{{ it.deleted }}</em>
            </template>
          </span>
          <span v-if="it.writes > 1" class="tcs-badge">{{ it.writes }} 次</span>
          <span class="tcs-spacer" />
          <span class="tcs-time">{{ timeLabel(it.lastAt) }}</span>
        </button>
        <button
          v-if="canOpenEditor"
          type="button"
          class="tcs-preview"
          :class="{ active: expandedId === it.id }"
          :aria-label="`${expandedId === it.id ? '收起' : '预览'} ${displayPath(it.path)} 的差异`"
          :title="expandedId === it.id ? '收起差异预览' : '在聊天中预览差异'"
          @click="togglePreview(it)"
        >
          <el-icon :size="13"><View /></el-icon>
        </button>
      </div>

      <!-- 代码模式保留编辑器主入口；这里的预览按钮供聊天流内快速查看。 -->
      <div v-if="expandedId === it.id" class="tcs-row-body">
        <div v-if="detailState[it.id] === 'loading'" class="tcs-empty">加载中…</div>
        <div v-else-if="detailState[it.id] === 'gone'" class="tcs-empty">该修改已处理（或被后续修改覆盖）</div>
        <DiffBody
          v-else-if="detailText[it.id]"
          :diff-text="detailText[it.id]"
          :file-name="displayPath(it.path)"
          plain
        />
        <div v-else class="tcs-empty">（内容无差异）</div>
      </div>
    </template>

    <button
      v-if="hiddenCount || (showAll && items.length > MAX_VISIBLE_ITEMS)"
      type="button"
      class="tcs-more"
      @click="showAll = !showAll"
    >
      <el-icon :size="12"><ArrowDown v-if="!showAll" /><ArrowUp v-else /></el-icon>
      {{ showAll ? '收起文件列表' : `展开其余 ${hiddenCount} 个文件` }}
    </button>

    <!-- 按步骤回滚（P2-5）：把第 N 步及之后的 pending 改动整体恢复，已接受/忽略的不动 -->
    <el-dialog
      v-model="rollbackOpen"
      title="按步骤回滚"
      width="min(520px, 94vw)"
      :close-on-click-modal="false"
      append-to-body
      class="tcs-rollback-dialog"
    >
      <div v-if="checkpointsLoading" class="tcs-empty">加载中…</div>
      <template v-else>
        <el-alert
          v-if="checkpointTotal > 200"
          type="warning"
          :closable="false"
          show-icon
          title="本次改动较多，回滚可能较慢"
          :description="`共 ${checkpointTotal} 处待处理改动，回滚会逐个文件写回/删除，请耐心等待。`"
          class="tcs-rollback-tip"
        />
        <!-- 回滚结果：失败项逐条列出（只报数量 = 用户不知道哪个文件没回成、为什么） -->
        <div v-if="rollbackResult" class="tcs-rb-result">
          <div v-if="rollbackResult.fileCount || rollbackResult.changeCount" class="tcs-rb-result-sum">
            已回滚 {{ rollbackResult.fileCount }} 个文件 / {{ rollbackResult.changeCount }} 处改动
          </div>
          <div v-if="rollbackResult.note" class="tcs-empty">{{ rollbackResult.note }}</div>
          <template v-if="rollbackResult.failed.length">
            <div class="tcs-rb-failed-title">
              以下 {{ rollbackResult.failed.length }} 个文件未能回滚（磁盘内容保持当前状态）：
            </div>
            <ul class="tcs-rb-failed-list">
              <li v-for="f in rollbackResult.failed" :key="f.path" :title="f.path">
                <code class="tcs-rb-failed-path">{{ displayPath(f.path) }}</code>
                <span v-if="f.error" class="tcs-rb-failed-err">{{ f.error }}</span>
              </li>
            </ul>
            <div class="tcs-cp-hint">
              常见原因：文件被占用 / 无写权限。处理后可在下方重新选择步骤再回滚；若已无可用步骤，请手动核对并修正这些文件。
            </div>
          </template>
        </div>

        <div v-if="checkpointsError" class="tcs-empty">
          步骤清单读取失败：{{ checkpointsError }}
          <button type="button" class="tcs-retry" @click="loadCheckpoints(rollbackTaskId)">重试</button>
        </div>
        <div v-else-if="!checkpoints.length" class="tcs-empty">
          该任务没有可回滚的文件改动（可能都已接受 / 忽略，或该任务未改文件）。
        </div>
        <el-radio-group v-else v-model="pickedStep" class="tcs-cp-list">
          <el-radio v-for="cp in checkpoints" :key="cp.step" :value="cp.step" class="tcs-cp-row">
            第 {{ cp.step }} 步 · 改动 {{ cp.changes }} 处 · 文件 {{ cp.files }} 个
          </el-radio>
        </el-radio-group>
        <div v-if="checkpoints.length && !checkpointsError" class="tcs-cp-hint">
          回滚会把第 N 步及之后的改动全部回退（恢复到该步之前，新建文件会被删除）；
          已接受 / 忽略的改动不受影响。仅作用于本任务的 pending 改动，此前任务遗留的变动不动。
        </div>
      </template>
      <template #footer>
        <el-button size="small" @click="rollbackOpen = false">取消</el-button>
        <el-button
          size="small"
          type="warning"
          :disabled="pickedStep === '' || checkpointsLoading || !checkpoints.length"
          :loading="rollingBack"
          @click="doRollback"
        >回滚到第 {{ pickedStep === '' ? 'N' : pickedStep }} 步</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowDown, ArrowRight, ArrowUp, CircleCheck, View, WarningFilled } from '@element-plus/icons-vue';
import { api } from '../../api/client';
import { buildUnifiedDiff } from '../../utils/text-diff';
import { useCodeStore } from '../../stores/code';
import DiffBody from './DiffBody.vue';

const MAX_VISIBLE_ITEMS = 3;
const TRUNCATED_HINT = '改动过多（超过行数统计上限），后端未计算增删行数';

const props = defineProps<{
  /** 会话 id —— 快照按会话归属聚合 */
  conversationId: string;
  /** 会话是否仍在跑：跑的过程中不显示（避免半截清单），结束后加载一次 */
  streaming: boolean;
}>();

interface SummaryItem {
  id: string;
  path: string;
  tool: string;
  writes: number;
  firstAt: number;
  lastAt: number;
  /** 新增行数（后端用 hunk-apply 的 LCS 算，与 diff 口径一致） */
  added: number;
  /** 删除行数 */
  deleted: number;
  /** 文件大到算不了行数（超 LCS 护栏） */
  truncated: boolean;
}

/** GET /workspace/tasks/:taskId/checkpoints 的 items（只含有文件变更的步） */
interface CheckpointItem {
  step: number;
  changes: number;
  files: number;
}

/** POST /workspace/tasks/:taskId/rollback 的返回（无待审改动时只有 ok + note） */
interface RollbackResult {
  ok?: boolean;
  step?: number;
  fileCount?: number;
  changeCount?: number;
  reverted?: Array<{ path: string; action: 'restored' | 'deleted' | 'failed'; error?: string }>;
  failed?: Array<{ path: string; action: 'restored' | 'deleted' | 'failed'; error?: string }>;
  note?: string;
}

const code = useCodeStore();
const items = ref<SummaryItem[]>([]);
const totalFiles = ref(0);
const totalWrites = ref(0);
const totalAdded = ref(0);
const totalDeleted = ref(0);
const loading = ref(false);
const acting = ref<'' | 'apply' | 'revert' | 'all'>('');
const savingAll = ref(false);
const revertingAll = ref(false);
const showAll = ref(false);
/** 聊天流里就地展开预览的文件 id（'' = 全部收起）：一次只开一个，避免多份 diff 同时挂载 */
const expandedId = ref('');
const detailState = reactive<Record<string, 'idle' | 'loading' | 'gone'>>({});
const detailText = reactive<Record<string, string>>({});

/** 按步骤回滚用的状态 */
const taskId = ref('');
const rollbackOpen = ref(false);
const checkpointsLoading = ref(false);
const rollingBack = ref(false);
/** 选中的步骤；'' = 未选（交给 el-radio-group 的 modelValue 类型，避免 null 触发类型告警） */
const pickedStep = ref<number | ''>('');
const checkpoints = ref<CheckpointItem[]>([]);
const checkpointTotal = ref(0);
/** 步骤清单读取失败的原因：空态（真没有）与失败必须分开，不能把失败画成"没有可回滚改动" */
const checkpointsError = ref('');
/** 弹窗打开时锁定的 taskId：回滚后汇总刷新可能换任务，弹窗仍应对同一次操作负责 */
const rollbackTaskId = ref('');
/** 上一次回滚的结果（失败项留在弹窗里逐条展示，不只 toast 一个数量） */
const rollbackResult = ref<{
  step: number;
  fileCount: number;
  changeCount: number;
  failed: Array<{ path: string; error?: string }>;
  note?: string;
} | null>(null);
const showRollbackReport = computed(() => Boolean(rollbackResult.value?.failed.length));

/** 有代码工作台的编辑器可跳转时才走「点开预览」，否则兜底就地展开 */
const canOpenEditor = computed(() => Boolean(code.codeModeActive));

const visibleItems = computed(() =>
  showAll.value ? items.value : items.value.slice(0, MAX_VISIBLE_ITEMS),
);
const hiddenCount = computed(() => Math.max(0, items.value.length - MAX_VISIBLE_ITEMS));
const commonRoot = computed(() => commonDirectory(items.value.map((item) => item.path)));

function normalizedPath(p: string): string {
  return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
}

function commonDirectory(paths: string[]): string {
  if (paths.length < 2) return '';
  const parts = paths.map((p) => normalizedPath(p).split('/').filter(Boolean));
  if (!parts.length) return '';
  let length = Math.min(...parts.map((item) => item.length));
  for (let index = 0; index < length; index += 1) {
    const segment = parts[0][index];
    if (!parts.every((item) => item[index] === segment)) {
      length = index;
      break;
    }
  }
  return parts[0].slice(0, length).join('/');
}

function displayPath(p: string): string {
  const normalized = normalizedPath(p);
  if (!commonRoot.value || normalized === commonRoot.value) return normalized;
  const prefix = `${commonRoot.value}/`;
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized;
}

/**
 * 展示路径拆成目录 / 文件名两段：文件名永远完整可见，目录段在窄屏先被省略号吃掉
 * （CSS text-overflow 作用在目录段上 ⇒ 视觉上是"省略中段"，而不是把文件名也截掉）。
 */
function splitPath(p: string): { dir: string; base: string } {
  const shown = displayPath(p);
  const i = shown.lastIndexOf('/');
  return i < 0 ? { dir: '', base: shown } : { dir: shown.slice(0, i), base: shown.slice(i + 1) };
}

function timeLabel(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function rowTitle(it: SummaryItem): string {
  const stat = it.truncated ? '大改动（行数未统计）' : `+${it.added} −${it.deleted}`;
  const hint = canOpenEditor.value ? '点击在编辑器中查看改动' : '点击展开改动内容';
  return `${it.path}\n${stat} · ${hint}`;
}

async function load() {
  if (!props.conversationId) { items.value = []; return; }
  loading.value = true;
  try {
    const r = await api.get<{
      items: SummaryItem[]; totalFiles: number; totalWrites: number;
      totalAdded?: number; totalDeleted?: number;
    }>(
      `/workspace/changes/summary?conversationId=${encodeURIComponent(props.conversationId)}`,
    );
    if ('error' in r) { items.value = []; return; }
    items.value = Array.isArray(r.data?.items) ? r.data.items : [];
    totalFiles.value = Number(r.data?.totalFiles) || items.value.length;
    totalWrites.value = Number(r.data?.totalWrites) || items.value.length;
    totalAdded.value = Number(r.data?.totalAdded) || items.value.reduce((n, i) => n + (i.added || 0), 0);
    totalDeleted.value = Number(r.data?.totalDeleted) || items.value.reduce((n, i) => n + (i.deleted || 0), 0);
    if (items.value.length <= MAX_VISIBLE_ITEMS) showAll.value = false;
    // 已不存在的行清掉展开态，避免下次同名行带着旧 diff
    if (expandedId.value && !items.value.some((i) => i.id === expandedId.value)) expandedId.value = '';
    // 有改动才需要「按步骤回滚」；任务 id 每次（新任务结束后 load 会再跑）重新确认
    if (items.value.length) void resolveTaskId();
    else taskId.value = '';
  } finally {
    loading.value = false;
  }
}

/**
 * 取「本会话最近一次任务」的 id。
 *
 * ★ 为什么不从 chat store 拿：`stores/chat.ts` 里确实有 convId → taskId 的 Map
 *   （`const taskIds = new Map<string, string>()`，chat.ts:1582），但它是 store setup 内的
 *   局部变量，**没有出现在 return 出去的公开 API 里**（chat.ts:4691 起）——组件拿不到。
 *   臆造一个 `store.currentTaskId` 字段只会在运行时静默得到 undefined。
 *
 * ★ 为什么用 /llm/conversations/:id/task-status：后端语义就是「活任务优先，否则库里
 *   该会话最近一条 llm_task」（llm-task-manager.ts getLatestTaskRowForConversation），
 *   返回 { data: { id, status, step, ... } }；仓内既有先例 views/TaskRunWindow.vue:144。
 */
async function resolveTaskId() {
  if (!props.conversationId) { taskId.value = ''; return; }
  try {
    const r = await api.get<{ id?: string }>(
      `/llm/conversations/${encodeURIComponent(props.conversationId)}/task-status`,
    );
    if ('error' in r) { taskId.value = ''; return; }
    taskId.value = String((r.data as { id?: string } | null)?.id || '').trim();
  } catch {
    taskId.value = '';
  }
}

async function loadCheckpoints(id = rollbackTaskId.value) {
  if (!id) return;
  checkpointsLoading.value = true;
  checkpointsError.value = '';
  try {
    const r = await api.get<{ items?: CheckpointItem[]; total?: number }>(
      `/workspace/tasks/${encodeURIComponent(id)}/checkpoints`,
    );
    if ('error' in r) {
      checkpoints.value = [];
      checkpointTotal.value = 0;
      checkpointsError.value = r.error;
      ElMessage.error(r.error);
      return;
    }
    checkpoints.value = Array.isArray(r.data?.items) ? r.data.items : [];
    checkpointTotal.value = Number(r.data?.total) || 0;
    // 回滚后步骤会变：选中的步号若已不存在就清掉，别让按钮指向旧值
    if (pickedStep.value !== '' && !checkpoints.value.some((cp) => cp.step === pickedStep.value)) {
      pickedStep.value = '';
    }
  } finally {
    checkpointsLoading.value = false;
  }
}

async function openRollback() {
  if (!taskId.value) return;
  rollbackTaskId.value = taskId.value;
  rollbackOpen.value = true;
  pickedStep.value = '';
  rollbackResult.value = null;
  await loadCheckpoints(rollbackTaskId.value);
}

/** 二次确认后才真回退：一次操作会改写/删除多个磁盘文件，必须让用户再看一眼步号 */
async function doRollback() {
  const step = pickedStep.value;
  const id = rollbackTaskId.value;
  if (!id || typeof step !== 'number') return;
  try {
    await ElMessageBox.confirm(
      `会把第 ${step} 步及之后的改动全部回退（恢复到该步之前，新建的文件会被删除）；`
      + '已接受 / 忽略的改动不受影响。此操作会直接改写磁盘文件，确定继续吗？',
      '确认按步骤回滚',
      { type: 'warning', confirmButtonText: '确认回滚', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  rollingBack.value = true;
  try {
    const r = await api.post<RollbackResult>(
      `/workspace/tasks/${encodeURIComponent(id)}/rollback`,
      { step },
    );
    if ('error' in r) {
      rollbackResult.value = { step, fileCount: 0, changeCount: 0, failed: [], note: r.error };
      ElMessage.error(r.error);
      return;
    }
    const data = r.data;
    const fileCount = Number(data?.fileCount) || 0;
    const changeCount = Number(data?.changeCount) || 0;
    const failed = Array.isArray(data?.failed) ? data.failed : [];
    // 后端 fileCount = reverted.length（把失败项也算进去了）→ 成功数要减掉失败数，不能虚报
    const okFiles = Math.max(0, fileCount - failed.length);

    // ★ 先把结果落到 ref **再** load()：回滚后 pending 清单可能被清空，卡片会被 v-if 卸载，
    //   组件一卸载弹窗与失败清单就全丢了（用户看不到是哪些文件失败）。
    if (failed.length) {
      rollbackResult.value = {
        step,
        fileCount: okFiles,
        changeCount,
        failed: failed.map((f) => ({ path: f.path, error: f.error })),
      };
    } else if (!fileCount && !changeCount) {
      rollbackResult.value = {
        step,
        fileCount: 0,
        changeCount: 0,
        failed: [],
        note: data?.note || `第 ${step} 步及之后没有待处理的文件变更`,
      };
    }

    await load(); // 汇总按最新 pending 重建（回退掉的记录后端已置 reverted）
    // 磁盘文件已被改回 / 删除：通知同一任务下的其他改动卡片重新取数。
    // 即使有 failed 项也广播 —— 成功的部分已经变了，卡片必须看到新状态。
    notifyChangesReverted(id);

    if (!fileCount && !changeCount) {
      ElMessage.info(rollbackResult.value?.note || `第 ${step} 步及之后没有待处理的文件变更`);
    } else if (failed.length) {
      pickedStep.value = '';
      await loadCheckpoints(id); // 步骤已被回滚改变，刷新可选清单
      ElMessage.warning(`已回滚 ${okFiles} 个文件；${failed.length} 个失败（详见弹窗）`);
    } else {
      rollbackOpen.value = false;
      rollbackResult.value = null;
      ElMessage.success(`已回滚第 ${step} 步及之后的改动：${okFiles} 个文件 / ${changeCount} 处改动`);
    }
  } finally {
    rollingBack.value = false;
  }
}

/**
 * 广播「本任务的改动已被回退」。
 *
 * ★ 为什么用 window 事件而不是新建一个 store：
 *   回滚入口在汇总卡，需要刷新的却是聊天流里散落的 ChatFileChangeCard，二者没有
 *   父子关系、也没有现成的共享状态；引入新 store 就要多担一份生命周期责任
 *   （谁创建、何时 reset、多个会话并存怎么隔离）。事件把"通知"与"消费"解耦：
 *   谁关心谁自己监听，组件卸载时自己注销，不新增全局单例。
 */
function notifyChangesReverted(id: string): void {
  if (!id) return;
  window.dispatchEvent(new CustomEvent('yz:changes-reverted', { detail: { taskId: id } }));
}

async function ensureDetail(it: SummaryItem) {
  if (detailText[it.id] !== undefined || detailState[it.id] === 'loading') return;
  detailState[it.id] = 'loading';
  const r = await api.get<{ before: string | null; after: string | null }>(
    `/workspace/changes/content?id=${encodeURIComponent(it.id)}`,
  );
  if ('error' in r) {
    detailState[it.id] = 'gone';
    return;
  }
  detailState[it.id] = 'idle';
  detailText[it.id] = buildUnifiedDiff(r.data?.before ?? '', r.data?.after ?? '');
}

/**
 * 点一行：
 *  · 代码模式 → 打开编辑器并直接进 diff（用户要的「点击预览页面打开文件」）；
 *  · 其它模式 → 就地展开（没有编辑器可跳，展开是唯一能看内容的方式）。
 */
function onRowClick(it: SummaryItem) {
  if (canOpenEditor.value) {
    code.openDiff(it.path, it.id);
    return;
  }
  openRow(it);
}

function togglePreview(it: SummaryItem) {
  openRow(it);
}

/** 手风琴展开：再点同一行收起；切到别的行只折叠，已取回的 diff 文本仍缓存 */
function openRow(it: SummaryItem) {
  if (expandedId.value === it.id) { expandedId.value = ''; return; }
  expandedId.value = it.id;
  void ensureDetail(it);
}

/** 失败报告看过后收起；若卡片本身已无待审清单，整块随之消失 */
function dismissRollbackReport() {
  rollbackResult.value = null;
  rollbackOpen.value = false;
}

/** 全部保存 = 全部确认（保留磁盘现状）；与「全部撤销」相对 */
async function saveAll() {
  if (!items.value.length) return;
  try {
    await ElMessageBox.confirm(
      `将保留本次对 ${items.value.length} 个文件的修改（只是确认，不会重写文件内容）。`,
      '全部保存',
      { type: 'info', confirmButtonText: '全部保存', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  savingAll.value = true;
  try {
    const r = await code.applyAiChanges(items.value.map((i) => i.id));
    await load();
    if (r.failed) ElMessage.warning(`已保存 ${r.ok} 个文件，${r.failed} 个失败（可能已被后续修改覆盖）`);
    else ElMessage.success(`已保存 ${r.ok} 个文件的修改`);
  } finally {
    savingAll.value = false;
  }
}

async function revertAll() {
  if (!items.value.length) return;
  try {
    await ElMessageBox.confirm(
      `将撤销本次对 ${items.value.length} 个文件的全部修改（新建文件会被删除），确定吗？`,
      '全部撤销',
      { type: 'warning', confirmButtonText: '全部撤销', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  revertingAll.value = true;
  let ok = 0;
  let failed = 0;
  try {
    for (const it of [...items.value]) {
      const r = await api.post<{ item: unknown }>(`/workspace/changes/${encodeURIComponent(it.id)}/revert`, {});
      if ('error' in r) failed += 1;
      else ok += 1;
    }
  } finally {
    revertingAll.value = false;
    await load();
  }
  if (failed) ElMessage.warning(`已撤销 ${ok} 个文件，${failed} 个失败（可能已被后续修改覆盖）`);
  else ElMessage.success(`已撤销 ${ok} 个文件`);
}

onMounted(() => { if (!props.streaming) void load(); });

// 会话切换 → 重新聚合；跑完的那一刻 → 加载本次清单
watch(() => props.conversationId, () => {
  items.value = [];
  expandedId.value = '';
  taskId.value = '';
  rollbackOpen.value = false;
  rollbackResult.value = null;
  void load();
});
watch(() => props.streaming, (now, before) => {
  if (before && !now) void load();
});
</script>

<style scoped>
.tcs {
  margin: 12px 16px 24px;
  border: 1px solid var(--el-border-color-lighter, #e4e7ed);
  border-radius: 8px;
  background: var(--el-fill-color-blank, #fff);
  overflow: hidden;
}
.tcs-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 8px 10px 8px 12px;
  background: var(--el-fill-color-light, #f5f7fa);
  border-bottom: 1px solid var(--el-border-color-lighter, #e4e7ed);
}
.tcs-head-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex: 0 0 24px;
  border-radius: 6px;
  background: color-mix(in srgb, #22a06b 13%, transparent);
  color: #16835b;
}
.tcs-heading {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.tcs-title { font-size: 13px; font-weight: 600; }
.tcs-sub { font-size: 12px; color: var(--el-text-color-secondary, #909399); }
.tcs-spacer { flex: 1; }
/* 操作区自成一组：桌面端紧跟标题右侧，窄屏整组换行（见媒体查询） */
.tcs-actions { display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.tcs-actions :deep(.el-button + .el-button) { margin-left: 0; }
/* 行数：绿加红减 —— 与 diff 着色一致（此处是"改动量"，不是行情涨跌） */
.tcs-stat { display: inline-flex; align-items: center; gap: 5px; flex: 0 0 auto; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 11px; }
.tcs-add { font-style: normal; color: #22a06b; }
.tcs-del { font-style: normal; color: #e5484d; }
.tcs-approx { font-style: normal; color: var(--el-text-color-secondary, #909399); }
.tcs-row-wrap {
  display: flex;
  align-items: stretch;
  border-top: 1px solid var(--el-border-color-lighter, #e4e7ed);
}
.tcs-row-wrap:first-of-type { border-top: none; }
.tcs-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  padding: 7px 6px 7px 12px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  font: inherit;
  cursor: pointer;
}
.tcs-row:focus-visible,
.tcs-preview:focus-visible,
.tcs-more:focus-visible {
  outline: 2px solid var(--el-color-primary, #409eff);
  outline-offset: -2px;
}
.tcs-row-wrap:hover { background: var(--el-fill-color-light, #f5f7fa); }
.tcs-chevron { color: var(--el-text-color-secondary, #909399); }
.tcs-path {
  display: flex;
  align-items: baseline;
  min-width: 0;
  font-size: 12px;
  font-family: ui-monospace, Menlo, Consolas, monospace;
}
/* 目录段先让位、先省略（文件名保持完整可读）——视觉上等价于"省略中段" */
.tcs-path-dir {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tcs-path-base {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 70%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tcs-badge {
  font-size: 11px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--el-color-primary-light-9, #ecf5ff);
  color: var(--el-color-primary, #409eff);
  white-space: nowrap;
}
.tcs-time { flex: 0 0 auto; font-size: 11px; color: var(--el-text-color-secondary, #909399); }
.tcs-preview {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  flex: 0 0 34px;
  border: 0;
  border-left: 1px solid var(--el-border-color-lighter, #e4e7ed);
  background: transparent;
  color: var(--el-text-color-secondary, #909399);
  cursor: pointer;
}
.tcs-preview:hover,
.tcs-preview.active {
  background: var(--el-color-primary-light-9, #ecf5ff);
  color: var(--el-color-primary, #409eff);
}
.tcs-row-body { padding: 0 12px 8px; }
.tcs-empty { font-size: 12px; color: var(--el-text-color-secondary, #909399); padding: 6px 0; }
.tcs-retry {
  border: 0;
  background: transparent;
  padding: 0 2px;
  cursor: pointer;
  font-size: 12px;
  color: var(--el-color-primary, #409eff);
  text-decoration: underline;
}
/* 回滚失败：卡片在清单被清空后仍保留一条可见入口，失败详情不随卸载丢失 */
.tcs-rb-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 10px 12px;
  color: #b45309;
  background: color-mix(in srgb, #f59e0b 10%, transparent);
}
.tcs-rb-bar-text { flex: 1 1 160px; font-size: 12px; }
.tcs-rb-result {
  margin-bottom: 10px;
  padding: 8px 10px;
  border-radius: 6px;
  background: color-mix(in srgb, #e5484d 7%, transparent);
}
.tcs-rb-result-sum { font-size: 12px; color: var(--el-text-color-regular, #606266); }
.tcs-rb-failed-title { margin-top: 6px; font-size: 12px; font-weight: 600; color: #e5484d; }
.tcs-rb-failed-list {
  margin: 6px 0 0;
  padding-left: 16px;
  max-height: 28vh;
  overflow-y: auto;
}
.tcs-rb-failed-list li { margin: 3px 0; font-size: 12px; line-height: 1.4; }
.tcs-rb-failed-path { font-family: ui-monospace, Menlo, Consolas, monospace; word-break: break-all; }
.tcs-rb-failed-err { margin-left: 6px; color: var(--el-text-color-secondary, #909399); }
.tcs-more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  padding: 8px 12px;
  border: 0;
  border-top: 1px solid var(--el-border-color-lighter, #e4e7ed);
  background: var(--el-fill-color-blank, #fff);
  color: var(--el-text-color-secondary, #606266);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.tcs-more:hover {
  color: var(--el-color-primary, #409eff);
  background: var(--el-fill-color-light, #f5f7fa);
}

/* 按步骤回滚弹窗：步骤可能很多 → 清单内部滚动，不把弹窗撑出屏幕 */
.tcs-rollback-tip { margin-bottom: 10px; }
.tcs-cp-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 46vh;
  overflow-y: auto;
  padding-right: 4px;
}
.tcs-cp-row {
  display: flex;
  width: 100%;
  height: auto;
  margin: 0;
  padding: 6px 4px;
  border-radius: 6px;
}
.tcs-cp-row:hover { background: var(--el-fill-color-light, #f5f7fa); }
.tcs-cp-row :deep(.el-radio__label) { white-space: normal; line-height: 1.4; }
.tcs-cp-hint {
  margin-top: 10px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-secondary, #909399);
}

/* ≤900px：头部新增的「按步骤回滚」等按钮允许换行，避免横向溢出 */
@media (max-width: 900px) {
  .tcs-head {
    flex-wrap: wrap;
    row-gap: 4px;
  }
  .tcs-heading { flex: 1 1 160px; }
  /* 操作按钮整组落到第二行、右对齐：不把标题/行数挤成半行 */
  .tcs-actions {
    flex: 1 1 100%;
    flex-wrap: wrap;
    justify-content: flex-end;
    row-gap: 4px;
  }
}

@media (max-width: 680px) {
  .tcs {
    margin: 10px 8px 20px;
  }
  .tcs-head {
    flex-wrap: wrap;
  }
  .tcs-heading {
    flex: 1 1 160px;
  }
  .tcs-head .el-button {
    margin-left: 0;
  }
  .tcs-time {
    display: none;
  }
  .tcs-cp-list {
    max-height: 40vh;
  }
  .tcs-path-base { max-width: 62%; }
  .tcs-rb-failed-list { max-height: 24vh; }
}
</style>

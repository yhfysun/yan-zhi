<!--
  ChatFileChangeCard.vue — 聊天流内嵌的「模型改了这个文件」diff 卡片

  ★ 为什么存在（2026-10-03 P0）：此前 AI 改文件在消息流里只是一张折叠的工具卡片，
    diff 与「应用/回退」只存在于工作台编辑器的提示条（AiDiffView）—— 用户在对话流里
    无法直接 review。本卡片把 review 搬进聊天流：file_write / file_edit 工具卡片下方
    内联展示 before/after diff + 应用 / 回退按钮（对齐 Cline 的消息内 diff 体验）。

  ★★ 多文件补丁（2026-12-14）：`file_edit` 的 patch 模式一次能改 N 个文件
    （packages/core/src/tool/builtin/file-edit.ts executePatch），落盘后后端按
    `_meta.changes[]` 逐文件写 file_change pending 快照。此前本卡片只拿工具结果里的
    **第一个**路径去查 `/workspace/changes/latest`，其余 N-1 个文件在聊天流里看不见。
    现在：工具结果是多文件补丁（≥2 个 `M/A/D path (+N/-M)` 行）时 → 标题显示「N 个文件」，
    正文换成文件清单，逐行点开该文件的 diff（复用 DiffBody + 既有 apply/revert）。

  ★ 为什么整任务一次取：多文件补丁的 N 个文件是**同一次工具调用**写的，逐个文件调
    `/changes/latest` 就是 N 次串行请求（长任务一轮能改几十个文件，会把聊天流拖住）。
    `/workspace/changes/task/:taskId/diff` 一次返回整任务按路径取最新的 before/after
    （后端已用 diffStatLines 算好 added/deleted），所有卡片共享同一份带 TTL 的缓存，
    并发挂载时只发一次请求。

  ★ 为什么不做「全部接受 / 全部回退」：批量写盘不可逆，一次点击就同时覆盖/删除 N 个文件，
    用户没有逐文件复核机会，失败也无法定位。本轮只做「查看 + 逐个处理」，逐行展开逐文件决定。

  数据通路（两条，互斥）：
    多文件：对话 → GET /llm/conversations/:id/task-status 拿 taskId（缓存）
            → GET /workspace/changes/task/:taskId/diff（缓存）→ 按补丁路径过滤
    单文件：GET /workspace/changes/latest?conversationId=&path=（保持既有行为，严格回归）
            → buildUnifiedDiff → DiffBody(plain)。应用/回退复用 /changes/:id/{apply,revert}。
-->
<template>
  <div class="cfc">
    <div class="cfc-head" @click="open = !open">
      <el-icon :size="13" class="cfc-dot">
        <CircleCheck v-if="state === 'idle'" />
        <Loading v-else-if="state === 'loading'" class="is-loading" />
        <WarningFilled v-else-if="state === 'error'" />
        <CircleClose v-else-if="state === 'gone'" />
        <Document v-else />
      </el-icon>

      <!-- 多文件补丁：标题只给数量，正文是文件清单。
           数量在 setup 阶段同步识别（见 script 里的 patchGroupOf 预判），首帧就是「N 个文件」，
           不会先渲染成单文件再跳过来（那会造成标题/高度抖动）。 -->
      <template v-if="multi">
        <code class="cfc-path cfc-path-multi" :title="multiTitle">{{ patchPaths.length }} 个文件</code>
        <span v-if="multiStat" class="cfc-stat" :title="`本次补丁合计 +${multiStat.added} −${multiStat.deleted} 行`">
          <em class="cfc-add">+{{ multiStat.added }}</em>
          <em class="cfc-del">−{{ multiStat.deleted }}</em>
        </span>
      </template>

      <!-- 单文件：保持既有展示（路径 + ±行数 + 次数 + 新文件标签） -->
      <template v-else>
        <code class="cfc-path" :title="change?.path || path">{{ fileName }}</code>
        <span v-if="change" class="cfc-stat">
          <em class="cfc-add">+{{ stat.added }}</em>
          <em class="cfc-del">−{{ stat.deleted }}</em>
        </span>
        <span v-if="change && change.count > 1" class="cfc-count">{{ change.count }} 次修改</span>
        <span v-if="change && change.tool === 'file_write' && isNewFile" class="cfc-tag">新文件</span>
      </template>

      <!-- 取数失败：行内给「重试」，原因放 title（不能只留在控制台，也不能伪装成"没有改动"） -->
      <template v-if="state === 'error'">
        <span class="cfc-err" :title="errorMsg">读取失败</span>
        <button type="button" class="cfc-retry" :title="errorMsg" @click.stop="retryLoad">重试</button>
      </template>

      <!-- 回滚广播后重取：内容确实变了才出现的轻提示，3s 自动消失 -->
      <span v-if="justRefreshed" class="cfc-flash">已刷新</span>

      <span class="cfc-spacer" />
      <el-icon :size="12" class="cfc-chevron">
        <ArrowDown v-if="open" /><ArrowRight v-else />
      </el-icon>
    </div>

    <!-- 多文件补丁：清单 + 逐行展开（不做批量接受，见文件头注释） -->
    <div v-if="multi" v-show="open" class="cfc-body">
      <!-- 清单到达前用固定高度骨架占位：卡片高度稳定，不发生"先缩后撑" -->
      <div v-if="multiLoading" class="cfc-skeleton" role="status" aria-label="正在读取文件改动">
        <span v-for="i in multiSkeletonRows" :key="i" class="cfc-skeleton-row" />
      </div>
      <ChatMultiFileChangeList
        v-else-if="multiItems.length"
        :items="multiItems"
        @acted="onMultiFileActed"
      />
      <div v-else-if="state === 'error'" class="cfc-empty">
        读取改动失败：{{ errorMsg }}（可点上方「重试」）
      </div>
      <div v-else class="cfc-empty">这批文件的改动已处理完毕（或被后续修改覆盖）</div>
      <div v-if="multiItems.length && omittedCount > 0" class="cfc-empty">{{ omittedNote }}</div>
    </div>

    <!-- 单文件：保持既有实现（同一接口、同一个 diff 组件、同样的接受/回退） -->
    <div v-else v-show="open && change" class="cfc-body">
      <DiffBody
        v-if="diffText && !isNewFile"
        :diff-text="diffText"
        :file-name="fileName"
        plain
        apply-hunks
        @apply-hunks="applyHunks"
      />
      <DiffBody v-else-if="diffText" :diff-text="diffText" :file-name="fileName" plain />
      <div v-else class="cfc-empty">（内容无差异）</div>
      <div v-if="change" class="cfc-actions">
        <el-button size="small" type="primary" :loading="acting === 'apply'" :disabled="!!acting" @click="act('apply')">接受修改</el-button>
        <el-button size="small" :loading="acting === 'revert'" :disabled="!!acting" @click="act('revert')">回退</el-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onBeforeUnmount, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { CircleCheck, CircleClose, Document, Loading, ArrowDown, ArrowRight, WarningFilled } from '@element-plus/icons-vue';
import type { Message } from '@yan-zhi/shared/types';
import { api } from '../../api/client';
import { buildUnifiedDiff } from '../../utils/text-diff';
import { normalizePath } from '../../utils/file-open';
import { buildToolResultIndex } from '../../utils/tool-result';
import { useChatStore } from '../../stores/chat';
import DiffBody from './DiffBody.vue';
import ChatMultiFileChangeList from './ChatMultiFileChangeList.vue';

interface SingleChange {
  id: string;
  path: string;
  tool: string;
  createdAt: number;
  before: string | null;
  after: string | null;
  count: number;
}

/** 后端 GET /workspace/changes/task/:taskId/diff 的 item（按路径取最新 pending） */
interface TaskDiffItem {
  path: string;
  changeId: string;
  status?: 'added' | 'deleted' | 'modified';
  before?: string | null;
  after?: string | null;
  /** 后端 diffStatLines 已算好的增删行数；超大文件不给 */
  added?: number | null;
  deleted?: number | null;
  truncated?: boolean;
  sizeTooLarge?: boolean;
}

const props = defineProps<{
  /** 目标文件绝对路径（来自工具结果文本里的第一个路径） */
  path: string;
  /** 会话 id —— 快照按会话归属反查，避免跨会话串数据 */
  conversationId: string;
}>();

const emit = defineEmits<{ (e: 'acted', kind: 'apply' | 'revert'): void }>();

const state = ref<'idle' | 'loading' | 'gone' | 'error'>('idle');
/** 取数失败的原因（state === 'error' 时展示，title 里给全文） */
const errorMsg = ref('');
const open = ref(false);
/** 首次成功取数后自动展开一次；之后用户手动收起就不该被刷新强行拉开 */
const autoOpened = ref(false);
const acting = ref<'apply' | 'revert' | ''>('');
const change = ref<SingleChange | null>(null);
/** 本卡片所属任务的 id（多文件补丁路径解析后记住；单文件路径可以为空，事件里现查） */
const cardTaskId = ref('');

/** 多文件补丁：本次调用涉及的全部路径（来自工具结果，setup 阶段同步识别），与后端待审清单过滤后的条目 */
const patchPaths = ref<string[]>([]);
const multiItems = ref<TaskDiffItem[]>([]);
/** 是否已经成功按多文件形态渲染过一次：一旦是，就绝不再降级回"单文件"（哪怕清单被清空） */
const multiResolved = ref(false);
/** 整任务 diff 的顶层 truncated：有文件因体积护栏没随清单返回（区别于"已无待审修改"） */
const multiBytesTruncated = ref(false);

/**
 * 多文件形态只看补丁路径数：数量**同步**可知，因此首帧就能画「N 个文件」；
 * 清单条目异步填入。刷新期间保留上一次形态，绝不先塌回"单文件"再跳回来。
 */
const multi = computed(() => patchPaths.value.length >= 2);
/** 清单还没到（首次/刷新且无旧数据）→ 骨架；已有旧数据时继续显示旧清单，避免闪空 */
const multiLoading = computed(() => state.value === 'loading' && multiItems.value.length === 0);
const multiSkeletonRows = 2; // 固定行数 → 卡片高度稳定
const omittedCount = computed(() => Math.max(0, patchPaths.value.length - multiItems.value.length));
const omittedNote = computed(() => {
  if (!omittedCount.value) return '';
  return multiBytesTruncated.value
    ? `另有 ${omittedCount.value} 个文件改动过大，未随清单返回（可在工作台 / 编辑器中查看）`
    : `另有 ${omittedCount.value} 个文件已无待审修改`;
});

/** 回滚广播后的「已刷新」轻提示（3s 自动消失；定时器随组件卸载清理） */
const justRefreshed = ref(false);
let refreshedTimer: ReturnType<typeof setTimeout> | null = null;
function flashRefreshed(): void {
  justRefreshed.value = true;
  if (refreshedTimer) clearTimeout(refreshedTimer);
  refreshedTimer = setTimeout(() => {
    justRefreshed.value = false;
    refreshedTimer = null;
  }, 3000);
}

const fileName = computed(() => (change.value?.path || props.path || '').split(/[\\/]/).pop() || '');
const isNewFile = computed(() => change.value?.before == null);
const diffText = computed(() => (change.value ? buildUnifiedDiff(change.value.before ?? '', change.value.after ?? '') : ''));
const stat = computed(() => {
  let added = 0, deleted = 0;
  for (const line of diffText.value.split('\n')) {
    if (line.startsWith('@@')) continue;
    if (line.startsWith('+')) added++;
    else if (line.startsWith('-')) deleted++;
  }
  return { added, deleted };
});

/** 多文件总计：只有后端对**每个**文件都给了行数才显示；缺一个就整个不显示（不瞎猜） */
const multiStat = computed(() => {
  if (!multiItems.value.length) return null;
  let added = 0, deleted = 0;
  for (const it of multiItems.value) {
    // truncated（超 LCS 护栏）后端按 0 返回，计入会得到假的合计 → 整条合计不显示
    if (it.sizeTooLarge || it.truncated) return null;
    if (typeof it.added !== 'number' || typeof it.deleted !== 'number') return null;
    added += it.added;
    deleted += it.deleted;
  }
  return { added, deleted };
});

const multiTitle = computed(() => [
  patchPaths.value.join('\n'),
  multiBytesTruncated.value ? '\n（部分文件体积过大，未随清单返回）' : '',
].join(''));

// ============================================================
// 多文件补丁识别 + 整任务 diff（带 TTL 的进程内缓存，避免卡片数 × 请求数）
// ============================================================

function normPath(p: string): string {
  return normalizePath(p).split('\\').join('/').replace(/\/+$/, '');
}

/**
 * 补丁结果里每个文件的摘要行：`M C:\dir\a.ts (+5/-2)` / `A ...` / `D ...`
 * （见 packages/core/src/tool/builtin/apply-patch.ts summarizeOp）。
 * 允许路径含空格：非贪婪收到 ` (+N/-M)` 之前。
 */
const PATCH_PATH_LINE_RE = /^[MAD]\s+(.+?)\s+\(\+\d+\/-\d+\)\s*$/gm;

function patchPathsOfText(text: string): string[] {
  const out: string[] = [];
  PATCH_PATH_LINE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PATCH_PATH_LINE_RE.exec(text)) !== null) {
    const p = String(m[1] || '').trim();
    if (p) out.push(p);
  }
  return out;
}

const chat = useChatStore();

/**
 * 工具结果文本 → 多文件补丁分组（key = 补丁里的第一个路径）。
 *
 * ★ 为什么要读工具结果：ChatMessageList 只把结果文本里的**第一个**路径作为 `path` 传进来，
 *   卡片拿不到完整结果。这里直接复用聊天流的工具结果索引（useChat 同源，纯函数构建），
 *   按「补丁的第一行路径 === 本卡片的 path」定位是哪一次 apply_patch 调用的产物。
 * ★ 按 messages 数组引用缓存：流式每帧会换数组引用 → 过期缓存自动失效，且共用一次遍历。
 */
const patchGroupCache = new WeakMap<Message[], Map<string, string[]>>();

function patchGroupOf(path: string): string[] | null {
  const messages = chat.currentMessages as Message[];
  if (!Array.isArray(messages) || !messages.length) return null;
  let index = patchGroupCache.get(messages);
  if (!index) {
    index = new Map<string, string[]>();
    for (const entry of buildToolResultIndex(messages).values()) {
      const text = entry.content;
      // 廉价前置过滤：只有补丁成功结果才可能有多行 M/A/D 摘要
      if (!text || !text.includes('Successfully applied patch')) continue;
      const paths = patchPathsOfText(text);
      if (paths.length < 2) continue;
      const first = normPath(paths[0]);
      if (first && !index.has(first)) index.set(first, paths);
    }
    patchGroupCache.set(messages, index);
  }
  const target = normPath(path);
  const direct = index.get(target);
  if (direct) return direct;
  // 路径含空格时 detectPath 会在空格处截断 props.path → 用前缀兜底匹配第一条
  for (const [first, paths] of index) {
    if (first.startsWith(`${target} `) || first.startsWith(`${target}/`)) return paths;
  }
  return null;
}

const TASK_ID_TTL_MS = 5000;
const TASK_DIFF_TTL_MS = 8000;
const CACHE_MAX = 60;

/** 任务 id 的查询结果：error 非空 = 请求失败（可重试）；id 为空 = 确实没有任务（正常回退单文件） */
interface TaskIdLookup { id: string | null; error: string | null }
/** 整任务 diff 的查询结果；truncated = 有文件因体积护栏未随清单返回 */
interface TaskDiffLookup { items: TaskDiffItem[]; truncated: boolean; error: string | null }

const taskIdCache = new Map<string, { at: number; promise: Promise<TaskIdLookup> }>();
const taskDiffCache = new Map<string, { at: number; promise: Promise<TaskDiffLookup> }>();

/** 会话 → 最近一次任务的 id（后端 /llm/conversations/:id/task-status：活任务优先，否则库里最近一条） */
function resolveTaskId(conversationId: string): Promise<TaskIdLookup> {
  const hit = taskIdCache.get(conversationId);
  if (hit && Date.now() - hit.at < TASK_ID_TTL_MS) return hit.promise;
  if (taskIdCache.size >= CACHE_MAX) taskIdCache.clear();
  const promise = (async (): Promise<TaskIdLookup> => {
    const r = await api.get<{ id?: string }>(`/llm/conversations/${encodeURIComponent(conversationId)}/task-status`);
    if ('error' in r) return { id: null, error: r.error };
    const id = String((r.data as { id?: string } | null)?.id || '').trim();
    return { id: id || null, error: null };
  })().catch((): TaskIdLookup => ({ id: null, error: '任务信息读取失败' }));
  taskIdCache.set(conversationId, { at: Date.now(), promise });
  return promise;
}

/** 整任务待审 diff（一次请求拿全套；卡片并发挂载共享同一 promise） */
function loadTaskDiff(taskId: string): Promise<TaskDiffLookup> {
  const hit = taskDiffCache.get(taskId);
  if (hit && Date.now() - hit.at < TASK_DIFF_TTL_MS) return hit.promise;
  if (taskDiffCache.size >= CACHE_MAX) taskDiffCache.clear();
  const promise = (async (): Promise<TaskDiffLookup> => {
    const r = await api.get<{ items?: TaskDiffItem[]; truncated?: boolean }>(
      `/workspace/changes/task/${encodeURIComponent(taskId)}/diff`,
    );
    if ('error' in r) return { items: [], truncated: false, error: r.error };
    return {
      items: Array.isArray(r.data?.items) ? r.data.items : [],
      truncated: Boolean(r.data?.truncated),
      error: null,
    };
  })().catch((): TaskDiffLookup => ({ items: [], truncated: false, error: '改动清单读取失败' }));
  taskDiffCache.set(taskId, { at: Date.now(), promise });
  return promise;
}

/** 从整任务 diff 里只挑本次补丁涉及的文件，并保持补丁里的顺序 */
function pickPatchItems(all: TaskDiffItem[], paths: string[]): TaskDiffItem[] {
  const byPath = new Map<string, TaskDiffItem>();
  for (const it of all) {
    if (!it?.path) continue;
    byPath.set(normPath(it.path), it);
  }
  const out: TaskDiffItem[] = [];
  for (const p of paths) {
    const it = byPath.get(normPath(p));
    if (it) out.push(it);
  }
  return out;
}

/**
 * 让本任务的整任务 diff 缓存失效。
 *
 * ★ 为什么必须显式失效：`taskDiffCache` 是 8s TTL 的**结果**缓存 —— 回滚改的正是它缓存
 *   的那份 before/after，不删的话刷新后拿到的还是旧数据，卡片看起来"没反应"。
 */
function invalidateTaskDiff(taskId: string): void {
  taskDiffCache.delete(taskId);
}

/** 取数：首次挂载与回滚后的刷新共用同一条通路（多文件 → 单文件，行为与改动前一致） */
let loadSeq = 0;

async function loadChange(): Promise<void> {
  const seq = ++loadSeq;
  if (!props.path || !props.conversationId) { state.value = 'gone'; return; }
  state.value = 'loading';
  errorMsg.value = '';
  // ★ 刷新时**不清** change / multiItems：等新数据回来再替换。
  //   清空会让卡片先塌成空卡再撑开（回滚后尤其明显），也会把「N 个文件」闪回单文件。

  // ① 本次调用是不是多文件补丁？是 → 一次请求取整任务 diff，按补丁路径过滤
  const group = patchGroupOf(props.path);
  if (group) {
    // 形态先定下来（同步）：标题立刻是「N 个文件」，清单随后填入
    patchPaths.value = group;
    const task = await resolveTaskId(props.conversationId);
    if (seq !== loadSeq) return; // 期间又刷新了一次：丢弃这次结果
    if (task.error) {
      // 任务接口失败（网络 / 服务端）→ 留在这里可重试，不静默降级成"单文件"或"没有改动"
      state.value = 'error';
      errorMsg.value = task.error;
      return;
    }
    if (task.id) {
      cardTaskId.value = task.id;
      const res = await loadTaskDiff(task.id);
      if (seq !== loadSeq) return;
      if (res.error) {
        state.value = 'error';
        errorMsg.value = res.error;
        return;
      }
      const items = pickPatchItems(res.items, group);
      multiBytesTruncated.value = res.truncated;
      // 以前渲染过清单 → 这次空了也保持多文件形态（显示"已处理完毕"），不跳回单文件
      if (items.length || multiResolved.value) {
        multiResolved.value = true;
        multiItems.value = items;
        state.value = items.length ? 'idle' : 'gone';
        if (items.length && !autoOpened.value) { open.value = true; autoOpened.value = true; }
        return;
      }
    }
    // 任务 diff 里找不到这批文件（旧任务 / 已被处理 / 接口不可用）→ 落回单文件逻辑，绝不空卡
    patchPaths.value = [];
  } else if (patchPaths.value.length) {
    patchPaths.value = [];
    multiBytesTruncated.value = false;
  }

  // ② 单文件（或回退）：与改动前完全一致
  const r = await api.get<SingleChange>(
    `/workspace/changes/latest?conversationId=${encodeURIComponent(props.conversationId)}&path=${encodeURIComponent(props.path)}`,
  );
  if (seq !== loadSeq) return;
  if ('error' in r) {
    // 404 = 没有待审快照（已被处理 / 已审计收口）→ 卡片自然退化成一行；
    // 其它（网络 / 5xx）→ 必须让用户看到并能重试，不能伪装成"没有改动"
    if (r.status === 404) { state.value = 'gone'; change.value = null; }
    else { state.value = 'error'; errorMsg.value = r.error; }
    return;
  }
  change.value = r.data;
  state.value = 'idle';
  if (!autoOpened.value) { open.value = true; autoOpened.value = true; }
}

/** 刷新前后比对的「内容签名」：只有内容真的变了才提示「已刷新」 */
function contentSignature(): string {
  if (multiItems.value.length) {
    const itemSig = multiItems.value
      .map((it) => `${it.changeId}/${it.path}/${it.added ?? '?'}/${it.deleted ?? '?'}`)
      .join('|');
    return `multi:${patchPaths.value.length}:${itemSig}`;
  }
  if (change.value) {
    return `single:${change.value.id}/${change.value.count}/${(change.value.before ?? '').length}/${(change.value.after ?? '').length}`;
  }
  return `none:${state.value}`;
}

/**
 * 监听「某任务被按步骤回滚」的全局事件（onMounted 注册 / onBeforeUnmount 注销）。
 *
 * ★ 为什么用事件而不是引入新 store：改动卡片是聊天流里散落的叶子组件，和「按步骤回滚」
 *   汇总卡没有父子关系，也没有现成的共享状态；window 事件把"通知"与"消费"解耦 ——
 *   每个卡片自己判断 taskId 是否匹配、自己重新取数，监听器的生命周期完全由组件自己管
 *   （卸载即注销，不留全局悬挂监听，也不需要多一份 store 的 reset 责任）。
 */
function onChangesReverted(ev: Event): void {
  const detail = (ev as CustomEvent<{ taskId?: string }>).detail;
  const eventTaskId = String(detail?.taskId || '').trim();
  if (!eventTaskId) return;
  void (async () => {
    // 自己的 taskId 可能还没解析（单文件路径不解析）→ 现查一次再比对。
    // 只有"本来不知道 taskId"时才让 task-status 缓存失效：回滚不会改变"本会话最近任务"，
    // 每张卡片都清一次只会引发一轮重复请求。
    if (!cardTaskId.value) taskIdCache.delete(props.conversationId);
    const own = cardTaskId.value || (await resolveTaskId(props.conversationId)).id;
    if (!own || own !== eventTaskId) return; // 别的任务的回滚：不动自己
    cardTaskId.value = own;
    invalidateTaskDiff(own);
    const before = contentSignature();
    await loadChange();
    // 内容确实变了才提示：没变（例如回滚没触及本卡的文件）就别制造噪音
    if (state.value !== 'error' && contentSignature() !== before) flashRefreshed();
  })();
}

/** 行内重试：清掉失败缓存（TTL 内的失败 promise 不能复用），重新走整条取数通路 */
function retryLoad(): void {
  taskIdCache.delete(props.conversationId);
  if (cardTaskId.value) invalidateTaskDiff(cardTaskId.value);
  void loadChange();
}

// ★ 多文件形态在 setup 阶段**同步**识别（共用 messages 数组的索引缓存，微秒级）：
//   首帧就是「N 个文件」，不存在"先画单文件、后跳 N 个"的中间态。
if (props.path) {
  const detected = patchGroupOf(props.path);
  if (detected) patchPaths.value = detected;
}

onMounted(() => {
  // 监听先于取数注册：挂载瞬间发生的回滚也不能漏
  window.addEventListener('yz:changes-reverted', onChangesReverted);
  void loadChange();
});

onBeforeUnmount(() => {
  window.removeEventListener('yz:changes-reverted', onChangesReverted);
  if (refreshedTimer) { clearTimeout(refreshedTimer); refreshedTimer = null; }
});

/** 多文件清单里某个文件被单独接受/回退后，从清单里移除（剩余文件继续可处理） */
function onMultiFileActed(changeId: string, kind: 'apply' | 'revert') {
  multiItems.value = multiItems.value.filter((it) => it.changeId !== changeId);
  // 清单已变：让整任务 diff 的 TTL 缓存失效，下一次（回滚事件 / 重新展开）别拿到已处理的旧条目
  if (cardTaskId.value) invalidateTaskDiff(cardTaskId.value);
  if (!multiItems.value.length) state.value = 'gone';
  emit('acted', kind);
}

/** hunk 级选择性接受（P2-2）：选中的块套用 after，未选中的回退 before */
async function applyHunks(ranges: Array<{ newStart: number; newEnd: number }>) {
  if (!change.value) return;
  acting.value = 'apply';
  try {
    const r = await api.post<{ item: unknown; applied: number }>(
      `/workspace/changes/${change.value.id}/apply-hunks`,
      { hunks: ranges },
    );
    if ('error' in r) {
      ElMessage.error(r.error);
      return;
    }
    ElMessage.success(`已接受 ${r.data.applied} 个修改块（其余回退到修改前）`);
    change.value = null;
    state.value = 'gone';
    emit('acted', 'apply');
  } finally {
    acting.value = '';
  }
}

async function act(kind: 'apply' | 'revert') {
  if (!change.value) return;
  acting.value = kind;
  try {
    const r = await api.post<{ item: unknown; deleted?: boolean }>(`/workspace/changes/${change.value.id}/${kind}`, {});
    if ('error' in r) {
      ElMessage.error(r.error);
      return;
    }
    ElMessage.success(kind === 'apply' ? '已接受模型修改' : '已回退到修改前');
    change.value = null;
    state.value = 'gone';
    emit('acted', kind);
  } finally {
    acting.value = '';
  }
}
</script>

<style scoped>
.cfc { margin: 6px 0; border: 1px solid color-mix(in srgb, var(--color-primary, #4f46e5) 18%, transparent); border-radius: 8px; overflow: hidden; background: color-mix(in srgb, var(--color-primary, #4f46e5) 3%, transparent); }
.cfc-head { display: flex; align-items: center; gap: 6px; padding: 6px 10px; cursor: pointer; font-size: 12px; color: var(--color-text-secondary); }
.cfc-head:hover { background: color-mix(in srgb, var(--color-primary, #4f46e5) 6%, transparent); }
.cfc-dot { color: var(--color-primary, #4f46e5); }
.cfc-path { font-size: 12px; color: var(--color-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 45%; }
.cfc-path-multi { max-width: none; }
.cfc-stat em { font-style: normal; margin-right: 4px; font-family: monospace; }
.cfc-add { color: #22a06b; }
.cfc-del { color: #e5484d; }
.cfc-count, .cfc-tag { font-size: 11px; padding: 0 6px; border-radius: 8px; background: color-mix(in srgb, var(--color-primary, #4f46e5) 12%, transparent); }
.cfc-spacer { flex: 1; }
.cfc-chevron { color: var(--color-text-secondary); }
.cfc-body { border-top: 1px solid color-mix(in srgb, var(--color-primary, #4f46e5) 12%, transparent); padding: 8px 10px; min-width: 0; }
.cfc-actions { display: flex; gap: 8px; margin-top: 8px; justify-content: flex-end; }
.cfc-empty { font-size: 12px; color: var(--color-text-secondary); padding: 4px 0; }
.cfc-err { flex: 0 0 auto; font-size: 11px; color: #e5484d; }
.cfc-retry {
  flex: 0 0 auto;
  border: 0;
  background: transparent;
  padding: 0 2px;
  cursor: pointer;
  font-size: 11px;
  color: var(--color-primary, #4f46e5);
  text-decoration: underline;
}
.cfc-flash {
  flex: 0 0 auto;
  font-size: 11px;
  padding: 0 6px;
  border-radius: 8px;
  background: color-mix(in srgb, #22a06b 14%, transparent);
  color: #16835b;
}
/* 清单骨架：固定高度占位，避免"先缩后撑"的高度抖动 */
.cfc-skeleton { display: flex; flex-direction: column; gap: 6px; padding: 3px 0; }
.cfc-skeleton-row {
  height: 13px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--color-text-secondary, #64748b) 14%, transparent);
  animation: cfc-pulse 1.2s ease-in-out infinite;
}
.cfc-skeleton-row:last-child { width: 64%; }
@keyframes cfc-pulse { 0%, 100% { opacity: 0.45; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .cfc-skeleton-row { animation: none; } }

/* 移动端（≤900px）：标题不横向溢出；路径截断交给省略号 */
@media (max-width: 900px) {
  .cfc-head { flex-wrap: wrap; row-gap: 2px; }
  .cfc-path { max-width: 100%; flex: 1 1 160px; }
  .cfc-stat, .cfc-count, .cfc-tag { flex: 0 0 auto; }
}
</style>

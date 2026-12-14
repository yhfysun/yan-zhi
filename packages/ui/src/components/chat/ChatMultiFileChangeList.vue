<!--
  ChatMultiFileChangeList.vue — 多文件补丁（apply_patch）的「文件清单 + 逐行展开」正文

  ★ 为什么存在（多文件补丁只显示第一个文件）：`file_edit` 的 patch 模式一次能改 N 个文件
    （见 packages/core/src/tool/builtin/file-edit.ts executePatch），落盘后后端按 `_meta.changes[]`
    逐文件写 file_change pending 快照。此前 ChatFileChangeCard 只拿工具结果里的**第一个**路径去查
    `/workspace/changes/latest`，其余文件在聊天流里彻底看不见。

  ★ 数据来源：由 ChatFileChangeCard 调 **一次** `GET /workspace/changes/task/:taskId/diff` 取回
    整任务按路径取最新的 before/after（含后端算好的 added/deleted），再按本次补丁的路径清单
    过滤后传进来。本组件**不发任何清单请求**（避免 N 次串行请求）。

  ★ 为什么不做「全部接受 / 全部回退」：批量写盘不可逆 —— 一次点击就把 N 个文件的内容（或删除）
    同时落到磁盘，用户没有逐文件复核的机会，出错也定位不到是哪一行。本轮只做「查看 + 逐个处理」：
    点一行展开该文件 diff（复用 DiffBody + 既有 /changes/:id/{apply,revert}），一个文件一次决定。

  组件模板里用到的 DiffBody / 图标均**显式 import**（本仓踩过"没 import 静默不渲染"事故）。
-->
<template>
  <div class="mfc">
    <div v-for="it in items" :key="it.changeId" class="mfc-item">
      <button
        type="button"
        class="mfc-row"
        :title="rowTitle(it)"
        :aria-expanded="expandedKey === it.changeId"
        @click="toggle(it)"
      >
        <el-icon :size="12" class="mfc-chevron">
          <ArrowDown v-if="expandedKey === it.changeId" /><ArrowRight v-else />
        </el-icon>
        <!-- 路径拆成「目录 + 文件名」：窄屏时目录先省略（视觉上省略中段），文件名始终可读 -->
        <code class="mfc-path">
          <span class="mfc-path-dir">{{ splitPath(it.path).dir }}</span>
          <span class="mfc-path-base">{{ splitPath(it.path).base }}</span>
        </code>
        <span v-if="statusLabel(it)" class="mfc-tag">{{ statusLabel(it) }}</span>
        <span class="mfc-stat">
          <em v-if="it.sizeTooLarge" class="mfc-approx" :title="SIZE_TOO_LARGE_HINT">行数未统计</em>
          <em v-else-if="it.truncated" class="mfc-approx" :title="TRUNCATED_HINT">大改动</em>
          <template v-else-if="hasStat(it)">
            <em class="mfc-add">+{{ it.added }}</em>
            <em class="mfc-del">−{{ it.deleted }}</em>
          </template>
        </span>
      </button>

      <!-- 手风琴：同一时刻只挂一个 DiffBody —— 大 diff 的 DOM 行数很可观，
           同时展开多行会让对话流明显卡顿。切行只折叠，已加载的 diff 文本仍缓存。 -->
      <div v-if="expandedKey === it.changeId" class="mfc-body">
        <div v-if="loading[it.changeId]" class="mfc-empty">加载中…</div>
        <div v-else-if="loadError[it.changeId]" class="mfc-empty">
          读取该文件差异失败：{{ loadError[it.changeId] }}
          <button type="button" class="mfc-retry" @click="loadContent(it, true)">重试</button>
        </div>
        <div v-else-if="gone[it.changeId]" class="mfc-empty">该修改已处理（或被后续修改覆盖）</div>
        <DiffBody
          v-else-if="diffText[it.changeId]"
          :diff-text="diffText[it.changeId]"
          :file-name="baseNameOf(it.path)"
          plain
        />
        <div v-else class="mfc-empty">（内容无差异）</div>
        <div class="mfc-actions">
          <el-button
            size="small"
            type="primary"
            :loading="actingId === it.changeId && actingKind === 'apply'"
            :disabled="!!actingId"
            @click="act(it, 'apply')"
          >接受此文件</el-button>
          <el-button
            size="small"
            :loading="actingId === it.changeId && actingKind === 'revert'"
            :disabled="!!actingId"
            @click="act(it, 'revert')"
          >回退此文件</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { ArrowDown, ArrowRight } from '@element-plus/icons-vue';
import { api } from '../../api/client';
import { buildUnifiedDiff } from '../../utils/text-diff';
import { baseNameOf, normalizePath } from '../../utils/file-open';
import DiffBody from './DiffBody.vue';

const SIZE_TOO_LARGE_HINT = '该文件超过 1MB，后端未统计增删行数，展开时按需读取正文';
const TRUNCATED_HINT = '改动过多（超过行数统计上限），后端未计算增删行数';

/** 与 ChatFileChangeCard 里的 TaskDiffItem 结构一致（后端 /changes/task/:taskId/diff 的 item） */
interface MultiFileItem {
  path: string;
  changeId: string;
  status?: 'added' | 'deleted' | 'modified' | string;
  before?: string | null;
  after?: string | null;
  /** 后端 diffStatLines 算好的行数；超大文件不给 */
  added?: number | null;
  deleted?: number | null;
  /** 行数超 LCS 护栏（大改动） */
  truncated?: boolean;
  /** 单文件 >1MB：正文没随清单返回，展开时按需再取 */
  sizeTooLarge?: boolean;
}

const props = defineProps<{ items: MultiFileItem[] }>();
const emit = defineEmits<{ (e: 'acted', changeId: string, kind: 'apply' | 'revert'): void }>();

/** 当前展开行的 changeId（'' = 全部收起）：手风琴，同时只展开 1 个 */
const expandedKey = ref('');
const diffText = reactive<Record<string, string>>({});
const loading = reactive<Record<string, boolean>>({});
const gone = reactive<Record<string, boolean>>({});
const loadError = reactive<Record<string, string>>({});
const actingId = ref<string>('');
const actingKind = ref<'' | 'apply' | 'revert'>('');

function norm(p: string): string {
  return normalizePath(p).split('\\').join('/').replace(/\/+$/, '');
}

/** 同一次补丁的文件通常在同一目录树下：展示相对公共目录的路径，省出横向空间 */
const commonRoot = computed(() => {
  const list = props.items.map((it) => norm(it.path).split('/').filter(Boolean));
  if (list.length < 2) return '';
  let len = Math.min(...list.map((x) => x.length));
  for (let i = 0; i < len; i += 1) {
    const seg = list[0][i];
    if (!list.every((x) => x[i] === seg)) { len = i; break; }
  }
  return list[0].slice(0, len).join('/');
});

function displayPath(p: string): string {
  const full = norm(p);
  if (!commonRoot.value) return full;
  const prefix = `${commonRoot.value}/`;
  return full.startsWith(prefix) ? full.slice(prefix.length) : full;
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

function hasStat(it: MultiFileItem): boolean {
  return typeof it.added === 'number' && typeof it.deleted === 'number';
}

function statusLabel(it: MultiFileItem): string {
  if (it.sizeTooLarge) return '过大';
  if (it.status === 'added') return '新建';
  if (it.status === 'deleted') return '删除';
  return '';
}

function rowTitle(it: MultiFileItem): string {
  const stat = it.sizeTooLarge || it.truncated
    ? '大改动（行数未统计）'
    : hasStat(it) ? `+${it.added} −${it.deleted}` : '';
  return `${it.path}${stat ? `\n${stat}` : ''}\n点击展开差异`;
}

/**
 * 展开某一行（手风琴：展开新行会收起旧行）：
 * 立即用清单里已带回来的 before/after 渲染 diff；
 * 超大文件（sizeTooLarge）正文没随清单返回 → 这里才按需取一次 /changes/content。
 */
async function toggle(it: MultiFileItem) {
  if (expandedKey.value === it.changeId) { expandedKey.value = ''; return; }
  expandedKey.value = it.changeId;
  await loadContent(it);
}

/**
 * 取某一行要展示的 diff 文本（缓存命中即用）。
 * 失败不伪装成"已处理"：404 才是记录没了，其它错误给「重试」。
 */
async function loadContent(it: MultiFileItem, force = false) {
  const key = it.changeId;
  if (loading[key]) return;
  if (!force && (diffText[key] !== undefined || gone[key])) return;
  if (!force && !it.sizeTooLarge) {
    diffText[key] = buildUnifiedDiff(it.before ?? '', it.after ?? '');
    return;
  }
  loadError[key] = '';
  loading[key] = true;
  try {
    const r = await api.get<{ before: string | null; after: string | null }>(
      `/workspace/changes/content?id=${encodeURIComponent(key)}`,
    );
    if ('error' in r) {
      if (r.status === 404) gone[key] = true;
      else loadError[key] = r.error;
      return;
    }
    diffText[key] = buildUnifiedDiff(r.data?.before ?? '', r.data?.after ?? '');
  } finally {
    loading[key] = false;
  }
}

/** 单文件接受/回退：与既有单文件卡片同一套接口，逐个文件各点一次（不做批量） */
async function act(it: MultiFileItem, kind: 'apply' | 'revert') {
  if (actingId.value) return;
  actingId.value = it.changeId;
  actingKind.value = kind;
  try {
    const r = await api.post<{ item: unknown }>(`/workspace/changes/${encodeURIComponent(it.changeId)}/${kind}`, {});
    if ('error' in r) {
      ElMessage.error(r.error);
      return;
    }
    ElMessage.success(kind === 'apply' ? '已接受该文件的修改' : '已回退该文件');
    if (expandedKey.value === it.changeId) expandedKey.value = '';
    emit('acted', it.changeId, kind);
  } finally {
    actingId.value = '';
    actingKind.value = '';
  }
}

</script>

<style scoped>
.mfc { display: flex; flex-direction: column; min-width: 0; }
.mfc-item { border-top: 1px solid color-mix(in srgb, var(--color-primary, #4f46e5) 10%, transparent); min-width: 0; }
.mfc-item:first-child { border-top: none; }
.mfc-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  padding: 5px 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.mfc-row:hover .mfc-path { color: var(--color-primary, #4f46e5); }
.mfc-chevron { flex: 0 0 auto; color: var(--color-text-secondary); }
.mfc-path {
  display: flex;
  align-items: baseline;
  flex: 1 1 auto;
  min-width: 0;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  color: var(--color-text);
}
.mfc-path-dir {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mfc-path-base {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 70%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mfc-tag {
  flex: 0 0 auto;
  font-size: 11px;
  padding: 0 6px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary, #4f46e5) 12%, transparent);
  color: var(--color-text-secondary);
  white-space: nowrap;
}
.mfc-stat { flex: 0 0 auto; display: inline-flex; gap: 4px; font-family: monospace; font-size: 11px; white-space: nowrap; }
.mfc-add { font-style: normal; color: #22a06b; }
.mfc-del { font-style: normal; color: #e5484d; }
.mfc-approx { font-style: normal; color: var(--color-text-secondary); }
.mfc-body { padding: 4px 0 8px; min-width: 0; }
.mfc-empty { font-size: 12px; color: var(--color-text-secondary); padding: 4px 0; }
.mfc-retry {
  border: 0;
  background: transparent;
  padding: 0 2px;
  cursor: pointer;
  font-size: 12px;
  color: var(--color-primary, #4f46e5);
  text-decoration: underline;
}
.mfc-actions { display: flex; gap: 8px; margin-top: 6px; justify-content: flex-end; }

@media (max-width: 900px) {
  .mfc-stat { font-size: 10px; }
  /* 新建 / 删除标签是回滚前的重要信息，窄屏保留，只压字号（路径目录段会自动让位） */
  .mfc-tag { font-size: 10px; padding: 0 4px; }
  .mfc-path-base { max-width: 62%; }
}
</style>

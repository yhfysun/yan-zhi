<!--
  DirDiffTable.vue — 目录对比表格（新增 / 删除 / 修改 / 相同）

  · 纯展示组件：条目由父级 DiffHub.vue 通过 props 传入，组件自身不发任何 API 请求。
  · 交互契约：双击行（或行聚焦后按 Enter）→ emit('select', rel)，由父级决定打开详情视图。
  · 状态列同时给出「符号 + 中文」，颜色只是辅助 —— 色弱用户/黑白截图也能分辨状态。
  · 性能：条目 > 500 时按 300 条一窗增量渲染（滚动接近底部再追加下一窗），
    避免一次性挂 5000 行 DOM 把面板卡死；搜索/筛选/条目变化时窗口回到初始值。
  · hashSkipped：超大文件没算哈希、按大小/时间近似判定，用 ≈ 标记并给出 tooltip 说明。
  · 行数（2026-12-14）：本组件**不自己发请求**——「计算行数」只 emit('request-stats', rels)，
    由父级 DiffHub 打 POST /diff/stats，算好的结果以 stats prop 回传渲染。
    这样目录表保持纯展示，统计口径（服务端 100 条上限/截断）只在一处实现。
-->
<template>
  <div class="ddt">
    <!-- ===== 工具条：路径搜索 + 状态筛选 chips ===== -->
    <div class="ddt-bar">
      <el-input
        v-model="keyword"
        class="ddt-search"
        size="small"
        clearable
        placeholder="按路径搜索…"
        :prefix-icon="Search"
      />
      <div class="ddt-chips" role="group" aria-label="按变更状态筛选">
        <button
          v-for="chip in chips"
          :key="chip.key"
          type="button"
          class="ddt-chip"
          :class="[`ddt-chip--${chip.key}`, { 'is-on': statusFilter === chip.key }]"
          :aria-pressed="statusFilter === chip.key"
          @click="statusFilter = chip.key"
        >
          <span v-if="chip.symbol" class="ddt-chip-sym" aria-hidden="true">{{ chip.symbol }}</span>
          <span>{{ chip.label }}</span>
          <span class="ddt-chip-n">{{ chip.count }}</span>
        </button>
      </div>
      <!-- 目录条目默认没有行数（算它要逐个读文件，代价高）→ 用户点一次才按需计算。
           一次最多 100 条（后端上限），超出时按钮直接写清"只算前 100 条"。 -->
      <button
        v-if="diffRels.length"
        type="button"
        class="ddt-stats-btn"
        :disabled="statsLoading"
        :title="statsTitle"
        @click="requestStats"
      >
        {{ statsButtonLabel }}
      </button>
    </div>

    <!-- ===== 列表：表头 sticky，行按窗口增量渲染 ===== -->
    <div ref="scrollRef" class="ddt-scroll" @scroll.passive="onScroll">
      <div class="ddt-head">
        <span class="ddt-cell">状态</span>
        <span class="ddt-cell">路径</span>
        <span class="ddt-cell ddt-num ddt-col-lines">± 行数</span>
        <span class="ddt-cell ddt-num">A 大小</span>
        <span class="ddt-cell ddt-num">B 大小</span>
        <span class="ddt-cell ddt-col-time">A 修改时间</span>
        <span class="ddt-cell ddt-col-time">B 修改时间</span>
      </div>

      <div v-if="loading" class="ddt-state">加载中…</div>
      <div v-else-if="!rows.length" class="ddt-state">
        {{ entries.length ? '没有符合筛选条件的条目' : '两侧目录都没有文件' }}
      </div>

      <template v-else>
        <div
          v-for="entry in visibleRows"
          :key="entry.rel"
          class="ddt-row"
          :class="[`is-${entry.status}`, { 'is-selected': entry.rel === selected }]"
          tabindex="0"
          :title="rowTitle(entry)"
          @dblclick="emit('select', entry.rel)"
          @keydown.enter.prevent="emit('select', entry.rel)"
        >
          <span class="ddt-cell ddt-status">
            <span class="ddt-sym" aria-hidden="true">{{ STATUS_META[entry.status].symbol }}</span>
            <span class="ddt-status-text">{{ STATUS_META[entry.status].label }}</span>
            <el-tooltip
              v-if="entry.hashSkipped"
              content="超大文件按大小/时间近似判定"
              placement="top"
              :show-after="200"
            >
              <span class="ddt-approx" aria-label="近似判定">≈</span>
            </el-tooltip>
          </span>
          <span class="ddt-cell ddt-path">{{ entry.rel }}</span>
          <!-- 已算 → +N −M；大改动 → 「大改动」；未算 → —（不给 0，0 会被读成"没改动"） -->
          <span class="ddt-cell ddt-num ddt-col-lines ddt-lines" :title="lineStatTitle(entry)">
            <template v-if="statOf(entry)?.truncated">
              <em class="ddt-lines-approx">大改动</em>
            </template>
            <template v-else-if="statOf(entry)">
              <em class="ddt-lines-add">+{{ statOf(entry)!.added }}</em>
              <em class="ddt-lines-del">−{{ statOf(entry)!.deleted }}</em>
            </template>
            <template v-else>—</template>
          </span>
          <span class="ddt-cell ddt-num">{{ humanSize(entry.aSize) }}</span>
          <span class="ddt-cell ddt-num">{{ humanSize(entry.bSize) }}</span>
          <span class="ddt-cell ddt-time ddt-col-time">{{ humanTime(entry.aMtime) }}</span>
          <span class="ddt-cell ddt-time ddt-col-time">{{ humanTime(entry.bMtime) }}</span>
        </div>

        <div v-if="visibleRows.length < rows.length" class="ddt-more">
          <span>已显示 {{ visibleRows.length }} / {{ rows.length }} 项</span>
          <button type="button" class="ddt-more-btn" @click="loadMore">加载更多</button>
        </div>
      </template>
    </div>

    <!-- 窄屏提示：mtime 列被折叠（信息仍在行 tooltip 里） -->
    <div class="ddt-foot-hint">双击行查看详情</div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElInput, ElTooltip } from 'element-plus';
import { Search } from '@element-plus/icons-vue';

type DiffStatus = 'added' | 'removed' | 'modified' | 'unchanged';

interface DirEntry {
  rel: string;
  status: DiffStatus;
  aSize?: number;
  bSize?: number;
  aMtime?: number;
  bMtime?: number;
  hashSkipped?: boolean;
}

/** 父级 POST /diff/stats 回传的单文件行数（truncated = 文件太大，服务端没算） */
interface DirLineStat {
  added: number;
  deleted: number;
  truncated?: boolean;
}

const props = defineProps<{
  entries: DirEntry[];
  selected?: string;
  loading?: boolean;
  /** rel → 行数；缺省 = 还没算（显示 —），不用空对象去"假装算过了" */
  stats?: Record<string, DirLineStat>;
  /** 父级正在请求 /diff/stats：只用于禁用按钮/换文案，不阻塞列表 */
  statsLoading?: boolean;
}>();

const emit = defineEmits<{
  (e: 'select', rel: string): void;
  (e: 'request-stats', rels: string[]): void;
}>();

/** 状态元信息：符号 + 中文标签（颜色只做辅助，不承担语义） */
const STATUS_META: Record<DiffStatus, { symbol: string; label: string }> = {
  added: { symbol: '+', label: '新增' },
  removed: { symbol: '−', label: '删除' },
  modified: { symbol: '✎', label: '修改' },
  unchanged: { symbol: '=', label: '相同' },
};

const ALL_STATUS: DiffStatus[] = ['added', 'removed', 'modified', 'unchanged'];
/** 超过该条数才启用「窗口增量渲染」 */
const LARGE_LIST = 500;
/** 每次追加的条数（也是首屏条数） */
const PAGE_SIZE = 300;
/** 单次行数计算上限（与后端 /diff/stats 的 ≤100 一致） */
const MAX_STATS = 100;

const keyword = ref('');
const statusFilter = ref<'all' | DiffStatus>('all');
const visibleCount = ref(PAGE_SIZE);
const scrollRef = ref<HTMLElement | null>(null);

/** 各状态条数（统计全量，不受搜索影响） */
const counts = computed<Record<DiffStatus, number>>(() => {
  const c: Record<DiffStatus, number> = { added: 0, removed: 0, modified: 0, unchanged: 0 };
  for (const entry of props.entries) c[entry.status] += 1;
  return c;
});

const chips = computed(() => [
  { key: 'all' as const, symbol: '≡', label: '全部', count: props.entries.length },
  ...ALL_STATUS.map((status) => ({
    key: status,
    ...STATUS_META[status],
    count: counts.value[status],
  })),
]);

/** 搜索 + 状态筛选后的条目（保持父级给的顺序，通常已是路径序） */
const rows = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return props.entries.filter((entry) => {
    if (statusFilter.value !== 'all' && entry.status !== statusFilter.value) return false;
    if (!kw) return true;
    return entry.rel.toLowerCase().includes(kw);
  });
});

const visibleRows = computed(() => rows.value.slice(0, visibleCount.value));

/**
 * 「计算行数」要算的条目：**当前列表里**的差异条目（status ≠ unchanged）。
 * 不按搜索/状态 chips 过滤 —— 用户点的是"给我算行数"，不是"算屏幕上这几条"；
 * 但相同文件（=）没有差异，算了也永远是 0，直接排除，省配额。
 */
const diffRels = computed<string[]>(() => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of props.entries) {
    if (entry.status === 'unchanged') continue;
    if (seen.has(entry.rel)) continue;
    seen.add(entry.rel);
    out.push(entry.rel);
  }
  return out;
});

const statsCapped = computed(() => diffRels.value.length > MAX_STATS);

const statsButtonLabel = computed(() => {
  if (props.statsLoading) return '计算中…';
  return statsCapped.value ? `计算前 ${MAX_STATS} 条` : '计算行数';
});

const statsTitle = computed(() => (statsCapped.value
  ? `共 ${diffRels.value.length} 条差异，单次最多算 ${MAX_STATS} 条（后端上限），本次先算第一批`
  : '按当前差异条目计算每个文件的新增/删除行数'));

/** 只把第一批（≤100）交给父级；未算到的条目继续显示 — */
function requestStats(): void {
  if (props.statsLoading || !diffRels.value.length) return;
  emit('request-stats', diffRels.value.slice(0, MAX_STATS));
}

function statOf(entry: DirEntry): DirLineStat | null {
  return props.stats?.[entry.rel] ?? null;
}

function lineStatTitle(entry: DirEntry): string {
  const stat = statOf(entry);
  if (!stat) return '行数未计算（点上方「计算行数」）';
  if (stat.truncated) return '大改动：文件超过行数统计上限，未计算增删行数';
  return `+${stat.added} 行 −${stat.deleted} 行`;
}

/** 回到初始窗口：小列表一次渲染完，大列表只渲染首窗，其余靠滚动/按钮追加 */
function resetWindow(): void {
  visibleCount.value = rows.value.length > LARGE_LIST ? PAGE_SIZE : rows.value.length;
}

watch(
  [keyword, statusFilter, () => props.entries, () => props.entries.length],
  () => resetWindow(),
  { immediate: true },
);

function loadMore(): void {
  if (visibleCount.value >= rows.value.length) return;
  visibleCount.value = Math.min(rows.value.length, visibleCount.value + PAGE_SIZE);
}

function onScroll(ev: Event): void {
  const el = ev.target as HTMLElement | null;
  if (!el) return;
  // 距底部 160px 内就补一窗，滚动过程中几乎无感
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) loadMore();
}

/** 人类可读字节数（1 位小数；>=10 取整，避免 1234.5 KB 这种噪声） */
function humanSize(n?: number): string {
  if (n == null || !Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  const shown = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${shown} ${units[i]}`;
}

/**
 * mtime → YYYY-MM-DD HH:mm
 * 时间戳可能是秒（部分 stat 实现）也可能是毫秒（JS 习惯），按量级判断：
 * 1e12 毫秒 ≈ 2001-09，现实里文件时间不会早于它却用毫秒表示。
 */
function humanTime(ts?: number): string {
  if (ts == null || !Number.isFinite(ts) || ts <= 0) return '—';
  const ms = ts < 1e12 ? ts * 1000 : ts;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 行 tooltip：窄屏折叠掉的列/路径信息在这里补齐 */
function rowTitle(entry: DirEntry): string {
  const stat = statOf(entry);
  const statLine = stat
    ? (stat.truncated ? '行数：大改动（未统计）' : `行数：+${stat.added} −${stat.deleted}`)
    : '';
  const lines = [
    entry.rel,
    `${STATUS_META[entry.status].label}（${entry.status}）`,
    `A 大小 ${humanSize(entry.aSize)} · A 修改 ${humanTime(entry.aMtime)}`,
    `B 大小 ${humanSize(entry.bSize)} · B 修改 ${humanTime(entry.bMtime)}`,
  ];
  if (statLine) lines.push(statLine);
  if (entry.hashSkipped) lines.push('超大文件按大小/时间近似判定');
  return lines.join('\n');
}
</script>

<style scoped>
.ddt {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter, var(--color-border));
  border-radius: var(--el-border-radius-base, 8px);
  background: var(--el-bg-color, var(--color-surface));
  color: var(--el-text-color-primary, var(--color-text));
  font-size: var(--font-size-base, 13px);
  /* 列宽跟随「容器宽度」而不是视口：对比中心把本组件放 320px 左列里时，
     视口很宽但容器很窄，媒体查询救不了 —— 用容器查询收掉 mtime 列防横向溢出。 */
  container-type: inline-size;
  container-name: ddt;
}

/* ===== 工具条 ===== */
.ddt-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2, 8px);
  padding: var(--space-2, 8px) var(--space-3, 12px);
  flex-shrink: 0;
  background: var(--el-fill-color-light, var(--color-surface-hover));
  border-bottom: 1px solid var(--el-border-color-lighter, var(--color-border));
}
/* 搜索框独占一行：父级条目列只有 320px，和 chips 挤一行会把筛选按钮压没 */
.ddt-search {
  width: 100%;
  min-width: 0;
  flex: 1 1 100%;
}
.ddt-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1, 4px);
}
.ddt-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--el-border-color-lighter, var(--color-border));
  border-radius: 999px;
  background: var(--el-bg-color, var(--color-surface));
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-size: var(--font-size-xs, 11px);
  line-height: 1;
  cursor: pointer;
  transition: border-color var(--motion-fast, 120ms) ease, color var(--motion-fast, 120ms) ease,
    background var(--motion-fast, 120ms) ease;
}
.ddt-chip:hover {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
}
.ddt-chip.is-on {
  border-color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
}
.ddt-chip-sym {
  font-family: var(--font-mono, monospace);
  font-weight: 700;
  font-size: 12px;
}
/* 符号颜色区分状态（文字另有 label，不单靠颜色） */
.ddt-chip--added .ddt-chip-sym { color: var(--el-color-success); }
.ddt-chip--removed .ddt-chip-sym { color: var(--el-color-danger); }
.ddt-chip--modified .ddt-chip-sym { color: var(--el-color-warning); }
.ddt-chip--unchanged .ddt-chip-sym { color: var(--el-text-color-secondary); }
.ddt-chip-n {
  min-width: 14px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  color: var(--el-text-color-placeholder, var(--color-text-tertiary));
}
.ddt-chip.is-on .ddt-chip-n { color: inherit; }

/* 「计算行数」按钮：与 chips 同一行，太窄时自动换行 */
.ddt-stats-btn {
  height: 24px;
  padding: 0 10px;
  margin-left: auto;
  border: 1px solid var(--el-border-color-lighter, var(--color-border));
  border-radius: 999px;
  background: var(--el-bg-color, var(--color-surface));
  color: var(--el-text-color-primary, var(--color-text));
  font-size: var(--font-size-xs, 11px);
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.ddt-stats-btn:hover:not(:disabled) {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
}
.ddt-stats-btn:disabled { opacity: 0.55; cursor: not-allowed; }

/* ===== 列表 ===== */
.ddt-scroll {
  flex: 1 1 auto;
  min-height: 200px;
  /* 父级（对比中心条目列）给了确定高度时撑满；独立使用时 100% 解析为 auto，不会压扁内容 */
  max-height: 100%;
  overflow: auto;
  overscroll-behavior: contain;
}

.ddt-head,
.ddt-row {
  display: grid;
  grid-template-columns: 92px minmax(120px, 1fr) 74px 74px 74px 126px 126px;
  align-items: center;
  gap: var(--space-2, 8px);
  padding: 0 var(--space-3, 12px);
}
.ddt-head {
  position: sticky;
  top: 0;
  z-index: 2;
  height: 30px;
  font-size: var(--font-size-xs, 11px);
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  background: var(--el-fill-color-light, var(--color-surface-hover));
  border-bottom: 1px solid var(--el-border-color-lighter, var(--color-border));
}

.ddt-row {
  min-height: 30px;
  border-bottom: 1px solid color-mix(in srgb, var(--el-border-color-lighter, var(--color-border)) 60%, transparent);
  cursor: default;
}
/* 行底色只做极淡提示（状态列文字才是语义） */
.ddt-row.is-added { background: color-mix(in srgb, var(--el-color-success) 4%, transparent); }
.ddt-row.is-removed { background: color-mix(in srgb, var(--el-color-danger) 4%, transparent); }
.ddt-row.is-modified { background: color-mix(in srgb, var(--el-color-warning) 4%, transparent); }
.ddt-row:hover { background: var(--el-fill-color-light, var(--color-surface-hover)); }
.ddt-row.is-selected {
  background: var(--el-color-primary-light-9);
  box-shadow: inset 2px 0 0 var(--el-color-primary);
}
.ddt-row:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: -2px;
}

.ddt-cell {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ddt-path {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
}
.ddt-num {
  text-align: right;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.ddt-time {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-variant-numeric: tabular-nums;
}
/* 行数单元：绿加红减（与 diff 着色一致）；字比大小列更小，给 +N −M 留出空间 */
.ddt-lines {
  display: inline-flex;
  align-items: baseline;
  justify-content: flex-end;
  gap: 3px;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
}
.ddt-lines em { font-style: normal; font-weight: 600; }
.ddt-lines-add { color: var(--el-color-success, #10b981); }
.ddt-lines-del { color: var(--el-color-danger, #ef4444); }
.ddt-lines-approx { color: var(--el-text-color-secondary, var(--color-text-secondary)); }

/* 状态列：符号 + 文字 + 近似标记 */
.ddt-status {
  display: flex;
  align-items: center;
  gap: 5px;
}
.ddt-sym {
  width: 14px;
  flex: 0 0 14px;
  text-align: center;
  font-family: var(--font-mono, monospace);
  font-weight: 700;
}
.ddt-status-text { font-weight: 600; }
.ddt-row.is-added .ddt-status { color: var(--el-color-success); }
.ddt-row.is-removed .ddt-status { color: var(--el-color-danger); }
.ddt-row.is-modified .ddt-status { color: var(--el-color-warning); }
.ddt-row.is-unchanged .ddt-status { color: var(--el-text-color-secondary, var(--color-text-secondary)); }
.ddt-approx {
  flex: 0 0 auto;
  font-size: 11px;
  line-height: 1;
  padding: 1px 4px;
  border-radius: 4px;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  background: var(--el-fill-color, color-mix(in srgb, var(--color-text) 6%, transparent));
  cursor: help;
}

/* ===== 状态行 / 增量加载 ===== */
.ddt-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2, 8px);
  padding: 40px 16px;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-size: var(--font-size-sm, 12px);
}
.ddt-more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2, 8px);
  padding: var(--space-2, 8px);
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-size: var(--font-size-xs, 11px);
}
.ddt-more-btn {
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--el-border-color-lighter, var(--color-border));
  border-radius: 999px;
  background: var(--el-bg-color, var(--color-surface));
  color: var(--el-text-color-primary, var(--color-text));
  font-size: var(--font-size-xs, 11px);
  cursor: pointer;
}
.ddt-more-btn:hover {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
}

.ddt-foot-hint {
  flex-shrink: 0;
  padding: 4px var(--space-3, 12px);
  border-top: 1px solid var(--el-border-color-lighter, var(--color-border));
  background: var(--el-fill-color-light, var(--color-surface-hover));
  color: var(--el-text-color-tertiary, var(--color-text-tertiary));
  font-size: var(--font-size-xs, 11px);
}

/* ===== ≤900px：单列自适应，去掉 mtime 列（信息在行 tooltip 里） =====
   这一组同时充当「不支持容器查询」时的兜底。 */
@media (max-width: 900px) {
  .ddt-head,
  .ddt-row {
    grid-template-columns: 74px minmax(0, 1fr) 62px 62px 62px;
    gap: var(--space-1, 4px);
    padding: 0 var(--space-2, 8px);
  }
  .ddt-col-time { display: none; }
  .ddt-row { min-height: 38px; }
  .ddt-path { font-size: 11px; }
  .ddt-num { font-size: 11px; }
}

/* 容器本身很窄（如对比中心 320px 条目列）：视口再宽也收掉 mtime 与行数列。
   显式列数 + minmax(0,1fr) 保证路径省略而不是撑破容器。 */
@container ddt (max-width: 720px) {
  .ddt-head,
  .ddt-row {
    grid-template-columns: 74px minmax(0, 1fr) 62px 62px;
    gap: var(--space-1, 4px);
    padding: 0 var(--space-2, 8px);
  }
  .ddt-col-time { display: none; }
  .ddt-col-lines { display: none; }
  .ddt-path { font-size: 11px; }
  .ddt-num { font-size: 11px; }
}
</style>

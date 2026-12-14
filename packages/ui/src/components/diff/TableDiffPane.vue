<!--
  TableDiffPane.vue — CSV / 分隔符文本的「按行对照」差异

  · 纯展示：aText / bText 由父级传入；分隔符可自动判别（逗号 / 制表符 / 分号）或手动指定。
  · 对照方式：先按行做 LCS 对齐（剥掉公共前后缀再算，缩小 DP 规模），
    再把「连续删除 + 连续新增」配成「修改」行 —— 左右并排、行号对齐，
    同一行内值不同的单元格在左侧标红底、右侧标绿底。
  · 性能护栏：任一侧超过 2000 行时只解析/比较/渲染前 2000 行并提示；
    提示可点击展开说明（写清"盘上文件没被改动"），不静默截断。
    LCS 规模超过预算时退化为「按行号近似对照」（增删行可能显示为修改），同样在 UI 上提示。
  · CSV 切分是手写的「带引号转义」简化实现（不引入 papaparse 等新依赖），局限见 splitCsvLine 注释。
-->
<template>
  <div class="tdp">
    <!-- ===== 工具条 ===== -->
    <div class="tdp-bar">
      <div class="tdp-seg" role="group" aria-label="分隔符">
        <button
          v-for="opt in delimOptions"
          :key="opt.key"
          type="button"
          class="tdp-seg-btn"
          :class="{ 'is-on': delimChoice === opt.key }"
          :aria-pressed="delimChoice === opt.key"
          @click="delimChoice = opt.key"
        >{{ opt.label }}</button>
      </div>
      <span class="tdp-delim" :title="delimHint">
        分隔符：{{ delimLabel }}<span class="tdp-delim-note">{{ delimChoice === 'auto' ? '（自动判别）' : '（手动指定）' }}</span>
      </span>
      <el-checkbox v-model="onlyDiff" size="small">只看差异</el-checkbox>
      <el-checkbox v-model="hasHeader" size="small">首行按表头固定</el-checkbox>
      <span class="tdp-spacer"></span>
      <span class="tdp-stat">
        A {{ parsedA.total }} 行 · B {{ parsedB.total }} 行 · 差异 {{ diffCount }} 行
      </span>
    </div>

    <div v-if="truncated" class="tdp-warn">
      <span>
        行数超过 {{ MAX_ROWS }}：当前仅显示 / 比较每侧前 {{ MAX_ROWS }} 行
        （A 共 {{ parsedA.total }} 行 / B 共 {{ parsedB.total }} 行）。
      </span>
      <button
        type="button"
        class="tdp-warn-link"
        :aria-expanded="truncDetail"
        @click="truncDetail = !truncDetail"
      >{{ truncDetail ? '收起说明' : '为什么只显示前 2000 行？' }}</button>
      <p v-if="truncDetail" class="tdp-warn-detail">
        精确对照要对两侧的行做 LCS 动态规划，规模是行数相乘；超过 {{ MAX_ROWS }} 行时单次对齐会吃掉
        上百 MB 内存并卡住主线程，所以这里只比较前 {{ MAX_ROWS }} 行。后面的行不参与比较也不显示，
        <strong>盘上的文件没有被改动</strong>；要看全文请改用文本对比，或先把文件拆小。
      </p>
    </div>
    <div v-if="approxMode" class="tdp-warn is-strong">
      差异规模过大，已改用「按行号近似对照」：增/删行可能显示为修改
    </div>

    <div v-if="!parsedA.total && !parsedB.total" class="tdp-state">两侧都没有内容</div>

    <div v-else class="tdp-scroll">
      <!-- 表头：sticky 固定在滚动区顶部 -->
      <div v-if="hasHeader" class="tdp-head">
        <div class="tdp-side tdp-side-a" :style="sideStyle(aHeaderCells.length)">
          <span class="tdp-mtag">A 表头</span>
          <span class="tdp-gutter">#</span>
          <span v-for="(cell, ci) in aHeaderCells" :key="ci" class="tdp-cell is-head" :title="cell">{{ cell }}</span>
        </div>
        <div class="tdp-side tdp-side-b" :style="sideStyle(bHeaderCells.length)">
          <span class="tdp-mtag">B 表头</span>
          <span class="tdp-gutter">#</span>
          <span v-for="(cell, ci) in bHeaderCells" :key="ci" class="tdp-cell is-head" :title="cell">{{ cell }}</span>
        </div>
      </div>

      <div
        v-for="(row, ri) in shownRows"
        :key="ri"
        class="tdp-row"
        :class="`is-${row.kind}`"
      >
        <!-- 左：A 侧 -->
        <div class="tdp-side tdp-side-a" :style="sideStyle(row.aCells.length)">
          <span class="tdp-mtag">A</span>
          <span class="tdp-gutter">{{ row.aNo ?? '' }}</span>
          <span
            v-for="(cell, ci) in row.aCells"
            :key="ci"
            class="tdp-cell"
            :class="{ 'is-diff': row.differs[ci] }"
            :title="cell"
          >{{ cell }}</span>
        </div>
        <!-- 右：B 侧 -->
        <div class="tdp-side tdp-side-b" :style="sideStyle(row.bCells.length)">
          <span class="tdp-mtag">B</span>
          <span class="tdp-gutter">{{ row.bNo ?? '' }}</span>
          <span
            v-for="(cell, ci) in row.bCells"
            :key="ci"
            class="tdp-cell"
            :class="{ 'is-diff': row.differs[ci] }"
            :title="cell"
          >{{ cell }}</span>
        </div>
      </div>

      <div v-if="!shownRows.length" class="tdp-state">没有差异行</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElCheckbox } from 'element-plus';

const props = defineProps<{
  aText: string;
  bText: string;
  /** 分隔符：不传 / 'auto' 时自动判别；也可传 ',' '\t' ';' 或自定义单字符 */
  delimiter?: string;
}>();

/** 单侧最多解析/比较/渲染的行数（性能护栏） */
const MAX_ROWS = 2000;
/**
 * LCS DP 的单元格预算：n*m 超过它就不做精细对齐，改「按行号近似对照」。
 * 4e6 个 Uint32 ≈ 16MB、约几十毫秒，是「面板交互不卡」与「对齐准确」的折中。
 */
const LCS_BUDGET = 4_000_000;
/** 缺失单元格的哨兵值：区分「没有这一列」与「这一列是空字符串」 */
const NULL_CELL = '\u0000';

interface ParsedSide { rows: string[][]; total: number }
type RowKind = 'same' | 'modified' | 'removed' | 'added';

interface AlignedRow {
  kind: RowKind;
  aNo: number | null;
  bNo: number | null;
  aCells: string[];
  bCells: string[];
  /** 每个单元格下标两侧是否不同（长度取两侧列数较大者） */
  differs: boolean[];
  /** 该行出自「近似对照」退化路径 */
  approx: boolean;
}

/**
 * 按分隔符切一行 CSV。
 * 支持的「引号转义」：字段以 " 开头时视为引号内内容，"" 转义为一个 "，
 * 引号内的分隔符不参与切分。
 * ★ 局限（有意为之，避免引入 papaparse）：
 *   1) 不支持引号内换行 —— 记录按 \n 预切，跨行字段会被拆错；
 *   2) 引号只认字段起始位置，`a"b,c` 这种非法写法按字面处理；
 *   3) 不做类型推断（数字/日期都当字符串比较），也不处理 \r 之外的转义。
 */
function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i += 1; } else { inQuotes = false; }
      } else {
        cur += ch;
      }
    } else if (ch === '"' && cur === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

/** 文本 → 记录行（去 BOM、统一换行、忽略末尾空行） */
function splitRecords(text: string): string[] {
  const raw = (text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!raw) return [];
  const lines = raw.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** 只数引号外的分隔符，避免被引号内的逗号带偏 */
function countOutsideQuotes(line: string, delimiter: string): number {
  let inQuotes = false;
  let n = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { i += 1; continue; }
      inQuotes = !inQuotes;
    } else if (!inQuotes && ch === delimiter) {
      n += 1;
    }
  }
  return n;
}

/**
 * 自动判别分隔符：在前 20 行里数「引号外」出现次数，取最多的那个。
 * 局限：若某列正文里恰好大量出现另一种分隔符（未加引号）会判错，此时用户可手动切换。
 */
function detectDelimiter(text: string): string {
  const lines = splitRecords(text).slice(0, 20);
  let best = ',';
  let bestScore = 0;
  for (const delimiter of [',', '\t', ';']) {
    let score = 0;
    for (const line of lines) score += countOutsideQuotes(line, delimiter);
    if (score > bestScore) {
      bestScore = score;
      best = delimiter;
    }
  }
  return best;
}

function parseSide(text: string, delimiter: string): ParsedSide {
  const lines = splitRecords(text);
  const cap = Math.min(lines.length, MAX_ROWS);
  const rows: string[][] = [];
  for (let i = 0; i < cap; i += 1) rows.push(splitCsvLine(lines[i], delimiter));
  return { rows, total: lines.length };
}

function rowKey(cells: string[]): string {
  return cells.join('\u0001');
}

function makeRow(
  kind: RowKind,
  aCells: string[] | null,
  bCells: string[] | null,
  aIdx: number | null,
  bIdx: number | null,
  approx: boolean,
): AlignedRow {
  const a = aCells ?? [];
  const b = bCells ?? [];
  const differs: boolean[] = [];
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    differs.push((a[i] ?? NULL_CELL) !== (b[i] ?? NULL_CELL));
  }
  return {
    kind,
    aNo: aIdx == null ? null : aIdx + 1,
    bNo: bIdx == null ? null : bIdx + 1,
    aCells: a,
    bCells: b,
    differs,
    approx,
  };
}

type Op = { ta: number | null; tb: number | null };

/** 中间段 LCS：先填 DP 表再回溯，得到 same / 仅 A / 仅 B 的操作序列 */
function lcsOps(aKeys: string[], bKeys: string[]): Op[] {
  const n = aKeys.length;
  const m = bKeys.length;
  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i * width + j] = aKeys[i] === bKeys[j]
        ? dp[(i + 1) * width + (j + 1)] + 1
        : Math.max(dp[(i + 1) * width + j], dp[i * width + (j + 1)]);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (aKeys[i] === bKeys[j]) {
      ops.push({ ta: i, tb: j });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
      ops.push({ ta: i, tb: null });
      i += 1;
    } else {
      ops.push({ ta: null, tb: j });
      j += 1;
    }
  }
  while (i < n) { ops.push({ ta: i, tb: null }); i += 1; }
  while (j < m) { ops.push({ ta: null, tb: j }); j += 1; }
  return ops;
}

/** 退化路径：按行号一一对照（相同行仍标 same，其余靠配对阶段判为修改） */
function approxOps(aKeys: string[], bKeys: string[]): Op[] {
  const ops: Op[] = [];
  const len = Math.max(aKeys.length, bKeys.length);
  for (let k = 0; k < len; k += 1) {
    const hasA = k < aKeys.length;
    const hasB = k < bKeys.length;
    if (hasA && hasB && aKeys[k] === bKeys[k]) ops.push({ ta: k, tb: k });
    else {
      if (hasA) ops.push({ ta: k, tb: null });
      if (hasB) ops.push({ ta: null, tb: k });
    }
  }
  return ops;
}

/**
 * 把操作序列转成对齐行：
 * 连续出现的「仅 A」「仅 B」按顺序两两配对成「修改」，多出来的分别是删除 / 新增。
 */
function pairOps(
  ops: Op[],
  aRows: string[][],
  bRows: string[][],
  baseA: number,
  baseB: number,
  approx: boolean,
): AlignedRow[] {
  const out: AlignedRow[] = [];
  let k = 0;
  while (k < ops.length) {
    const op = ops[k];
    if (op.ta != null && op.tb != null) {
      out.push(makeRow('same', aRows[op.ta], bRows[op.tb], baseA + op.ta, baseB + op.tb, approx));
      k += 1;
      continue;
    }
    const dels: number[] = [];
    const adds: number[] = [];
    while (k < ops.length && !(ops[k].ta != null && ops[k].tb != null)) {
      if (ops[k].ta != null) dels.push(ops[k].ta as number);
      if (ops[k].tb != null) adds.push(ops[k].tb as number);
      k += 1;
    }
    const paired = Math.min(dels.length, adds.length);
    for (let t = 0; t < paired; t += 1) {
      out.push(makeRow('modified', aRows[dels[t]], bRows[adds[t]], baseA + dels[t], baseB + adds[t], approx));
    }
    for (let t = paired; t < dels.length; t += 1) {
      out.push(makeRow('removed', aRows[dels[t]], null, baseA + dels[t], null, approx));
    }
    for (let t = paired; t < adds.length; t += 1) {
      out.push(makeRow('added', null, bRows[adds[t]], null, baseB + adds[t], approx));
    }
  }
  return out;
}

/** 行对齐主流程：公共前后缀 → 中间段 LCS（超预算则近似） → 配对 */
function alignRows(aRows: string[][], bRows: string[][], header: boolean): AlignedRow[] {
  const baseA = header ? 1 : 0;
  const baseB = header ? 1 : 0;
  const a = header ? aRows.slice(1) : aRows;
  const b = header ? bRows.slice(1) : bRows;
  const aKeys = a.map(rowKey);
  const bKeys = b.map(rowKey);

  let pre = 0;
  while (pre < a.length && pre < b.length && aKeys[pre] === bKeys[pre]) pre += 1;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre
    && aKeys[a.length - 1 - suf] === bKeys[b.length - 1 - suf]) suf += 1;

  const out: AlignedRow[] = [];
  for (let i = 0; i < pre; i += 1) {
    out.push(makeRow('same', a[i], b[i], baseA + i, baseB + i, false));
  }

  const midA = a.slice(pre, a.length - suf);
  const midB = b.slice(pre, b.length - suf);
  const midAKeys = aKeys.slice(pre, a.length - suf);
  const midBKeys = bKeys.slice(pre, b.length - suf);
  const approx = midA.length * midB.length > LCS_BUDGET;
  const ops = approx ? approxOps(midAKeys, midBKeys) : lcsOps(midAKeys, midBKeys);
  out.push(...pairOps(ops, midA, midB, baseA + pre, baseB + pre, approx));

  for (let i = 0; i < suf; i += 1) {
    const ai = a.length - suf + i;
    const bi = b.length - suf + i;
    out.push(makeRow('same', a[ai], b[bi], baseA + ai, baseB + bi, false));
  }
  return out;
}

// ===== 响应式状态 =====
const delimChoice = ref<string>('auto');
const onlyDiff = ref(false);
const hasHeader = ref(true);
/** 「为什么只显示前 2000 行？」的展开状态（截断说明可点击，不静默截断） */
const truncDetail = ref(false);

const delimOptions = computed<Array<{ key: string; label: string }>>(() => {
  const options = [
    { key: 'auto', label: '自动' },
    { key: ',', label: '逗号 ,' },
    { key: '\t', label: '制表符 ⇥' },
    { key: ';', label: '分号 ;' },
  ];
  const custom = props.delimiter;
  if (custom && custom !== 'auto' && !options.some((o) => o.key === custom)) {
    options.push({ key: custom, label: `自定义 ${custom === '\t' ? '⇥' : custom}` });
  }
  return options;
});

const effectiveDelimiter = computed(() => {
  if (delimChoice.value !== 'auto') return delimChoice.value;
  const source = (props.aText || '').trim() ? props.aText : props.bText;
  return detectDelimiter(source);
});

const delimLabel = computed(() => {
  const d = effectiveDelimiter.value;
  if (d === ',') return '逗号 ,';
  if (d === '\t') return '制表符 ⇥';
  if (d === ';') return '分号 ;';
  return d;
});

/** 分隔符判错的兜底说明：自动判别 + 一键手动切换（切换后整条 computed 链立即重算） */
const delimHint = computed(() => (delimChoice.value === 'auto'
  ? '自动判别：取前 20 行里引号外出现最多的逗号/制表符/分号；判错时点上面的按钮手动切换，切换后立即重算'
  : '已手动指定分隔符（点「自动」可恢复自动判别）'));

const parsedA = computed(() => parseSide(props.aText, effectiveDelimiter.value));
const parsedB = computed(() => parseSide(props.bText, effectiveDelimiter.value));
const truncated = computed(() => parsedA.value.total > MAX_ROWS || parsedB.value.total > MAX_ROWS);

const aligned = computed(() => alignRows(parsedA.value.rows, parsedB.value.rows, hasHeader.value));
const approxMode = computed(() => aligned.value.some((row) => row.approx));
const diffCount = computed(() => aligned.value.filter((row) => row.kind !== 'same').length);
const shownRows = computed(() => (onlyDiff.value
  ? aligned.value.filter((row) => row.kind !== 'same')
  : aligned.value));

const aHeaderCells = computed(() => (hasHeader.value ? (parsedA.value.rows[0] ?? []) : []));
const bHeaderCells = computed(() => (hasHeader.value ? (parsedB.value.rows[0] ?? []) : []));

/** 每侧 = 行号列 + N 个等宽单元格；列少时也至少留 1 列，避免 grid 模板非法 */
function sideStyle(cellCount: number): Record<string, string> {
  return { gridTemplateColumns: `40px repeat(${Math.max(1, cellCount)}, minmax(0, 1fr))` };
}

// 父级切换分隔符时同步下拉（'auto' 以外的值视为手选）
watch(() => props.delimiter, (value) => {
  delimChoice.value = value && value !== 'auto' ? value : 'auto';
}, { immediate: true });
</script>

<style scoped>
.tdp {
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
}

/* ===== 工具条 ===== */
.tdp-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2, 8px);
  padding: var(--space-2, 8px) var(--space-3, 12px);
  flex-shrink: 0;
  background: var(--el-fill-color-light, var(--color-surface-hover));
  border-bottom: 1px solid var(--el-border-color-lighter, var(--color-border));
}
.tdp-spacer { flex: 1; }
.tdp-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  background: var(--el-bg-color, var(--color-surface));
  border: 1px solid var(--el-border-color-lighter, var(--color-border));
}
.tdp-seg-btn {
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-size: var(--font-size-xs, 11px);
  cursor: pointer;
  transition: background var(--motion-fast, 120ms) ease, color var(--motion-fast, 120ms) ease;
}
.tdp-seg-btn:hover { color: var(--el-color-primary); }
.tdp-seg-btn.is-on {
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
  font-weight: 600;
}
.tdp-delim,
.tdp-stat {
  font-size: var(--font-size-xs, 11px);
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-variant-numeric: tabular-nums;
}
.tdp-delim-note { color: var(--el-text-color-placeholder, var(--color-text-tertiary)); }

/* ===== 提示 / 空态 ===== */
.tdp-warn {
  flex-shrink: 0;
  padding: 5px var(--space-3, 12px);
  background: var(--el-color-warning-light-9);
  color: var(--el-color-warning);
  font-size: var(--font-size-xs, 11px);
  border-bottom: 1px solid var(--el-border-color-lighter, var(--color-border));
}
.tdp-warn-link {
  margin-left: 6px;
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}
.tdp-warn-link:hover { opacity: 0.8; }
.tdp-warn-detail {
  margin: 4px 0 0;
  font-size: 11px;
  font-weight: 400;
  line-height: 1.55;
  color: var(--el-text-color-regular, var(--color-text));
}
.tdp-warn.is-strong { font-weight: 600; }
.tdp-state {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px 16px;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-size: var(--font-size-sm, 12px);
}

/* ===== 表格区 ===== */
.tdp-scroll {
  flex: 1 1 auto;
  min-height: 0;
  /* 父级（对比中心详情区）给了确定高度时撑满；独立使用时 100% 解析为 auto */
  max-height: 100%;
  overflow: auto;
  overscroll-behavior: contain;
}

.tdp-head {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  gap: var(--space-2, 8px);
  padding: 0 var(--space-2, 8px);
  background: var(--el-fill-color, color-mix(in srgb, var(--color-text) 6%, transparent));
  border-bottom: 1px solid var(--el-border-color, var(--color-border-strong));
}

.tdp-row {
  display: flex;
  gap: var(--space-2, 8px);
  padding: 0 var(--space-2, 8px);
  border-bottom: 1px solid color-mix(in srgb, var(--el-border-color-lighter, var(--color-border)) 55%, transparent);
}
/* 行级着色 */
.tdp-row.is-removed { background: color-mix(in srgb, var(--el-color-danger) 7%, transparent); }
.tdp-row.is-added { background: color-mix(in srgb, var(--el-color-success) 7%, transparent); }
.tdp-row.is-modified { background: color-mix(in srgb, var(--el-color-warning) 5%, transparent); }

.tdp-side {
  flex: 1 1 0;
  min-width: 0;
  display: grid;
  align-items: stretch;
}

.tdp-gutter {
  padding: 3px 6px;
  text-align: right;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--el-text-color-placeholder, var(--color-text-tertiary));
  background: var(--el-fill-color-lighter, var(--color-surface-hover));
  border-right: 1px solid var(--el-border-color-lighter, var(--color-border));
  user-select: none;
}
.tdp-cell {
  min-width: 0;
  padding: 3px 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  border-right: 1px solid color-mix(in srgb, var(--el-border-color-lighter, var(--color-border)) 45%, transparent);
}
.tdp-cell.is-head {
  font-family: var(--font-body, sans-serif);
  font-weight: 600;
  color: var(--el-text-color-primary, var(--color-text));
  border-right-color: color-mix(in srgb, var(--el-border-color, var(--color-border-strong)) 60%, transparent);
}
/* 单元格级差异：左侧红底（旧值）、右侧绿底（新值） */
.tdp-side-a .tdp-cell.is-diff {
  background: color-mix(in srgb, var(--el-color-danger) 16%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--el-color-danger) 32%, transparent);
}
.tdp-side-b .tdp-cell.is-diff {
  background: color-mix(in srgb, var(--el-color-success) 16%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--el-color-success) 32%, transparent);
}
/* 单侧缺失的行：空侧用斜纹提示「这里没有对应行」 */
.tdp-row.is-removed .tdp-side-b,
.tdp-row.is-added .tdp-side-a {
  background-image: repeating-linear-gradient(
    45deg,
    transparent,
    transparent 5px,
    color-mix(in srgb, var(--el-text-color-placeholder) 10%, transparent) 5px,
    color-mix(in srgb, var(--el-text-color-placeholder) 10%, transparent) 7px
  );
}

/* 移动端 A/B 标签（桌面隐藏） */
.tdp-mtag { display: none; }

/* ===== ≤900px：左右两半改成上下堆叠，单列不横向溢出 ===== */
@media (max-width: 900px) {
  .tdp-row,
  .tdp-head {
    display: block;
    padding: 0 6px;
  }
  .tdp-row .tdp-side,
  .tdp-head .tdp-side {
    width: 100%;
  }
  .tdp-row .tdp-side-b { border-top: 1px dashed var(--el-border-color, var(--color-border-strong)); }
  .tdp-head .tdp-side-b { margin-top: 2px; }
  .tdp-mtag {
    display: block;
    grid-column: 1 / -1;
    padding: 2px 2px 0;
    font-size: 10px;
    font-weight: 700;
    color: var(--el-text-color-secondary, var(--color-text-secondary));
  }
  .tdp-cell { font-size: 11px; }
  .tdp-stat { width: 100%; }
}
</style>

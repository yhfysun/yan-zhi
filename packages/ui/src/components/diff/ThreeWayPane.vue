<!--
  ThreeWayPane.vue — 三路合并（base = 共同祖先，ours / theirs = 两侧改动）

  · 纯展示 + 纯计算：文本由父级传入，逐块选择后 emit('resolve', 最终文本)。
  · 变更块用 @codemirror/merge 的 diff(base, side) 求（字符级区间），
    再按「区间并集」聚成冲突块 —— 算法取舍与退化情况见脚本顶部注释。
  · 交互：只有一侧变更 → 自动合并；两侧都变且结果不同 → 冲突，给三张卡片
    （保留 ours / 保留 theirs / 手动编辑）逐块选择；顶部统计、底部实时结果预览。
  · 未选择必须显眼（2026-12-14）：冲突块带「未选」角标 + 虚线边框；未选块在预览里按 ours
    占位，但点「覆盖写回 A / 另存为」时会先弹二次确认（写明「未选的 N 处保留主版本 ours」），
    不会在用户没注意时把 theirs 的改动悄悄丢掉。
  · 顶部统计旁给「上一处冲突 / 下一处冲突」，点击滚动定位到对应冲突块。
  · 写回意图（2026-12-14）：resolve 事件带 target —— 'overwrite'（写回 A 基准）或
    'saveAs'（另存为新文件）。本组件只表达意图，**落盘由父级 DiffHub 决定传输方式**
    （覆盖走 POST /diff/write + baseline，另存走 POST /diff/write + saveAs）。
-->
<template>
  <div class="twp">
    <!-- ===== 顶部统计 + 批量操作 ===== -->
    <div class="twp-bar">
      <span class="twp-stat">
        <b class="is-conflict">{{ conflictCount }}</b> 处冲突，<b class="is-auto">{{ autoCount }}</b> 处自动合并
      </span>
      <template v-if="conflictCount">
        <button type="button" class="twp-btn" title="跳到上一处冲突" @click="goConflict(-1)">上一处冲突</button>
        <button type="button" class="twp-btn" title="跳到下一处冲突" @click="goConflict(1)">下一处冲突</button>
        <span v-if="activeConflictNo" class="twp-pos">第 {{ activeConflictNo }} / {{ conflictCount }} 处</span>
      </template>
      <span class="twp-spacer"></span>
      <template v-if="conflictCount">
        <button
          type="button"
          class="twp-btn"
          :title="`把所有冲突块都改为保留 ${oursLabel}`"
          @click="bulkChoose('ours')"
        >全部保留 {{ oursShort }}</button>
        <button
          type="button"
          class="twp-btn"
          :title="`把所有冲突块都改为保留 ${theirsLabel}`"
          @click="bulkChoose('theirs')"
        >全部保留 {{ theirsShort }}</button>
        <button
          type="button"
          class="twp-btn"
          title="清空所有冲突块的选择（未选择时结果按 ours 展示）"
          @click="bulkChoose('clear')"
        >重置选择</button>
      </template>
    </div>

    <div v-if="!blocks.length" class="twp-empty">
      两侧与共同祖先一致，没有需要合并的改动
    </div>

    <!-- ===== 变更块列表 ===== -->
    <div v-else class="twp-body">
      <template v-for="(block, index) in blocks" :key="index">
        <!-- 自动合并块：紧凑展示，不需要用户操作 -->
        <div v-if="block.kind !== 'conflict'" class="twp-auto">
          <div class="twp-auto-head">
            <span class="twp-tag is-auto">自动合并</span>
            <span class="twp-auto-src">{{ autoLabel(block) }}</span>
            <span class="twp-spacer"></span>
            <el-tooltip :content="`base 字符区间 [${block.start}, ${block.end})`" placement="top">
              <span class="twp-range">base {{ block.start }}–{{ block.end }}</span>
            </el-tooltip>
          </div>
          <pre class="twp-auto-text">{{ autoText(block) }}</pre>
        </div>

        <!-- 冲突块：三张卡片逐块选择 -->
        <div
          v-else
          class="twp-conflict"
          :class="{ 'is-done': !!block.choice, 'is-unresolved': !block.choice, 'is-active': activeBlockIndex === index }"
          :ref="(el) => setBlockEl(index, el)"
        >
          <div class="twp-conflict-head">
            <span class="twp-tag is-conflict">冲突 {{ conflictIndex(index) }}/{{ conflictCount }}</span>
            <span v-if="!block.choice" class="twp-tag is-todo">未选</span>
            <span class="twp-choice" :class="{ 'is-todo': !block.choice }">{{ choiceLabel(block) }}</span>
            <span class="twp-spacer"></span>
            <el-tooltip :content="`base 字符区间 [${block.start}, ${block.end})`" placement="top">
              <span class="twp-range">base {{ block.start }}–{{ block.end }}</span>
            </el-tooltip>
          </div>

          <div class="twp-base">
            <span class="twp-base-label">base 原文</span>
            <pre class="twp-base-text">{{ baseSnippet(block) }}</pre>
          </div>

          <div class="twp-cards">
            <button
              type="button"
              class="twp-card"
              :class="{ 'is-on': block.choice === 'ours' }"
              :aria-pressed="block.choice === 'ours'"
              @click="choose(index, 'ours')"
            >
              <span class="twp-card-head">
                <span class="twp-card-who" :title="oursLabel">保留 {{ oursShort }}</span>
                <span class="twp-card-sub">仅此块</span>
              </span>
              <pre class="twp-card-text">{{ block.oursText || '（空）' }}</pre>
            </button>
            <button
              type="button"
              class="twp-card"
              :class="{ 'is-on': block.choice === 'theirs' }"
              :aria-pressed="block.choice === 'theirs'"
              @click="choose(index, 'theirs')"
            >
              <span class="twp-card-head">
                <span class="twp-card-who" :title="theirsLabel">保留 {{ theirsShort }}</span>
                <span class="twp-card-sub">仅此块</span>
              </span>
              <pre class="twp-card-text">{{ block.theirsText || '（空）' }}</pre>
            </button>
            <div class="twp-card is-edit" :class="{ 'is-on': block.choice === 'custom' }">
              <span class="twp-card-head">手动编辑<span class="twp-card-sub">可改任意文本</span></span>
              <textarea
                v-model="block.custom"
                class="twp-edit"
                spellcheck="false"
                rows="4"
                placeholder="输入这一块最终的合并结果…"
                @input="choose(index, 'custom')"
              ></textarea>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- ===== 底部：结果预览（可编辑）+ 应用 ===== -->
    <div class="twp-foot">
      <div class="twp-foot-head">
        <span class="twp-foot-title">结果预览</span>
        <span v-if="unresolvedCount" class="twp-todo">
          还有 {{ unresolvedCount }} 处未选（预览按 {{ oursShort }} 占位）
        </span>
        <span v-if="manualDirty" class="twp-dirty">已手动编辑</span>
        <span v-else class="twp-foot-hint">随上方选择实时重建</span>
        <span class="twp-spacer"></span>
        <button v-if="manualDirty" type="button" class="twp-btn" @click="regenerate">按选择重新生成</button>
        <el-tooltip content="另存为新文件，不碰 A（基准）" placement="top">
          <el-button size="small" :disabled="!blocks.length" @click="apply('saveAs')">另存为…</el-button>
        </el-tooltip>
        <el-tooltip content="用这份合并结果覆盖 A（基准）；写回前会校验盘上内容仍等于对比时的 A" placement="top">
          <el-button type="primary" size="small" :disabled="!blocks.length" @click="apply('overwrite')">
            覆盖写回 A
          </el-button>
        </el-tooltip>
      </div>
      <!-- 未选冲突会默认保留 ours：应用前必须二次确认，避免把 theirs 的改动悄悄丢掉 -->
      <div v-if="confirmTarget" class="twp-confirm" role="alert">
        <span class="twp-confirm-text">
          还有 <b>{{ unresolvedCount }}</b> 处冲突未选择：将保留主版本 {{ oursShort }}，
          {{ theirsShort }} 在这些块上的改动不会进入结果。
        </span>
        <button type="button" class="twp-btn" @click="jumpFirstUnresolved">去选择</button>
        <button type="button" class="twp-btn is-primary" @click="confirmApply">
          确认{{ confirmTarget === 'overwrite' ? '覆盖写回' : '另存为' }}
        </button>
        <button type="button" class="twp-btn" @click="confirmTarget = null">取消</button>
      </div>
      <el-input
        v-model="resultText"
        class="twp-result"
        type="textarea"
        :rows="8"
        resize="vertical"
        spellcheck="false"
        @input="onResultInput"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * ===== 算法取舍：为什么用「区间并集」而不是行级三路自动合并 =====
 *
 * 1) @codemirror/merge 导出的 diff(a, b) 给出的是**字符区间**级变更块：
 *    fromA/toA 是 a 里的偏移，fromB/toB 是 b 里的偏移。base↔ours 与 base↔theirs
 *    两份变更块都以 base 为坐标系，因此可以直接求「区间并集」：
 *    把所有变更区间按起点排序、相交或相接就合并，得到若干互不相交的 base 区间。
 *
 * 2) 每个区间内：
 *      · 只有一侧有变更            → 自动取该侧（另一侧此区间等于 base）
 *      · 两侧都变且结果文本一致    → 自动合并（同一处改成一样的内容，无歧义）
 *      · 两侧都变且结果文本不同    → 冲突，交给用户逐块选择
 *    因为区间互不相交，按顺序拼接「区间之间未被改动的 base 原文」就能无损重建全文，
 *    不存在行级三路合并里「同一个 hunk 被拆开 / 插入位置有歧义」的问题。
 *
 * 3) 不采用「逐行 LCS 三路自动合并」的原因：
 *    · 行级合并要处理两侧各自插行后的行号错位、同一行两侧各改不同位置、
 *      行尾空白差异等，还要产出 <<<<<<< ======= >>>>>>> 冲突标记再二次解析；
 *    · 本产品形态是「逐块选 ours / theirs / 手动编辑」，块内粒度交给 diff 的字符级
 *      结果更直观，用户看到的就是「这块变成什么」，不需要理解冲突标记；
 *    · 少一层「序列化冲突标记 → 再解析」的实现与出错面。
 *
 * 4) 已知退化（都在 UI 上如实体现，不会静默合错）：
 *    · 相邻但不重叠的两处改动（一侧 [0,5) + 另一侧 [5,10)）会被并成同一块，
 *      于是本可自动合并的两侧改动显示为冲突，需要用户多选一次 —— 偏保守，但不会合错；
 *    · 两侧在同一点插入不同内容 → 同一块内的冲突，没有「两者都保留」的快捷项，
 *      需要在「手动编辑」卡片里自己排列顺序；
 *    · diff 自身带 timeout：超大文件会放弃精细比较、退化为粗粒度区间，
 *      表现为某个冲突块特别大（此时手动编辑最稳妥）；
 *    · 只做「块级」三路，不做行内/词级的三路自动合并。
 */
import { computed, ref, watch } from 'vue';
import { ElButton, ElInput, ElTooltip } from 'element-plus';
import { diff } from '@codemirror/merge';

const props = defineProps<{
  baseText: string;
  oursText: string;
  theirsText: string;
  oursName?: string;
  theirsName?: string;
}>();

/**
 * 写回意图：
 *   · overwrite = 覆盖 A（基准）；
 *   · saveAs    = 另存为新文件（不碰 A）。
 * 只emit 意图，不在这里决定 HTTP 端点 —— 传输取舍（merge vs write）属于父级 DiffHub。
 */
type ResolveTarget = 'overwrite' | 'saveAs';

const emit = defineEmits<{
  (e: 'resolve', content: string, target: ResolveTarget): void;
  (e: 'notify', msg: { type: 'success' | 'error' | 'warning'; text: string }): void;
}>();

/** diff 在超大输入上会按 timeout 放弃精细比较，这里给 3s 上限 */
const DIFF_TIMEOUT_MS = 3000;

interface SideChange {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

type BlockKind = 'ours' | 'theirs' | 'same' | 'conflict';
type Choice = '' | 'ours' | 'theirs' | 'custom';

interface Block {
  /** base 字符区间 [start, end) */
  start: number;
  end: number;
  /** 该区间上 ours / theirs 各自的完整内容（未变更部分是 base 原文） */
  oursText: string;
  theirsText: string;
  kind: BlockKind;
  choice: Choice;
  /** 「手动编辑」卡片的内容；选 ours/theirs 时同步为该侧文本，方便在此基础上微调 */
  custom: string;
}

/** diff(base, side) → 以 base 为坐标系的变更区间 */
function computeChanges(base: string, side: string): SideChange[] {
  if (base === side) return [];
  try {
    return diff(base, side, { timeout: DIFF_TIMEOUT_MS }).map((change) => ({
      fromA: change.fromA,
      toA: change.toA,
      fromB: change.fromB,
      toB: change.toB,
    }));
  } catch {
    // 极端输入（内存不足等）兜底：整篇视为一处改动交给用户手动处理，绝不静默丢内容
    return [{ fromA: 0, toA: base.length, fromB: 0, toB: side.length }];
  }
}

/**
 * 求某一侧在 base 区间 [start, end) 上的完整内容：
 * 按该侧变更块依次替换，块与块之间补上 base 原文。
 */
function applySide(
  base: string,
  changes: SideChange[],
  side: string,
  start: number,
  end: number,
): string {
  let out = '';
  let cursor = start;
  for (const change of changes) {
    // 区间并集保证「与块相交的变更」必然整块落在块内；这里再挡一次越界输入
    if (change.fromA < start || change.toA > end) continue;
    out += base.slice(cursor, change.fromA);
    out += side.slice(change.fromB, change.toB);
    cursor = change.toA;
  }
  out += base.slice(cursor, end);
  return out;
}

/**
 * 区间并集：排序后，与上一块相交**或相接**（s <= last.end）就合并。
 * 相接也合并是保守选择：否则两个相邻编辑的先后顺序是任意的，
 * 并成一块让用户判断更不容易合错（代价见文件顶部「已知退化」）。
 * 零长度区间（纯插入）同样参与合并。
 */
function mergeRanges(input: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...input].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = out[out.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

// ===== 状态 =====
const blocks = ref<Block[]>([]);
const resultText = ref('');
/** 用户直接在结果预览里改过 → 之后的选择不再覆盖预览，需手动「按选择重新生成」 */
const manualDirty = ref(false);

const oursLabel = computed(() => props.oursName || 'ours');
const theirsLabel = computed(() => props.theirsName || 'theirs');
/** 卡片标题/按钮用文件名（父级传进来的是完整路径，完整值放在 title 里） */
function shortName(name: string): string {
  const parts = name.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || name;
}
const oursShort = computed(() => shortName(oursLabel.value));
const theirsShort = computed(() => shortName(theirsLabel.value));
const conflictCount = computed(() => blocks.value.filter((b) => b.kind === 'conflict').length);
const autoCount = computed(() => blocks.value.length - conflictCount.value);
const unresolvedCount = computed(
  () => blocks.value.filter((b) => b.kind === 'conflict' && !b.choice).length,
);

/** 当前浏览/高亮的冲突块（blocks 下标，-1 = 未定位） */
const activeBlockIndex = ref(-1);
/** 应用前的二次确认目标（null = 没有待确认的写回） */
const confirmTarget = ref<ResolveTarget | null>(null);
/** 冲突块 DOM：上一处 / 下一处冲突要滚动定位（普通 Map，不参与响应式） */
const blockEls = new Map<number, HTMLElement>();

const conflictIndexes = computed<number[]>(() => {
  const out: number[] = [];
  blocks.value.forEach((b, i) => {
    if (b.kind === 'conflict') out.push(i);
  });
  return out;
});
/** 当前高亮的是第几处冲突（1-based；没定位时为 0，工具栏不显示「第 k 处」） */
const activeConflictNo = computed(() => {
  const pos = conflictIndexes.value.indexOf(activeBlockIndex.value);
  return pos >= 0 ? pos + 1 : 0;
});

function setBlockEl(index: number, el: unknown): void {
  if (el instanceof HTMLElement) blockEls.set(index, el);
  else blockEls.delete(index);
}

function revealBlock(index: number): void {
  activeBlockIndex.value = index;
  // jsdom 没有 scrollIntoView：可选调用，别让「跳转」在无头环境里抛错
  blockEls.get(index)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
}

/** 上一处 / 下一处冲突（首尾循环；尚未定位时从第一处 / 最后一处开始） */
function goConflict(dir: 1 | -1): void {
  const list = conflictIndexes.value;
  if (!list.length) return;
  const pos = list.indexOf(activeBlockIndex.value);
  const next = pos < 0
    ? (dir === 1 ? 0 : list.length - 1)
    : (pos + dir + list.length) % list.length;
  revealBlock(list[next]);
}

/** 定位到第一处未选择的冲突（确认条上的「去选择」） */
function jumpFirstUnresolved(): void {
  const index = blocks.value.findIndex((b) => b.kind === 'conflict' && !b.choice);
  if (index >= 0) revealBlock(index);
}

/** 单个块在最终结果里的文本 */
function blockOutput(block: Block): string {
  if (block.kind === 'conflict') {
    if (block.choice === 'theirs') return block.theirsText;
    if (block.choice === 'custom') return block.custom;
    // 未选择：预览按 ours 占位（apply 前会二次确认「未选的 N 处保留主版本 ours」）
    return block.oursText;
  }
  return block.kind === 'theirs' ? block.theirsText : block.oursText;
}

/** 最终文本：块之间补 base 原文，块内取当前选择 */
const finalText = computed(() => {
  const base = props.baseText || '';
  let out = '';
  let cursor = 0;
  for (const block of blocks.value) {
    out += base.slice(cursor, block.start);
    out += blockOutput(block);
    cursor = block.end;
  }
  out += base.slice(cursor);
  return out;
});

/** 选择变化 → 实时重建预览（手动编辑过就不再覆盖，避免把手写内容冲掉） */
watch(finalText, (value) => {
  if (!manualDirty.value) resultText.value = value;
});

/**
 * 重建变更块（文本变化时）。
 * 注意：这里会重置所有选择 —— 输入变了，旧的逐块选择已经对不上新块，保留下标反而会合错。
 */
function rebuild(): void {
  const base = props.baseText || '';
  const ours = props.oursText || '';
  const theirs = props.theirsText || '';

  const oursChanges = computeChanges(base, ours);
  const theirsChanges = computeChanges(base, theirs);
  const ranges = mergeRanges(
    [...oursChanges, ...theirsChanges].map((c) => [c.fromA, c.toA] as [number, number]),
  );

  const next: Block[] = [];
  for (const [start, end] of ranges) {
    const inOurs = oursChanges.filter((c) => c.fromA >= start && c.toA <= end);
    const inTheirs = theirsChanges.filter((c) => c.fromA >= start && c.toA <= end);
    const oursText = applySide(base, inOurs, ours, start, end);
    const theirsText = applySide(base, inTheirs, theirs, start, end);

    let kind: BlockKind;
    if (!inOurs.length) kind = 'theirs';          // 只有 theirs 改了
    else if (!inTheirs.length) kind = 'ours';     // 只有 ours 改了
    else if (oursText === theirsText) kind = 'same'; // 两侧改成一样 → 自动合并
    else kind = 'conflict';

    next.push({ start, end, oursText, theirsText, kind, choice: '', custom: oursText });
  }

  blocks.value = next;
  manualDirty.value = false;
  resultText.value = finalText.value;
  activeBlockIndex.value = -1;
  confirmTarget.value = null;
  blockEls.clear();
}

// ===== 交互 =====
/** 点「保留 ours / 保留 theirs / 手动编辑」卡片 */
function choose(index: number, choice: 'ours' | 'theirs' | 'custom'): void {
  const block = blocks.value[index];
  if (!block || block.kind !== 'conflict') return;
  block.choice = choice;
  // 选某一侧时把编辑框同步成该侧内容：用户可以先「选一侧」再在其上微调，而不是面对空白框
  if (choice === 'ours' || choice === 'theirs') {
    block.custom = choice === 'ours' ? block.oursText : block.theirsText;
  }
}

function bulkChoose(side: 'ours' | 'theirs' | 'clear'): void {
  for (const block of blocks.value) {
    if (block.kind !== 'conflict') continue;
    if (side === 'clear') {
      block.choice = '';
      block.custom = block.oursText;
      continue;
    }
    block.choice = side;
    block.custom = side === 'ours' ? block.oursText : block.theirsText;
  }
}

/** 结果预览被手工改动 */
function onResultInput(): void {
  manualDirty.value = true;
}

/** 丢弃手工改动，按当前选择重新生成预览 */
function regenerate(): void {
  manualDirty.value = false;
  resultText.value = finalText.value;
}

function apply(target: ResolveTarget): void {
  if (!blocks.value.length) {
    emit('notify', { type: 'warning', text: '两侧与共同祖先一致，没有需要应用的改动' });
    return;
  }
  if (unresolvedCount.value > 0) {
    // ★ 二次确认：未选块默认填 ours，直接应用 = 悄悄丢掉 theirs 的改动。
    //   这里不写盘、只亮确认条；用户点「确认」才 emit resolve。
    confirmTarget.value = target;
    jumpFirstUnresolved();
    emit('notify', {
      type: 'warning',
      text: `还有 ${unresolvedCount.value} 处冲突未选择：确认后这些块将保留主版本 ${oursLabel.value}`,
    });
    return;
  }
  confirmTarget.value = null;
  emit('resolve', resultText.value, target);
}

/** 确认应用（确认条上已写明「未选的 N 处保留主版本 ours」） */
function confirmApply(): void {
  const target = confirmTarget.value;
  if (!target) return;
  confirmTarget.value = null;
  emit('resolve', resultText.value, target);
}

// ===== 展示辅助 =====
function conflictIndex(index: number): number {
  let n = 0;
  for (let i = 0; i <= index && i < blocks.value.length; i += 1) {
    if (blocks.value[i].kind === 'conflict') n += 1;
  }
  return n;
}

function autoLabel(block: Block): string {
  if (block.kind === 'same') return '两侧改动一致';
  if (block.kind === 'ours') return `仅 ${oursShort.value} 有改动`;
  return `仅 ${theirsShort.value} 有改动`;
}

function autoText(block: Block): string {
  return block.kind === 'theirs' ? block.theirsText : block.oursText;
}

function choiceLabel(block: Block): string {
  if (!block.choice) return '待选择';
  if (block.choice === 'ours') return `已保留 ${oursShort.value}`;
  if (block.choice === 'theirs') return `已保留 ${theirsShort.value}`;
  return '已手动编辑';
}

/** base 片段（过长只给前 400 字符，避免冲突块把页面撑爆） */
function baseSnippet(block: Block): string {
  const text = (props.baseText || '').slice(block.start, block.end);
  if (!text) return '（此处 base 为空）';
  return text.length > 400 ? `${text.slice(0, 400)}…` : text;
}

watch(
  [() => props.baseText, () => props.oursText, () => props.theirsText],
  () => rebuild(),
  { immediate: true },
);

// 用户把冲突逐块选完（或全部保留某侧）后，确认条自动消失，避免停在一个「未选 0 处」的提示上
watch(unresolvedCount, (n) => {
  if (n === 0) confirmTarget.value = null;
});
</script>

<style scoped>
.twp {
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

/* ===== 顶部 ===== */
.twp-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2, 8px);
  padding: var(--space-2, 8px) var(--space-3, 12px);
  flex-shrink: 0;
  background: var(--el-fill-color-light, var(--color-surface-hover));
  border-bottom: 1px solid var(--el-border-color-lighter, var(--color-border));
}
.twp-spacer { flex: 1; }
.twp-stat {
  font-size: var(--font-size-sm, 12px);
  color: var(--el-text-color-secondary, var(--color-text-secondary));
}
.twp-stat b {
  font-size: var(--font-size-md, 14px);
  font-variant-numeric: tabular-nums;
}
.twp-stat .is-conflict { color: var(--el-color-danger); }
.twp-stat .is-auto { color: var(--el-color-success); }
.twp-pos {
  font-size: var(--font-size-xs, 11px);
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-variant-numeric: tabular-nums;
}
.twp-todo {
  font-size: var(--font-size-xs, 11px);
  font-weight: 600;
  color: var(--el-color-warning);
}
.twp-btn {
  height: 26px;
  padding: 0 10px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  border: 1px solid var(--el-border-color-lighter, var(--color-border));
  border-radius: var(--el-border-radius-base, 8px);
  background: var(--el-bg-color, var(--color-surface));
  color: var(--el-text-color-primary, var(--color-text));
  font-size: var(--font-size-xs, 11px);
  cursor: pointer;
  white-space: nowrap;
}
.twp-btn:hover {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
}
.twp-btn.is-primary {
  background: var(--el-color-primary);
  border-color: var(--el-color-primary);
  color: #fff;
}
.twp-btn.is-primary:hover { color: #fff; filter: brightness(1.06); }

/* ===== 块列表 ===== */
.twp-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px 16px;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  font-size: var(--font-size-sm, 12px);
}
.twp-body {
  flex: 1 1 auto;
  min-height: 120px;
  overflow: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: var(--space-2, 8px);
  padding: var(--space-3, 12px);
}

/* 自动合并块 */
.twp-auto {
  border: 1px solid var(--el-border-color-lighter, var(--color-border));
  border-left: 3px solid var(--el-color-success);
  border-radius: var(--el-border-radius-base, 8px);
  background: color-mix(in srgb, var(--el-color-success) 4%, var(--el-bg-color));
  overflow: hidden;
}
.twp-auto-head,
.twp-conflict-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  font-size: var(--font-size-xs, 11px);
}
.twp-auto-src { color: var(--el-text-color-secondary, var(--color-text-secondary)); }
.twp-tag {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.02em;
}
.twp-tag.is-auto {
  color: var(--el-color-success);
  background: var(--el-color-success-light-9);
}
.twp-tag.is-conflict {
  color: var(--el-color-danger);
  background: var(--el-color-danger-light-9);
}
.twp-tag.is-todo {
  color: var(--el-color-warning);
  background: var(--el-color-warning-light-9);
}
.twp-range {
  font-family: var(--font-mono, monospace);
  font-size: 10px;
  color: var(--el-text-color-tertiary, var(--color-text-tertiary));
  cursor: help;
}
.twp-auto-text {
  margin: 0;
  padding: 6px 10px;
  max-height: 96px;
  overflow: auto;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

/* 冲突块 */
.twp-conflict {
  border: 1px solid color-mix(in srgb, var(--el-color-danger) 32%, transparent);
  border-radius: var(--el-border-radius-base, 8px);
  background: var(--el-bg-color, var(--color-surface));
  overflow: hidden;
}
.twp-conflict.is-done {
  border-color: color-mix(in srgb, var(--el-color-success) 40%, transparent);
}
/* 未选择的冲突块必须一眼可见：虚线边框 + 更实的红，避免「默认 ours」被当成已决定 */
.twp-conflict.is-unresolved {
  border-style: dashed;
  border-color: color-mix(in srgb, var(--el-color-danger) 62%, transparent);
}
.twp-conflict.is-active {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--el-color-primary) 45%, transparent);
}
.twp-conflict-head {
  background: var(--el-color-danger-light-9);
  border-bottom: 1px solid var(--el-border-color-lighter, var(--color-border));
}
.twp-conflict.is-done .twp-conflict-head { background: var(--el-color-success-light-9); }
.twp-choice {
  font-weight: 600;
  color: var(--el-color-success);
}
.twp-choice.is-todo { color: var(--el-color-danger); }

.twp-base {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  padding: 4px 10px;
  background: var(--el-fill-color-lighter, var(--color-surface-hover));
  border-bottom: 1px solid var(--el-border-color-lighter, var(--color-border));
}
.twp-base-label {
  flex-shrink: 0;
  font-size: 10px;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
  padding-top: 2px;
}
.twp-base-text {
  margin: 0;
  flex: 1;
  min-width: 0;
  max-height: 72px;
  overflow: auto;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--el-text-color-secondary, var(--color-text-secondary));
}

/* 三张卡片 */
.twp-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2, 8px);
  padding: var(--space-2, 8px);
}
.twp-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 6px 8px;
  text-align: left;
  border: 1px solid var(--el-border-color-lighter, var(--color-border));
  border-radius: var(--el-border-radius-base, 8px);
  background: var(--el-bg-color, var(--color-surface));
  color: inherit;
  font: inherit;
  cursor: pointer;
  transition: border-color var(--motion-fast, 120ms) ease, background var(--motion-fast, 120ms) ease;
}
.twp-card:hover { border-color: var(--el-color-primary); }
.twp-card.is-on {
  border-color: var(--el-color-primary);
  box-shadow: 0 0 0 1px var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
.twp-card.is-edit { cursor: default; }
.twp-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: var(--font-size-xs, 11px);
  font-weight: 600;
  color: var(--el-text-color-primary, var(--color-text));
}
.twp-card-who {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.twp-card-sub {
  flex-shrink: 0;
  font-weight: 400;
  font-size: 10px;
  color: var(--el-text-color-tertiary, var(--color-text-tertiary));
}
.twp-card-text {
  margin: 0;
  max-height: 132px;
  overflow: auto;
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
.twp-edit {
  width: 100%;
  box-sizing: border-box;
  min-height: 72px;
  padding: 4px 6px;
  border: 1px solid var(--el-border-color-lighter, var(--color-border));
  border-radius: 6px;
  background: var(--el-fill-color-blank, var(--el-bg-color));
  color: var(--el-text-color-primary, var(--color-text));
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  line-height: 1.5;
  resize: vertical;
  outline: none;
}
.twp-edit:focus { border-color: var(--el-color-primary); }

/* ===== 底部预览 ===== */
.twp-foot {
  flex-shrink: 0;
  border-top: 1px solid var(--el-border-color-lighter, var(--color-border));
  background: var(--el-fill-color-light, var(--color-surface-hover));
  padding: var(--space-2, 8px) var(--space-3, 12px) var(--space-3, 12px);
}
.twp-foot-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2, 8px);
  margin-bottom: 6px;
}
.twp-foot-title {
  font-size: var(--font-size-sm, 12px);
  font-weight: 600;
  color: var(--el-text-color-primary, var(--color-text));
}
.twp-foot-hint,
.twp-dirty {
  font-size: var(--font-size-xs, 11px);
  color: var(--el-text-color-tertiary, var(--color-text-tertiary));
}
.twp-dirty { color: var(--el-color-warning); font-weight: 600; }
/* 未选冲突的应用前二次确认条 */
.twp-confirm {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2, 8px);
  margin-bottom: 6px;
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--el-color-danger) 40%, transparent);
  border-radius: var(--el-border-radius-base, 8px);
  background: var(--el-color-danger-light-9);
  color: var(--el-text-color-primary, var(--color-text));
  font-size: var(--font-size-xs, 11px);
}
.twp-confirm-text {
  flex: 1 1 260px;
  min-width: 0;
  line-height: 1.5;
}
.twp-confirm-text b { color: var(--el-color-danger); }
.twp-result :deep(.el-textarea__inner) {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  line-height: 1.55;
  background: var(--el-bg-color, var(--color-surface));
  color: var(--el-text-color-primary, var(--color-text));
  box-shadow: 0 0 0 1px var(--el-border-color-lighter, var(--color-border)) inset;
}

/* ===== ≤900px：单列自适应 ===== */
@media (max-width: 900px) {
  .twp-bar,
  .twp-foot { padding: var(--space-2, 8px); }
  .twp-body { padding: var(--space-2, 8px); }
  .twp-cards { grid-template-columns: minmax(0, 1fr); }
  .twp-card-text { max-height: 108px; }
  .twp-base { flex-direction: column; gap: 2px; }
  .twp-btn { flex: 1 1 auto; }
}
</style>

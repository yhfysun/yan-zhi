<!--
  DiffTextPane.vue —— 文本并排对比面板（对比中心右侧详情，也可单独复用）

  为什么不复用 components/chat/DiffBody.vue：
    · DiffBody 吃的是**服务端产出的 unified diff 文本**，而对比中心后端刻意不产 unified
      （见 apps/server/src/services/diff-compare.ts 顶部设计取舍）—— 两套渲染口径必然漂移；
    · 这里直接用 @codemirror/merge 的 MergeView 渲染两侧**原文**，diff 计算、行内高亮、
      折叠未变区域、chunk 坐标都由它提供，前端不再自己解析 diff。

  交互对齐 IDEA 的 Diff Viewer：
    · F4 = 下一处、F7 = 上一处（本任务口径；不再另配 Shift+F7）
    · 快捷键是**面板级**的：编辑器内走 domEventHandlers，编辑器外（工具栏 / 面板空白处）
      走 window 兜底并在 onBeforeUnmount 注销 —— 不要求用户先点进 MergeView 才生效；
      输入框 / 文本域聚焦时不拦截，同屏多面板时按键只归聚焦的那个面板
    · 工具栏同时给按钮 + F4/F7 徽标，键盘与鼠标都能用
    · 逐块接受（2026-12-14）：右侧差异块清单给「接受这块 / 忽略这块」，可勾选后
      「接受选中」；忽略的块在 B 侧灰化且不计入「全部接受」，状态栏显示忽略/勾选计数。
      emit('accept', content, hunks) 里 hunks 是 **B 侧 1-based 行号区间**（后端 /diff/merge 坐标），
      content 是「以 A 为底、只换选中块」的合并预览（与 hunks 语义严格一致）。

  ★ 大文件保护（2026-12-14）：
    任一侧 > 3000 行时**默认折叠未变区域**（MergeView 的 collapseUnchanged），
    页面上常驻「大文件保护」提示条（写明"内容没有丢失"）；用户可一键「展开全部未变区域」，
    但默认不承担卡顿风险。
    另外 diff 计算带 timeout —— 极端不同的两文件宁可退回粗粒度 diff，也不能把页面卡死。

  ★ 空差异（2026-12-14）：两侧逐字符相同时在顶部给「两侧内容一致」空态。
    判据用 props 文本而不是 chunk —— diff 尚未算完时 chunk 也是空的，不能据此说"一致"。
-->
<template>
  <div ref="rootRef" class="dtp">
    <!-- ===== 工具栏：导航 / 接受 / 摘要 / 忽略空白 ===== -->
    <div class="dtp-bar">
      <span v-if="navIndexes.length" class="dtp-count">
        <template v-if="currentNo">第 {{ currentNo }} 处 / 共 {{ navIndexes.length }} 处</template>
        <template v-else>共 {{ navIndexes.length }} 处差异</template>
      </span>
      <span v-else class="dtp-count muted">无差异</span>

      <span v-if="checkedCount" class="dtp-count">已勾选 {{ checkedCount }} 处</span>
      <span v-if="ignoredCount" class="dtp-count ignored">已忽略 {{ ignoredCount }} 处</span>

      <button class="dtp-btn" type="button" :disabled="!navIndexes.length" title="上一处差异（F7）" @click="goPrev">
        上一处<kbd class="dtp-kbd">F7</kbd>
      </button>
      <button class="dtp-btn" type="button" :disabled="!navIndexes.length" title="下一处差异（F4）" @click="goNext">
        下一处<kbd class="dtp-kbd">F4</kbd>
      </button>

      <span class="dtp-sep" />

      <button
        class="dtp-btn primary"
        type="button"
        :disabled="!checkedCount"
        title="只接受已勾选的差异块；未勾选/已忽略的块保持 A 侧原样"
        @click="acceptSelected"
      >接受选中{{ checkedCount ? `（${checkedCount}）` : '' }}</button>
      <button
        class="dtp-btn"
        type="button"
        :disabled="!unignoredCount"
        :title="ignoredCount ? `接受全部差异块（已忽略的 ${ignoredCount} 处不计入）` : '接受全部差异块'"
        @click="acceptAll"
      >全部接受</button>
      <button class="dtp-btn" type="button" :disabled="!chunks.length" @click="copySummary">复制差异摘要</button>

      <label class="dtp-switch" title="开启后，只有空白差异的改动块不参与「上一处/下一处」导航（内容仍照常显示）">
        <input v-model="skipWhitespace" type="checkbox" />
        忽略空白
      </label>

      <button v-if="bigFile" class="dtp-btn" type="button" @click="toggleCollapse">
        {{ collapse ? '展开全部未变区域' : '折叠未变区域' }}
      </button>
    </div>

    <!-- 空差异：两侧完全一致时给明确空态，避免用户对着折叠区/空白以为内容丢了 -->
    <div v-if="identical" class="dtp-same">
      <span class="dtp-same-mark" aria-hidden="true">=</span>
      <span v-if="bothEmpty">两侧内容一致：两个文件都是空的，没有差异可接受或写回。</span>
      <span v-else>两侧内容一致（A/B 各 {{ aLineCount }} 行），没有差异可接受或写回。</span>
    </div>

    <div v-if="bigFile" class="dtp-banner">
      <template v-if="collapse">
        大文件保护：A {{ aLineCount }} 行 / B {{ bLineCount }} 行（阈值 {{ BIG_LINES }} 行）。
        为性能默认折叠未变区域 —— <strong>内容没有丢失</strong>，点「展开全部未变区域」或行间折叠条即可查看。
      </template>
      <template v-else>
        大文件已展开全部内容（A {{ aLineCount }} 行 / B {{ bLineCount }} 行），导航与滚动可能变慢；
        点「折叠未变区域」可恢复性能保护。
      </template>
    </div>
    <div v-if="skipWhitespace && skippedCount" class="dtp-tip">
      已跳过 {{ skippedCount }} 处仅空白差异（导航不落在这些块上）
    </div>

    <div class="dtp-main">
      <!-- MergeView 挂载点（高度由外部容器给，自身不滚动，滚动交给 .cm-mergeView） -->
      <div ref="hostRef" class="dtp-body"></div>

      <!--
        差异块清单：每块给「接受这块 / 忽略这块」，并支持勾选后「接受选中」。
        为什么做成右侧清单而不是塞进 MergeView 的行内 widget：
          · MergeView 的 DOM 由库注入、随 diff 重算重建，塞自定义按钮要跟它的坐标同步；
          · 清单同时承担"跳到这一处"与忽略计数，键盘（F4/F7）与鼠标两条路径都能用。
      -->
      <aside v-if="chunkRows.length" class="dtp-chunks" aria-label="差异块">
        <div class="dtp-chunks-head">
          <span>差异块（{{ chunkRows.length }}）</span>
          <span class="dtp-chunks-hint">勾选 → 接受选中</span>
        </div>
        <div class="dtp-chunks-body">
          <div
            v-for="row in chunkRows"
            :key="row.i"
            class="dtp-chunk"
            :class="{
              'is-ignored': row.ignored,
              'is-current': row.i === currentIndex,
              'is-picked': row.selected,
              // 仅空白差异 + 开了跳过开关 → 灰化提示「这处不打断你，但内容确实不同」
              'is-ws-skipped': skipWhitespace && whitespaceFlags[row.i],
            }"
          >
            <div class="dtp-chunk-head">
              <input
                type="checkbox"
                class="dtp-chunk-check"
                :checked="row.selected"
                :disabled="row.ignored"
                :title="row.ignored ? '已忽略：先「取消忽略」才能勾选' : '勾选后可「接受选中」'"
                @change="toggleSelect(row.i)"
              />
              <button class="dtp-chunk-jump" type="button" title="跳到这一处（也可用 F4 / F7）" @click="focusChunk(row.i)">
                <span class="dtp-chunk-no">{{ row.i + 1 }}</span>
                <span class="dtp-chunk-range">A {{ row.aStart }}–{{ row.aEnd }} → B {{ row.bStart }}–{{ row.bEnd }}</span>
                <!-- ★ 只标"仅空白"，不隐藏这一块：用户勾了忽略空白后最常问的是
                     「为什么这里还标黄？」—— 标出来就不是 bug，是规则在生效。 -->
                <span
                  v-if="whitespaceFlags[row.i]"
                  class="dtp-chunk-ws"
                  title="这处只差空白字符；勾选「忽略空白」后 F4/F7 会跳过它，但内容确实不同"
                >仅空白</span>
              </button>
            </div>
            <pre class="dtp-chunk-preview">{{ row.preview }}</pre>
            <div class="dtp-chunk-ops">
              <button class="dtp-btn tiny" type="button" :disabled="row.ignored" @click="acceptChunk(row.i)">接受这块</button>
              <button class="dtp-btn tiny" type="button" @click="toggleIgnore(row.i)">
                {{ row.ignored ? '取消忽略' : '忽略这块' }}
              </button>
            </div>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { Compartment, EditorState, type Extension, type Range, type Text } from '@codemirror/state';
import { Decoration, EditorView, lineNumbers, type ViewUpdate } from '@codemirror/view';
import { MergeView, getChunks, goToNextChunk, goToPreviousChunk, type Chunk } from '@codemirror/merge';
import { oneDark } from '@codemirror/theme-one-dark';
import { loadLanguage } from '../code/codeLang';
import { useSettingsStore } from '../../stores/settings';
import {
  clampOffset,
  chunkToHunk,
  mergePreview,
  rangeToLines,
  selectedChunkIndexes,
  unignoredChunkIndexes,
  type ChunkFlag,
} from './diffChunkLines';

const props = withDefaults(defineProps<{
  aText: string;
  bText: string;
  /** 文件名 / 相对路径 / 语言 id（都行，见 fileNameForLanguage）；null = 纯文本 */
  language?: string | null;
  /** 初始「忽略空白」开关状态（导航过滤用，不改变实际内容） */
  ignoreWhitespace?: boolean;
  /** 只读（对比场景默认 true：改动通过「接受这块/接受选中/全部接受」走写回，不在编辑器里直接改） */
  readOnly?: boolean;
}>(), {
  language: null,
  ignoreWhitespace: false,
  readOnly: true,
});

/**
 * accept(content, hunks)：
 *   · content = 「以 A 为底、只把选中块换成 B」的合并预览（全部接受时就是 B 全文）；
 *   · hunks   = 这些块在 **B 侧（incoming 新文件）的 1-based 行号区间**，后端 POST /diff/merge
 *               的 HunkRange 就是这套坐标（见 hunk-apply.ts）。
 * 只关心整文件结果的调用方可以忽略 hunks（emit 签名仍以 content 为首参）。
 */
const emit = defineEmits<{
  accept: [content: string, hunks: Array<{ newStart: number; newEnd: number }>];
  notify: [msg: { type: 'success' | 'error' | 'warning'; text: string }];
}>();

const settingsStore = useSettingsStore();

/** 大文件阈值：超过就默认折叠未变区域（打开大文件时 MergeView 的逐行测量很贵） */
const BIG_LINES = 3000;

const rootRef = ref<HTMLDivElement | null>(null);
const hostRef = ref<HTMLDivElement | null>(null);
const mv = shallowRef<MergeView | null>(null);
/** 当前差异块（来自 MergeView 的 chunk 列表，坐标是两侧文档位置） */
const chunks = ref<readonly Chunk[]>([]);
/**
 * 与 chunks 同下标的界面状态：勾选 / 忽略。
 * 忽略的块在 B 侧灰化、不参与「全部接受」；勾选的块供「接受选中」使用。两者互斥。
 */
const flags = ref<ChunkFlag[]>([]);
/** 当前落点所在的 chunk 下标（-1 = 还没落进任何差异块） */
const currentIndex = ref(-1);

/** 面板内的「忽略空白」开关：只影响导航是否停在"仅空白差异"的块上 */
const skipWhitespace = ref(props.ignoreWhitespace);

/** 语言扩展走 Compartment：异步加载完成后就地注入，不用为语言重建整个视图 */
const langCompartment = new Compartment();
/** 忽略块的灰化装饰走 Compartment：勾选/忽略变化时就地重配，不重建整个视图 */
const ignoredCompartment = new Compartment();

function lineCount(text: string): number {
  const s = text ?? '';
  return s === '' ? 1 : s.split('\n').length;
}

const aLineCount = computed(() => lineCount(props.aText));
const bLineCount = computed(() => lineCount(props.bText));
const bigFile = computed(() => aLineCount.value > BIG_LINES || bLineCount.value > BIG_LINES);
/** 两侧逐字符相同（空差异空态用；不看 chunk —— diff 尚未算完时 chunk 也是空的，不能据此判断） */
const identical = computed(() => (props.aText ?? '') === (props.bText ?? ''));
const bothEmpty = computed(() => (props.aText ?? '').length === 0 && (props.bText ?? '').length === 0);

/** 折叠状态：大文件默认折叠；用户可手动切换（切换会重建视图，见 watch） */
const collapse = ref(bigFile.value);

watch(bigFile, (v) => {
  collapse.value = v;
});

watch(() => props.ignoreWhitespace, (v) => {
  skipWhitespace.value = v;
});

// ===== chunk 文本/坐标辅助 =====

/** 取某个 chunk 在 A/B 两侧的切片文本（位置可能越过文档末尾 1 行，必须 clamp） */
function chunkSlices(chunk: Chunk): { a: string; b: string } {
  const m = mv.value;
  if (!m) return { a: '', b: '' };
  const aDoc = m.a.state.doc;
  const bDoc = m.b.state.doc;
  const af = clampPos(aDoc, chunk.fromA);
  const at = clampPos(aDoc, chunk.toA);
  const bf = clampPos(bDoc, chunk.fromB);
  const bt = clampPos(bDoc, chunk.toB);
  return {
    a: aDoc.sliceString(af, Math.max(af, at)),
    b: bDoc.sliceString(bf, Math.max(bf, bt)),
  };
}

function clampPos(doc: Text, pos: number): number {
  return Math.max(0, Math.min(pos, doc.length));
}

/**
 * 是否「仅空白差异」。
 * 判据：把两侧切片里的所有空白字符删掉后完全相同。
 * 这是唯一不依赖后端归一化规则的判定 —— 后端 ignoreWhitespace 是"算不算差异"，
 * 这里是"导航要不要停"，两边口径允许不同（用户可能想看空白差异，只是不想被它打断）。
 */
function isWhitespaceOnly(chunk: Chunk): boolean {
  const { a, b } = chunkSlices(chunk);
  return a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
}

/** 每个 chunk 的"仅空白"标记（模板/状态栏的 skippedCount 从这里来） */
const whitespaceFlags = computed(() => chunks.value.map((c) => isWhitespaceOnly(c)));

/** 开了开关才「跳过」，没开时 skippedCount 必须显示 0（否则提示会骗人） */
const skippedCount = computed(() =>
  skipWhitespace.value ? whitespaceFlags.value.filter(Boolean).length : 0,
);

/** 可导航的 chunk 下标（忽略空白开关为 true 时滤掉仅空白块） */
const navIndexes = computed(() =>
  chunks.value
    .map((_, i) => i)
    .filter((i) => !(skipWhitespace.value && whitespaceFlags.value[i])),
);

/** 当前是"第几处"（1-based；不落在可导航块上时返回 0，工具栏退化成只显示总数） */
const currentNo = computed(() => {
  const pos = navIndexes.value.indexOf(currentIndex.value);
  return pos >= 0 ? pos + 1 : 0;
});

// ===== 逐块接受 / 忽略 =====

/** 已勾选（且未忽略）的块数 —— 「接受选中」的可用性与按钮上的数字 */
const checkedCount = computed(() => selectedChunkIndexes(flags.value).length);
/** 已忽略的块数（状态栏计数；这些块在 B 侧灰化且不参与「全部接受」） */
const ignoredCount = computed(() => flags.value.filter((f) => f.ignored).length);
/** 「全部接受」会接受的块数（未忽略的全部块） */
const unignoredCount = computed(() => unignoredChunkIndexes(flags.value).length);

/** 差异块摘要：B 侧首行截断 + 总行数（清单里给用户认块的线索） */
function chunkPreview(slice: string): string {
  if (!slice) return '（B 侧为空：删除行）';
  const lines = slice.split('\n');
  const head = lines[0].trim();
  const more = lines.length > 1 ? ` …（共 ${lines.length} 行）` : '';
  return (head.length > 70 ? `${head.slice(0, 70)}…` : head || '（空行）') + more;
}

/** 差异块清单（行号用纯函数换算，与发给后端的 hunks 同口径） */
const chunkRows = computed(() => {
  const a = props.aText ?? '';
  const b = props.bText ?? '';
  return chunks.value.map((c, i) => {
    const aRange = rangeToLines(a, c.fromA, c.toA);
    const bRange = rangeToLines(b, c.fromB, c.toB);
    const from = clampOffset(b, c.fromB);
    const to = Math.max(from, clampOffset(b, c.toB));
    const f = flags.value[i] ?? { selected: false, ignored: false };
    return {
      i,
      aStart: aRange.start,
      aEnd: aRange.end,
      bStart: bRange.start,
      bEnd: bRange.end,
      preview: chunkPreview(b.slice(from, to)),
      selected: f.selected,
      ignored: f.ignored,
    };
  });
});

function findChunkAt(list: readonly Chunk[], pos: number): number {
  for (let i = 0; i < list.length; i += 1) {
    const c = list[i];
    if (pos >= c.fromB && pos <= c.toB) return i;
  }
  return -1;
}

/** 从 MergeView 的 state 里同步 chunk 列表 + 当前落点 */
function syncChunks(): void {
  const m = mv.value;
  if (!m) {
    chunks.value = [];
    flags.value = [];
    currentIndex.value = -1;
    return;
  }
  // getChunks 吃的是 EditorState（不是 EditorView），两侧 chunk 相同，取 B 侧便于和写回坐标对齐
  const info = getChunks(m.b.state);
  chunks.value = info ? [...info.chunks] : [];
  // 内容变了，旧的勾选/忽略已经对不上新块，必须重置（否则会把"第 3 块"的忽略状态带到别的块上）
  flags.value = chunks.value.map(() => ({ selected: false, ignored: false }));
  // 初始光标在文档开头 ≠ 已落在某一处差异上：如实记为 -1（工具栏显示"共 M 处"），
  // 第一次 F4 才会真正落到第 1 处 —— 否则用户会看到"第 1 处"按一下下一处还停在"第 1 处"。
  currentIndex.value = findChunkAt(chunks.value, m.b.state.selection.main.head);
  applyIgnoredDecorations();
  // 右侧差异块清单出现/消失会改变编辑区宽度：让 MergeView 重新量一次，避免两侧对齐错位
  void nextTick(() => {
    if (mv.value !== m) return;
    m.a.requestMeasure();
    m.b.requestMeasure();
  });
}

/** 光标/选区变化时更新"第 N 处"（只在 B 侧注册，见 build 里的 bExtensions） */
function onEditorUpdate(update: ViewUpdate): void {
  if (!update.selectionSet) return;
  // 点进未变区域时如实记为 -1（工具栏退回"共 M 处差异"），不能停留在上一处
  currentIndex.value = findChunkAt(chunks.value, update.state.selection.main.head);
}

/**
 * 上一处 / 下一处。
 *
 * 复用 @codemirror/merge 的 goToNextChunk / goToPreviousChunk（它们会滚动到目标 chunk 并
 * 在末尾循环），当目标块是「仅空白差异」且开关打开时继续走一块 —— 用库自己的命令
 * 而不是自己 dispatch 选区，保证与 MergeView 的对齐/滚动逻辑完全一致。
 */
function navigate(dir: 1 | -1): void {
  const m = mv.value;
  if (!m) return;
  if (!navIndexes.value.length) {
    emit('notify', {
      type: 'warning',
      text: skipWhitespace.value && chunks.value.length
        ? '所有差异都是仅空白差异，已按「忽略空白」全部跳过'
        : '没有可导航的差异',
    });
    return;
  }
  const view = m.b;
  // 最多走 chunk 总数 + 1 步（goToNext/PreviousChunk 在首尾会循环，必须有上限）
  for (let guard = 0; guard <= chunks.value.length; guard += 1) {
    const moved = (dir === 1 ? goToNextChunk : goToPreviousChunk)(view);
    if (!moved) break;
    const info = getChunks(view.state);
    const list = info ? info.chunks : [];
    const idx = findChunkAt(list, view.state.selection.main.head);
    if (idx < 0) continue;
    if (skipWhitespace.value && isWhitespaceOnly(list[idx])) continue;
    currentIndex.value = idx;
    return;
  }
}

function goNext(): void {
  navigate(1);
}

function goPrev(): void {
  navigate(-1);
}

/**
 * 全部「未被忽略」的差异块 → B 侧 1-based 行号区间（后端 /diff/merge 的 hunks 坐标）。
 * 换算是纯函数 `diffChunkLines.chunkToHunk`：字符 offset 按换行数换成行号，
 * 纯删除块（B 侧空区间）按后端 hunk 的 3 行上下文补区间，其余块就是改动行本身。
 */
function allHunks(): Array<{ newStart: number; newEnd: number }> {
  return unignoredChunkIndexes(flags.value)
    .map((i) => chunks.value[i])
    .filter((c): c is Chunk => !!c)
    .map((c) => chunkToHunk(props.bText, c));
}

/**
 * 接受操作的统一出口。
 * ★ emit 契约与 DiffHub.onTextAccept(content, hunks) 对齐：DiffHub 用对比结果里的
 *   a.text / b.text 调 POST /diff/merge，hunks 决定"接受哪几块"；content 只在后端 400
 *   （hunk 坐标对不上）退回 POST /diff/write 时使用 —— 所以 content 必须是
 *   "以 A 为底、只把选中块换成 B" 的合并预览（纯函数 mergePreview），不能是 B 全文。
 */
function emitAccept(indexes: readonly number[]): void {
  const hunks = indexes
    .map((i) => chunks.value[i])
    .filter((c): c is Chunk => !!c)
    .map((c) => chunkToHunk(props.bText, c));
  if (!hunks.length) {
    emit('notify', { type: 'warning', text: '没有可接受的差异块' });
    return;
  }
  const content = mergePreview(props.aText, props.bText, chunks.value, indexes);
  emit('accept', content, hunks);
}

function acceptAll(): void {
  if (!chunks.value.length) {
    emit('notify', { type: 'warning', text: '两侧内容一致，没有需要接受的改动' });
    return;
  }
  const idx = unignoredChunkIndexes(flags.value);
  if (!idx.length) {
    emit('notify', {
      type: 'warning',
      text: `全部 ${flags.value.length} 处都已标记忽略；先「取消忽略」再接受`,
    });
    return;
  }
  emitAccept(idx);
}

/** 只接受勾选的块（未勾选/已忽略的块保持 A 侧原样） */
function acceptSelected(): void {
  const idx = selectedChunkIndexes(flags.value);
  if (!idx.length) {
    emit('notify', { type: 'warning', text: '请先勾选要接受的差异块' });
    return;
  }
  emitAccept(idx);
}

/** 只接受清单里的这一块 */
function acceptChunk(index: number): void {
  const f = flags.value[index];
  if (!f) return;
  if (f.ignored) {
    emit('notify', { type: 'warning', text: '这一处已被忽略；先「取消忽略」再接受' });
    return;
  }
  emitAccept([index]);
}

/** 勾选 / 取消勾选（勾选会顺带取消忽略：两个状态互斥，避免"勾了却被忽略"的歧义） */
function toggleSelect(index: number): void {
  const f = flags.value[index];
  if (!f) return;
  if (f.ignored) f.ignored = false;
  f.selected = !f.selected;
  applyIgnoredDecorations();
}

/** 忽略 / 取消忽略（忽略时清掉勾选；B 侧灰化靠装饰重配） */
function toggleIgnore(index: number): void {
  const f = flags.value[index];
  if (!f) return;
  f.ignored = !f.ignored;
  if (f.ignored) f.selected = false;
  applyIgnoredDecorations();
}

/** 点清单跳到某一处（走 B 侧选区，与 F4/F7 的落点口径一致） */
function focusChunk(index: number): void {
  const m = mv.value;
  const c = chunks.value[index];
  if (!m || !c) return;
  const pos = clampPos(m.b.state.doc, c.fromB);
  m.b.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
  m.b.focus();
  currentIndex.value = index;
}

function lineRange(doc: Text, from: number, to: number): { start: number; end: number } {
  const f = clampPos(doc, from);
  const t = Math.max(f, clampPos(doc, to));
  return { start: doc.lineAt(f).number, end: doc.lineAt(t).number };
}

async function copySummary(): Promise<void> {
  const m = mv.value;
  if (!m || !chunks.value.length) {
    emit('notify', { type: 'warning', text: '没有差异可复制' });
    return;
  }
  const aDoc = m.a.state.doc;
  const bDoc = m.b.state.doc;
  const lines: string[] = [
    `文本对比摘要：共 ${chunks.value.length} 处差异`
      + (skippedCount.value ? `，其中 ${skippedCount.value} 处仅空白差异` : ''),
    `A ${aDoc.lines} 行 / B ${bDoc.lines} 行`,
  ];
  chunks.value.forEach((c, i) => {
    const ar = lineRange(aDoc, c.fromA, c.endA);
    const br = lineRange(bDoc, c.fromB, c.endB);
    const onlyWs = isWhitespaceOnly(c);
    lines.push(
      `${i + 1}. A 行 ${ar.start}-${ar.end} ↔ B 行 ${br.start}-${br.end}`
        + (onlyWs ? '（仅空白）' : ''),
    );
  });
  const text = lines.join('\n');
  const ok = await copyText(text);
  emit('notify', ok
    ? { type: 'success', text: '差异摘要已复制到剪贴板' }
    : { type: 'error', text: '复制失败：剪贴板不可用' });
}

/** 剪贴板：优先 navigator.clipboard（Electron / 安全上下文），失败退回 textarea + execCommand */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 落到兜底 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// ===== 键盘：F4 下一处 / F7 上一处 =====
/**
 * 编辑器内用 EditorView.domEventHandlers，编辑器外（焦点在工具栏/页面空白处）用 window 兜底。
 * 两处都 preventDefault；编辑器内的处理器 stopPropagation，避免 window 兜底再走一次（双跳）。
 * window 兜底会跳过输入框/可编辑区 —— 用户正在填路径时 F4/F7 不该被抢。
 */
const domKeyHandlers = EditorView.domEventHandlers({
  keydown(event) {
    if (event.key !== 'F4' && event.key !== 'F7') return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    event.preventDefault();
    event.stopPropagation();
    navigate(event.key === 'F4' ? 1 : -1);
    return true;
  },
});

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented) return; // 编辑器内已处理
  if (event.key !== 'F4' && event.key !== 'F7') return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (isTypingTarget(event.target)) return; // 输入框聚焦时不拦截
  // 焦点落在另一个对比面板（同屏复用多份）里时，这次按键归那个面板：否则一处按键两处都跳
  const active = document.activeElement as HTMLElement | null;
  const owner = active && typeof active.closest === 'function'
    ? active.closest('.dtp')
    : null;
  if (owner && rootRef.value && owner !== rootRef.value) return;
  event.preventDefault();
  navigate(event.key === 'F4' ? 1 : -1);
}

// ===== 构建 / 销毁 MergeView =====

const editorTheme = EditorView.theme({
  '&': { fontSize: '12px' },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono, "JetBrains Mono", "Cascadia Code", Consolas, monospace)',
    lineHeight: '1.5',
  },
});

/**
 * 语言 id → codeLang 能识别的文件名。
 * codeLang 的唯一入口是「按文件名分派」（loadLanguage(fileName)），所以：
 *   · 传进来的已经是路径/带扩展名的文件名 → 原样交给它；
 *   · 传进来是语言 id（'typescript' / 'ts'）→ 补一个代表性扩展名再交给它。
 */
const LANG_EXT: Record<string, string> = {
  javascript: 'js', typescript: 'ts', jsx: 'jsx', tsx: 'tsx', json: 'json',
  markdown: 'md', html: 'html', vue: 'vue', css: 'css', python: 'py', java: 'java',
  cpp: 'cpp', go: 'go', rust: 'rs', sql: 'sql', yaml: 'yaml', xml: 'xml',
  shell: 'sh', ruby: 'rb', lua: 'lua', r: 'r', toml: 'toml', groovy: 'groovy',
  properties: 'properties', dockerfile: 'dockerfile', makefile: 'makefile',
};

function fileNameForLanguage(language?: string | null): string {
  const s = (language || '').trim();
  if (!s) return '';
  if (/[./\\]/.test(s)) return s; // 已经是文件名/路径
  return `diff.${LANG_EXT[s.toLowerCase()] || s}`;
}

async function applyLanguage(): Promise<void> {
  const m = mv.value;
  if (!m) return;
  const file = fileNameForLanguage(props.language);
  if (!file) return;
  const ext = await loadLanguage(file);
  if (!ext || mv.value !== m) return; // 视图已重建：别把旧扩展塞进新文档
  m.a.dispatch({ effects: langCompartment.reconfigure(ext) });
  m.b.dispatch({ effects: langCompartment.reconfigure(ext) });
}

/**
 * 已忽略块在 B 侧的灰化装饰（Decoration.line 覆盖整行）。
 * 纯删除块在 B 侧没有字符、也就没有行可灰 —— 此时只有右侧清单会灰，
 * 如实反映"这块在 B 侧看不到内容"（接受时它依然按纯删除处理）。
 */
function ignoredDecorations(): Extension {
  const m = mv.value;
  if (!m) return [];
  const doc = m.b.state.doc;
  const ranges: Range<Decoration>[] = [];
  flags.value.forEach((f, i) => {
    if (!f.ignored) return;
    const c = chunks.value[i];
    if (!c) return;
    const from = clampPos(doc, c.fromB);
    const to = Math.max(from, clampPos(doc, c.toB));
    let lineStart = doc.lineAt(from).from;
    for (;;) {
      const line = doc.lineAt(lineStart);
      ranges.push(Decoration.line({ class: 'dtp-ignored-line' }).range(line.from));
      if (line.to >= to || line.to >= doc.length) break;
      lineStart = line.to + 1;
    }
  });
  return ranges.length ? EditorView.decorations.of(Decoration.set(ranges, true)) : [];
}

function applyIgnoredDecorations(): void {
  const m = mv.value;
  if (!m) return;
  m.b.dispatch({ effects: ignoredCompartment.reconfigure(ignoredDecorations()) });
}

function build(): void {
  destroy();
  const host = hostRef.value;
  if (!host) return;
  const dark = settingsStore.settings.darkMode;
  const shared: Extension[] = [
    lineNumbers(),
    EditorState.readOnly.of(props.readOnly),
    EditorView.editable.of(!props.readOnly),
    // MergeView 的折叠条文案默认是英文（"N unchanged lines"），本地化成中文
    EditorState.phrases.of({ '$ unchanged lines': '$ 行未变（点击展开）' }),
    domKeyHandlers,
    editorTheme,
    langCompartment.of([]),
    ...(dark ? [oneDark] : []),
  ];
  mv.value = new MergeView({
    parent: host,
    a: { doc: props.aText, extensions: shared },
    // 只有 B 侧需要 updateListener（选区坐标是 B 侧行号）与忽略灰化装饰
    b: {
      doc: props.bText,
      extensions: [...shared, EditorView.updateListener.of(onEditorUpdate), ignoredCompartment.of([])],
    },
    highlightChanges: true,
    gutter: true,
    // 折叠：margin 0 = 差异块上下不留上下文，只留"N 行未变"的折叠条（大文件默认）
    ...(collapse.value ? { collapseUnchanged: { margin: 0, minSize: 1 } } : {}),
    // 超时护栏：两文件差异过于零碎时退回粗粒度 diff，宁可少标几行也不能卡死主线程
    diffConfig: { timeout: 1500 },
  });
  host.setAttribute('data-dark', dark ? '1' : '0');
  syncChunks();
  void applyLanguage();
}

function destroy(): void {
  mv.value?.destroy();
  mv.value = null;
  chunks.value = [];
  flags.value = [];
  currentIndex.value = -1;
}

/** 重建是批量的：props / 主题 / 折叠状态在同一轮变化时只重建一次 */
let rebuildScheduled = false;
async function scheduleRebuild(): Promise<void> {
  if (rebuildScheduled) return;
  rebuildScheduled = true;
  await nextTick();
  rebuildScheduled = false;
  build();
}

watch(
  () => [
    props.aText,
    props.bText,
    props.language,
    props.readOnly,
    collapse.value,
    settingsStore.settings.darkMode,
  ],
  () => { void scheduleRebuild(); },
);

function toggleCollapse(): void {
  collapse.value = !collapse.value;
}

onMounted(() => {
  build();
  window.addEventListener('keydown', onWindowKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown);
  destroy();
});

defineExpose({
  goNext,
  goPrev,
  acceptAll,
  acceptSelected,
  acceptChunk,
  toggleIgnore,
  toggleSelect,
  allHunks,
  chunks,
  flags,
  currentIndex,
});
</script>

<style scoped>
.dtp {
  display: flex;
  flex-direction: column;
  /* 根节点用 flex 撑满而不是 height:100%（父级 .dh-pane 是 flex 列容器，与 ClipWorkbench 同因） */
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  background: var(--el-bg-color, #fff);
}
.dtp-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  flex: none;
  padding: 4px 8px;
  border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
  background: var(--el-fill-color-light, color-mix(in srgb, var(--color-text, #1a1a1a) 4%, transparent));
  font-size: 12px;
}
.dtp-count {
  font-family: "JetBrains Mono", "Consolas", monospace;
  font-size: 11px;
  color: var(--el-text-color-regular, #1a1a1a);
  white-space: nowrap;
}
.dtp-count.muted { color: var(--el-text-color-placeholder, #9ca3af); }
.dtp-btn {
  height: 22px;
  padding: 0 9px;
  font-size: 12px;
  line-height: 1;
  border: 1px solid var(--el-border-color, #d1d5db);
  border-radius: 6px;
  background: var(--el-bg-color, #fff);
  color: var(--el-text-color-regular, #1a1a1a);
  cursor: pointer;
  white-space: nowrap;
}
.dtp-btn:hover:not(:disabled) {
  border-color: var(--color-primary, #4f46e5);
  color: var(--color-primary, #4f46e5);
}
.dtp-btn.primary {
  background: var(--color-primary, #4f46e5);
  border-color: var(--color-primary, #4f46e5);
  color: #fff;
}
.dtp-btn.primary:hover:not(:disabled) { color: #fff; filter: brightness(1.06); }
.dtp-btn:disabled { opacity: 0.5; cursor: default; }
.dtp-btn.tiny {
  height: 19px;
  padding: 0 7px;
  font-size: 11px;
}
/* 工具栏里的快捷键徽标：把 F4/F7 从 title 里露出来，用户不用悬停才发现 */
.dtp-kbd {
  display: inline-block;
  margin-left: 5px;
  padding: 0 4px;
  border: 1px solid var(--el-border-color, #d1d5db);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--el-fill-color-lighter, rgba(0, 0, 0, 0.04));
  font-family: inherit;
  font-size: 10px;
  line-height: 13px;
  color: var(--el-text-color-secondary, #64748b);
  vertical-align: 1px;
}
.dtp-btn.primary .dtp-kbd {
  color: #fff;
  border-color: rgba(255, 255, 255, 0.55);
  background: rgba(255, 255, 255, 0.16);
}
.dtp-sep {
  width: 1px;
  height: 14px;
  flex: none;
  background: var(--el-border-color-lighter, #e5e7eb);
}
.dtp-switch {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  font-size: 12px;
  color: var(--el-text-color-regular, #1a1a1a);
  cursor: pointer;
  white-space: nowrap;
}
.dtp-switch input { cursor: pointer; }
.dtp-banner {
  flex: none;
  padding: 4px 10px;
  font-size: 11px;
  color: #92400e;
  background: color-mix(in srgb, #f59e0b 12%, transparent);
  border-bottom: 1px solid color-mix(in srgb, #f59e0b 28%, transparent);
}
/* 空差异空态：明确「两侧内容一致」，而不是一片空白 */
.dtp-same {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  font-size: 11px;
  color: var(--el-color-success, #16a34a);
  background: var(--el-color-success-light-9, color-mix(in srgb, #22c55e 10%, transparent));
  border-bottom: 1px solid color-mix(in srgb, #22c55e 26%, transparent);
}
.dtp-same-mark {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  background: var(--el-color-success, #22c55e);
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
}
.dtp-tip {
  flex: none;
  padding: 3px 10px;
  font-size: 11px;
  color: var(--el-text-color-secondary, #64748b);
  background: var(--el-fill-color-light, rgba(0, 0, 0, 0.03));
  border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
}
.dtp-count.ignored { color: var(--el-text-color-placeholder, #9ca3af); }

/* 编辑区 + 差异块清单：横向排布，清单给固定宽（出现/消失时 requestMeasure 兜底） */
.dtp-main {
  display: flex;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}
.dtp-body {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dtp-chunks {
  flex: 0 0 244px;
  width: 244px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--el-border-color-lighter, #e5e7eb);
  background: var(--el-bg-color, #fff);
}
.dtp-chunks-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  font-size: 11px;
  color: var(--el-text-color-secondary, #64748b);
  border-bottom: 1px solid var(--el-border-color-lighter, #e5e7eb);
}
.dtp-chunks-hint { margin-left: auto; font-size: 10px; color: var(--el-text-color-placeholder, #9ca3af); }
.dtp-chunks-body { flex: 1; min-height: 0; overflow: auto; padding: 4px; }
.dtp-chunk {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-bottom: 4px;
  padding: 4px 6px;
  border: 1px solid var(--el-border-color-lighter, #e5e7eb);
  border-radius: 6px;
  background: var(--el-bg-color, #fff);
}
.dtp-chunk.is-current { border-color: var(--color-primary, #4f46e5); }
.dtp-chunk.is-picked { background: color-mix(in srgb, var(--color-primary, #4f46e5) 6%, transparent); }
/* 已忽略的块灰化：不参与「全部接受」，清单里也要一眼看出来 */
.dtp-chunk.is-ignored {
  opacity: 0.55;
  background: var(--el-fill-color-light, rgba(0, 0, 0, 0.03));
}
.dtp-chunk.is-ws-skipped {
  /* 比"被忽略"更轻：只是不打断导航，仍然可勾选/可接受 */
  border-left: 2px solid var(--el-border-color, #d4d4d8);
  opacity: 0.8;
}
.dtp-chunk-ws {
  flex: none;
  margin-left: auto;
  padding: 0 4px;
  border-radius: 3px;
  font-size: 10px;
  line-height: 14px;
  color: var(--el-text-color-secondary, #6b7280);
  background: var(--el-fill-color, #f4f4f5);
  cursor: help;
}
.dtp-chunk-head { display: flex; align-items: center; gap: 5px; min-width: 0; }
.dtp-chunk-check { flex: none; cursor: pointer; }
.dtp-chunk-check:disabled { cursor: default; }
.dtp-chunk-jump {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dtp-chunk-jump:hover .dtp-chunk-range { color: var(--color-primary, #4f46e5); }
.dtp-chunk-no {
  flex: none;
  min-width: 15px;
  font-family: "JetBrains Mono", "Consolas", monospace;
  font-size: 10px;
  color: var(--el-text-color-placeholder, #9ca3af);
  text-align: right;
}
.dtp-chunk-range {
  font-family: "JetBrains Mono", "Consolas", monospace;
  font-size: 10px;
  color: var(--el-text-color-regular, #1a1a1a);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dtp-chunk-preview {
  margin: 0;
  max-height: 34px;
  overflow: hidden;
  font-family: var(--font-mono, "Consolas", monospace);
  font-size: 10px;
  line-height: 1.35;
  color: var(--el-text-color-secondary, #64748b);
  white-space: pre-wrap;
  word-break: break-all;
}
.dtp-chunk-ops { display: flex; gap: 4px; }

/* ===== ≤900px：差异块清单从右侧改到下方，避免 244px 固定宽把编辑区挤没 ===== */
@media (max-width: 900px) {
  .dtp-bar { padding: 4px 6px; }
  .dtp-main { flex-direction: column; }
  .dtp-body { min-height: 240px; }
  .dtp-chunks {
    flex: 1 1 auto;
    width: auto;
    max-height: 46%;
    border-left: none;
    border-top: 1px solid var(--el-border-color-lighter, #e5e7eb);
  }
  .dtp-switch { margin-left: 0; }
}
</style>

<style>
/* MergeView 的 DOM 由库注入：滚动条必须挂在 .cm-mergeView 上（两侧共用一个纵向滚动，
   否则两侧各自滚会错位 —— AiDiffView 里把 .cm-mergeViewEditor 也设 height:100% 是反例）。 */
.dtp-body .cm-mergeView {
  height: 100%;
}
.dtp-body .cm-mergeViewEditors {
  min-height: 100%;
}
.dtp-body .cm-collapsedLines {
  cursor: pointer;
  font-size: 11px;
  color: var(--el-text-color-secondary, #64748b);
  background: var(--el-fill-color-light, rgba(0, 0, 0, 0.04));
}
/* 已忽略的差异块在 B 侧整行灰化（DiffTextPane 的 ignoredDecorations 注入的 line 装饰） */
.dtp-body .cm-line.dtp-ignored-line {
  opacity: 0.45;
  background: color-mix(in srgb, #94a3b8 14%, transparent);
}
</style>

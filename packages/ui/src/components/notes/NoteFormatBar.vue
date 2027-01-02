<script setup lang="ts">
/**
 * Word 式笔记格式栏（2027-01-01 重做）。
 *
 * 单行紧凑分组、图标 + 快捷键 tooltip、激活/置灰态；插入类走 emit，
 * 文本/段落命令统一交给宿主 RichNoteEditor#exec，不在组件里另起一套实现。
 */
import { ref } from 'vue';
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, CheckSquare, ChevronDown,
  Clock3, Code, Highlighter, ImagePlus, Indent, Italic, Link2, List, ListOrdered,
  MoreHorizontal, Network, Outdent, Palette, PenLine, Quote, Redo2, RemoveFormatting,
  SlidersHorizontal, Strikethrough, Table2, Underline, Undo2,
} from 'lucide-vue-next';
import {
  PARA_ALIGN_LABELS,
  clampParagraphLayout,
  type ParaAlign,
  type ParagraphLayout,
} from '../../utils/note-paragraph-layout';
import { noteChartMenuLabel, type NoteChartKind } from '../../utils/note-table-block';
import type { NoteActiveFormats } from '../../utils/note-editor-selection';

const props = withDefaults(defineProps<{
  active?: NoteActiveFormats;
  compact?: boolean;
  showTimestamp?: boolean;
  disabled?: boolean;
  selectionToolbar?: boolean;
}>(), { compact: false, showTimestamp: false, disabled: false, selectionToolbar: true });

const emit = defineEmits<{
  cmd: [cmd: string, arg?: string];
  para: [patch: Partial<ParagraphLayout>];
  insert: [action: 'table' | 'image' | 'mind' | 'draw' | 'timestamp'];
  chart: [kind: NoteChartKind];
  toggleSelectionToolbar: [];
}>();

const chartMenu = ref(false);
const paraPop = ref(false);
const morePop = ref(false);
const stylePop = ref(false);
const colorPop = ref(false);
const FONT_SIZES = [12, 14, 16, 18, 20, 24];
const FONTS: Array<{ label: string; value: string | undefined }> = [
  { label: '默认', value: undefined },
  { label: '宋体', value: '宋体, SimSun, serif' },
  { label: '黑体', value: '黑体, SimHei, sans-serif' },
  { label: '微软雅黑', value: '微软雅黑, Microsoft YaHei, sans-serif' },
  { label: '等宽', value: 'monospace, Consolas, monospace' },
];
const COLORS = ['#1f2937', '#c04a4a', '#2f7d5b', '#4e88c7', '#d69a3a', '#8a6b2f'];
const HIGHLIGHTS = ['#fff2a8', '#d8f3e2', '#dcecff', '#fde0dc', '#efe3ff'];

function run(cmd: string, arg?: string) {
  if (props.disabled) return;
  closePops();
  emit('cmd', cmd, arg);
}
function patch(p: Partial<ParagraphLayout>) {
  if (props.disabled) return;
  closePops();
  emit('para', p);
}
function closePops() {
  chartMenu.value = false;
  paraPop.value = false;
  morePop.value = false;
  stylePop.value = false;
  colorPop.value = false;
}
function insertChart(kind: NoteChartKind) {
  closePops();
  emit('chart', kind);
}
function insert(action: 'table' | 'image' | 'mind' | 'draw' | 'timestamp') {
  closePops();
  emit('insert', action);
}
</script>

<template>
  <div class="nfb" :class="{ 'nfb-compact': compact }" data-format-bar @mousedown.stop>
    <!-- 样式 -->
    <div class="nfb-group" @mouseenter="closePops">
      <span class="nfb-style-wrap" @mouseenter="stylePop = true" @mouseleave="stylePop = false">
        <button type="button" class="nfb-style" title="段落样式" data-fmt="style" @mousedown.prevent @click.stop="stylePop = !stylePop">
          正文 <ChevronDown :size="11" />
        </button>
        <div v-if="stylePop" class="nfb-pop nfb-pop-style" data-fmt-pop="style">
          <button type="button" data-fmt="heading" @mousedown.prevent @click.stop="run('heading', '')">正文</button>
          <button type="button" data-fmt="heading-h1" @mousedown.prevent @click.stop="run('heading', 'h1')">标题 1 <kbd>Ctrl+Alt+1</kbd></button>
          <button type="button" data-fmt="heading-h2" @mousedown.prevent @click.stop="run('heading', 'h2')">标题 2 <kbd>Ctrl+Alt+2</kbd></button>
          <button type="button" data-fmt="heading-h3" @mousedown.prevent @click.stop="run('heading', 'h3')">标题 3 <kbd>Ctrl+Alt+3</kbd></button>
        </div>
      </span>
    </div>

    <span class="nfb-sep" />

    <!-- 字体 -->
    <div class="nfb-group" @mouseenter="closePops">
      <select
        class="nfb-sel nfb-font"
        aria-label="字体"
        title="字体"
        @mousedown.prevent
        @change="patch({ ff: ($event.target as HTMLSelectElement).value || undefined })"
      >
        <option value="">字体</option>
        <option v-for="f in FONTS" :key="f.label" :value="f.value || ''">{{ f.label }}</option>
      </select>
      <select
        class="nfb-sel nfb-size"
        aria-label="字号"
        title="字号"
        @mousedown.prevent
        @change="patch({ fs: clampParagraphLayout(($event.target as HTMLSelectElement).value, 12, 32) })"
      >
        <option value="">字号</option>
        <option v-for="s in FONT_SIZES" :key="s" :value="s">{{ s }}</option>
      </select>

      <button type="button" class="nfb-btn" :class="{ on: active?.bold }" title="加粗 (Ctrl+B)" data-fmt="bold" @mousedown.prevent @click.stop="run('bold')"><Bold :size="13" /></button>
      <button type="button" class="nfb-btn" :class="{ on: active?.italic }" title="斜体 (Ctrl+I)" data-fmt="italic" @mousedown.prevent @click.stop="run('italic')"><Italic :size="13" /></button>
      <button type="button" class="nfb-btn" :class="{ on: active?.underline }" title="下划线 (Ctrl+U)" data-fmt="underline" @mousedown.prevent @click.stop="run('underline')"><Underline :size="13" /></button>
      <button type="button" class="nfb-btn" :class="{ on: active?.strike }" title="删除线" data-fmt="strike" @mousedown.prevent @click.stop="run('strike')"><Strikethrough :size="13" /></button>

      <span class="nfb-color-wrap" @mouseenter="colorPop = true" @mouseleave="colorPop = false">
        <button type="button" class="nfb-btn" title="文字颜色 / 高亮" data-fmt="color" @mousedown.prevent @click.stop="colorPop = !colorPop"><Palette :size="13" /></button>
        <button type="button" class="nfb-btn" title="高亮" data-fmt="highlight" @mousedown.prevent @click.stop="patch({ bg: '#fff2a8' })"><Highlighter :size="13" /></button>
        <div v-if="colorPop" class="nfb-pop nfb-pop-color" data-fmt-pop="color">
          <div class="nfb-swatches">
            <button v-for="c in COLORS" :key="c" type="button" class="nfb-swatch" :style="{ background: c }" :title="c" @mousedown.prevent @click.stop="patch({ color: c })" />
          </div>
          <div class="nfb-swatches">
            <button v-for="c in HIGHLIGHTS" :key="c" type="button" class="nfb-swatch" :style="{ background: c }" :title="`高亮 ${c}`" @mousedown.prevent @click.stop="patch({ bg: c })" />
          </div>
          <button type="button" class="nfb-pop-act" @mousedown.prevent @click.stop="patch({ color: undefined, bg: undefined })">恢复默认</button>
        </div>
      </span>
    </div>

    <span class="nfb-sep" />

    <!-- 段落 -->
    <div class="nfb-group" @mouseenter="closePops">
      <button
        v-for="a in (['left', 'center', 'right', 'justify'] as ParaAlign[])"
        :key="a"
        type="button"
        class="nfb-btn"
        :class="{ on: active?.align === a }"
        :title="`${PARA_ALIGN_LABELS[a]} (Ctrl+${a === 'left' ? 'L' : a === 'center' ? 'E' : a === 'right' ? 'R' : 'J'})`"
        :data-fmt="`align-${a}`"
        @mousedown.prevent
        @click.stop="patch({ a })"
      >
        <AlignLeft v-if="a === 'left'" :size="13" />
        <AlignCenter v-else-if="a === 'center'" :size="13" />
        <AlignRight v-else-if="a === 'right'" :size="13" />
        <AlignJustify v-else :size="13" />
      </button>
      <button type="button" class="nfb-btn" title="无序列表" data-fmt="list" @mousedown.prevent @click.stop="run('list')"><List :size="13" /></button>
      <button type="button" class="nfb-btn" title="有序列表" data-fmt="ordered-list" @mousedown.prevent @click.stop="run('ordered-list')"><ListOrdered :size="13" /></button>
      <button type="button" class="nfb-btn" title="任务列表" data-fmt="check" @mousedown.prevent @click.stop="run('check')"><CheckSquare :size="13" /></button>
      <span class="nfb-para-wrap" @mouseenter="paraPop = true" @mouseleave="paraPop = false">
        <button type="button" class="nfb-btn" title="段落：行距 / 缩进 / 段间距" data-fmt="para" @mousedown.prevent @click.stop="paraPop = !paraPop"><SlidersHorizontal :size="13" /></button>
        <div v-if="paraPop" class="nfb-pop nfb-pop-para" data-fmt-pop="para">
          <label>行距 <span v-for="lh in [1.4, 1.7, 2]" :key="lh"><button type="button" @mousedown.prevent @click.stop="patch({ lh })">{{ lh }}</button></span></label>
          <label>缩进 <button type="button" @mousedown.prevent @click.stop="patch({ indent: 0 })">无</button><button type="button" @mousedown.prevent @click.stop="patch({ indent: 2 })">2 字</button></label>
          <label>段距 <button v-for="g in [0, 8, 16]" :key="g" type="button" @mousedown.prevent @click.stop="patch({ gap: g })">{{ g }}</button></label>
        </div>
      </span>
    </div>

    <span class="nfb-sep" />

    <!-- 插入 -->
    <div class="nfb-group" @mouseenter="closePops">
      <button type="button" class="nfb-btn" title="插入表格" data-fmt="table" @mousedown.prevent @click.stop="insert('table')"><Table2 :size="13" /></button>
      <button type="button" class="nfb-btn" title="插入图片" data-fmt="image" @mousedown.prevent @click.stop="insert('image')"><ImagePlus :size="13" /></button>
      <span class="nfb-menu-wrap" @mouseenter="chartMenu = true" @mouseleave="chartMenu = false">
        <button type="button" class="nfb-btn" title="插入图表" data-fmt="chart" @mousedown.prevent @click.stop="chartMenu = !chartMenu"><Network :size="13" /><ChevronDown :size="9" /></button>
        <div v-if="chartMenu" class="nfb-pop nfb-pop-chart" data-fmt-pop="chart">
          <button type="button" data-chart-menu="mind" @mousedown.prevent @click.stop="insert('mind')">思维导图</button>
          <button v-for="k in (['line', 'bar', 'pie', 'donut'] as NoteChartKind[])" :key="k" type="button" :data-chart-menu="k" @mousedown.prevent @click.stop="insertChart(k)">{{ noteChartMenuLabel(k) }}</button>
        </div>
      </span>
      <button v-if="!compact" type="button" class="nfb-btn" title="手写 / 画图" data-fmt="draw" @mousedown.prevent @click.stop="insert('draw')"><PenLine :size="13" /></button>
      <button v-if="showTimestamp && !compact" type="button" class="nfb-btn" title="插入当前视频时间点" data-fmt="timestamp" @mousedown.prevent @click.stop="insert('timestamp')"><Clock3 :size="13" /></button>
    </div>

    <span class="nfb-sep" />

    <!-- 历史 / 更多 -->
    <div class="nfb-group" @mouseenter="closePops">
      <button type="button" class="nfb-btn" title="撤销 (Ctrl+Z)" data-fmt="undo" @mousedown.prevent @click.stop="run('undo')"><Undo2 :size="13" /></button>
      <button type="button" class="nfb-btn" title="重做 (Ctrl+Y)" data-fmt="redo" @mousedown.prevent @click.stop="run('redo')"><Redo2 :size="13" /></button>
      <span class="nfb-more-wrap" @mouseenter="morePop = true" @mouseleave="morePop = false">
        <button type="button" class="nfb-btn" title="更多格式" data-fmt="more" @mousedown.prevent @click.stop="morePop = !morePop"><MoreHorizontal :size="13" /></button>
        <div v-if="morePop" class="nfb-pop nfb-pop-more" data-fmt-pop="more">
          <button type="button" @mousedown.prevent @click.stop="run('quote')"><Quote :size="12" />引用</button>
          <button type="button" @mousedown.prevent @click.stop="run('line')">分割线</button>
          <button type="button" @mousedown.prevent @click.stop="run('inline-code')"><Code :size="12" />行内代码</button>
          <button type="button" @mousedown.prevent @click.stop="run('indent')"><Indent :size="12" />增加缩进</button>
          <button type="button" @mousedown.prevent @click.stop="run('outdent')"><Outdent :size="12" />减少缩进</button>
          <button type="button" @mousedown.prevent @click.stop="run('remove-format')"><RemoveFormatting :size="12" />清除格式</button>
          <button type="button" data-fmt-toggle="selection-toolbar" @mousedown.prevent @click.stop="closePops(); emit('toggleSelectionToolbar')">选区浮动条：{{ selectionToolbar ? '开' : '关' }}</button>
        </div>
      </span>
    </div>
  </div>
</template>

<style scoped>
.nfb {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  min-height: 36px;
  padding: 4px 6px;
  margin: -2px -2px 6px;
  box-sizing: border-box;
  border: 1px solid var(--np-line, #eceee9);
  border-radius: 7px;
  background: var(--np-paper, #fff);
  scrollbar-width: none;
}
.nfb-group { display: inline-flex; flex: none; align-items: center; gap: 1px; }
.nfb-sep { flex: none; width: 1px; height: 16px; margin: 0 4px; background: var(--np-line, #d8ded9); }
.nfb-btn, .nfb-style {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 25px;
  height: 25px;
  padding: 0 5px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--np-ink, #334155);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}
.nfb-btn:hover, .nfb-style:hover { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 10%, transparent); }
.nfb-btn.on, .nfb-style.on {
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 18%, transparent);
  color: var(--lv2-accent, #3f8a67);
  border-color: color-mix(in srgb, var(--lv2-accent, #3f8a67) 30%, transparent);
}
.nfb-btn:disabled { opacity: .4; cursor: not-allowed; }
.nfb-style { padding: 0 7px; font-weight: 500; }
.nfb-sel {
  flex: none;
  height: 25px;
  padding: 0 3px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--np-ink, #334155);
  font-size: 11px;
  cursor: pointer;
}
.nfb-sel:hover { border-color: var(--np-line, #d8ded9); }
.nfb-font { max-width: 58px; }
.nfb-size { max-width: 46px; }
.nfb-style-wrap, .nfb-color-wrap, .nfb-para-wrap, .nfb-menu-wrap, .nfb-more-wrap { position: relative; display: inline-flex; }
.nfb-pop {
  position: absolute;
  top: 100%;
  left: 0;
  z-index: 30;
  min-width: 136px;
  padding: 4px;
  border: 1px solid var(--np-line, #d8ded9);
  border-radius: 7px;
  background: var(--np-paper, #fff);
  box-shadow: 0 8px 24px rgba(15, 30, 22, .14);
}
.nfb-pop button {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--np-ink, #334155);
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}
.nfb-pop button:hover { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 12%, transparent); }
.nfb-pop kbd { margin-left: auto; color: var(--np-muted, #94a3b8); font-size: 9px; }
.nfb-pop-para label { display: grid; gap: 3px; padding: 4px 6px; font-size: 10px; color: var(--np-muted, #64748b); }
.nfb-pop-para label span, .nfb-pop-para label { display: flex; flex-wrap: wrap; gap: 3px; align-items: center; }
.nfb-pop-para label button { width: auto; padding: 2px 6px; border: 1px solid var(--np-line, #eceee9); font-size: 10px; }
.nfb-pop-color { min-width: 132px; padding: 7px; }
.nfb-swatches { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 5px; }
.nfb-swatch { width: 15px !important; height: 15px !important; padding: 0 !important; border: 1px solid rgba(0, 0, 0, .12) !important; border-radius: 4px !important; }
.nfb-pop-act { justify-content: center; border-top: 1px solid var(--np-line, #eceee9) !important; }
.nfb-compact .nfb-btn, .nfb-compact .nfb-style, .nfb-compact .nfb-sel { min-width: 32px; height: 32px; }
.nfb-compact { min-height: 42px; }
</style>

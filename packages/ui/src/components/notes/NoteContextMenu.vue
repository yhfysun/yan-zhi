<script setup lang="ts">
/**
 * Word 式右键菜单（按元素类型分支，2027-01-01）。
 *
 * 选中文字 → 复制/剪切 + 字体/段落/样式/清除格式；
 * 图片 → 排版/删除；表格图表块 → 行列增删/图表类型/删除；导图 → 删除；空白 → 插入。
 * 通用项置顶，元素专属项按分支出现，不把整份主菜单搬进每个场景。
 */
import { ref, watch } from 'vue';
import type { NoteContextKind } from '../../utils/note-editor-selection';
import type { ParaAlign, ParagraphLayout } from '../../utils/note-paragraph-layout';
import { NOTE_CHART_KINDS, NOTE_CHART_LABELS, noteChartMenuLabel, type NoteChartKind } from '../../utils/note-table-block';

const props = defineProps<{
  visible: boolean;
  x: number;
  y: number;
  kind: NoteContextKind;
  timestamp?: string;
}>();
const emit = defineEmits<{
  cmd: [cmd: string, arg?: string];
  para: [patch: Partial<ParagraphLayout>];
  insert: [action: 'table' | 'image' | 'mind' | 'draw' | 'timestamp'];
  chart: [kind: NoteChartKind];
  chartKind: [kind: NoteChartKind];
  imageAct: [act: 'left' | 'center' | 'right' | 'front' | 'behind' | 'del'];
  tableAct: [act: 'addRow' | 'addCol' | 'delRow' | 'delCol'];
  deleteBlock: [];
  clipboard: [act: 'copy' | 'cut'];
  close: [];
}>();

const sub = ref('');
watch(() => props.visible, (v) => { if (!v) sub.value = ''; });

function act(fn: () => void) { sub.value = ''; fn(); emit('close'); }
</script>

<template>
  <Teleport to="body">
    <template v-if="visible">
      <div class="ncm-backdrop" @click="emit('close')" @contextmenu.prevent="emit('close')" />
      <div class="ncm" :style="{ left: x + 'px', top: y + 'px' }" data-note-ctx-menu @click.stop @contextmenu.stop>
        <!-- 选中文字：Word 式复制 + 字体/段落/样式 -->
        <template v-if="kind === 'selection'">
          <button type="button" data-ctx-action="copy" @click="act(() => emit('clipboard', 'copy'))">复制</button>
          <button type="button" data-ctx-action="cut" @click="act(() => emit('clipboard', 'cut'))">剪切</button>
          <div class="ncm-sep" />
          <span class="ncm-sub" @mouseenter="sub = 'font'" @mouseleave="sub = ''">
            <button type="button" data-ctx-menu="font" @click="sub = sub === 'font' ? '' : 'font'">字体 <span class="ncm-arrow">›</span></button>
            <div v-if="sub === 'font'" class="ncm-pop" data-ctx-pop="font">
              <button v-for="s in [12, 14, 16, 18, 20, 24]" :key="s" type="button" @click="act(() => emit('para', { fs: s }))">{{ s }} px</button>
              <div class="ncm-sep" />
              <button type="button" @click="act(() => emit('para', { color: '#c04a4a' }))">红字</button>
              <button type="button" @click="act(() => emit('para', { bg: '#fff2a8' }))">高亮</button>
              <button type="button" @click="act(() => emit('para', { color: undefined, bg: undefined }))">默认颜色</button>
            </div>
          </span>
          <span class="ncm-sub" @mouseenter="sub = 'para'" @mouseleave="sub = ''">
            <button type="button" data-ctx-menu="para" @click="sub = sub === 'para' ? '' : 'para'">段落 <span class="ncm-arrow">›</span></button>
            <div v-if="sub === 'para'" class="ncm-pop" data-ctx-pop="para">
              <button v-for="a in (['left', 'center', 'right', 'justify'] as ParaAlign[])" :key="a" type="button" @click="act(() => emit('para', { a }))">
                {{ a === 'left' ? '左对齐' : a === 'center' ? '居中' : a === 'right' ? '右对齐' : '两端对齐' }}
              </button>
              <div class="ncm-sep" />
              <button type="button" @click="act(() => emit('para', { lh: 1.7 }))">1.7 倍行距</button>
              <button type="button" @click="act(() => emit('para', { indent: 2 }))">首行缩进 2 字</button>
            </div>
          </span>
          <span class="ncm-sub" @mouseenter="sub = 'style'" @mouseleave="sub = ''">
            <button type="button" data-ctx-menu="style" @click="sub = sub === 'style' ? '' : 'style'">样式 <span class="ncm-arrow">›</span></button>
            <div v-if="sub === 'style'" class="ncm-pop" data-ctx-pop="style">
              <button type="button" @click="act(() => emit('cmd', 'heading', ''))">正文</button>
              <button type="button" @click="act(() => emit('cmd', 'heading', 'h1'))">标题 1</button>
              <button type="button" @click="act(() => emit('cmd', 'heading', 'h2'))">标题 2</button>
              <button type="button" @click="act(() => emit('cmd', 'heading', 'h3'))">标题 3</button>
            </div>
          </span>
          <button type="button" data-ctx-action="clear" @click="act(() => emit('cmd', 'remove-format'))">清除格式</button>
          <button type="button" data-ctx-action="link" @click="act(() => emit('cmd', 'link'))">插入链接</button>
          <button v-if="timestamp" type="button" data-ctx-action="timestamp" @click="act(() => emit('insert', 'timestamp'))">插入时间点 {{ timestamp }}</button>
        </template>

        <!-- 图片 -->
        <template v-else-if="kind === 'image'">
          <button type="button" data-ctx-action="img-left" @click="act(() => emit('imageAct', 'left'))">左对齐</button>
          <button type="button" data-ctx-action="img-center" @click="act(() => emit('imageAct', 'center'))">居中</button>
          <button type="button" data-ctx-action="img-right" @click="act(() => emit('imageAct', 'right'))">右对齐</button>
          <button type="button" data-ctx-action="img-front" @click="act(() => emit('imageAct', 'front'))">文字环绕</button>
          <button type="button" data-ctx-action="img-del" @click="act(() => emit('imageAct', 'del'))">删除图片</button>
        </template>

        <!-- 表格 / 图表块 -->
        <template v-else-if="kind === 'table'">
          <button type="button" data-ctx-action="addRow" @click="act(() => emit('tableAct', 'addRow'))">加行</button>
          <button type="button" data-ctx-action="addCol" @click="act(() => emit('tableAct', 'addCol'))">加列</button>
          <button type="button" data-ctx-action="delRow" @click="act(() => emit('tableAct', 'delRow'))">删行</button>
          <button type="button" data-ctx-action="delCol" @click="act(() => emit('tableAct', 'delCol'))">删列</button>
          <div class="ncm-sep" />
          <span class="ncm-sub" @mouseenter="sub = 'chart'" @mouseleave="sub = ''">
            <button type="button" data-ctx-menu="chart" @click="sub = sub === 'chart' ? '' : 'chart'">切换图表 <span class="ncm-arrow">›</span></button>
            <div v-if="sub === 'chart'" class="ncm-pop" data-ctx-pop="chart">
              <button v-for="k in NOTE_CHART_KINDS" :key="k" type="button" @click="act(() => emit('chartKind', k))">{{ NOTE_CHART_LABELS[k] }}</button>
            </div>
          </span>
          <button type="button" data-ctx-action="del-block" @click="act(() => emit('deleteBlock'))">删除表格/图表</button>
        </template>

        <!-- 导图块 -->
        <template v-else-if="kind === 'mind'">
          <button type="button" data-ctx-action="del-block" @click="act(() => emit('deleteBlock'))">删除思维导图</button>
        </template>

        <!-- 空白：插入 -->
        <template v-else>
          <button v-if="timestamp" type="button" data-ctx-action="timestamp" @click="act(() => emit('insert', 'timestamp'))">插入时间点 {{ timestamp }}</button>
          <button type="button" data-ctx-action="table" @click="act(() => emit('insert', 'table'))">插入表格</button>
          <button type="button" data-ctx-action="image" @click="act(() => emit('insert', 'image'))">插入图片</button>
          <span class="ncm-sub" @mouseenter="sub = 'chart'" @mouseleave="sub = ''">
            <button type="button" data-ctx-menu="chart" @click="sub = sub === 'chart' ? '' : 'chart'">插入图表 <span class="ncm-arrow">›</span></button>
            <div v-if="sub === 'chart'" class="ncm-pop" data-ctx-pop="chart">
              <button type="button" data-ctx-action="mind" @click="act(() => emit('insert', 'mind'))">思维导图</button>
              <button v-for="k in (['line', 'bar', 'pie', 'donut'] as NoteChartKind[])" :key="k" type="button" :data-ctx-action="k" @click="act(() => emit('chart', k))">{{ noteChartMenuLabel(k) }}</button>
            </div>
          </span>
          <button type="button" data-ctx-action="draw" @click="act(() => emit('insert', 'draw'))">手写 / 画图</button>
        </template>
      </div>
    </template>
  </Teleport>
</template>

<style scoped>
.ncm-backdrop { position: fixed; inset: 0; z-index: 3599; }
.ncm {
  position: fixed;
  z-index: 3600;
  display: grid;
  min-width: 156px;
  padding: 4px;
  border: 1px solid var(--np-line, #d8ded9);
  border-radius: 8px;
  background: var(--np-paper, #fff);
  box-shadow: 0 8px 24px rgba(15, 30, 22, .16);
}
.ncm button {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
}
.ncm button:hover { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 12%, transparent); }
.ncm-sep { height: 1px; margin: 3px 4px; background: var(--np-line, #eceee9); }
.ncm-sub { position: relative; display: grid; }
.ncm-arrow { color: var(--np-muted, #94a3b8); }
.ncm-pop {
  position: absolute;
  top: -4px;
  left: 100%;
  z-index: 10;
  display: grid;
  min-width: 118px;
  padding: 4px;
  border: 1px solid var(--np-line, #d8ded9);
  border-radius: 8px;
  background: var(--np-paper, #fff);
  box-shadow: 0 8px 24px rgba(15, 30, 22, .16);
}
.ncm-pop button { justify-content: flex-start; }
</style>

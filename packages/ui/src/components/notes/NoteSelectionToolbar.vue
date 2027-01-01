<script setup lang="ts">
/**
 * Word 式选区浮动工具条（Mini Toolbar，2027-01-01）。
 *
 * 鼠标拖选结束后就近浮出，半透明、靠近变实、空间不足上下翻转，不遮挡选中文字；
 * 二级菜单用 hover 展开（学飞书，不点第二次），所有按钮 @mousedown.prevent 保住选区。
 */
import { ref } from 'vue';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, ChevronDown, Highlighter, Italic, Link2, Palette, RemoveFormatting, Strikethrough, Underline } from 'lucide-vue-next';
import type { ParaAlign, ParagraphLayout } from '../../utils/note-paragraph-layout';

defineProps<{ x: number; y: number; visible: boolean; placement?: 'above' | 'below'; wordCount?: number }>();
const emit = defineEmits<{
  cmd: [cmd: string, arg?: string];
  para: [patch: Partial<ParagraphLayout>];
}>();

const submenu = ref<'style' | 'align' | 'color' | ''>('');
const COLORS = ['#1f2937', '#c04a4a', '#2f7d5b', '#4e88c7', '#d69a3a'];
const HIGHLIGHTS = ['#fff2a8', '#d8f3e2', '#dcecff', '#fde0dc'];

function cmd(c: string, arg?: string) { submenu.value = ''; emit('cmd', c, arg); }
function para(p: Partial<ParagraphLayout>) { submenu.value = ''; emit('para', p); }
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      class="nst"
      :class="`nst-${placement || 'above'}`"
      :style="{ left: x + 'px', top: y + 'px' }"
      data-selection-toolbar
      @mousedown.prevent
    >
      <button type="button" title="加粗 (Ctrl+B)" data-sel="bold" @mousedown.prevent @click.stop="cmd('bold')"><Bold :size="13" /></button>
      <button type="button" title="斜体 (Ctrl+I)" data-sel="italic" @mousedown.prevent @click.stop="cmd('italic')"><Italic :size="13" /></button>
      <button type="button" title="下划线 (Ctrl+U)" data-sel="underline" @mousedown.prevent @click.stop="cmd('underline')"><Underline :size="13" /></button>
      <button type="button" title="删除线" data-sel="strike" @mousedown.prevent @click.stop="cmd('strike')"><Strikethrough :size="13" /></button>
      <span class="nst-sep" />
      <span class="nst-sub" @mouseenter="submenu = 'color'" @mouseleave="submenu = ''">
        <button type="button" title="文字颜色" data-sel="color" @mousedown.prevent @click.stop="submenu = submenu === 'color' ? '' : 'color'"><Palette :size="13" /></button>
        <div v-if="submenu === 'color'" class="nst-pop" data-sel-pop="color">
          <div class="nst-swatches"><button v-for="c in COLORS" :key="c" type="button" :style="{ background: c }" :title="c" @mousedown.prevent @click.stop="para({ color: c })" /></div>
          <div class="nst-swatches"><button v-for="c in HIGHLIGHTS" :key="c" type="button" :style="{ background: c }" :title="`高亮 ${c}`" @mousedown.prevent @click.stop="para({ bg: c })" /></div>
        </div>
      </span>
      <button type="button" title="高亮" data-sel="highlight" @mousedown.prevent @click.stop="para({ bg: '#fff2a8' })"><Highlighter :size="13" /></button>
      <button type="button" title="链接 (Ctrl+K)" data-sel="link" @mousedown.prevent @click.stop="cmd('link')"><Link2 :size="13" /></button>
      <button type="button" title="清除格式" data-sel="clear" @mousedown.prevent @click.stop="cmd('remove-format')"><RemoveFormatting :size="13" /></button>
      <span class="nst-sep" />
      <span class="nst-sub" @mouseenter="submenu = 'style'" @mouseleave="submenu = ''">
        <button type="button" class="nst-txt" title="段落样式" data-sel="style" @mousedown.prevent @click.stop="submenu = submenu === 'style' ? '' : 'style'">正文<ChevronDown :size="10" /></button>
        <div v-if="submenu === 'style'" class="nst-pop" data-sel-pop="style">
          <button type="button" @mousedown.prevent @click.stop="cmd('heading', '')">正文</button>
          <button type="button" @mousedown.prevent @click.stop="cmd('heading', 'h1')">标题 1</button>
          <button type="button" @mousedown.prevent @click.stop="cmd('heading', 'h2')">标题 2</button>
          <button type="button" @mousedown.prevent @click.stop="cmd('heading', 'h3')">标题 3</button>
        </div>
      </span>
      <span class="nst-sub" @mouseenter="submenu = 'align'" @mouseleave="submenu = ''">
        <button type="button" title="对齐" data-sel="align" @mousedown.prevent @click.stop="submenu = submenu === 'align' ? '' : 'align'"><AlignLeft :size="13" /><ChevronDown :size="9" /></button>
        <div v-if="submenu === 'align'" class="nst-pop" data-sel-pop="align">
          <button v-for="a in (['left', 'center', 'right', 'justify'] as ParaAlign[])" :key="a" type="button" @mousedown.prevent @click.stop="para({ a })">
            <AlignLeft v-if="a === 'left'" :size="12" /><AlignCenter v-else-if="a === 'center'" :size="12" /><AlignRight v-else-if="a === 'right'" :size="12" /><AlignJustify v-else :size="12" />
            {{ a === 'left' ? '左对齐' : a === 'center' ? '居中' : a === 'right' ? '右对齐' : '两端' }}
          </button>
        </div>
      </span>
      <span v-if="wordCount && wordCount > 1" class="nst-count">{{ wordCount }} 字</span>
    </div>
  </Teleport>
</template>

<style scoped>
.nst {
  position: fixed;
  z-index: 3500;
  display: inline-flex;
  align-items: center;
  gap: 1px;
  padding: 3px 5px;
  border: 1px solid var(--np-line, #d8ded9);
  border-radius: 8px;
  background: color-mix(in srgb, var(--np-paper, #fff) 88%, transparent);
  box-shadow: 0 6px 20px rgba(15, 30, 22, .14);
  opacity: .86;
  transition: opacity .12s;
  backdrop-filter: blur(8px);
}
.nst:hover { opacity: 1; }
.nst button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 25px;
  height: 24px;
  padding: 0 5px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--np-ink, #334155);
  font-size: 11px;
  cursor: pointer;
}
.nst button:hover { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 12%, transparent); }
.nst-sep { width: 1px; height: 14px; margin: 0 3px; background: var(--np-line, #d8ded9); }
.nst-sub { position: relative; display: inline-flex; }
.nst-pop {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 10;
  min-width: 104px;
  padding: 4px;
  border: 1px solid var(--np-line, #d8ded9);
  border-radius: 7px;
  background: var(--np-paper, #fff);
  box-shadow: 0 6px 20px rgba(15, 30, 22, .14);
}
.nst-pop button { width: 100%; justify-content: flex-start; }
.nst-swatches { display: flex; gap: 4px; padding: 3px; }
.nst-pop .nst-swatches button { width: 15px; height: 15px; padding: 0; border: 1px solid rgba(0, 0, 0, .14); border-radius: 4px; }
.nst-count { padding: 0 6px; color: var(--np-muted, #94a3b8); font-size: 10px; white-space: nowrap; }
</style>

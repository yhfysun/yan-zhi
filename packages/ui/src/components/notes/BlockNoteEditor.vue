<script setup lang="ts">
/**
 * 渲染即编辑笔记块编辑器（问题账本 #29，2026-12-29 用户拍板）。
 *
 * ` ```mind ` 围栏只是存储格式，**永不暴露给用户**：
 * - 文本段：RichNoteEditor（Vditor IR 所见即所得），无源码标记、无重复工具栏；
 * - 导图段：常驻可编辑的 MindEditor 画布，直接在渲染样式上改节点，写回围栏。
 *
 * 对外保持与 RichNoteEditor 同样的 v-model / focus / insert / ready 契约，
 * 可直接替换视频课笔记面板的编辑态（#26/#29），也便于 Notes.vue 复用（#17）。
 */
import { nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import RichNoteEditor from './RichNoteEditor.vue';
import { createMarkdownIt, renderMarkdownDoc } from '../../utils/markdown';
import {
  ALIGN_LABELS,
  WRAP_LABELS,
  clampImageSize,
  imageLayoutStyle,
  loadImageLayouts,
  saveImageLayouts,
  type ImageAlign,
  type ImageLayout,
  type ImageWrap,
} from '../../utils/note-image-layout';
import { joinNoteBlocks, removeNoteBlock, splitNoteBlocks, updateNoteBlock, type NoteBlock } from '../../utils/mind-blocks';
import { parseVideoClock } from '@yan-zhi/shared/learning/video-source';

const props = withDefaults(defineProps<{
  modelValue: string;
  placeholder?: string;
  compact?: boolean;
}>(), { placeholder: '开始写…', compact: false });

const emit = defineEmits<{ 'update:modelValue': [md: string]; jump: [sec: number] }>();

const blocks = ref<NoteBlock[]>(splitNoteBlocks(props.modelValue));
// 单一渲染态：有内容的文本段默认展示渲染结果（预览模样），点它才就地切入编辑；
// 空文本段直接可写，避免新笔记先点一下才能打字。
const activeId = ref<string>(blocks.value.find((b) => b.type === 'text')?.id || '');
const editingId = ref<string>(blocks.value.find((b) => b.type === 'text' && !b.md.trim())?.id || '');
const textEditors = ref<Record<string, InstanceType<typeof RichNoteEditor> | null>>({});
const renderedEl = ref<HTMLElement | null>(null);
const MindEditorLazy = shallowRef<any>(null);

const noteMd = createMarkdownIt();
function renderMd(src: string): string {
  return src.trim() ? renderMarkdownDoc(noteMd, src).html : '';
}

const TS_RE = /⏱(\d{1,2}(?::\d{1,2}){1,2})/g;
/** 只读渲染层里把纯文本 ⏱m:ss 升级为可点回跳 pill（不写回 markdown，绝不污染源码）。 */
function enhanceTs(root: HTMLElement | null) {
  if (!root) return;
  const spots: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const parent = node.parentElement;
      if (!parent || parent.closest('a.yz-ts-pill, pre, code, script, style')) return NodeFilter.FILTER_REJECT;
      TS_RE.lastIndex = 0;
      return TS_RE.test(node.nodeValue || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) spots.push(n as Text);
  for (const node of spots) {
    const text = node.nodeValue || '';
    const frag = document.createDocumentFragment();
    let last = 0;
    let m: RegExpExecArray | null;
    TS_RE.lastIndex = 0;
    while ((m = TS_RE.exec(text))) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const sec = parseVideoClock(m[1]);
      const a = document.createElement('a');
      a.className = 'yz-ts-pill';
      a.href = `#t=${Number.isFinite(sec) ? sec : 0}`;
      a.dataset.sec = String(Number.isFinite(sec) ? sec : 0);
      a.textContent = m[0];
      frag.appendChild(a);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode?.replaceChild(frag, node);
  }
}

/** Word 式图片排版：选中图片可调宽高/对齐/环绕，属性独立存 localStorage，不污染 markdown。 */
function applyBoxLayout(box: HTMLElement, layout: ImageLayout) {
  box.style.cssText = '';
  Object.assign(box.style, imageLayoutStyle(layout));
  const img = box.querySelector('img');
  if (img) {
    img.style.width = layout.w ? '100%' : '';
    img.style.height = layout.h ? `${layout.h}px` : '';
  }
  const parent = box.closest('.bne-text-render') as HTMLElement | null;
  if (parent && (layout.wr === 'front' || layout.wr === 'behind')) parent.style.position = 'relative';
  else if (parent) parent.style.position = '';
}

function selectImageBox(box: HTMLElement) {
  document.querySelectorAll('.bne-img-bar').forEach((b) => b.remove());
  document.querySelectorAll('.bne-img-sel.selected').forEach((b) => b.classList.remove('selected'));
  box.classList.add('selected');
  const src = box.dataset.src || '';
  const map = loadImageLayouts();
  const cur: ImageLayout = map[src] || {};
  const bar = document.createElement('div');
  bar.className = 'bne-img-bar';
  bar.innerHTML = `
    <label>宽<input type="number" min="40" max="2400" data-k="w" value="${cur.w || ''}" placeholder="自动"></label>
    <label>高<input type="number" min="40" max="2400" data-k="h" value="${cur.h || ''}" placeholder="自动"></label>
    <span class="bne-img-sep"></span>
    ${(['left', 'center', 'right'] as ImageAlign[]).map((a) =>
      `<button type="button" data-align="${a}" class="${(cur.a || 'center') === a ? 'on' : ''}" title="${ALIGN_LABELS[a]}">${a === 'left' ? '左' : a === 'center' ? '中' : '右'}</button>`).join('')}
    <select data-k="wr" aria-label="文字环绕类型">
      ${(Object.keys(WRAP_LABELS) as ImageWrap[]).map((w) =>
        `<option value="${w}" ${(cur.wr || 'inline') === w ? 'selected' : ''}>${WRAP_LABELS[w]}</option>`).join('')}
    </select>
    <button type="button" data-act="del" title="删除图片" aria-label="删除图片">×</button>
  `;
  // 固定在笔记画布顶部（像 Word 的「图片格式」栏），不随图片浮动定位，
  // 避免贴顶/靠边时被滚动容器裁切。
  const container = (box.closest('.bne') || box) as HTMLElement;
  container.insertBefore(bar, container.firstChild);

  const update = (patch: Partial<ImageLayout>) => {
    const all = loadImageLayouts();
    const next: ImageLayout = { ...(all[src] || {}), ...patch };
    if (!next.w) delete next.w;
    if (!next.h) delete next.h;
    all[src] = next;
    saveImageLayouts(all);
    applyBoxLayout(box, next);
  };
  bar.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    ev.preventDefault();
    ev.stopPropagation();
    const alignBtn = t.closest('[data-align]') as HTMLElement | null;
    if (alignBtn) {
      const a = alignBtn.dataset.align as ImageAlign;
      update({ a });
      bar.querySelectorAll('[data-align]').forEach((b) => b.classList.toggle('on', b === alignBtn));
      return;
    }
    if (t.closest('[data-act="del"]')) {
      const img = box.querySelector('img');
      const block = box.closest('.bne-text') as HTMLElement | null;
      const blockId = block?.dataset.blockId;
      if (img && blockId) {
        const md = (blocks.value.find((b) => b.id === blockId)?.md || '')
          .replace(new RegExp(`!\\[[^\\]]*\\]\\(${src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`), '');
        commit(updateNoteBlock(blocks.value, blockId, md));
      }
      clearImageBar(); // 必须连同顶部工具条一起清掉，否则出现「没图片还挂着工具条、x 点了没反应」
      box.remove();
      return;
    }
  });
  bar.addEventListener('change', (ev) => {
    const t = ev.target as HTMLSelectElement;
    if (t.dataset.k === 'wr') update({ wr: t.value as ImageWrap });
  });
  bar.addEventListener('input', (ev) => {
    const t = ev.target as HTMLInputElement;
    if (t.dataset.k === 'w' || t.dataset.k === 'h') {
      const size = clampImageSize(t.value);
      if (size) update({ [t.dataset.k]: size });
    }
  });
  // 四角手柄拖拽缩放
  box.querySelectorAll('.bne-img-handle').forEach((handle) => {
    handle.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const dir = (handle as HTMLElement).dataset.dir || 'se';
      const startX = (ev as PointerEvent).clientX;
      const startY = (ev as PointerEvent).clientY;
      const rect = box.getBoundingClientRect();
      const startW = rect.width;
      const startH = rect.height;
      const onMove = (e: PointerEvent) => {
        const dw = dir.includes('e') ? e.clientX - startX : startX - e.clientX;
        const dh = dir.includes('s') ? e.clientY - startY : startY - e.clientY;
        const w = clampImageSize(startW + dw) || startW;
        const h = clampImageSize(startH + dh) || startH;
        applyBoxLayout(box, { ...(loadImageLayouts()[src] || {}), w, h });
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        const r = box.getBoundingClientRect();
        update({ w: clampImageSize(r.width), h: clampImageSize(r.height) });
        selectImageBox(box);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  });
}

function enhanceImages(root: HTMLElement | null) {
  if (!root) return;
  const layouts = loadImageLayouts();
  for (const img of Array.from(root.querySelectorAll('img'))) {
    if (img.closest('.bne-img-sel')) continue;
    const src = img.getAttribute('src') || '';
    const layout = layouts[src] || {};
    const box = document.createElement('span');
    box.className = 'bne-img-sel';
    box.dataset.src = src;
    img.classList.add('bne-word-img');
    img.parentNode?.insertBefore(box, img);
    box.appendChild(img);
    for (const dir of ['nw', 'ne', 'sw', 'se']) {
      const h = document.createElement('i');
      h.className = `bne-img-handle bne-h-${dir}`;
      h.dataset.dir = dir;
      box.appendChild(h);
    }
    applyBoxLayout(box, layout);
    box.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('.bne-img-handle, .bne-img-bar')) return;
      ev.preventDefault();
      ev.stopPropagation();
      selectImageBox(box);
    });
  }
}

function clearImageBar() {
  document.querySelectorAll('.bne-img-bar').forEach((b) => b.remove());
  document.querySelectorAll('.bne-img-sel.selected').forEach((b) => b.classList.remove('selected'));
}

function upgradeRendered() {
  clearImageBar(); // 文档切换/图片被删后不留空工具条
  for (const el of renderedEl.value?.querySelectorAll('.bne-text-render') || []) {
    enhanceTs(el as HTMLElement);
    enhanceImages(el as HTMLElement);
  }
}

function onRenderClick(ev: MouseEvent) {
  const target = ev.target as HTMLElement | null;
  if (target?.closest('.bne-img-sel, .bne-img-bar')) return; // 图片排版交互优先，不进入文本编辑
  clearImageBar();
  const pill = target?.closest?.('a.yz-ts-pill');
  if (pill) {
    ev.preventDefault();
    ev.stopPropagation();
    const sec = Number((pill as HTMLElement).dataset.sec || 0);
    emit('jump', sec);
    return;
  }
}

watch(() => props.modelValue, (md) => {
  clearImageBar(); // 文档变化（切文档/删图/换源）先清掉选中态工具条
  if (md === joinNoteBlocks(blocks.value)) return; // 本地回写，不重挂编辑器
  blocks.value = splitNoteBlocks(md);
  const first = blocks.value.find((b) => b.type === 'text');
  if (!blocks.value.some((b) => b.id === activeId.value)) activeId.value = first?.id || '';
  if (editingId.value && !blocks.value.some((b) => b.id === editingId.value)) editingId.value = '';
});

onMounted(async () => {
  await nextTick();
  upgradeRendered();
  // 导图编辑器按需加载（含 simple-mind-map 大 chunk），不阻塞首屏文本输入
  const mod = await import('../mindmap/MindEditor.vue');
  MindEditorLazy.value = (mod as any).default;
});

/** 点击渲染结果就地进入编辑（单次点击即改，不切整页模式）。 */
function startEdit(block: NoteBlock, ev?: MouseEvent) {
  if (ev?.target && (ev.target as HTMLElement).closest?.('.bne-img-sel, .bne-img-bar, a.yz-ts-pill')) return;
  activeId.value = block.id;
  editingId.value = block.id;
  void nextTick(() => textEditors.value[block.id]?.focus?.());
}

function stopEdit() {
  editingId.value = '';
  void nextTick(upgradeRendered);
}

function commit(next: NoteBlock[]) {
  blocks.value = next;
  emit('update:modelValue', joinNoteBlocks(next));
}

function onTextChange(block: NoteBlock, md: string) {
  commit(updateNoteBlock(blocks.value, block.id, md));
}

function onMindChange(block: NoteBlock, md: string) {
  commit(updateNoteBlock(blocks.value, block.id, md));
}

function deleteMind(block: NoteBlock) {
  commit(removeNoteBlock(blocks.value, block.id));
  const first = blocks.value.find((b) => b.type === 'text');
  if (first) activeId.value = first.id;
}

/** 插入时间点/图片/帧识别文本到当前文本段；渲染态下直接落文档，避免切编辑态竞态丢字。 */
function insert(text: string): boolean {
  // 插入含 ```mind 围栏的内容时必须重新切块：否则围栏只会留在文本段里被渲染成代码块，导图画布出不来。
  const isMindInsert = text.includes('```mind');
  let target = blocks.value.find((b) => b.id === activeId.value && b.type === 'text');
  if (!target) target = [...blocks.value].reverse().find((b) => b.type === 'text');
  if (!target) {
    const fresh: NoteBlock = { id: `t-${Date.now()}`, type: 'text', md: text };
    commit(isMindInsert ? splitNoteBlocks(joinNoteBlocks([...blocks.value, fresh])) : [...blocks.value, fresh]);
    activeId.value = fresh.id;
    return true;
  }
  activeId.value = target.id;
  if (!isMindInsert && editingId.value === target.id) {
    try { if (textEditors.value[target.id]?.insert?.(text)) return true; } catch { /* fallthrough */ }
  }
  const merged = updateNoteBlock(blocks.value, target.id, `${target.md}${target.md && !target.md.endsWith('\n') ? '\n' : ''}${text}`);
  commit(isMindInsert ? splitNoteBlocks(joinNoteBlocks(merged)) : merged);
  if (isMindInsert) {
    editingId.value = '';
    activeId.value = blocks.value.find((b) => b.type === 'text')?.id || '';
  } else {
    editingId.value = target.id;
  }
  return true;
}

function focus() {
  const id = activeId.value || blocks.value.find((b) => b.type === 'text')?.id;
  if (!id) return;
  editingId.value = id;
  void nextTick(() => textEditors.value[id]?.focus?.());
}

function ready() {
  return Object.values(textEditors.value).some((e) => e?.ready?.());
}

defineExpose({ focus, insert, ready });
</script>

<template>
  <div ref="renderedEl" class="bne" data-block-editor @click="onRenderClick">
    <div
      v-for="(block, idx) in blocks"
      :key="block.id"
      class="bne-block"
      :class="`bne-${block.type}`"
      :data-block-type="block.type"
      :data-block-id="block.id"
    >
      <template v-if="block.type === 'text'">
        <div v-if="editingId === block.id" class="bne-text-edit">
          <RichNoteEditor
            :ref="(el: any) => { textEditors[block.id] = el; }"
            :model-value="block.md"
            :placeholder="idx === 0 ? placeholder : ''"
            :compact="compact"
            :show-toolbar="false"
            auto-height
            @focus="activeId = block.id"
            @focusout="stopEdit"
            @update:model-value="(v: string) => onTextChange(block, v)"
          />
        </div>
        <div
          v-else
          class="bne-text-render"
          @click="startEdit(block, $event)"
          v-html="renderMd(block.md)"
        />
      </template>
      <div v-else class="bne-mind-wrap">
        <component
          :is="MindEditorLazy"
          v-if="MindEditorLazy"
          :model-value="block.md"
          :height="280"
          :readonly="false"
          compact
          @update:model-value="(v: string) => onMindChange(block, v)"
        />
        <button type="button" class="bne-mind-del" title="删除这张思维导图" aria-label="删除思维导图" @click="deleteMind(block)">×</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bne { width: 100%; height: 100%; overflow-y: auto; padding: 8px 6px 24px; box-sizing: border-box; }
.bne-block + .bne-block { margin-top: 8px; }
.bne-text-edit { position: relative; min-height: 44px; }
.bne-text :deep(.vditor-reset) { padding: 6px 10px !important; min-height: 44px; }
.bne-text-render { padding: 6px 10px; min-height: 44px; cursor: text; line-height: 1.7; }
.bne-text-render:hover { background: color-mix(in srgb, var(--np-line, #eceee9) 30%, transparent); border-radius: 6px; }
.bne-text-render :deep(.yz-ts-pill) {
  display: inline-block; padding: 0 5px; margin: 0 2px; border-radius: 4px;
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 14%, transparent);
  color: var(--lv2-accent, #3f8a67); cursor: pointer; font-size: 12px;
}
.bne-mind-wrap { position: relative; overflow: hidden; }
.bne-mind-del {
  position: absolute; top: 4px; right: 4px; z-index: 2; width: 20px; height: 20px;
  border: none; border-radius: 4px; background: var(--np-paper, #fff); color: var(--np-muted, #94a3b8);
  opacity: 0; cursor: pointer; font-size: 14px; line-height: 20px;
}
.bne-mind-wrap:hover .bne-mind-del { opacity: 1; }
/* Word 式图片排版控件为渲染层动态 DOM，需用 :deep 穿透 scoped */
.bne :deep(.bne-img-sel) { position: relative; display: inline-block; max-width: 100%; line-height: 0; }
.bne :deep(.bne-img-sel.selected) { outline: 1px dashed var(--lv2-accent, #3f8a67); outline-offset: 2px; }
.bne :deep(.bne-word-img) { display: block; max-width: 100%; height: auto; border-radius: 4px; }
.bne :deep(.bne-img-handle) {
  position: absolute; width: 9px; height: 9px; z-index: 4; display: none;
  background: var(--lv2-accent, #3f8a67); border: 1px solid #fff; border-radius: 2px; cursor: nwse-resize;
}
.bne :deep(.bne-img-sel.selected .bne-img-handle) { display: block; }
.bne :deep(.bne-h-nw) { top: -5px; left: -5px; cursor: nwse-resize; }
.bne :deep(.bne-h-ne) { top: -5px; right: -5px; cursor: nesw-resize; }
.bne :deep(.bne-h-sw) { bottom: -5px; left: -5px; cursor: nesw-resize; }
.bne :deep(.bne-h-se) { bottom: -5px; right: -5px; cursor: nwse-resize; }
.bne :deep(.bne-img-bar) {
  position: sticky; top: 0; z-index: 6; width: calc(100% - 12px); margin: 0 6px 6px;
  display: flex; flex-wrap: nowrap; align-items: center; gap: 4px; padding: 5px 8px;
  white-space: nowrap; line-height: 1.4; font-size: 11px;
  background: var(--np-paper, #fff); border: 1px solid var(--np-line, #d8ded9);
  border-radius: 6px; box-shadow: 0 2px 8px rgba(0, 0, 0, .12);
}
.bne :deep(.bne-img-bar label) { display: inline-flex; align-items: center; gap: 3px; color: var(--np-muted, #64748b); }
.bne :deep(.bne-img-bar input[type=number]) { width: 48px; padding: 1px 3px; border: 1px solid var(--np-line, #d8ded9); border-radius: 3px; }
.bne :deep(.bne-img-bar button) { padding: 2px 6px; border: 1px solid var(--np-line, #d8ded9); border-radius: 3px; background: transparent; cursor: pointer; }
.bne :deep(.bne-img-bar button.on) { background: var(--lv2-accent, #3f8a67); color: #fff; border-color: var(--lv2-accent, #3f8a67); }
.bne :deep(.bne-img-bar select) { padding: 2px 4px; border: 1px solid var(--np-line, #d8ded9); border-radius: 3px; background: var(--np-paper, #fff); }
.bne :deep(.bne-img-sep) { width: 1px; height: 14px; background: var(--np-line, #d8ded9); }
</style>

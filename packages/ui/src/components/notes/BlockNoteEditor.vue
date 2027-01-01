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
import NoteDrawPad from './NoteDrawPad.vue';
import NoteChartBlock from './NoteChartBlock.vue';
import { api } from '../../api/client';
import { fileToBase64 } from '../../utils/editor-behavior';
import { createMarkdownIt, renderMarkdownDoc } from '../../utils/markdown';
import { makeNoteTableFence, NOTE_CHART_LABELS, type NoteChartKind } from '../../utils/note-table-block';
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
import {
  applyParagraphLayout,
  clampParagraphLayout,
  findParagraphLayout,
  loadParagraphLayouts,
  saveParagraphLayout,
  type ParaAlign,
  type ParagraphLayout,
} from '../../utils/note-paragraph-layout';
import { joinNoteBlocks, removeNoteBlock, splitNoteBlocks, updateNoteBlock, type NoteBlock } from '../../utils/mind-blocks';
import { parseVideoClock } from '@yan-zhi/shared/learning/video-source';

const props = withDefaults(defineProps<{
  modelValue: string;
  placeholder?: string;
  compact?: boolean;
  /** 顶部 Word 式格式栏（标题/字体/段落/表格/手写等），默认开启 */
  showFormatBar?: boolean;
  /** 宿主提供当前视频时间点文本时，右键菜单也会出现「插入时间点」 */
  timestamp?: () => string;
}>(), { placeholder: '开始写…', compact: false, showFormatBar: true });

const emit = defineEmits<{ 'update:modelValue': [md: string]; jump: [sec: number] }>();

const blocks = ref<NoteBlock[]>(splitNoteBlocks(props.modelValue));
// 单一渲染态：有内容的文本段默认展示渲染结果（预览模样），点它才就地切入编辑；
// 空文本段直接可写，避免新笔记先点一下才能打字。
const activeId = ref<string>(blocks.value.find((b) => b.type === 'text')?.id || '');
const editingId = ref<string>(blocks.value.find((b) => b.type === 'text' && !b.md.trim())?.id || '');
const textEditors = ref<Record<string, InstanceType<typeof RichNoteEditor> | null>>({});
const renderedEl = ref<HTMLElement | null>(null);
const MindEditorLazy = shallowRef<any>(null);
const paraPop = ref(false);
const chartMenu = ref(false);
const drawOpen = ref(false);
const imageInput = ref<HTMLInputElement | null>(null);
const ctxMenu = ref<{ x: number; y: number } | null>(null);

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

const PARA_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, blockquote';

/** 把 localStorage 里的字体/段落排版同步到渲染态与编辑态的段落元素。 */
function upgradeParagraphs() {
  const layouts = loadParagraphLayouts();
  for (const el of renderedEl.value?.querySelectorAll(PARA_SELECTOR) || []) {
    applyParagraphLayout(el as HTMLElement, findParagraphLayout(layouts, el as HTMLElement));
  }
}

function upgradeRendered() {
  clearImageBar(); // 文档切换/图片被删后不留空工具条
  for (const el of renderedEl.value?.querySelectorAll('.bne-text-render') || []) {
    enhanceTs(el as HTMLElement);
    enhanceImages(el as HTMLElement);
  }
  upgradeParagraphs();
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

function activeEditor(): InstanceType<typeof RichNoteEditor> | null {
  const id = editingId.value || activeId.value;
  const ed = textEditors.value[id];
  return ed?.ready?.() ? ed : null;
}

/** 找到当前光标所在段落；未进入编辑态时落到渲染态段落，保证点一下就能设格式。 */
function currentParagraph(): HTMLElement | null {
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  const node = sel?.anchorNode;
  const roots = [
    renderedEl.value?.querySelector('.bne-text-edit .vditor-reset'),
    ...Array.from(renderedEl.value?.querySelectorAll('.bne-text-render') || []),
  ].filter(Boolean) as HTMLElement[];
  for (const root of roots) {
    if (node && root.contains(node)) {
      const el = node.nodeType === 3 ? node.parentElement : node as HTMLElement;
      const para = el?.closest?.(PARA_SELECTOR) as HTMLElement | null;
      if (para && root.contains(para)) return para;
    }
  }
  for (const root of roots) {
    const para = root.querySelector(PARA_SELECTOR) as HTMLElement | null;
    if (para) return para;
  }
  return null;
}

/** Word 式字体/段落属性：落到当前段落并持久化，不污染 markdown 源码。 */
function updateParagraphLayout(patch: Partial<ParagraphLayout>) {
  const para = currentParagraph();
  if (!para) return;
  saveParagraphLayout(loadParagraphLayouts(), para, patch);
}

/** 执行 Vditor 命令（标题/加粗/列表/撤销等）；未打开编辑态时先就地切入。 */
async function execFormat(cmd: string, arg?: string) {
  paraPop.value = false;
  if (!activeEditor()) {
    const block = blocks.value.find((b) => b.id === activeId.value && b.type === 'text')
      || [...blocks.value].reverse().find((b) => b.type === 'text');
    if (block) {
      activeId.value = block.id;
      editingId.value = block.id;
      await nextTick();
    }
  }
  await nextTick();
  textEditors.value[editingId.value || activeId.value]?.exec?.(cmd, arg);
}

/** 右键菜单：插入可编辑表格 / 信息图（折线/柱状/饼图）/ 思维导图 / 图片 / 手写画图 / 时间点。 */
function onContext(ev: MouseEvent) {
  if (ev.defaultPrevented) return; // 宿主已自绘右键菜单时不重复弹
  ev.preventDefault();
  const x = Math.min(ev.clientX, window.innerWidth - 180);
  const y = Math.min(ev.clientY, window.innerHeight - 260);
  ctxMenu.value = { x: Math.max(8, x), y: Math.max(8, y) };
}

function ctxClose() { ctxMenu.value = null; chartMenu.value = false; }

function ctxInsertTable() {
  ctxClose();
  insert(makeNoteTableFence('table'));
}

function ctxInsertChart(kind: NoteChartKind) {
  ctxClose();
  insert(makeNoteTableFence(kind));
}

function ctxInsertMind() {
  ctxClose();
  insert('\n```mind\n# 中心主题\n- 双击节点改字，Tab 加子节点\n```\n');
}

function ctxInsertImage() {
  ctxClose();
  imageInput.value?.click();
}

function ctxInsertTimestamp() {
  ctxClose();
  const text = props.timestamp?.();
  if (text) insert(`${text} `);
}

function ctxDraw() {
  ctxClose();
  drawOpen.value = true;
}

async function onPickImage(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const base64 = await fileToBase64(file);
    const r = await api.post<{ url?: string }>('/notes/media', { name: file.name || 'image.png', base64 });
    const url = (r as { url?: string })?.url || (r as { data?: { url?: string } })?.data?.url || '';
    if (url) insert(`\n![${file.name || '图片'}](${url})\n`);
  } catch { /* 上传失败保持文档不变 */ }
}

async function onDrawInsert(dataUrl: string) {
  drawOpen.value = false;
  try {
    const base64 = dataUrl.split(',')[1] || '';
    const r = await api.post<{ url?: string }>('/notes/media', { name: 'hand-draw.png', base64 });
    const url = (r as { url?: string })?.url || (r as { data?: { url?: string } })?.data?.url || '';
    if (url) insert(`\n![手写画图](${url})\n`);
  } catch { /* 上传失败保持文档不变 */ }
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
  // RichNoteEditor 带 auto-focus，Vditor 异步就绪后会把光标放进正文；这里仅作兜底
  void nextTick(() => textEditors.value[block.id]?.focus?.());
}

/** 只有焦点真正离开编辑容器才退出编辑，避免 Vditor 内部 focusout 冒泡把编辑器拆掉。 */
function onEditFocusOut(ev: FocusEvent) {
  const next = ev.relatedTarget as Node | null;
  // 格式栏 / 段落设置浮层都在 .bne 内，焦点移到它们上面时不能拆掉编辑器
  if (next && renderedEl.value?.contains(next)) return;
  stopEdit();
}

function stopEdit() {
  editingId.value = '';
  paraPop.value = false;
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

/** 插入时间点/图片/帧识别文本/表格图表到当前文本段；渲染态下直接落文档，避免切编辑态竞态丢字。 */
function insert(text: string): boolean {
  // 插入 ```mind / ```chart 围栏时必须重新切块：否则围栏只会留在文本段里被渲染成代码块，画布出不来。
  const isFenceInsert = text.includes('```mind') || text.includes('```chart');
  let target = blocks.value.find((b) => b.id === activeId.value && b.type === 'text');
  if (!target) target = [...blocks.value].reverse().find((b) => b.type === 'text');
  if (!target) {
    const fresh: NoteBlock = { id: `t-${Date.now()}`, type: 'text', md: text };
    commit(isFenceInsert ? splitNoteBlocks(joinNoteBlocks([...blocks.value, fresh])) : [...blocks.value, fresh]);
    activeId.value = fresh.id;
    return true;
  }
  activeId.value = target.id;
  if (!isFenceInsert && editingId.value === target.id) {
    try { if (textEditors.value[target.id]?.insert?.(text)) return true; } catch { /* fallthrough */ }
  }
  const merged = updateNoteBlock(blocks.value, target.id, `${target.md}${target.md && !target.md.endsWith('\n') ? '\n' : ''}${text}`);
  commit(isFenceInsert ? splitNoteBlocks(joinNoteBlocks(merged)) : merged);
  if (isFenceInsert) {
    // 画布之后紧跟空文本段，直接把光标放进去：插完图表换行即可继续打字
    editingId.value = '';
    const fenceIdx = blocks.value.findIndex((b) => b.type === 'mind' || b.type === 'chart');
    const after = blocks.value.slice(Math.max(0, fenceIdx)).find((b) => b.type === 'text');
    activeId.value = after?.id || blocks.value.find((b) => b.type === 'text')?.id || '';
    if (activeId.value) {
      editingId.value = activeId.value;
      void nextTick(() => textEditors.value[activeId.value]?.focus?.());
    }
  } else {
    editingId.value = target.id;
  }
  return true;
}

function focus() {
  const tail = blocks.value[blocks.value.length - 1];
  // 导图之后必有空文本段，focus 优先落到它，保证插完图表换行就能继续打字
  const id = (tail?.type === 'text' && !tail.md.trim() ? tail.id : '')
    || activeId.value || blocks.value.find((b) => b.type === 'text')?.id;
  if (!id) return;
  activeId.value = id;
  editingId.value = id;
  void nextTick(() => textEditors.value[id]?.focus?.());
}

function ready() {
  return Object.values(textEditors.value).some((e) => e?.ready?.());
}

defineExpose({ focus, insert, ready, exec: execFormat });
</script>

<template>
  <div ref="renderedEl" class="bne" data-block-editor @click="onRenderClick" @contextmenu="onContext">
    <!-- Word 式共享格式栏：标题 / 字体属性 / 段落属性 / 表格图片图表 / 手写画图 -->
    <div v-if="showFormatBar" class="bne-format" data-format-bar>
      <button type="button" title="正文" @mousedown.prevent @click.stop="execFormat('heading', '')">正文</button>
      <button v-for="h in [1, 2, 3]" :key="h" type="button" :title="`标题 ${h}`" @mousedown.prevent @click.stop="execFormat('heading', `h${h}`)">H{{ h }}</button>
      <span class="bne-fsep" />
      <select class="bne-fsel" aria-label="字号" title="字号" @change="updateParagraphLayout({ fs: clampParagraphLayout(($event.target as HTMLSelectElement).value, 12, 32) })">
        <option value="">字号</option>
        <option v-for="s in [12, 14, 16, 18, 20, 24]" :key="s" :value="s">{{ s }}</option>
      </select>
      <select class="bne-fsel" aria-label="字体" title="字体" @change="updateParagraphLayout({ ff: ($event.target as HTMLSelectElement).value || undefined })">
        <option value="">字体</option>
        <option value="宋体, SimSun, serif">宋体</option>
        <option value="黑体, SimHei, sans-serif">黑体</option>
        <option value="微软雅黑, Microsoft YaHei, sans-serif">微软雅黑</option>
        <option value="monospace, Consolas, monospace">等宽</option>
      </select>
      <input class="bne-fcolor" type="color" title="文字颜色" aria-label="文字颜色" @input="updateParagraphLayout({ color: ($event.target as HTMLInputElement).value })" />
      <span class="bne-fsep" />
      <button type="button" title="加粗" @mousedown.prevent @click.stop="execFormat('bold')"><b>B</b></button>
      <button type="button" title="斜体" @mousedown.prevent @click.stop="execFormat('italic')"><i>I</i></button>
      <button type="button" title="删除线" @mousedown.prevent @click.stop="execFormat('strike')"><s>S</s></button>
      <span class="bne-fsep" />
      <button v-for="a in (['left', 'center', 'right', 'justify'] as ParaAlign[])" :key="a" type="button" :title="a === 'left' ? '左对齐' : a === 'center' ? '居中' : a === 'right' ? '右对齐' : '两端对齐'" @mousedown.prevent @click.stop="updateParagraphLayout({ a })">
        {{ a === 'left' ? '左' : a === 'center' ? '中' : a === 'right' ? '右' : '两端' }}
      </button>
      <span class="bne-fsep" />
      <button type="button" title="段落设置：行距/缩进/段间距" @mousedown.prevent @click.stop="paraPop = !paraPop">段落</button>
      <button type="button" title="无序列表" @mousedown.prevent @click.stop="execFormat('list')">列表</button>
      <button type="button" title="有序列表" @mousedown.prevent @click.stop="execFormat('ordered-list')">编号</button>
      <button type="button" title="引用" @mousedown.prevent @click.stop="execFormat('quote')">引用</button>
      <span class="bne-fsep" />
      <button type="button" title="插入表格" @mousedown.prevent @click.stop="ctxInsertTable">表格</button>
      <button type="button" title="插入图片" @mousedown.prevent @click.stop="ctxInsertImage">图片</button>
      <span class="bne-menu-wrap" @mouseenter="chartMenu = true" @mouseleave="chartMenu = false">
        <button type="button" title="插入图表" @mousedown.prevent @click.stop="chartMenu = !chartMenu">图表</button>
        <div v-if="chartMenu" class="bne-submenu" data-chart-submenu>
          <button type="button" data-chart-menu="mind" @mousedown.prevent @click.stop="ctxInsertMind">思维导图</button>
          <button v-for="k in (['line', 'bar', 'pie'] as NoteChartKind[])" :key="k" type="button" :data-chart-menu="k" @mousedown.prevent @click.stop="ctxInsertChart(k)">{{ NOTE_CHART_LABELS[k] }}图</button>
        </div>
      </span>
      <button type="button" title="手写 / 画图插入笔记" @mousedown.prevent @click.stop="drawOpen = true">手写</button>
      <span class="bne-fsep" />
      <button type="button" title="撤销" @mousedown.prevent @click.stop="execFormat('undo')">撤销</button>
      <button type="button" title="重做" @mousedown.prevent @click.stop="execFormat('redo')">重做</button>
      <div v-if="paraPop" class="bne-para-pop" @click.stop>
        <label>行距
          <span v-for="lh in [1.4, 1.7, 2]" :key="lh"><button type="button" @mousedown.prevent @click="updateParagraphLayout({ lh })">{{ lh }}</button></span>
        </label>
        <label>首行缩进
          <button type="button" @mousedown.prevent @click="updateParagraphLayout({ indent: 0 })">无</button>
          <button type="button" @mousedown.prevent @click="updateParagraphLayout({ indent: 2 })">2 字</button>
        </label>
        <label>段间距
          <button v-for="g in [0, 8, 16]" :key="g" type="button" @mousedown.prevent @click="updateParagraphLayout({ gap: g })">{{ g }}</button>
        </label>
      </div>
    </div>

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
            :placeholder="idx === 0 ? placeholder : '换行继续写正文…'"
            :compact="compact"
            :show-toolbar="false"
            auto-focus
            auto-height
            @focus="activeId = block.id"
            @focusout="onEditFocusOut"
            @ready="upgradeParagraphs"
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
      <div v-else-if="block.type === 'chart'" class="bne-chart-wrap">
        <NoteChartBlock
          :model-value="block.md"
          @update:model-value="(v: string) => onMindChange(block, v)"
          @delete="deleteMind(block)"
        />
      </div>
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

    <NoteDrawPad :visible="drawOpen" @close="drawOpen = false" @insert="onDrawInsert" />
    <input ref="imageInput" type="file" accept="image/*" class="bne-file" @change="onPickImage" />

    <Teleport to="body">
      <div v-if="ctxMenu" class="bne-ctx-backdrop" @click="ctxClose" @contextmenu.prevent="ctxClose" />
      <div v-if="ctxMenu" class="bne-ctx" :style="{ left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' }" data-note-ctx-menu @click.stop>
        <button v-if="timestamp" type="button" data-ctx-action="timestamp" @click="ctxInsertTimestamp">插入时间点 {{ timestamp() }}</button>
        <button type="button" data-ctx-action="table" @click="ctxInsertTable">插入表格</button>
        <button type="button" data-ctx-action="mind" @click="ctxInsertMind">插入思维导图</button>
        <button v-for="k in (['line', 'bar', 'pie'] as NoteChartKind[])" :key="k" type="button" :data-ctx-action="k" @click="ctxInsertChart(k)">插入{{ NOTE_CHART_LABELS[k] }}图</button>
        <button type="button" data-ctx-action="image" @click="ctxInsertImage">插入图片</button>
        <button type="button" data-ctx-action="draw" @click="ctxDraw">手写 / 画图</button>
      </div>
    </Teleport>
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
.bne-chart-wrap { position: relative; }
/* 旧 markdown 表格同样美化：表头浅色底、圆角外框、细边框，不改写原文 */
.bne-text-render :deep(table), .bne-text-edit :deep(.vditor-reset table) {
  width: 100%;
  margin: 6px 0;
  border: 1px solid var(--np-line, #d8ded9);
  border-radius: 6px;
  border-collapse: separate;
  border-spacing: 0;
  overflow: hidden;
  font-size: 11.5px;
  line-height: 1.5;
}
.bne-text-render :deep(th), .bne-text-edit :deep(.vditor-reset th) {
  padding: 6px 9px;
  border-right: 1px solid var(--np-line, #eceee9);
  border-bottom: 1px solid var(--np-line, #eceee9);
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 9%, var(--np-paper, #fff));
  color: var(--np-ink, #334155);
  font-weight: 600;
  text-align: left;
}
.bne-text-render :deep(td), .bne-text-edit :deep(.vditor-reset td) {
  padding: 6px 9px;
  border-right: 1px solid var(--np-line, #eceee9);
  border-bottom: 1px solid var(--np-line, #eceee9);
}
.bne-text-render :deep(th:last-child), .bne-text-render :deep(td:last-child),
.bne-text-edit :deep(.vditor-reset th:last-child), .bne-text-edit :deep(.vditor-reset td:last-child) { border-right: none; }
.bne-text-render :deep(tbody tr:last-child td), .bne-text-edit :deep(.vditor-reset tbody tr:last-child td) { border-bottom: none; }
.bne-text-render :deep(tbody tr:nth-child(even)), .bne-text-edit :deep(.vditor-reset tbody tr:nth-child(even)) {
  background: color-mix(in srgb, var(--np-line, #eceee9) 28%, transparent);
}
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
/* Word 式共享格式栏 */
.bne-format {
  position: sticky; top: 0; z-index: 8;
  display: flex; flex-wrap: wrap; gap: 3px; align-items: center;
  margin: -2px -2px 8px; padding: 4px 6px;
  border: 1px solid var(--np-line, #eceee9); border-radius: 6px;
  background: var(--np-paper, #fff);
}
.bne-format button, .bne-fsel {
  padding: 2px 6px; border: 1px solid transparent; border-radius: 4px;
  background: transparent; color: var(--np-ink, #334155); font-size: 11px; line-height: 1.5; cursor: pointer;
}
.bne-format button:hover, .bne-fsel:hover { border-color: var(--np-line, #d8ded9); background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 8%, transparent); }
.bne-fsel { padding-right: 2px; }
.bne-fcolor { width: 22px; height: 20px; padding: 0; border: 1px solid var(--np-line, #d8ded9); border-radius: 4px; background: transparent; cursor: pointer; }
.bne-fsep { width: 1px; height: 14px; background: var(--np-line, #d8ded9); }
.bne-menu-wrap { position: relative; display: inline-flex; }
.bne-submenu {
  position: absolute; top: 100%; left: 0; z-index: 20;
  display: grid; min-width: 96px; padding: 4px;
  border: 1px solid var(--np-line, #d8ded9); border-radius: 7px;
  background: var(--np-paper, #fff); box-shadow: 0 6px 20px rgba(0, 0, 0, .12);
}
.bne-submenu button { display: block; width: 100%; text-align: left; }
.bne-submenu button:hover { border-color: var(--lv2-accent, #3f8a67); color: var(--lv2-accent, #3f8a67); }
.bne-para-pop {
  position: absolute; top: calc(100% + 4px); left: 0; z-index: 12;
  display: grid; gap: 6px; padding: 8px 10px; min-width: 210px;
  border: 1px solid var(--np-line, #d8ded9); border-radius: 8px;
  background: var(--np-paper, #fff); box-shadow: 0 6px 20px rgba(0, 0, 0, .12);
}
.bne-para-pop label { display: flex; align-items: center; gap: 4px; font-size: 11px; color: var(--np-muted, #64748b); }
.bne-para-pop button {
  padding: 2px 6px; border: 1px solid var(--np-line, #d8ded9); border-radius: 4px;
  background: transparent; color: inherit; font-size: 10.5px; cursor: pointer;
}
.bne-para-pop button:hover { border-color: var(--lv2-accent, #3f8a67); color: var(--lv2-accent, #3f8a67); }
.bne-file { display: none; }
</style>

<style>
/* Teleport 到 body 的右键菜单使用全局样式，避免 scoped 失效 */
.bne-ctx {
  position: fixed; z-index: 3600; display: grid; min-width: 176px; padding: 4px;
  border: 1px solid var(--np-line, #d8ded9); border-radius: 8px;
  background: var(--np-paper, #fff); box-shadow: 0 8px 24px rgba(15, 30, 22, 16%);
}
.bne-ctx button {
  padding: 7px 10px; border: none; border-radius: 6px; background: transparent;
  color: inherit; font-size: 11px; text-align: left; cursor: pointer;
}
.bne-ctx button:hover { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 12%, transparent); }
.bne-ctx-backdrop { position: fixed; inset: 0; z-index: 3599; }
</style>

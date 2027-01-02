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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import RichNoteEditor from './RichNoteEditor.vue';
import NoteDrawPad from './NoteDrawPad.vue';
import NoteChartBlock from './NoteChartBlock.vue';
import NoteFormatBar from './NoteFormatBar.vue';
import NoteSelectionToolbar from './NoteSelectionToolbar.vue';
import NoteContextMenu from './NoteContextMenu.vue';
import { api } from '../../api/client';
import { fileToBase64 } from '../../utils/editor-behavior';
import { createMarkdownIt, renderMarkdownDoc } from '../../utils/markdown';
import {
  makeNoteTableFence,
  parseNoteTableData,
  serializeNoteTableData,
  setNoteChartKind,
  type NoteChartKind,
} from '../../utils/note-table-block';
import {
  detectNoteContext,
  placeNoteFloating,
  readActiveFormats,
  readNoteSelection,
  type NoteActiveFormats,
  type NoteContextKind,
} from '../../utils/note-editor-selection';
import { GripVertical } from 'lucide-vue-next';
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
const drawOpen = ref(false);
const imageInput = ref<HTMLInputElement | null>(null);
const ctxMenu = ref<{ x: number; y: number; kind: NoteContextKind; blockId?: string } | null>(null);
const selBar = ref<{ x: number; y: number; placement: 'above' | 'below'; wordCount: number } | null>(null);
const activeFmt = ref<NoteActiveFormats>({ bold: false, italic: false, strike: false, underline: false });
const isMobile = ref(false);
const slashOpen = ref(false);
const slashQuery = ref('');
const slashIdx = ref(0);
const slashAnchor = ref<{ x: number; y: number }>({ x: 0, y: 0 });
const blockMenuId = ref('');
const dragBlockId = ref('');
const dragStartY = ref(0);
const SELECTION_TOOLBAR_KEY = 'yz.note.selection-toolbar.v1';
const selectionToolbarOn = ref(true);
try { selectionToolbarOn.value = localStorage.getItem(SELECTION_TOOLBAR_KEY) !== '0'; } catch { /* 默认开启 */ }

function toggleSelectionToolbar() {
  selectionToolbarOn.value = !selectionToolbarOn.value;
  try { localStorage.setItem(SELECTION_TOOLBAR_KEY, selectionToolbarOn.value ? '1' : '0'); } catch { /* 内存态 */ }
  if (!selectionToolbarOn.value) selBar.value = null;
}

const SLASH_ITEMS = [
  { key: 'text', label: '正文', hint: '普通段落', run: () => execFormat('heading', '') },
  { key: 'h1', label: '标题 1', hint: '一级标题', run: () => execFormat('heading', 'h1') },
  { key: 'h2', label: '标题 2', hint: '二级标题', run: () => execFormat('heading', 'h2') },
  { key: 'h3', label: '标题 3', hint: '三级标题', run: () => execFormat('heading', 'h3') },
  { key: 'list', label: '无序列表', hint: '列表', run: () => execFormat('list') },
  { key: 'ordered', label: '有序列表', hint: '编号', run: () => execFormat('ordered-list') },
  { key: 'quote', label: '引用', hint: '引文', run: () => execFormat('quote') },
  { key: 'table', label: '表格', hint: '可编辑表格', run: () => ctxInsertTable() },
  { key: 'line', label: '折线图', hint: '信息图', run: () => ctxInsertChart('line') },
  { key: 'bar', label: '柱状图', hint: '信息图', run: () => ctxInsertChart('bar') },
  { key: 'pie', label: '饼图', hint: '信息图', run: () => ctxInsertChart('pie') },
  { key: 'donut', label: '环形图', hint: '信息图', run: () => ctxInsertChart('donut') },
  { key: 'mind', label: '思维导图', hint: '导图', run: () => ctxInsertMind() },
  { key: 'image', label: '图片', hint: '上传', run: () => ctxInsertImage() },
  { key: 'draw', label: '手写 / 画图', hint: '画板', run: () => ctxDraw() },
  { key: 'timestamp', label: '时间点', hint: '视频回跳', run: () => ctxInsertTimestamp() },
];
const slashFiltered = computed(() => {
  const q = slashQuery.value.trim().toLowerCase();
  return q ? SLASH_ITEMS.filter((i) => i.label.toLowerCase().includes(q) || i.key.includes(q)) : SLASH_ITEMS;
});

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
  syncActiveFormats();
}

function syncActiveFormats() {
  activeFmt.value = readActiveFormats();
}

/** Word 式右键菜单：按「选中文字 / 图片 / 表格图表块 / 导图块 / 空白」分支。 */
function onContext(ev: MouseEvent) {
  if (ev.defaultPrevented) return; // 宿主已自绘右键菜单时不重复弹
  ev.preventDefault();
  const ctx = detectNoteContext(renderedEl.value);
  // 右键分支优先按实际点击的元素判定，避免无选区时点图表/导图块被误判成空白
  const hit = (ev.target as Element | null)?.closest?.('[data-block-id]') as HTMLElement | null;
  const kind = ctx.kind === 'selection' ? 'selection'
    : hit?.closest?.('.bne-img-sel, img') ? 'image'
    : hit?.dataset.blockType === 'chart' ? 'table'
    : hit?.dataset.blockType === 'mind' ? 'mind'
    : ctx.kind;
  const blockId = hit?.dataset.blockId || ctx.blockId;
  const x = Math.min(ev.clientX, window.innerWidth - 190);
  const y = Math.min(ev.clientY, window.innerHeight - 280);
  ctxMenu.value = { x: Math.max(8, x), y: Math.max(8, y), kind, blockId };
  selBar.value = null;
}

function ctxClose() { ctxMenu.value = null; slashOpen.value = false; }

/** 拖选结束弹出 Word Mini Toolbar；不抢焦点、不遮挡选区、可全局关闭。 */
function onMouseUp(ev: MouseEvent) {
  if (ev.button !== 0 || isMobile.value || !selectionToolbarOn.value) return;
  setTimeout(() => {
    const sel = readNoteSelection(renderedEl.value);
    if (!sel.inside || !sel.rect) { selBar.value = null; return; }
    const pos = placeNoteFloating(sel.rect, 320, 34, { width: window.innerWidth, height: window.innerHeight });
    selBar.value = { x: pos.x, y: pos.y, placement: pos.placement, wordCount: sel.text.trim().length };
    syncActiveFormats();
  }, 0);
}

function onBneClick(ev: MouseEvent) {
  if (!(ev.target as HTMLElement)?.closest?.('[data-selection-toolbar], [data-note-ctx-menu]')) {
    selBar.value = null;
  }
}

/** Word 常用快捷键（Vditor 原生 Ctrl+L/O/U 与 Word 冲突，这里在捕获层接管） */
function onKeydown(ev: KeyboardEvent) {
  if (ev.key === 'Escape') { closeAllMenus(); return; }
  const mod = ev.ctrlKey || ev.metaKey;
  if (mod && !ev.altKey && !ev.shiftKey) {
    const k = ev.key.toLowerCase();
    if (k === 'b' || k === 'i' || k === 'u') {
      ev.preventDefault(); ev.stopPropagation();
      void execFormat(k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'underline');
      return;
    }
    if (k === 'e' || k === 'l' || k === 'r' || k === 'j') {
      ev.preventDefault(); ev.stopPropagation();
      updateParagraphLayout({ a: k === 'e' ? 'center' : k === 'l' ? 'left' : k === 'r' ? 'right' : 'justify' });
      return;
    }
  }
  if (mod && ev.altKey && ['1', '2', '3'].includes(ev.key)) {
    ev.preventDefault(); ev.stopPropagation();
    void execFormat('heading', `h${ev.key}`);
    return;
  }
  if (mod && ev.shiftKey && ev.key.toLowerCase() === 'n') {
    ev.preventDefault(); ev.stopPropagation();
    void execFormat('heading', '');
    return;
  }
  if (ev.shiftKey && ev.key === 'F10') {
    ev.preventDefault();
    const ctx = detectNoteContext(renderedEl.value);
    ctxMenu.value = { x: 24, y: 48, kind: ctx.kind };
    return;
  }
  if (slashOpen.value) {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); slashIdx.value = (slashIdx.value + 1) % Math.max(1, slashFiltered.value.length); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); slashIdx.value = (slashIdx.value - 1 + slashFiltered.value.length) % Math.max(1, slashFiltered.value.length); }
    else if (ev.key === 'Enter' && slashFiltered.value[slashIdx.value]) {
      ev.preventDefault();
      void runSlash(slashFiltered.value[slashIdx.value]);
    } else if (ev.key === 'Escape') { ev.preventDefault(); closeAllMenus(); }
  }
}

function closeAllMenus() {
  ctxMenu.value = null;
  selBar.value = null;
  slashOpen.value = false;
  blockMenuId.value = '';
}

function toggleBlockMenu(id: string) {
  blockMenuId.value = blockMenuId.value === id ? '' : id;
  ctxMenu.value = null;
  selBar.value = null;
}

function onDragMove(ev: MouseEvent) {
  if (!dragBlockId.value || Math.abs(ev.clientY - dragStartY.value) < 24) return;
  const targetEl = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('[data-block-id]') as HTMLElement | null;
  const from = blocks.value.findIndex((b) => b.id === dragBlockId.value);
  const to = targetEl ? blocks.value.findIndex((b) => b.id === targetEl.dataset.blockId) : -1;
  if (from < 0 || to < 0 || from === to) return;
  const next = [...blocks.value];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  commit(next);
  dragBlockId.value = '';
  blockMenuId.value = '';
}
function onDragEnd() { dragBlockId.value = ''; }

function onBarInsert(action: 'table' | 'image' | 'mind' | 'draw' | 'timestamp') {
  if (action === 'table') ctxInsertTable();
  else if (action === 'image') ctxInsertImage();
  else if (action === 'mind') ctxInsertMind();
  else if (action === 'draw') ctxDraw();
  else ctxInsertTimestamp();
}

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

function onClipboard(act: 'copy' | 'cut') {
  try { document.execCommand(act); } catch { /* 浏览器限制时保留原生快捷键 */ }
}

function onImageAct(act: 'left' | 'center' | 'right' | 'front' | 'behind' | 'del') {
  if (act === 'del') {
    const box = renderedEl.value?.querySelector('.bne-img-sel.selected') as HTMLElement | null;
    box?.querySelector('[data-act="del"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return;
  }
  const box = renderedEl.value?.querySelector('.bne-img-sel.selected') as HTMLElement | null;
  if (!box) return;
  const bar = renderedEl.value?.querySelector('.bne-img-bar') as HTMLElement | null;
  if (act === 'front' || act === 'behind') {
    const sel = bar?.querySelector('[data-k="wr"]') as HTMLSelectElement | null;
    if (sel) { sel.value = act; sel.dispatchEvent(new Event('change', { bubbles: true })); }
  } else {
    bar?.querySelector(`[data-align="${act}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }
}

async function onTableAct(act: 'addRow' | 'addCol' | 'delRow' | 'delCol') {
  const targetId = ctxMenu.value?.blockId || detectNoteContext(renderedEl.value).blockId;
  const block = targetId ? renderedEl.value?.querySelector(`[data-block-id="${targetId}"]`) : null;
  if (!block) return;
  // 阅读态不露编辑控件：右键行列操作时先进入编辑态，再执行动作
  if (block.getAttribute('data-editing') !== 'true') {
    block.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await nextTick();
  }
  block.querySelector(`[data-table-act="${act}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

/** 右键「切换图表」改当前块类型，而不是新插一张图 */
function onCtxChartKind(kind: NoteChartKind) {
  const targetId = ctxMenu.value?.blockId || detectNoteContext(renderedEl.value).blockId;
  const block = blocks.value.find((b) => b.id === targetId && b.type === 'chart');
  if (!block) return;
  commit(updateNoteBlock(blocks.value, block.id, serializeNoteTableData(setNoteChartKind(parseNoteTableData(block.md), kind))));
}

function deleteBlockById(id: string | undefined) {
  const block = blocks.value.find((b) => b.id === id);
  if (block) deleteMind(block);
}

/** 块级句柄：上下移动 / 复制 / 删除 */
function moveBlock(id: string, delta: -1 | 1) {
  const idx = blocks.value.findIndex((b) => b.id === id);
  const to = idx + delta;
  if (idx < 0 || to < 0 || to >= blocks.value.length) return;
  const next = [...blocks.value];
  const [item] = next.splice(idx, 1);
  next.splice(to, 0, item);
  commit(next);
}
function duplicateBlock(id: string) {
  const idx = blocks.value.findIndex((b) => b.id === id);
  if (idx < 0) return;
  const next = [...blocks.value];
  next.splice(idx + 1, 0, { ...next[idx], id: `${next[idx].type}-${Date.now()}` });
  commit(next);
}

/** 行首输入 `/` 唤起可搜索插入面板 */
function onTextChange(block: NoteBlock, md: string) {
  const slashMatch = slashOpen.value ? md.match(/\/([^\s/]*)$/) : null;
  if (slashOpen.value && slashMatch) {
    slashQuery.value = slashMatch[1] || '';
    slashIdx.value = 0;
  } else if (md.endsWith('/') || /\/[\w\u4e00-\u9fa5]{0,8}$/.test(md.slice(-10))) {
    const match = md.match(/\/([^\s/]*)$/);
    if (match) {
      slashOpen.value = true;
      slashQuery.value = match[1] || '';
      slashIdx.value = 0;
      const rect = window.getSelection()?.getRangeAt(0)?.getBoundingClientRect();
      slashAnchor.value = { x: rect?.left || 24, y: (rect?.bottom || 60) + 4 };
    }
  } else {
    slashOpen.value = false;
  }
  commit(updateNoteBlock(blocks.value, block.id, md));
}

async function runSlash(item: (typeof SLASH_ITEMS)[number]) {
  slashOpen.value = false;
  const target = blocks.value.find((b) => b.id === editingId.value);
  if (target && /\/[^\s/]*$/.test(target.md)) {
    commit(updateNoteBlock(blocks.value, target.id, target.md.replace(/\/([^\s/]*)$/, '')));
  }
  await nextTick();
  item.run();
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

const onSyncMobile = () => {
  isMobile.value = typeof window !== 'undefined'
    && (window.innerWidth <= 900 || !!window.matchMedia?.('(pointer: coarse)').matches);
};

onMounted(async () => {
  await nextTick();
  upgradeRendered();
  onSyncMobile();
  window.addEventListener('resize', onSyncMobile);
  // 导图编辑器按需加载（含 simple-mind-map 大 chunk），不阻塞首屏文本输入
  const mod = await import('../mindmap/MindEditor.vue');
  MindEditorLazy.value = (mod as any).default;
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('resize', onSyncMobile);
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
  void nextTick(upgradeRendered);
}

function commit(next: NoteBlock[]) {
  blocks.value = next;
  emit('update:modelValue', joinNoteBlocks(next));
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
  <div
    ref="renderedEl"
    class="bne"
    :class="{ 'bne-mobile': isMobile }"
    data-block-editor
    @click="onRenderClick"
    @click.capture="onBneClick"
    @contextmenu="onContext"
    @mousemove="onDragMove"
    @mouseup="onMouseUp($event); onDragEnd()"
    @keydown.capture="onKeydown"
  >
    <!-- Word 式分组格式栏：样式 / 字体 / 段落 / 插入 / 历史 -->
    <NoteFormatBar
      v-if="showFormatBar"
      :active="activeFmt"
      :compact="isMobile"
      :show-timestamp="!!timestamp"
      :selection-toolbar="selectionToolbarOn"
      @cmd="execFormat"
      @para="updateParagraphLayout"
      @insert="onBarInsert"
      @chart="ctxInsertChart"
      @toggle-selection-toolbar="toggleSelectionToolbar"
    />

    <div
      v-for="(block, idx) in blocks"
      :key="block.id"
      class="bne-block"
      :class="`bne-${block.type}`"
      :data-block-type="block.type"
      :data-block-id="block.id"
    >
      <!-- 块级句柄：hover 左缘出（移动端常显），拖拽重排 / 复制 / 删除 -->
      <div class="bne-handle" data-block-handle>
        <button type="button" class="bne-grip" title="拖动或点击管理此块" :aria-label="`管理块 ${idx + 1}`" @mousedown.prevent="dragBlockId = block.id; dragStartY = $event.clientY" @click.stop="toggleBlockMenu(block.id)"><GripVertical :size="12" /></button>
        <div v-if="blockMenuId === block.id" class="bne-block-menu" data-block-menu @click.stop>
          <button type="button" data-block-act="up" :disabled="idx === 0" @click="moveBlock(block.id, -1); blockMenuId = ''">上移</button>
          <button type="button" data-block-act="down" :disabled="idx === blocks.length - 1" @click="moveBlock(block.id, 1); blockMenuId = ''">下移</button>
          <button type="button" data-block-act="copy" @click="duplicateBlock(block.id); blockMenuId = ''">复制</button>
          <button type="button" data-block-act="del" @click="deleteMind(block); blockMenuId = ''">删除</button>
        </div>
      </div>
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

    <!-- Word 式选区浮动工具条 -->
    <NoteSelectionToolbar
      :visible="!!selBar && !ctxMenu"
      :x="selBar?.x || 0"
      :y="selBar?.y || 0"
      :placement="selBar?.placement"
      :word-count="selBar?.wordCount || 0"
      @cmd="execFormat"
      @para="updateParagraphLayout"
    />

    <!-- 行首 `/` 可搜索插入面板 -->
    <div v-if="slashOpen" class="bne-slash" :style="{ left: slashAnchor.x + 'px', top: slashAnchor.y + 'px' }" data-slash-menu @mousedown.prevent>
      <div class="bne-slash-q">/{{ slashQuery }}</div>
      <button
        v-for="(item, i) in slashFiltered"
        :key="item.key"
        type="button"
        :class="{ on: i === slashIdx }"
        :data-slash-item="item.key"
        @mouseenter="slashIdx = i"
        @mousedown.prevent
        @click.stop="runSlash(item)"
      >
        <b>{{ item.label }}</b><small>{{ item.hint }}</small>
      </button>
    </div>

    <!-- Word 式按元素分支右键菜单 -->
    <NoteContextMenu
      :visible="!!ctxMenu"
      :x="ctxMenu?.x || 0"
      :y="ctxMenu?.y || 0"
      :kind="ctxMenu?.kind || 'blank'"
      :timestamp="timestamp?.()"
      @cmd="execFormat"
      @para="updateParagraphLayout"
      @insert="onBarInsert"
      @chart="ctxInsertChart"
      @chart-kind="onCtxChartKind"
      @image-act="onImageAct"
      @table-act="onTableAct"
      @delete-block="deleteBlockById(ctxMenu?.blockId)"
      @clipboard="onClipboard"
      @close="ctxClose"
    />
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
.bne-block { position: relative; }
.bne-handle {
  position: absolute;
  top: 6px;
  left: -18px;
  z-index: 5;
  opacity: 0;
  transition: opacity .12s;
}
.bne-block:hover .bne-handle, .bne-mobile .bne-handle, .bne-handle:focus-within { opacity: 1; }
.bne-grip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--np-muted, #94a3b8);
  cursor: grab;
}
.bne-grip:hover { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 12%, transparent); color: var(--lv2-accent, #3f8a67); }
.bne-block-menu {
  position: absolute;
  top: 0;
  left: 20px;
  z-index: 20;
  display: grid;
  min-width: 92px;
  padding: 4px;
  border: 1px solid var(--np-line, #d8ded9);
  border-radius: 7px;
  background: var(--np-paper, #fff);
  box-shadow: 0 6px 20px rgba(15, 30, 22, .14);
}
.bne-block-menu button {
  padding: 5px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}
.bne-block-menu button:hover:not(:disabled) { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 12%, transparent); }
.bne-block-menu button:disabled { opacity: .4; cursor: not-allowed; }
.bne-slash {
  position: fixed;
  z-index: 3400;
  display: grid;
  max-height: 260px;
  min-width: 168px;
  padding: 4px;
  overflow-y: auto;
  border: 1px solid var(--np-line, #d8ded9);
  border-radius: 8px;
  background: var(--np-paper, #fff);
  box-shadow: 0 8px 24px rgba(15, 30, 22, .16);
}
.bne-slash-q { padding: 3px 8px 5px; color: var(--np-muted, #94a3b8); font-size: 10px; }
.bne-slash button {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.bne-slash button.on, .bne-slash button:hover { background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 12%, transparent); }
.bne-slash small { color: var(--np-muted, #94a3b8); font-size: 9.5px; }
.bne-mobile { padding-left: 34px; }
.bne-mobile :deep(.nfb) { position: sticky; top: auto; bottom: 0; z-index: 12; }
.bne-mobile .bne-handle { left: -32px; }
.bne-mobile .bne-grip { min-width: 32px; min-height: 32px; }
.bne-file { display: none; }
</style>

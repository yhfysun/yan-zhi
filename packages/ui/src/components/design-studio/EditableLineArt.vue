<template>
  <div
    ref="host"
    class="editable-line-art"
    :class="{ 'is-active': active, 'is-dragging': dragging }"
    data-editable-line-art
    :data-active="active ? 'true' : 'false'"
    tabindex="0"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @dblclick="onDoubleClick"
    @focusin="active = true"
  >
    <div v-if="showControls" class="ela-controls" @pointerdown.stop @dblclick.stop>
      <button type="button" title="撤销 (Ctrl+Z)" aria-label="撤销线稿编辑" :disabled="!canUndo" @click="undo">
        <Undo2 :size="14" />
      </button>
      <button type="button" title="重做 (Ctrl+Y)" aria-label="重做线稿编辑" :disabled="!canRedo" @click="redo">
        <Redo2 :size="14" />
      </button>
      <button type="button" title="恢复模型派生线稿" aria-label="恢复模型派生线稿" :disabled="!dirty" @click="reset">
        <RotateCcw :size="14" />
      </button>
      <span class="ela-hint">{{ selected ? `${selected.label} · 拖动移动 / 双击编辑` : '点击选择 · 拖动移动 · 双击编辑' }}</span>
    </div>

    <div class="ela-canvas" v-html="workingSvg" />

    <form
      v-if="selected && editorOpen"
      class="ela-editor"
      @pointerdown.stop
      @dblclick.stop
      @submit.prevent="applySelected"
    >
      <header>
        <div>
          <span>EDIT</span>
          <strong>{{ selected.label }}</strong>
        </div>
        <button type="button" title="关闭编辑面板" aria-label="关闭编辑面板" @click="closeEditor">
          <X :size="13" />
        </button>
      </header>
      <div v-if="selected.kind === 'line'" class="ela-editor-grid">
        <label>X1<input v-model.number="draft.x1" type="number" step="10" /></label>
        <label>Y1<input v-model.number="draft.y1" type="number" step="10" /></label>
        <label>X2<input v-model.number="draft.x2" type="number" step="10" /></label>
        <label>Y2<input v-model.number="draft.y2" type="number" step="10" /></label>
        <label>线宽<input v-model.number="draft.strokeWidth" type="number" min="0.2" max="40" step="0.2" /></label>
        <label>颜色<input v-model="draft.color" type="color" /></label>
      </div>
      <div v-else-if="selected.kind === 'rect'" class="ela-editor-grid">
        <label>X<input v-model.number="draft.x" type="number" step="10" /></label>
        <label>Y<input v-model.number="draft.y" type="number" step="10" /></label>
        <label>宽<input v-model.number="draft.w" type="number" min="1" step="10" /></label>
        <label>高<input v-model.number="draft.h" type="number" min="1" step="10" /></label>
        <label>线宽<input v-model.number="draft.strokeWidth" type="number" min="0.2" max="40" step="0.2" /></label>
        <label>描边<input v-model="draft.color" type="color" /></label>
        <label class="ela-fill-toggle"><input v-model="draft.fillEnabled" type="checkbox" />填充</label>
        <label>填充色<input v-model="draft.fillColor" type="color" :disabled="!draft.fillEnabled" /></label>
      </div>
      <div v-else class="ela-editor-grid">
        <label>X<input v-model.number="draft.x" type="number" step="10" /></label>
        <label>Y<input v-model.number="draft.y" type="number" step="10" /></label>
        <label>字号<input v-model.number="draft.fontSize" type="number" min="4" max="500" step="1" /></label>
        <label>颜色<input v-model="draft.color" type="color" /></label>
        <label class="ela-wide">文字<input v-model="draft.text" type="text" maxlength="200" /></label>
      </div>
      <footer>
        <button type="button" class="is-danger" @click="removeSelected">删除</button>
        <button type="submit" class="is-primary">应用修改</button>
      </footer>
    </form>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { Redo2, RotateCcw, Undo2, X } from 'lucide-vue-next';

type EditableKind = 'line' | 'rect' | 'text';

interface LineSelection {
  id: string;
  kind: EditableKind;
  label: string;
}

interface LineDraft {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: string;
  fillColor: string;
  fillEnabled: boolean;
  strokeWidth: number;
  fontSize: number;
}

interface DragState {
  element: SVGElement;
  pointerId: number;
  clientX: number;
  clientY: number;
  startX: number;
  startY: number;
  moved: boolean;
  original: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    x: number;
    y: number;
  };
}

const props = withDefaults(defineProps<{
  svg: string;
  snap?: number;
  showControls?: boolean;
}>(), {
  snap: 5,
  showControls: true,
});

const emit = defineEmits<{
  (event: 'change', svg: string): void;
  (event: 'notice', message: string): void;
}>();

const HISTORY_LIMIT = 60;
const host = ref<HTMLDivElement | null>(null);
const workingSvg = ref('');
const history = ref<string[]>([]);
const historyIndex = ref(-1);
const selected = ref<LineSelection | null>(null);
const editorOpen = ref(false);
const dragging = ref(false);
const active = ref(false);
const draft = reactive<LineDraft>({
  x1: 0,
  y1: 0,
  x2: 0,
  y2: 0,
  x: 0,
  y: 0,
  w: 0,
  h: 0,
  text: '',
  color: '#111827',
  fillColor: '#ffffff',
  fillEnabled: false,
  strokeWidth: 2,
  fontSize: 16,
});

let dragState: DragState | null = null;
let externalNormalized = '';
let lastClick: { id: string; time: number; x: number; y: number } | null = null;

const canUndo = computed(() => historyIndex.value > 0);
const canRedo = computed(() => historyIndex.value >= 0 && historyIndex.value < history.value.length - 1);
const dirty = computed(() => historyIndex.value > 0);

function normalizeColor(value: string | null | undefined, fallback: string): string {
  const raw = (value || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw;
  if (/^#[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`;
  }
  return fallback;
}

function inheritedAttribute(element: Element, name: string, fallback: string): string {
  let node: Element | null = element;
  while (node) {
    const value = node.getAttribute(name);
    if (value !== null && value !== '') return value;
    node = node.parentElement;
  }
  return fallback;
}

function ensureEditableAttributes(svg: string): string {
  if (typeof DOMParser === 'undefined' || typeof XMLSerializer === 'undefined') return svg;
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (doc.querySelector('parsererror')) return svg;
  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== 'svg') return svg;
  let index = 0;
  for (const element of Array.from(root.querySelectorAll('line,rect,text'))) {
    const kind = element.tagName.toLowerCase() as EditableKind;
    if (kind === 'rect' && element.parentElement === root) continue;
    index += 1;
    element.removeAttribute('data-la-selected');
    element.setAttribute('data-la-editable', 'true');
    element.setAttribute('data-la-id', `la-${index}`);
    element.setAttribute('data-la-kind', kind);
    if (kind === 'line') {
      element.setAttribute('stroke', inheritedAttribute(element, 'stroke', '#111827'));
      element.setAttribute('stroke-width', inheritedAttribute(element, 'stroke-width', '2'));
      element.setAttribute('vector-effect', 'non-scaling-stroke');
    } else if (kind === 'rect') {
      element.setAttribute('fill', inheritedAttribute(element, 'fill', '#ffffff'));
      element.setAttribute('stroke', inheritedAttribute(element, 'stroke', '#111827'));
      element.setAttribute('stroke-width', inheritedAttribute(element, 'stroke-width', '2'));
      element.setAttribute('vector-effect', 'non-scaling-stroke');
    } else {
      element.setAttribute('fill', inheritedAttribute(element, 'fill', '#111827'));
      element.setAttribute('font-family', inheritedAttribute(element, 'font-family', "Arial, 'Microsoft YaHei', sans-serif"));
      element.setAttribute('font-size', inheritedAttribute(element, 'font-size', '16'));
    }
  }
  return new XMLSerializer().serializeToString(root);
}

function resetHistory(svg: string): void {
  const normalized = ensureEditableAttributes(svg);
  workingSvg.value = normalized;
  history.value = [normalized];
  historyIndex.value = 0;
  selected.value = null;
  editorOpen.value = false;
  dragState = null;
  dragging.value = false;
  lastClick = null;
}

watch(
  () => props.svg,
  (next) => {
    const normalized = ensureEditableAttributes(next);
    if (normalized === externalNormalized) return;
    externalNormalized = normalized;
    resetHistory(next);
  },
  { immediate: true },
);

function editableElement(target: EventTarget | null): SVGElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest<SVGElement>('[data-la-editable="true"]');
}

function numberAttribute(element: Element, name: string, fallback = 0): number {
  const value = Number(element.getAttribute(name));
  return Number.isFinite(value) ? value : fallback;
}

function selectionLabel(kind: EditableKind, id: string, text = ''): string {
  const suffix = id.replace(/^la-/, '');
  if (kind === 'line') return `线段 ${suffix}`;
  if (kind === 'rect') return `矩形 ${suffix}`;
  const preview = text.trim().replace(/\s+/g, ' ').slice(0, 10);
  return preview ? `文字「${preview}」` : `文字 ${suffix}`;
}

function readDraft(element: SVGElement): void {
  const kind = element.getAttribute('data-la-kind') as EditableKind;
  if (kind === 'line') {
    draft.x1 = numberAttribute(element, 'x1');
    draft.y1 = numberAttribute(element, 'y1');
    draft.x2 = numberAttribute(element, 'x2');
    draft.y2 = numberAttribute(element, 'y2');
    draft.color = normalizeColor(element.getAttribute('stroke'), '#111827');
    draft.strokeWidth = numberAttribute(element, 'stroke-width', 2);
    return;
  }
  if (kind === 'rect') {
    draft.x = numberAttribute(element, 'x');
    draft.y = numberAttribute(element, 'y');
    draft.w = numberAttribute(element, 'width');
    draft.h = numberAttribute(element, 'height');
    draft.color = normalizeColor(element.getAttribute('stroke'), '#111827');
    const fill = (element.getAttribute('fill') || 'none').trim();
    draft.fillEnabled = fill !== 'none' && fill !== 'transparent';
    draft.fillColor = normalizeColor(fill, '#ffffff');
    draft.strokeWidth = numberAttribute(element, 'stroke-width', 2);
    return;
  }
  draft.x = numberAttribute(element, 'x');
  draft.y = numberAttribute(element, 'y');
  draft.text = element.textContent || '';
  draft.color = normalizeColor(element.getAttribute('fill'), '#111827');
  draft.fontSize = numberAttribute(element, 'font-size', 16);
}

function clearSelectionMark(): void {
  host.value?.querySelectorAll('[data-la-selected="true"]').forEach((element) => {
    element.removeAttribute('data-la-selected');
  });
}

function selectElement(element: SVGElement, openEditor = false): void {
  clearSelectionMark();
  element.setAttribute('data-la-selected', 'true');
  const id = element.getAttribute('data-la-id') || '';
  const kind = element.getAttribute('data-la-kind') as EditableKind;
  const text = kind === 'text' ? element.textContent || '' : '';
  selected.value = { id, kind, label: selectionLabel(kind, id, text) };
  editorOpen.value = openEditor;
  readDraft(element);
  if (openEditor) {
    void nextTick(() => {
      host.value?.querySelector<HTMLInputElement>('.ela-editor input')?.focus();
    });
  }
}

function elementForSelection(): SVGElement | null {
  if (!selected.value) return null;
  return host.value?.querySelector<SVGElement>(`[data-la-id="${selected.value.id}"]`) || null;
}

function parseViewBox(svg: SVGSVGElement): { x: number; y: number; w: number; h: number } {
  const raw = svg.getAttribute('viewBox') || '';
  const values = raw.trim().split(/[\s,]+/).map(Number);
  if (values.length === 4 && values.every(Number.isFinite) && values[2] > 0 && values[3] > 0) {
    return { x: values[0], y: values[1], w: values[2], h: values[3] };
  }
  return { x: 0, y: 0, w: 1000, h: 1000 };
}

function clientToSvg(clientX: number, clientY: number): { x: number; y: number } {
  const svg = host.value?.querySelector<SVGSVGElement>('.ela-canvas svg');
  if (!svg) return { x: 0, y: 0 };
  const rect = svg.getBoundingClientRect();
  const viewBox = parseViewBox(svg);
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  const scale = Math.min(width / viewBox.w, height / viewBox.h);
  const drawnWidth = viewBox.w * scale;
  const drawnHeight = viewBox.h * scale;
  const offsetX = (width - drawnWidth) / 2;
  const offsetY = (height - drawnHeight) / 2;
  return {
    x: viewBox.x + (clientX - rect.left - offsetX) / Math.max(scale, 0.0001),
    y: viewBox.y + (clientY - rect.top - offsetY) / Math.max(scale, 0.0001),
  };
}

function snapValue(value: number, event: PointerEvent | MouseEvent): number {
  const step = event.shiftKey ? 1 : Math.max(0.1, props.snap);
  return Math.round(value / step) * step;
}

function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function onPointerDown(event: PointerEvent): void {
  active.value = true;
  host.value?.focus({ preventScroll: true });
  const element = editableElement(event.target);
  if (!element) {
    clearSelectionMark();
    selected.value = null;
    editorOpen.value = false;
    return;
  }
  selectElement(element, false);
  const point = clientToSvg(event.clientX, event.clientY);
  dragState = {
    element,
    pointerId: event.pointerId,
    clientX: event.clientX,
    clientY: event.clientY,
    startX: point.x,
    startY: point.y,
    moved: false,
    original: {
      x1: numberAttribute(element, 'x1'),
      y1: numberAttribute(element, 'y1'),
      x2: numberAttribute(element, 'x2'),
      y2: numberAttribute(element, 'y2'),
      x: numberAttribute(element, 'x'),
      y: numberAttribute(element, 'y'),
    },
  };
  try {
    host.value?.setPointerCapture?.(dragState.pointerId);
  } catch {
    // 合成测试事件没有活动指针，窗口监听式拖拽仍可继续。
  }
  event.stopPropagation();
}

function onPointerMove(event: PointerEvent): void {
  if (!dragState) return;
  if (!dragState.moved && Math.abs(event.clientX - dragState.clientX) + Math.abs(event.clientY - dragState.clientY) < 4) {
    return;
  }
  dragState.moved = true;
  dragging.value = true;
  const point = clientToSvg(event.clientX, event.clientY);
  const dx = snapValue(point.x - dragState.startX, event);
  const dy = snapValue(point.y - dragState.startY, event);
  const element = dragState.element;
  const kind = element.getAttribute('data-la-kind');
  if (kind === 'line') {
    element.setAttribute('x1', formatNumber(dragState.original.x1 + dx));
    element.setAttribute('y1', formatNumber(dragState.original.y1 + dy));
    element.setAttribute('x2', formatNumber(dragState.original.x2 + dx));
    element.setAttribute('y2', formatNumber(dragState.original.y2 + dy));
  } else {
    element.setAttribute('x', formatNumber(dragState.original.x + dx));
    element.setAttribute('y', formatNumber(dragState.original.y + dy));
  }
  readDraft(element);
  event.preventDefault();
  event.stopPropagation();
}

function serializeHost(): string {
  const svg = host.value?.querySelector<SVGSVGElement>('.ela-canvas svg');
  if (!svg || typeof XMLSerializer === 'undefined') return workingSvg.value;
  return ensureEditableAttributes(new XMLSerializer().serializeToString(svg));
}

function commitChange(clearSelection = false): void {
  const next = serializeHost();
  const current = history.value[historyIndex.value];
  if (next === current) {
    workingSvg.value = next;
    return;
  }
  const id = selected.value?.id;
  history.value = [...history.value.slice(0, historyIndex.value + 1), next].slice(-HISTORY_LIMIT);
  historyIndex.value = history.value.length - 1;
  workingSvg.value = next;
  if (clearSelection) {
    selected.value = null;
    editorOpen.value = false;
  } else if (id) {
    void nextTick(() => {
      const restored = host.value?.querySelector<SVGElement>(`[data-la-id="${id}"]`);
      if (restored) selectElement(restored, editorOpen.value);
    });
  }
  emit('change', next);
}

function onPointerUp(event: PointerEvent): void {
  if (!dragState) return;
  const dragged = dragState.moved;
  const clicked = dragState.element;
  const pointerId = dragState.pointerId;
  dragState = null;
  dragging.value = false;
  try {
    host.value?.releasePointerCapture?.(pointerId);
  } catch {
    // 忽略合成事件没有捕获指针的情况。
  }
  if (dragged) {
    lastClick = null;
    commitChange();
    emit('notice', '线稿位置已更新，可按 Ctrl+Z 撤销');
  } else if (selected.value) {
    const now = performance.now();
    const id = clicked.getAttribute('data-la-id') || '';
    if (
      lastClick
      && lastClick.id === id
      && now - lastClick.time < 420
      && Math.hypot(event.clientX - lastClick.x, event.clientY - lastClick.y) < 8
    ) {
      lastClick = null;
      selectElement(clicked, true);
    } else {
      lastClick = { id, time: now, x: event.clientX, y: event.clientY };
    }
  }
  event.stopPropagation();
}

function onDoubleClick(event: MouseEvent): void {
  const element = editableElement(event.target);
  if (!element) return;
  selectElement(element, true);
  event.preventDefault();
  event.stopPropagation();
}

function applySelected(): void {
  const element = elementForSelection();
  if (!element || !selected.value) return;
  const kind = selected.value.kind;
  if (kind === 'line') {
    element.setAttribute('x1', formatNumber(draft.x1));
    element.setAttribute('y1', formatNumber(draft.y1));
    element.setAttribute('x2', formatNumber(draft.x2));
    element.setAttribute('y2', formatNumber(draft.y2));
    element.setAttribute('stroke', draft.color);
    element.setAttribute('stroke-width', formatNumber(Math.max(0.2, draft.strokeWidth)));
  } else if (kind === 'rect') {
    element.setAttribute('x', formatNumber(draft.x));
    element.setAttribute('y', formatNumber(draft.y));
    element.setAttribute('width', formatNumber(Math.max(1, draft.w)));
    element.setAttribute('height', formatNumber(Math.max(1, draft.h)));
    element.setAttribute('stroke', draft.color);
    element.setAttribute('fill', draft.fillEnabled ? draft.fillColor : 'none');
    element.setAttribute('stroke-width', formatNumber(Math.max(0.2, draft.strokeWidth)));
  } else {
    element.setAttribute('x', formatNumber(draft.x));
    element.setAttribute('y', formatNumber(draft.y));
    element.setAttribute('fill', draft.color);
    element.setAttribute('font-size', formatNumber(Math.max(4, draft.fontSize)));
    element.textContent = draft.text;
  }
  commitChange();
  emit('notice', '线稿参数已应用');
}

function closeEditor(): void {
  editorOpen.value = false;
}

function removeSelected(): void {
  const element = elementForSelection();
  if (!element) return;
  element.remove();
  commitChange(true);
  emit('notice', '已删除选中线稿元素，可按 Ctrl+Z 撤销');
}

function restoreSnapshot(index: number, message: string): void {
  if (index < 0 || index >= history.value.length) return;
  historyIndex.value = index;
  workingSvg.value = history.value[index];
  selected.value = null;
  editorOpen.value = false;
  emit('change', workingSvg.value);
  emit('notice', message);
}

function undo(): void {
  if (!canUndo.value) return;
  restoreSnapshot(historyIndex.value - 1, '已撤销线稿编辑');
}

function redo(): void {
  if (!canRedo.value) return;
  restoreSnapshot(historyIndex.value + 1, '已重做线稿编辑');
}

function reset(): void {
  resetHistory(props.svg);
  externalNormalized = ensureEditableAttributes(props.svg);
  emit('change', workingSvg.value);
  emit('notice', '已恢复为模型派生线稿');
}

function getSvg(): string {
  return serializeHost();
}

function load(svg: string): void {
  resetHistory(svg);
}

function isFormTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('input,textarea,select,[contenteditable="true"]');
}

function onKeyDown(event: KeyboardEvent): void {
  if (!active.value && !host.value?.contains(document.activeElement)) return;
  if (isFormTarget(event.target)) return;
  const command = event.ctrlKey || event.metaKey;
  if (command && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if (command && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    event.stopImmediatePropagation();
    redo();
    return;
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && selected.value) {
    event.preventDefault();
    event.stopImmediatePropagation();
    removeSelected();
    return;
  }
  if (event.key === 'Escape') {
    editorOpen.value = false;
    clearSelectionMark();
    selected.value = null;
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown, true);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown, true);
});

defineExpose({ undo, redo, reset, load, getSvg });
</script>

<style scoped>
.editable-line-art {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: grid;
  outline: none;
}

.editable-line-art:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-primary-ring);
}

.ela-canvas {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.ela-canvas :deep(svg) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  max-height: none;
  overflow: visible;
  touch-action: none;
  user-select: none;
}

.ela-canvas :deep([data-la-editable='true']) {
  cursor: move;
  pointer-events: all;
}

.ela-canvas :deep(line[data-la-editable='true']),
.ela-canvas :deep(rect[data-la-editable='true']) {
  vector-effect: non-scaling-stroke;
}

.ela-canvas :deep(line[data-la-selected='true']),
.ela-canvas :deep(rect[data-la-selected='true']) {
  stroke: var(--color-primary) !important;
  filter: drop-shadow(0 0 3px color-mix(in srgb, var(--color-primary) 60%, transparent));
}

.ela-canvas :deep(text[data-la-selected='true']) {
  fill: var(--color-primary) !important;
  filter: drop-shadow(0 0 3px color-mix(in srgb, var(--color-primary) 60%, transparent));
}

.ela-controls {
  position: absolute;
  z-index: 3;
  top: 8px;
  left: 8px;
  right: 8px;
  display: flex;
  align-items: center;
  gap: 4px;
  pointer-events: none;
}

.ela-controls button {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  color: var(--color-text-secondary);
  background: color-mix(in srgb, var(--color-surface) 92%, transparent);
  box-shadow: 0 2px 8px rgb(0 0 0 / 8%);
  cursor: pointer;
  pointer-events: auto;
}

.ela-controls button:hover:not(:disabled) {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.ela-controls button:disabled {
  cursor: default;
  opacity: 0.38;
}

.ela-hint {
  margin-left: auto;
  padding: 4px 7px;
  border: 1px solid color-mix(in srgb, var(--color-border) 80%, transparent);
  border-radius: 5px;
  color: var(--color-text-tertiary);
  background: color-mix(in srgb, var(--color-surface) 88%, transparent);
  font-size: 9px;
  white-space: nowrap;
}

.ela-editor {
  position: absolute;
  z-index: 4;
  top: 42px;
  right: 8px;
  width: min(276px, calc(100% - 16px));
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  box-shadow: 0 12px 32px rgb(0 0 0 / 18%);
}

.ela-editor header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.ela-editor header span {
  display: block;
  color: var(--color-primary);
  font: 8px/1.2 var(--font-mono);
}

.ela-editor header strong {
  display: block;
  margin-top: 2px;
  font-size: 11px;
}

.ela-editor header button {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 5px;
  color: var(--color-text-tertiary);
  background: transparent;
  cursor: pointer;
}

.ela-editor-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.ela-editor-grid label {
  min-width: 0;
  display: grid;
  gap: 3px;
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.ela-editor-grid input {
  width: 100%;
  min-width: 0;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: 5px;
  color: var(--color-text);
  background: var(--color-bg);
  font-size: 10px;
}

.ela-editor-grid input[type='color'] {
  padding: 2px;
  cursor: pointer;
}

.ela-editor-grid .ela-fill-toggle {
  display: flex;
  align-items: center;
  gap: 5px;
  align-self: end;
  min-height: 26px;
}

.ela-editor-grid .ela-fill-toggle input {
  width: auto;
  height: auto;
  padding: 0;
}

.ela-wide {
  grid-column: 1 / -1;
}

.ela-editor footer {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-top: 9px;
}

.ela-editor footer button {
  min-height: 27px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 10px;
  cursor: pointer;
}

.ela-editor footer .is-danger {
  color: var(--color-danger);
}

.ela-editor footer .is-primary {
  color: #fff;
  border-color: var(--color-primary);
  background: var(--color-primary);
}

@media (max-width: 560px) {
  .ela-hint {
    display: none;
  }
}
</style>

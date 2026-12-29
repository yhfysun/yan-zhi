<template>
  <div class="cdw">
    <aside class="cdw-side">
      <header class="cdw-head">
        <div>
          <span>工程图</span>
          <strong>{{ entry.name }}</strong>
        </div>
        <button type="button" title="导出 SVG" aria-label="导出 SVG" @click="exportSvg">
          <Download :size="15" />
        </button>
      </header>
      <div class="cdw-scroll">
        <section class="cdw-section">
          <div class="cdw-section-title">
            <span>添加派生视图</span>
            <small>{{ entry.sheet.views.length }} 个</small>
          </div>
          <div class="cdw-view-buttons">
            <button
              v-for="kind in viewKinds"
              :key="kind"
              type="button"
              :disabled="!parts.length"
              @click="addView(kind)"
            >
              {{ CAD_DRAWING_VIEW_LABELS[kind] }}
            </button>
          </div>
        </section>

        <section class="cdw-section">
          <div class="cdw-section-title">
            <span>视图列表</span>
            <small>点击选择</small>
          </div>
          <div v-if="!entry.sheet.views.length" class="cdw-empty">还没有工程图视图</div>
          <div v-else class="cdw-view-list">
            <button
              v-for="view in entry.sheet.views"
              :key="view.id"
              type="button"
              class="cdw-view-row"
              :class="{ 'is-selected': selectedViewId === view.id }"
              @click="selectedViewId = view.id"
            >
              <span>
                <strong>{{ view.name }}</strong>
                <small>{{ partName(view.partId) }} · {{ view.kind }} · {{ view.scale.toFixed(2) }}×</small>
              </span>
              <i />
            </button>
          </div>
        </section>

        <section v-if="selectedView" class="cdw-section">
          <div class="cdw-section-title">
            <span>当前视图</span>
            <button type="button" class="cdw-text-button" @click="removeView">删除</button>
          </div>
          <label class="cdw-field">
            <span>名称</span>
            <input :value="selectedView.name" maxlength="40" @change="renameView" />
          </label>
          <label class="cdw-field">
            <span>引用零件</span>
            <select :value="selectedView.partId" @change="changeViewPart">
              <option v-for="part in parts" :key="part.id" :value="part.id">{{ part.name }}</option>
            </select>
          </label>
          <div class="cdw-grid-3">
            <label>
              <span>X</span>
              <input :value="selectedView.xMm" type="number" step="5" @change="setViewNumber('xMm', $event)" />
            </label>
            <label>
              <span>Y</span>
              <input :value="selectedView.yMm" type="number" step="5" @change="setViewNumber('yMm', $event)" />
            </label>
            <label>
              <span>比例</span>
              <input :value="selectedView.scale" type="number" min="0.05" max="10" step="0.1" @change="setViewNumber('scale', $event)" />
            </label>
          </div>
        </section>

        <section class="cdw-section">
          <div class="cdw-section-title">
            <span>尺寸标注</span>
            <small>{{ entry.sheet.dimensions.length }} 个显式标注</small>
          </div>
          <button
            type="button"
            class="cdw-wide-button"
            :disabled="!selectedView || !selectedProjectionWidth"
            @click="addDimension"
          >
            <Ruler :size="13" />
            为当前视图添加宽度标注
          </button>
          <div v-if="entry.sheet.dimensions.length" class="cdw-dimension-list">
            <div v-for="dimension in entry.sheet.dimensions" :key="dimension.id">
              <span>
                <strong>{{ dimension.label }}</strong>
                <small>{{ dimension.valueMm.toFixed(1) }} mm · {{ dimension.targetFeatureId || '模型包络' }}</small>
              </span>
              <button type="button" aria-label="删除尺寸" @click="removeDimension(dimension.id)">×</button>
            </div>
          </div>
        </section>

        <section class="cdw-section">
          <div class="cdw-section-title">
            <span>图纸信息</span>
            <small>{{ entry.sheet.paper }} · {{ entry.sheet.orientation === 'landscape' ? '横向' : '纵向' }}</small>
          </div>
          <p class="cdw-note">
            视图来自 B-Rep 边线投影；尺寸和标题栏由当前模型重新计算。导出 SVG 可用于打印或后续 CAD 标注。
          </p>
        </section>
      </div>
    </aside>

    <main class="cdw-stage">
      <div class="cdw-toolbar">
        <div>
          <span class="cdw-live-dot" />
          <strong>{{ entry.name }}</strong>
          <small>{{ geometry.widthMm }} × {{ geometry.heightMm }} mm · {{ geometry.views.length }} 视图</small>
        </div>
        <button type="button" class="cdw-primary" @click="exportSvg">
          <Download :size="14" />
          导出 SVG
        </button>
      </div>
      <div class="cdw-paper-wrap">
        <div v-if="buildError" class="cdw-error" role="alert">{{ buildError }}</div>
        <div class="cdw-paper" v-html="geometry.svg" />
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Download, Ruler } from 'lucide-vue-next';
import {
  CAD_DRAWING_VIEW_LABELS,
  buildCadDrawingGeometry,
  createCadDrawingView,
  projectCadDrawingView,
  type CadDrawingSheet,
  type CadDrawingViewKind,
} from './cadDrawing';
import type { CadDocument } from './cadDocument';
import type { CadProjectDrawing, CadProjectPart } from './cadProject';
import type { CadMeshPayload } from './cadEvaluator';
import { CadWorkerClient } from './cadWorkerClient';

const props = defineProps<{
  entry: CadProjectDrawing;
  parts: CadProjectPart[];
  documents: Record<string, CadDocument>;
}>();

const emit = defineEmits<{
  'update:drawing': [drawing: CadProjectDrawing];
}>();

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const viewKinds: CadDrawingViewKind[] = ['front', 'top', 'right', 'iso'];
const selectedViewId = ref(props.entry.sheet.views[0]?.id || '');
const payloads = ref<Record<string, CadMeshPayload | null>>({});
const building = ref(false);
const buildError = ref('');
let client: CadWorkerClient | null = null;
let buildSequence = 0;

const selectedView = computed(() => (
  props.entry.sheet.views.find((view) => view.id === selectedViewId.value) || null
));
const payloadMap = computed(() => new Map(Object.entries(payloads.value)));
const geometry = computed(() => buildCadDrawingGeometry(props.entry.sheet, payloadMap.value));
const selectedProjectionWidth = computed(() => {
  const view = selectedView.value;
  if (!view) return 0;
  return projectCadDrawingView(payloads.value[view.partId], view.kind).widthMm;
});

function partName(partId: string): string {
  return props.parts.find((part) => part.id === partId)?.name || '缺失零件';
}

function updateSheet(sheet: CadDrawingSheet): void {
  emit('update:drawing', { ...props.entry, sheet });
}

function updateViews(views: CadDrawingSheet['views']): void {
  updateSheet({ ...props.entry.sheet, views });
}

function addView(kind: CadDrawingViewKind): void {
  const part = props.parts[0];
  if (!part) return;
  const index = props.entry.sheet.views.length;
  const view = createCadDrawingView({
    partId: part.id,
    kind,
    xMm: 70 + (index % 2) * 130,
    yMm: 125 - Math.floor(index / 2) * 72,
    scale: kind === 'iso' ? 0.8 : 1,
  });
  selectedViewId.value = view.id;
  updateViews([...props.entry.sheet.views, view]);
}

function removeView(): void {
  const id = selectedViewId.value;
  if (!id) return;
  const views = props.entry.sheet.views.filter((view) => view.id !== id);
  selectedViewId.value = views[0]?.id || '';
  updateSheet({
    ...props.entry.sheet,
    views,
    dimensions: props.entry.sheet.dimensions.filter((dimension) => dimension.viewId !== id),
  });
}

function updateSelectedView(patch: Partial<CadDrawingSheet['views'][number]>): void {
  const id = selectedViewId.value;
  if (!id) return;
  updateViews(props.entry.sheet.views.map((view) => (
    view.id === id ? { ...view, ...patch } : view
  )));
}

function renameView(event: Event): void {
  const name = (event.target as HTMLInputElement).value.trim();
  if (name) updateSelectedView({ name: name.slice(0, 40) });
}

function changeViewPart(event: Event): void {
  updateSelectedView({ partId: (event.target as HTMLSelectElement).value });
}

function setViewNumber(key: 'xMm' | 'yMm' | 'scale', event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(value)) return;
  if (key === 'scale') updateSelectedView({ scale: Math.min(10, Math.max(0.05, value)) });
  else updateSelectedView({ [key]: value } as Partial<CadDrawingSheet['views'][number]>);
}

function addDimension(): void {
  const view = selectedView.value;
  if (!view || !selectedProjectionWidth.value) return;
  const dimension = {
    id: `dimension_${Date.now().toString(36)}`,
    viewId: view.id,
    partId: view.partId,
    label: `${view.name}宽度`,
    valueMm: selectedProjectionWidth.value,
    offsetXMm: 0,
    offsetYMm: -10,
  };
  updateSheet({
    ...props.entry.sheet,
    dimensions: [...props.entry.sheet.dimensions, dimension],
  });
}

function removeDimension(id: string): void {
  updateSheet({
    ...props.entry.sheet,
    dimensions: props.entry.sheet.dimensions.filter((dimension) => dimension.id !== id),
  });
}

function exportSvg(): void {
  const blob = new Blob([geometry.value.svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${(props.entry.name || '工程图').replace(/[\\/:*?"<>|]+/g, '-')}.svg`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

async function buildPayloads(): Promise<void> {
  const sequence = ++buildSequence;
  const partIds = [...new Set(props.entry.sheet.views.map((view) => view.partId))];
  if (!partIds.length) {
    payloads.value = {};
    building.value = false;
    return;
  }
  building.value = true;
  buildError.value = '';
  if (!client) client = new CadWorkerClient();
  const next: Record<string, CadMeshPayload | null> = { ...payloads.value };
  try {
    for (const partId of partIds) {
      const document = props.documents[partId];
      if (!document) {
        next[partId] = null;
        continue;
      }
      next[partId] = await client.build(document);
    }
    if (sequence === buildSequence) payloads.value = next;
  } catch (error) {
    if (sequence === buildSequence) buildError.value = (error as Error).message;
  } finally {
    if (sequence === buildSequence) building.value = false;
  }
}

watch(
  () => [
    props.entry.sheet.views.map((view) => `${view.id}:${view.partId}`).join('|'),
    props.documents,
  ],
  () => {
    void buildPayloads();
  },
  { deep: true },
);

watch(
  () => props.entry.sheet.views,
  (views) => {
    if (!views.some((view) => view.id === selectedViewId.value)) {
      selectedViewId.value = views[0]?.id || '';
    }
  },
  { deep: true },
);

onMounted(() => {
  void buildPayloads();
});

onBeforeUnmount(() => {
  client?.dispose();
});
</script>

<style scoped>
.cdw { height: 100%; min-height: 0; display: grid; grid-template-columns: 300px minmax(0, 1fr); color: var(--color-text); background: #1b2428; }
.cdw-side { min-height: 0; display: flex; flex-direction: column; border-right: 1px solid rgba(164,193,193,.13); background: #232e33; }
.cdw-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 13px; border-bottom: 1px solid rgba(164,193,193,.12); }
.cdw-head span, .cdw-head strong { display: block; }
.cdw-head span { color: #7fc0b1; font-size: 9px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
.cdw-head strong { margin-top: 3px; font-size: 14px; }
.cdw-head button { width: 29px; height: 29px; display: grid; place-items: center; border: 1px solid rgba(164,193,193,.22); border-radius: 5px; color: #dce8e6; background: #2b3a3f; cursor: pointer; }
.cdw-scroll { min-height: 0; overflow: auto; padding: 10px 12px 20px; }
.cdw-section { padding: 10px 0 12px; border-bottom: 1px solid rgba(164,193,193,.09); }
.cdw-section-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.cdw-section-title span { font-size: 11px; font-weight: 700; }
.cdw-section-title small { color: #7e9298; font-size: 9px; }
.cdw-text-button { border: 0; color: #e79b84; background: transparent; font-size: 10px; cursor: pointer; }
.cdw-view-buttons { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.cdw-view-buttons button, .cdw-wide-button { min-height: 30px; border: 1px solid rgba(164,193,193,.2); border-radius: 5px; color: #dce8e6; background: #2b393e; cursor: pointer; }
.cdw-view-buttons button:disabled, .cdw-wide-button:disabled { opacity: .4; cursor: default; }
.cdw-empty { color: #74888e; font-size: 11px; }
.cdw-view-list { display: grid; gap: 6px; }
.cdw-view-row { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 9px; border: 1px solid rgba(164,193,193,.12); border-radius: 6px; color: #d7e4e2; background: rgba(19,27,30,.45); text-align: left; cursor: pointer; }
.cdw-view-row.is-selected { border-color: rgba(89,183,158,.62); background: rgba(45,95,85,.35); }
.cdw-view-row strong, .cdw-view-row small { display: block; }
.cdw-view-row strong { font-size: 11px; }
.cdw-view-row small { margin-top: 2px; color: #8da1a6; font-size: 9px; }
.cdw-view-row i { width: 8px; height: 8px; border-radius: 99px; background: #57b49c; }
.cdw-field { display: grid; gap: 5px; margin-bottom: 8px; }
.cdw-field span, .cdw-grid-3 span { color: #92a7ab; font-size: 10px; }
.cdw-field input, .cdw-field select, .cdw-grid-3 input { width: 100%; min-height: 30px; padding: 5px 7px; border: 1px solid rgba(164,193,193,.2); border-radius: 5px; color: #e1ecea; background: #1a2327; }
.cdw-grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.cdw-grid-3 label { display: grid; gap: 4px; }
.cdw-wide-button { width: 100%; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.cdw-dimension-list { display: grid; gap: 6px; margin-top: 8px; }
.cdw-dimension-list > div { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 8px; border: 1px solid rgba(164,193,193,.12); border-radius: 5px; background: rgba(18,26,29,.42); }
.cdw-dimension-list strong, .cdw-dimension-list small { display: block; }
.cdw-dimension-list strong { font-size: 10px; }
.cdw-dimension-list small { color: #84989d; font-size: 9px; }
.cdw-dimension-list button { width: 22px; height: 22px; border: 0; color: #bfd1cf; background: transparent; cursor: pointer; }
.cdw-note { margin: 0; color: #879ca1; font-size: 10px; line-height: 1.6; }
.cdw-stage { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.cdw-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 13px; border-bottom: 1px solid rgba(164,193,193,.12); background: #253136; }
.cdw-toolbar > div { display: flex; align-items: center; gap: 8px; min-width: 0; }
.cdw-toolbar strong { font-size: 12px; }
.cdw-toolbar small { color: #8fa3a8; font-size: 10px; }
.cdw-live-dot { width: 8px; height: 8px; border-radius: 99px; background: #58b49b; }
.cdw-primary { display: inline-flex; align-items: center; gap: 6px; padding: 7px 11px; border: 1px solid rgba(90,185,161,.45); border-radius: 5px; color: #dff3ed; background: #2e6359; cursor: pointer; }
.cdw-paper-wrap { position: relative; min-height: 0; flex: 1; overflow: auto; padding: 24px; background: radial-gradient(circle at 50% 30%, #333e43, #1a2226 72%); }
.cdw-paper { width: min(1100px, 100%); margin: 0 auto; border-radius: 3px; background: #f7f6f0; box-shadow: 0 16px 50px rgba(0,0,0,.38); }
.cdw-paper :deep(svg) { width: 100%; height: auto; display: block; }
.cdw-paper :deep(.sheet) { fill: #f7f6f0; stroke: #2d3b40; stroke-width: .6; }
.cdw-paper :deep(.geometry line) { stroke: #1f2c31; stroke-width: .35; }
.cdw-paper :deep(.dimension) { stroke: #3f6d9c; stroke-width: .3; }
.cdw-paper :deep(.dimension-tick) { stroke: #3f6d9c; stroke-width: .3; }
.cdw-paper :deep(.dimension-label) { fill: #295986; font-size: 3.5px; font-family: ui-monospace, monospace; }
.cdw-paper :deep(.view-label) { fill: #5f7075; font-size: 3.4px; }
.cdw-paper :deep(.title-block text) { fill: #334348; font-size: 3.2px; }
.cdw-paper :deep(.title-block text:last-child) { fill: #728287; font-size: 2.6px; }
.cdw-error { position: absolute; left: 20px; top: 20px; z-index: 2; padding: 8px 10px; border: 1px solid rgba(236,112,88,.55); border-radius: 5px; color: #f3b3a0; background: rgba(75,29,23,.92); font-size: 11px; }
@media (max-width: 900px) {
  .cdw { grid-template-columns: 1fr; grid-template-rows: auto minmax(340px, 1fr); }
  .cdw-side { max-height: 40vh; border-right: 0; border-bottom: 1px solid rgba(164,193,193,.13); }
  .cdw-paper-wrap { padding: 12px; }
}
</style>

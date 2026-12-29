<template>
  <div class="csw">
    <aside class="csw-side">
      <header class="csw-side-head">
        <div>
          <span>草图约束</span>
          <strong>{{ entry.name }}</strong>
        </div>
        <input v-model="sketchName" aria-label="草图名称" maxlength="40" @change="rename" />
      </header>
      <section class="csw-panel">
        <div class="csw-section-title">
          <span>草图模板</span>
          <small>{{ draft.plane }} · mm</small>
        </div>
        <div class="csw-field-row">
          <label>
            <span>矩形宽</span>
            <input v-model.number="rectangleWidth" type="number" min="1" step="1" />
          </label>
          <label>
            <span>矩形高</span>
            <input v-model.number="rectangleHeight" type="number" min="1" step="1" />
          </label>
        </div>
        <button type="button" class="csw-wide-button" @click="resetRectangle">重建矩形草图</button>
      </section>
      <section class="csw-panel">
        <div class="csw-section-title">
          <span>添加几何约束</span>
          <small>先选实体或点</small>
        </div>
        <label class="csw-field">
          <span>实体</span>
          <select v-model="selectedEntityId">
            <option value="">未选择</option>
            <option v-for="entity in draft.entities" :key="entity.id" :value="entity.id">
              {{ entity.kind === 'circle' ? `圆 ${entity.id}` : `直线 ${entity.id}` }}
            </option>
          </select>
        </label>
        <div class="csw-button-grid">
          <button type="button" :disabled="!selectedLine" @click="addLineConstraint('horizontal')">水平</button>
          <button type="button" :disabled="!selectedLine" @click="addLineConstraint('vertical')">垂直</button>
        </div>
        <div class="csw-inline">
          <input v-model.number="distanceValue" type="number" min="0.1" step="1" aria-label="距离值" />
          <span>mm</span>
          <button type="button" :disabled="!selectedLine" @click="addLineDistance">线长</button>
        </div>
        <label class="csw-field">
          <span>点</span>
          <select v-model="selectedPointId">
            <option value="">未选择</option>
            <option v-for="point in draft.points" :key="point.id" :value="point.id">
              {{ point.id }} · ({{ point.xMm.toFixed(1) }}, {{ point.yMm.toFixed(1) }})
            </option>
          </select>
        </label>
        <button type="button" class="csw-wide-button" :disabled="!selectedPoint" @click="fixSelectedPoint">
          固定当前点坐标
        </button>
      </section>
      <section class="csw-panel csw-panel--grow">
        <div class="csw-section-title">
          <span>约束列表</span>
          <small>{{ draft.constraints.length }} 条</small>
        </div>
        <div v-if="!draft.constraints.length" class="csw-empty">还没有约束</div>
        <div v-else class="csw-constraint-list">
          <div
            v-for="constraint in draft.constraints"
            :key="constraint.id"
            class="csw-constraint-row"
            :class="{ 'is-conflict': result.conflicts.includes(constraint.id) }"
          >
            <span>{{ constraintLabel(constraint) }}</span>
            <button type="button" title="删除约束" aria-label="删除约束" @click="removeConstraint(constraint.id)">×</button>
          </div>
        </div>
      </section>
    </aside>

    <main class="csw-stage">
      <div class="csw-stage-toolbar">
        <div>
          <span class="csw-status-dot" :class="`is-${result.status}`" />
          <strong>{{ cadSketchStatusLabel(result.status) }}</strong>
          <small>自由度 {{ result.degreesOfFreedom }} · 残差 {{ result.residual.toExponential(1) }} · {{ result.iterations }} 次迭代</small>
        </div>
        <button type="button" class="csw-primary" @click="solveAndApply">
          <RefreshCw :size="14" />
          求解并写回草图
        </button>
      </div>
      <div class="csw-canvas-wrap">
        <svg
          class="csw-canvas"
          :viewBox="viewBox"
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label="带约束状态的二维草图"
        >
          <g class="csw-grid">
            <line v-for="x in gridLines" :key="`x-${x}`" :x1="x" :x2="x" :y1="-120" :y2="120" />
            <line v-for="y in gridLines" :key="`y-${y}`" x1="-160" x2="160" :y1="-y" :y2="-y" />
            <line class="csw-axis" x1="-160" x2="160" y1="0" y2="0" />
            <line class="csw-axis" x1="0" x2="0" y1="-120" y2="120" />
          </g>
          <g>
            <template v-for="entity in draft.entities" :key="entity.id">
              <circle
                v-if="entity.kind === 'circle'"
                class="csw-entity"
                :class="{ 'is-selected': selectedEntityId === entity.id }"
                :cx="pointOf(entity.centerPointId)?.xMm || 0"
                :cy="-(pointOf(entity.centerPointId)?.yMm || 0)"
                :r="entity.radiusMm"
                @click="selectedEntityId = entity.id"
              />
              <line
                v-else
                class="csw-entity"
                :class="{ 'is-selected': selectedEntityId === entity.id }"
                :x1="pointOf(entity.startPointId)?.xMm || 0"
                :y1="-(pointOf(entity.startPointId)?.yMm || 0)"
                :x2="pointOf(entity.endPointId)?.xMm || 0"
                :y2="-(pointOf(entity.endPointId)?.yMm || 0)"
                @click="selectedEntityId = entity.id"
              />
            </template>
          </g>
          <g>
            <g
              v-for="point in draft.points"
              :key="point.id"
              class="csw-point"
              :class="{ 'is-selected': selectedPointId === point.id }"
              :transform="`translate(${point.xMm} ${-point.yMm})`"
              @click="selectedPointId = point.id"
            >
              <circle r="2.6" />
              <text x="4" y="-4">{{ point.id }}</text>
            </g>
          </g>
        </svg>
        <div v-if="result.conflicts.length" class="csw-conflict-banner" role="alert">
          <AlertTriangle :size="15" />
          <span>约束冲突：{{ result.conflicts.join('、') }}。冲突时不会写回移动后的草图。</span>
        </div>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { AlertTriangle, RefreshCw } from 'lucide-vue-next';
import type { CadProjectSketch } from './cadProject';
import {
  cadSketchStatusLabel,
  createRectangleCadSketch,
  solveCadSketch,
  type CadSketchConstraint,
  type CadSketchDocument,
  type CadSketchEntity,
} from './cadSketch';

const props = defineProps<{
  entry: CadProjectSketch;
}>();

const emit = defineEmits<{
  'update:entry': [entry: CadProjectSketch];
}>();

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const draft = ref<CadSketchDocument>(clone(props.entry.sketch));
const sketchName = ref(props.entry.name);
const rectangleWidth = ref(60);
const rectangleHeight = ref(40);
const selectedEntityId = ref('');
const selectedPointId = ref('');
const distanceValue = ref(20);
const lastResult = ref(solveCadSketch(draft.value));
const gridLines = Array.from({ length: 25 }, (_, index) => -120 + index * 10);

const result = computed(() => lastResult.value);
const selectedEntity = computed<CadSketchEntity | null>(() => (
  draft.value.entities.find((entity) => entity.id === selectedEntityId.value) || null
));
const selectedLine = computed(() => (
  selectedEntity.value?.kind === 'line' ? selectedEntity.value : null
));
const selectedPoint = computed(() => (
  draft.value.points.find((point) => point.id === selectedPointId.value) || null
));
const viewBox = computed(() => {
  const xs = draft.value.points.map((point) => point.xMm);
  const ys = draft.value.points.map((point) => point.yMm);
  for (const entity of draft.value.entities) {
    if (entity.kind !== 'circle') continue;
    const center = pointOf(entity.centerPointId);
    if (!center) continue;
    xs.push(center.xMm - entity.radiusMm, center.xMm + entity.radiusMm);
    ys.push(center.yMm - entity.radiusMm, center.yMm + entity.radiusMm);
  }
  if (!xs.length) return '-120 -100 240 200';
  const minX = Math.min(...xs, 0) - 20;
  const maxX = Math.max(...xs, 0) + 20;
  const minY = Math.min(...ys, 0) - 20;
  const maxY = Math.max(...ys, 0) + 20;
  const width = Math.max(80, maxX - minX);
  const height = Math.max(80, maxY - minY);
  const aspect = width / height;
  const viewWidth = aspect > 1.6 ? width : height * 1.6;
  const viewHeight = viewWidth / 1.6;
  return `${(minX + maxX) / 2 - viewWidth / 2} ${-(minY + maxY) / 2 - viewHeight / 2} ${viewWidth} ${viewHeight}`;
});

function pointOf(id: string) {
  return draft.value.points.find((point) => point.id === id) || null;
}

function constraintLabel(constraint: CadSketchConstraint): string {
  if (constraint.kind === 'horizontal') return `水平 · ${constraint.entityId}`;
  if (constraint.kind === 'vertical') return `垂直 · ${constraint.entityId}`;
  if (constraint.kind === 'distance') return `距离 ${constraint.valueMm} · ${constraint.pointA}→${constraint.pointB}`;
  if (constraint.kind === 'coincident') return `重合 · ${constraint.pointA}=${constraint.pointB}`;
  if (constraint.kind === 'radius') return `半径 ${constraint.valueMm} · ${constraint.entityId}`;
  if (constraint.kind === 'diameter') return `直径 ${constraint.valueMm} · ${constraint.entityId}`;
  if (constraint.kind === 'parallel') return `平行 · ${constraint.entityA}∥${constraint.entityB}`;
  if (constraint.kind === 'perpendicular') return `垂直 · ${constraint.entityA}⊥${constraint.entityB}`;
  if (constraint.kind === 'concentric') return `同心 · ${constraint.entityA}◎${constraint.entityB}`;
  return `固定 ${constraint.pointId} · (${constraint.xMm}, ${constraint.yMm})`;
}

function applyDraft(next: CadSketchDocument): void {
  draft.value = next;
  lastResult.value = solveCadSketch(next);
}

function resetRectangle(): void {
  applyDraft(createRectangleCadSketch({
    widthMm: Math.max(1, rectangleWidth.value || 60),
    heightMm: Math.max(1, rectangleHeight.value || 40),
    plane: draft.value.plane,
  }));
  selectedEntityId.value = '';
  selectedPointId.value = '';
  emit('update:entry', { ...props.entry, sketch: clone(draft.value) });
}

function addConstraint(constraint: CadSketchConstraint): void {
  applyDraft({
    ...draft.value,
    constraints: [...draft.value.constraints, constraint],
  });
}

function uniqueConstraintId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
}

function addLineConstraint(kind: 'horizontal' | 'vertical'): void {
  const line = selectedLine.value;
  if (!line) return;
  addConstraint({
    id: uniqueConstraintId(kind),
    kind,
    entityId: line.id,
  });
}

function addLineDistance(): void {
  const line = selectedLine.value;
  if (!line) return;
  addConstraint({
    id: uniqueConstraintId('distance'),
    kind: 'distance',
    pointA: line.startPointId,
    pointB: line.endPointId,
    valueMm: Math.max(0.1, distanceValue.value || 1),
  });
}

function fixSelectedPoint(): void {
  const point = selectedPoint.value;
  if (!point) return;
  addConstraint({
    id: uniqueConstraintId('fixed'),
    kind: 'fixed',
    pointId: point.id,
    xMm: point.xMm,
    yMm: point.yMm,
  });
}

function removeConstraint(id: string): void {
  applyDraft({
    ...draft.value,
    constraints: draft.value.constraints.filter((constraint) => constraint.id !== id),
  });
}

function rename(): void {
  const name = sketchName.value.trim().slice(0, 40) || props.entry.name;
  sketchName.value = name;
  emit('update:entry', { ...props.entry, name, sketch: clone(draft.value) });
}

function solveAndApply(): void {
  const solved = solveCadSketch(draft.value);
  lastResult.value = solved;
  if (!solved.converged) return;
  draft.value = clone(solved.document);
  emit('update:entry', { ...props.entry, sketch: clone(draft.value) });
}

watch(
  () => props.entry,
  (entry) => {
    draft.value = clone(entry.sketch);
    sketchName.value = entry.name;
    lastResult.value = solveCadSketch(draft.value);
  },
  { deep: true },
);
</script>

<style scoped>
.csw { height: 100%; min-height: 0; display: grid; grid-template-columns: 310px minmax(0, 1fr); color: var(--color-text); background: #1c2529; }
.csw-side { min-height: 0; overflow: auto; border-right: 1px solid rgba(164,193,193,.14); background: #232e33; }
.csw-side-head { padding: 14px; border-bottom: 1px solid rgba(164,193,193,.12); }
.csw-side-head span, .csw-side-head strong { display: block; }
.csw-side-head span { color: #7fc0b1; font-size: 10px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
.csw-side-head strong { margin: 3px 0 9px; font-size: 15px; }
.csw-side-head input { width: 100%; padding: 7px 9px; border: 1px solid rgba(164,193,193,.2); border-radius: 5px; color: #e5efed; background: #1c2529; outline: none; }
.csw-panel { padding: 12px 14px; border-bottom: 1px solid rgba(164,193,193,.1); }
.csw-panel--grow { min-height: 180px; }
.csw-section-title { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.csw-section-title span { font-size: 12px; font-weight: 700; }
.csw-section-title small { color: #7c9097; font-size: 10px; }
.csw-field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 9px; }
.csw-field, .csw-field-row label { display: grid; gap: 5px; }
.csw-field span, .csw-field-row span { color: #90a5aa; font-size: 10px; }
.csw-field { margin-bottom: 9px; }
.csw input, .csw select { width: 100%; min-height: 30px; padding: 5px 7px; border: 1px solid rgba(164,193,193,.2); border-radius: 5px; color: #e5efed; background: #1a2327; }
.csw-wide-button, .csw-button-grid button, .csw-inline button, .csw-primary { border: 1px solid rgba(164,193,193,.22); border-radius: 5px; color: #dce9e6; background: #2a383d; cursor: pointer; }
.csw-wide-button { width: 100%; min-height: 31px; }
.csw-button-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin-bottom: 8px; }
.csw-button-grid button { min-height: 30px; }
.csw-inline { display: grid; grid-template-columns: 1fr 28px auto; align-items: center; gap: 6px; }
.csw-inline button { min-height: 30px; padding: 0 10px; }
.csw-constraint-list { display: grid; gap: 5px; }
.csw-constraint-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 7px; border: 1px solid rgba(164,193,193,.12); border-radius: 5px; color: #b8cacd; background: rgba(17,24,27,.45); font-size: 10px; }
.csw-constraint-row.is-conflict { border-color: rgba(240,123,92,.65); color: #f5b29e; background: rgba(121,40,31,.25); }
.csw-constraint-row button { width: 22px; height: 22px; border: 0; border-radius: 4px; color: #b8cacd; background: transparent; cursor: pointer; }
.csw-empty { color: #74868c; font-size: 11px; }
.csw-stage { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.csw-stage-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 10px 14px; border-bottom: 1px solid rgba(164,193,193,.12); background: #253136; }
.csw-stage-toolbar > div { display: flex; align-items: center; gap: 8px; min-width: 0; }
.csw-stage-toolbar strong { font-size: 12px; }
.csw-stage-toolbar small { color: #8fa3a8; font-size: 10px; }
.csw-status-dot { width: 8px; height: 8px; border-radius: 99px; background: #86989c; }
.csw-status-dot.is-fully-constrained { background: #55c49f; }
.csw-status-dot.is-under-constrained { background: #e1b55d; }
.csw-status-dot.is-over-constrained { background: #d58a58; }
.csw-status-dot.is-conflict { background: #ee765e; }
.csw-primary { display: inline-flex; align-items: center; gap: 6px; padding: 7px 11px; border-color: rgba(90,185,161,.45); color: #dff3ed; background: #2e6359; white-space: nowrap; }
.csw-canvas-wrap { position: relative; min-height: 0; flex: 1; background: radial-gradient(circle at 50% 42%, #35474c, #1a2226 68%); }
.csw-canvas { width: 100%; height: 100%; display: block; }
.csw-grid line { stroke: rgba(165,194,194,.1); stroke-width: .3; }
.csw-grid line.csw-axis { stroke: rgba(105,187,167,.35); stroke-width: .6; }
.csw-entity { fill: none; stroke: #75c3ae; stroke-width: 1.3; cursor: pointer; }
.csw-entity.is-selected { stroke: #ffbe61; stroke-width: 2.2; }
.csw-point { cursor: pointer; }
.csw-point circle { fill: #dcece8; stroke: #1a2226; stroke-width: .5; }
.csw-point text { fill: #a9c4c5; font-size: 4px; }
.csw-point.is-selected circle { fill: #ffbe61; }
.csw-conflict-banner { position: absolute; left: 14px; right: 14px; bottom: 14px; display: flex; align-items: center; gap: 8px; padding: 9px 11px; border: 1px solid rgba(238,118,94,.55); border-radius: 6px; color: #f5b29e; background: rgba(70,27,23,.88); font-size: 11px; }
@media (max-width: 860px) {
  .csw { grid-template-columns: 1fr; grid-template-rows: auto minmax(300px, 1fr); }
  .csw-side { max-height: 42vh; border-right: 0; border-bottom: 1px solid rgba(164,193,193,.14); }
}
</style>

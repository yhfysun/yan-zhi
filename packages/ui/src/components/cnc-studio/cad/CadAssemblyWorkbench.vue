<template>
  <div class="caw">
    <aside class="caw-side caw-side--left">
      <header class="caw-head">
        <div>
          <span>装配结构</span>
          <strong>{{ assembly.name }}</strong>
        </div>
        <button type="button" title="添加零件实例" aria-label="添加零件实例" @click="addComponent">+</button>
      </header>
      <div class="caw-scroll">
        <section class="caw-section">
          <div class="caw-section-title">
            <span>零件实例</span>
            <small>{{ assembly.components.length }} 个 · {{ partCount }} 种零件</small>
          </div>
          <div v-if="!assembly.components.length" class="caw-empty">还没有实例</div>
          <div v-else class="caw-list">
            <button
              v-for="component in assembly.components"
              :key="component.id"
              type="button"
              class="caw-row"
              :class="{ 'is-selected': selectedComponentId === component.id }"
              @click="selectedComponentId = component.id"
            >
              <span>
                <strong>{{ component.name }}</strong>
                <small>{{ partName(component.partId) }} · {{ component.fixed ? '固定' : '浮动' }}</small>
              </span>
              <i :class="{ fixed: component.fixed }" />
            </button>
          </div>
        </section>

        <section v-if="selectedComponent" class="caw-section">
          <div class="caw-section-title">
            <span>当前实例</span>
            <button type="button" class="caw-text-button" @click="removeComponent">移除</button>
          </div>
          <label class="caw-field">
            <span>实例名称</span>
            <input :value="selectedComponent.name" maxlength="60" @change="renameComponent" />
          </label>
          <label class="caw-field">
            <span>引用零件</span>
            <select :value="selectedComponent.partId" @change="changeComponentPart">
              <option v-for="part in parts" :key="part.id" :value="part.id">{{ part.name }}</option>
            </select>
          </label>
          <label class="caw-check">
            <span>固定实例</span>
            <input :checked="selectedComponent.fixed" type="checkbox" @change="toggleFixed" />
          </label>
          <div class="caw-section-title caw-subtitle"><span>平移</span><small>mm</small></div>
          <div class="caw-vector">
            <label v-for="axis in [0, 1, 2]" :key="`t${axis}`">
              <span>{{ ['X', 'Y', 'Z'][axis] }}</span>
              <input :value="selectedComponent.transform.translateMm[axis]" type="number" step="1" @change="setTransformValue('translateMm', axis, $event)" />
            </label>
          </div>
          <div class="caw-section-title caw-subtitle"><span>旋转</span><small>°</small></div>
          <div class="caw-vector">
            <label v-for="axis in [0, 1, 2]" :key="`r${axis}`">
              <span>{{ ['X', 'Y', 'Z'][axis] }}</span>
              <input :value="selectedComponent.transform.rotateDeg[axis]" type="number" step="5" @change="setTransformValue('rotateDeg', axis, $event)" />
            </label>
          </div>
        </section>

        <section class="caw-section">
          <div class="caw-section-title">
            <span>物料清单</span>
            <small>派生</small>
          </div>
          <div class="caw-bom">
            <div v-for="row in bom" :key="row.partId">
              <span>{{ row.name }}</span>
              <strong>× {{ row.count }}</strong>
            </div>
          </div>
        </section>
      </div>
    </aside>

    <main class="caw-stage">
      <div class="caw-stage-toolbar">
        <div>
          <span class="caw-status-dot" :class="`is-${solver.status}`" />
          <strong>{{ cadAssemblyStatusLabel(solver.status) }}</strong>
          <small>自由度 {{ solver.degreesOfFreedom }} · 残差 {{ solver.residual.toExponential(1) }}</small>
        </div>
        <button type="button" class="caw-primary" @click="solve">
          <RefreshCw :size="14" />
          求解配合
        </button>
      </div>
      <CadAssemblyStage :items="stageItems" :busy="building" :error="buildError" />
    </main>

    <aside class="caw-side caw-side--right">
      <header class="caw-head">
        <div>
          <span>配合</span>
          <strong>{{ assembly.mates.length }} 条</strong>
        </div>
        <button type="button" title="添加配合" aria-label="添加配合" :disabled="assembly.components.length < 2" @click="addMate">+</button>
      </header>
      <div class="caw-scroll">
        <section class="caw-section">
          <div class="caw-section-title">
            <span>装配配合</span>
            <small>OCCT 实例约束</small>
          </div>
          <div v-if="!assembly.mates.length" class="caw-empty">添加至少两条实例后创建配合</div>
          <div v-else class="caw-mate-list">
            <div v-for="mate in assembly.mates" :key="mate.id" class="caw-mate-card">
              <div class="caw-mate-head">
                <select :value="mate.kind" @change="setMateKind(mate.id, $event)">
                  <option value="coincident">重合</option>
                  <option value="concentric">同心</option>
                  <option value="distance">距离</option>
                  <option value="angle">角度</option>
                  <option value="parallel">平行</option>
                  <option value="perpendicular">垂直</option>
                </select>
                <button type="button" aria-label="删除配合" @click="removeMate(mate.id)">×</button>
              </div>
              <div class="caw-mate-components">
                <select :value="mate.componentA" @change="setMateComponent(mate.id, 'componentA', $event)">
                  <option v-for="component in assembly.components" :key="component.id" :value="component.id">
                    {{ component.name }}
                  </option>
                </select>
                <span>↔</span>
                <select :value="mate.componentB" @change="setMateComponent(mate.id, 'componentB', $event)">
                  <option v-for="component in assembly.components" :key="component.id" :value="component.id">
                    {{ component.name }}
                  </option>
                </select>
              </div>
              <label v-if="mate.kind === 'distance'" class="caw-field">
                <span>中心距</span>
                <div class="caw-unit">
                  <input :value="mate.valueMm" type="number" min="0" step="1" @change="setMateNumber(mate.id, 'valueMm', $event)" />
                  <i>mm</i>
                </div>
              </label>
              <label v-if="mate.kind === 'angle'" class="caw-field">
                <span>夹角</span>
                <div class="caw-unit">
                  <input :value="mate.valueDeg" type="number" min="0" max="180" step="5" @change="setMateNumber(mate.id, 'valueDeg', $event)" />
                  <i>°</i>
                </div>
              </label>
            </div>
          </div>
        </section>

        <section v-if="solver.conflicts.length" class="caw-section caw-conflict">
          <div class="caw-section-title"><span>配合冲突</span><AlertTriangle :size="13" /></div>
          <p>{{ solver.conflicts.join('、') }}</p>
        </section>

        <section class="caw-section">
          <div class="caw-section-title">
            <span>求解边界</span>
            <small>刚性配合</small>
          </div>
          <p class="caw-note">
            当前求解平移与欧拉旋转自由度。冲突时不覆盖实例位置，需先修正或删除冲突配合。
          </p>
        </section>
      </div>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { AlertTriangle, RefreshCw } from 'lucide-vue-next';
import CadAssemblyStage from './CadAssemblyStage.vue';
import {
  cadAssemblyStatusLabel,
  solveCadAssembly,
  type CadAssemblyDocument,
  type CadAssemblyMate,
  type CadAssemblySolveResult,
} from './cadAssembly';
import type { CadDocument } from './cadDocument';
import type { CadProjectPart } from './cadProject';
import type { CadMeshPayload } from './cadEvaluator';
import { CadWorkerClient } from './cadWorkerClient';

interface CadAssemblyStageItem {
  componentId: string;
  name: string;
  color: string;
  payload: CadMeshPayload;
  transform: CadAssemblyDocument['components'][number]['transform'];
}

const props = defineProps<{
  assembly: CadAssemblyDocument;
  parts: CadProjectPart[];
  documents: Record<string, CadDocument>;
}>();

const emit = defineEmits<{
  'update:assembly': [assembly: CadAssemblyDocument];
}>();

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const selectedComponentId = ref(props.assembly.components[0]?.id || '');
const building = ref(false);
const buildError = ref('');
const payloads = ref<Record<string, CadMeshPayload | null>>({});
const solver = ref<CadAssemblySolveResult>(solveCadAssembly(props.assembly));
let client: CadWorkerClient | null = null;
let buildSequence = 0;

const selectedComponent = computed(() => (
  props.assembly.components.find((component) => component.id === selectedComponentId.value) || null
));
const partCount = computed(() => new Set(props.assembly.components.map((component) => component.partId)).size);
const bom = computed(() => {
  const counts = new Map<string, number>();
  for (const component of props.assembly.components) {
    counts.set(component.partId, (counts.get(component.partId) || 0) + 1);
  }
  return [...counts.entries()].map(([partId, count]) => ({
    partId,
    name: partName(partId),
    count,
  }));
});
const stageItems = computed<CadAssemblyStageItem[]>(() => (
  props.assembly.components.flatMap((component) => {
    const payload = payloads.value[component.partId];
    if (!payload) return [];
    return [{
      componentId: component.id,
      name: component.name,
      color: '#4a9a89',
      payload,
      transform: component.transform,
    }];
  })
));

function partName(partId: string): string {
  return props.parts.find((part) => part.id === partId)?.name || '缺失零件';
}

function update(next: CadAssemblyDocument): void {
  emit('update:assembly', next);
}

function addComponent(): void {
  const part = props.parts[0];
  if (!part) return;
  const index = props.assembly.components.length;
  const component = {
    id: `component_${Date.now().toString(36)}_${index}`,
    name: `${part.name} ${index + 1}`,
    partId: part.id,
    fixed: false,
    transform: {
      translateMm: [index * 30, 0, 0] as [number, number, number],
      rotateDeg: [0, 0, 0] as [number, number, number],
    },
  };
  selectedComponentId.value = component.id;
  update({
    ...clone(props.assembly),
    components: [...props.assembly.components, component],
  });
}

function removeComponent(): void {
  const id = selectedComponentId.value;
  if (!id) return;
  const components = props.assembly.components.filter((component) => component.id !== id);
  selectedComponentId.value = components[0]?.id || '';
  update({
    ...clone(props.assembly),
    components,
    mates: props.assembly.mates.filter((mate) => mate.componentA !== id && mate.componentB !== id),
  });
}

function patchComponent(patch: Record<string, unknown>): void {
  const id = selectedComponentId.value;
  if (!id) return;
  update({
    ...clone(props.assembly),
    components: props.assembly.components.map((component) => (
      component.id === id ? { ...component, ...patch } : component
    )),
  });
}

function renameComponent(event: Event): void {
  const name = (event.target as HTMLInputElement).value.trim();
  if (name) patchComponent({ name: name.slice(0, 60) });
}

function changeComponentPart(event: Event): void {
  patchComponent({ partId: (event.target as HTMLSelectElement).value });
}

function toggleFixed(event: Event): void {
  patchComponent({ fixed: (event.target as HTMLInputElement).checked });
}

function setTransformValue(
  field: 'translateMm' | 'rotateDeg',
  axis: number,
  event: Event,
): void {
  const component = selectedComponent.value;
  if (!component) return;
  const vector = [...component.transform[field]] as [number, number, number];
  const value = Number((event.target as HTMLInputElement).value);
  if (axis !== 0 && axis !== 1 && axis !== 2) return;
  vector[axis] = Number.isFinite(value) ? value : 0;
  patchComponent({ transform: { ...component.transform, [field]: vector } });
}

function addMate(): void {
  const a = props.assembly.components[0];
  const b = props.assembly.components[1];
  if (!a || !b) return;
  const mate: CadAssemblyMate = {
    id: `mate_${Date.now().toString(36)}`,
    kind: 'coincident',
    componentA: a.id,
    componentB: b.id,
  };
  update({ ...clone(props.assembly), mates: [...props.assembly.mates, mate] });
}

function replaceMate(id: string, factory: (mate: CadAssemblyMate) => CadAssemblyMate): void {
  update({
    ...clone(props.assembly),
    mates: props.assembly.mates.map((mate) => (mate.id === id ? factory(mate) : mate)),
  });
}

function setMateKind(id: string, event: Event): void {
  const kind = (event.target as HTMLSelectElement).value;
  replaceMate(id, (mate) => {
    const base = {
      id: mate.id,
      componentA: mate.componentA,
      componentB: mate.componentB,
    };
    if (kind === 'distance') return { ...base, kind: 'distance', valueMm: 0 };
    if (kind === 'angle') return { ...base, kind: 'angle', axisA: 'Z', axisB: 'Z', valueDeg: 90 };
    if (kind === 'parallel' || kind === 'perpendicular') {
      return { ...base, kind, axisA: 'Z', axisB: 'Z' };
    }
    if (kind === 'concentric') return { ...base, kind: 'concentric' };
    return { ...base, kind: 'coincident' };
  });
}

function setMateComponent(id: string, key: 'componentA' | 'componentB', event: Event): void {
  const componentId = (event.target as HTMLSelectElement).value;
  replaceMate(id, (mate) => ({ ...mate, [key]: componentId } as CadAssemblyMate));
}

function setMateNumber(id: string, key: 'valueMm' | 'valueDeg', event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  replaceMate(id, (mate) => ({ ...mate, [key]: Number.isFinite(value) ? value : 0 } as CadAssemblyMate));
}

function removeMate(id: string): void {
  update({
    ...clone(props.assembly),
    mates: props.assembly.mates.filter((mate) => mate.id !== id),
  });
}

function solve(): void {
  const solved = solveCadAssembly(props.assembly);
  solver.value = solved;
  if (solved.converged) {
    update(clone(solved.assembly));
  }
}

async function buildPayloads(): Promise<void> {
  const sequence = ++buildSequence;
  const ids = [...new Set(props.assembly.components.map((component) => component.partId))];
  if (!ids.length) {
    payloads.value = {};
    building.value = false;
    return;
  }
  building.value = true;
  buildError.value = '';
  if (!client) client = new CadWorkerClient();
  const next: Record<string, CadMeshPayload | null> = { ...payloads.value };
  try {
    for (const partId of ids) {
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
    props.assembly.components.map((component) => `${component.id}:${component.partId}`).join('|'),
    props.documents,
  ],
  () => {
    solver.value = solveCadAssembly(props.assembly);
    void buildPayloads();
  },
  { deep: true },
);

watch(
  () => props.assembly.mates,
  () => {
    solver.value = solveCadAssembly(props.assembly);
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
.caw { height: 100%; min-height: 0; display: grid; grid-template-columns: 288px minmax(0, 1fr) 310px; color: var(--color-text); background: #1b2428; }
.caw-side { min-height: 0; display: flex; flex-direction: column; background: #232e33; }
.caw-side--left { border-right: 1px solid rgba(164,193,193,.13); }
.caw-side--right { border-left: 1px solid rgba(164,193,193,.13); }
.caw-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 13px; border-bottom: 1px solid rgba(164,193,193,.12); }
.caw-head span, .caw-head strong { display: block; }
.caw-head span { color: #7fc0b1; font-size: 9px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
.caw-head strong { margin-top: 3px; font-size: 14px; }
.caw-head > button { width: 29px; height: 29px; border: 1px solid rgba(164,193,193,.22); border-radius: 5px; color: #dce8e6; background: #2b3a3f; cursor: pointer; }
.caw-head > button:disabled { opacity: .4; cursor: default; }
.caw-scroll { min-height: 0; overflow: auto; padding: 10px 12px 20px; }
.caw-section { padding: 10px 0 12px; border-bottom: 1px solid rgba(164,193,193,.09); }
.caw-section:last-child { border-bottom: 0; }
.caw-section-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.caw-section-title span { font-size: 11px; font-weight: 700; }
.caw-section-title small { color: #7e9298; font-size: 9px; }
.caw-subtitle { margin-top: 10px; }
.caw-text-button { border: 0; color: #e79b84; background: transparent; font-size: 10px; cursor: pointer; }
.caw-empty { padding: 12px 4px; color: #74888e; font-size: 11px; }
.caw-list, .caw-mate-list { display: grid; gap: 6px; }
.caw-row { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 9px; border: 1px solid rgba(164,193,193,.12); border-radius: 6px; color: #d7e4e2; background: rgba(19,27,30,.45); text-align: left; cursor: pointer; }
.caw-row.is-selected { border-color: rgba(89,183,158,.62); background: rgba(45,95,85,.35); }
.caw-row strong, .caw-row small { display: block; }
.caw-row strong { font-size: 11px; }
.caw-row small { margin-top: 2px; color: #8da1a6; font-size: 9px; }
.caw-row i { width: 8px; height: 8px; border-radius: 99px; background: #73868c; }
.caw-row i.fixed { background: #e2b35f; }
.caw-field { display: grid; gap: 5px; margin-bottom: 8px; }
.caw-field > span, .caw-check span, .caw-vector span { color: #92a7ab; font-size: 10px; }
.caw-field input, .caw-field select, .caw-mate-card select { width: 100%; min-height: 30px; padding: 5px 7px; border: 1px solid rgba(164,193,193,.2); border-radius: 5px; color: #e1ecea; background: #1a2327; }
.caw-check { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.caw-vector { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.caw-vector label { display: grid; gap: 4px; }
.caw-unit { display: grid; grid-template-columns: 1fr 24px; align-items: center; gap: 5px; }
.caw-unit i { color: #81959a; font-size: 10px; }
.caw-bom { display: grid; gap: 6px; }
.caw-bom div { display: flex; justify-content: space-between; gap: 8px; color: #a9bdc0; font-size: 10px; }
.caw-bom strong { color: #dfecea; }
.caw-stage { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.caw-stage-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 13px; border-bottom: 1px solid rgba(164,193,193,.12); background: #253136; }
.caw-stage-toolbar > div { display: flex; align-items: center; gap: 8px; min-width: 0; }
.caw-stage-toolbar strong { font-size: 12px; }
.caw-stage-toolbar small { color: #8fa3a8; font-size: 10px; }
.caw-status-dot { width: 8px; height: 8px; border-radius: 99px; background: #86989c; }
.caw-status-dot.is-fully-constrained { background: #55c49f; }
.caw-status-dot.is-under-constrained { background: #e1b55d; }
.caw-status-dot.is-conflict { background: #ee765e; }
.caw-primary { display: inline-flex; align-items: center; gap: 6px; padding: 7px 11px; border: 1px solid rgba(90,185,161,.45); border-radius: 5px; color: #dff3ed; background: #2e6359; cursor: pointer; white-space: nowrap; }
.caw-mate-card { display: grid; gap: 7px; padding: 8px; border: 1px solid rgba(164,193,193,.13); border-radius: 6px; background: rgba(17,25,28,.42); }
.caw-mate-head { display: grid; grid-template-columns: 1fr 24px; gap: 6px; }
.caw-mate-head button { border: 0; border-radius: 4px; color: #c2d3d2; background: transparent; cursor: pointer; }
.caw-mate-components { display: grid; grid-template-columns: 1fr 18px 1fr; align-items: center; gap: 5px; }
.caw-mate-components span { color: #7f9599; text-align: center; font-size: 10px; }
.caw-conflict { color: #f3b3a0; }
.caw-conflict p { margin: 0; font-size: 10px; }
.caw-note { margin: 0; color: #879ca1; font-size: 10px; line-height: 1.6; }
@media (max-width: 1000px) {
  .caw { grid-template-columns: 250px minmax(0, 1fr); }
  .caw-side--right { grid-column: 1 / -1; max-height: 260px; border-left: 0; border-top: 1px solid rgba(164,193,193,.13); }
}
</style>

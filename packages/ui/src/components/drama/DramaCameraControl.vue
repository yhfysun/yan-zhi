<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Camera, RotateCcw } from 'lucide-vue-next';
import {
  DRAMA_CAMERA_UI_OPTIONS,
  dramaCameraSnapshotFromSpec,
  mergeDramaCameraSpecWithSnapshot,
  normalizeDramaCameraSpec,
  type DramaCameraAngle,
  type DramaCameraMovementType,
  type DramaCameraShotSize,
  type DramaCameraSpec,
} from '@yan-zhi/shared';

const props = defineProps<{ modelValue: DramaCameraSpec }>();
const emit = defineEmits<{ (event: 'update:modelValue', value: DramaCameraSpec): void }>();

const local = ref<DramaCameraSpec>(normalizeDramaCameraSpec(props.modelValue));
watch(() => props.modelValue, (value) => {
  local.value = normalizeDramaCameraSpec(value);
}, { deep: true });

const fovText = computed(() => Math.round(local.value.fovDeg ?? 42));

function emitSpec(next: DramaCameraSpec): void {
  const snapshot = dramaCameraSnapshotFromSpec(next, next.previewSnapshot);
  const merged = mergeDramaCameraSpecWithSnapshot(next, snapshot);
  local.value = merged;
  emit('update:modelValue', merged);
}

function setSelect(
  key: 'shotSize' | 'angle',
  event: Event,
): void {
  const value = (event.target as HTMLSelectElement).value;
  emitSpec(normalizeDramaCameraSpec({
    ...local.value,
    [key]: value as DramaCameraShotSize | DramaCameraAngle,
    [`${key}Label`]: undefined,
  }));
}

function setMovement(event: Event): void {
  const value = (event.target as HTMLSelectElement).value as DramaCameraMovementType;
  emitSpec(normalizeDramaCameraSpec({
    ...local.value,
    movement: { ...local.value.movement, type: value, label: undefined },
  }));
}

function setNumber(
  key: 'azimuthDeg' | 'heightM' | 'distanceM' | 'fovDeg',
  event: Event,
): void {
  const raw = (event.target as HTMLInputElement).value;
  if (raw === '') return;
  const n = Number(raw);
  if (!Number.isFinite(n)) return;
  emitSpec(normalizeDramaCameraSpec({
    ...local.value,
    [key]: key === 'fovDeg' ? Math.max(16, Math.min(90, n)) : n,
    ...(key === 'fovDeg' ? { focalLengthMm: undefined } : {}),
  }));
}

function setFocalLength(event: Event): void {
  const n = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(n) || n < 8 || n > 300) return;
  emitSpec(normalizeDramaCameraSpec({
    ...local.value,
    focalLengthMm: n,
    fovDeg: undefined,
  }));
}

function setAxis(event: Event): void {
  const axis = (event.target as HTMLInputElement).value.trim();
  emitSpec(normalizeDramaCameraSpec({ ...local.value, axis: axis || undefined }));
}

function reset(): void {
  emitSpec(normalizeDramaCameraSpec({
    shotSize: 'medium',
    angle: 'eye-level',
    movement: { type: 'static' },
    azimuthDeg: 30,
    heightM: 1.6,
    distanceM: 5,
    fovDeg: 42,
  }));
}
</script>

<template>
  <section class="dcc" aria-label="镜头控制">
    <header class="dcc-head">
      <span><Camera :size="12" />镜头控制</span>
      <button type="button" title="重置镜头" aria-label="重置镜头" @click="reset">
        <RotateCcw :size="12" />
      </button>
    </header>
    <div class="dcc-grid">
      <label>
        <span>景别</span>
        <select :value="local.shotSize" @change="setSelect('shotSize', $event)">
          <option v-for="item in DRAMA_CAMERA_UI_OPTIONS.shotSize" :key="item[0]" :value="item[0]">{{ item[1] }}</option>
        </select>
      </label>
      <label>
        <span>角度</span>
        <select :value="local.angle" @change="setSelect('angle', $event)">
          <option v-for="item in DRAMA_CAMERA_UI_OPTIONS.angle" :key="item[0]" :value="item[0]">{{ item[1] }}</option>
        </select>
      </label>
      <label>
        <span>运镜</span>
        <select :value="local.movement.type" @change="setMovement">
          <option v-for="item in DRAMA_CAMERA_UI_OPTIONS.movement" :key="item[0]" :value="item[0]">{{ item[1] }}</option>
        </select>
      </label>
      <label>
        <span>方位角</span>
        <input :value="local.azimuthDeg ?? 30" type="number" step="5" @change="setNumber('azimuthDeg', $event)" />
      </label>
      <label>
        <span>高度 m</span>
        <input :value="local.heightM ?? 1.6" type="number" min="0.2" max="20" step="0.1" @change="setNumber('heightM', $event)" />
      </label>
      <label>
        <span>距离 m</span>
        <input :value="local.distanceM ?? 5" type="number" min="0.3" max="80" step="0.1" @change="setNumber('distanceM', $event)" />
      </label>
      <label>
        <span>焦距 mm</span>
        <input :value="local.focalLengthMm ?? 50" type="number" min="8" max="300" step="1" @change="setFocalLength" />
      </label>
      <label>
        <span>视场角 {{ fovText }}°</span>
        <input :value="fovText" type="range" min="16" max="90" step="1" @input="setNumber('fovDeg', $event)" />
      </label>
      <label class="dcc-wide">
        <span>轴线 / 构图目标</span>
        <input :value="local.axis || ''" placeholder="如：由左向右，人物始终位于画面左侧" @change="setAxis" />
      </label>
    </div>
  </section>
</template>

<style scoped>
.dcc {
  display: grid;
  gap: 8px;
  padding: 9px 10px;
  border: 1px solid var(--viz-line, var(--color-border));
  border-radius: 8px;
  background: var(--viz-plate, var(--color-surface));
}
.dcc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.dcc-head span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--viz-accent-strong, var(--color-primary));
  font-size: 10px;
  font-weight: 700;
}
.dcc-head button {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  border: 1px solid var(--viz-line-strong, var(--color-border));
  border-radius: 5px;
  background: transparent;
  color: var(--viz-text-secondary, var(--color-text-secondary));
  cursor: pointer;
}
.dcc-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.dcc-grid label {
  display: grid;
  gap: 3px;
  min-width: 0;
}
.dcc-grid label > span {
  color: var(--viz-accent, var(--color-text-secondary));
  font-size: 9px;
}
.dcc-grid select,
.dcc-grid input:not([type="range"]) {
  width: 100%;
  min-width: 0;
  height: 26px;
  padding: 0 5px;
  border: 1px solid var(--viz-line-strong, var(--color-border));
  border-radius: 4px;
  background: var(--viz-bg-control, var(--color-surface));
  color: var(--viz-text, var(--color-text));
  font: inherit;
  font-size: 10px;
}
.dcc-grid input[type="range"] {
  width: 100%;
  accent-color: var(--viz-accent, var(--color-primary));
}
.dcc-wide { grid-column: 1 / -1; }
</style>

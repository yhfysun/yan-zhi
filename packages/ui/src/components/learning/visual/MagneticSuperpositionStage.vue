<script setup lang="ts">
import { computed } from 'vue';
import {
  superposeMagneticFields,
  type MagneticSuperpositionParameters,
} from '@yan-zhi/shared';

const props = defineProps<{
  parameters: MagneticSuperpositionParameters;
}>();

const WIDTH = 720;
const HEIGHT = 360;
const AXIS_Y = 180;
const PAD = 48;

const result = computed(() => superposeMagneticFields(props.parameters));
const separation = computed(() => Math.max(0.1, props.parameters.separation));
const xMin = computed(() => Math.min(
  -0.6 * separation.value,
  props.parameters.probeX - 0.25 * separation.value,
));
const xMax = computed(() => Math.max(
  1.6 * separation.value,
  props.parameters.probeX + 0.25 * separation.value,
));
const maxMagnitude = computed(() => Math.max(
  1e-6,
  result.value.field1.magnitude,
  result.value.field2.magnitude,
  result.value.total.magnitude,
));

function xFor(x: number): number {
  const span = Math.max(1e-6, xMax.value - xMin.value);
  return PAD + (WIDTH - PAD * 2) * (x - xMin.value) / span;
}

function arrowEnd(y: number): number {
  const length = 96 * Math.abs(y) / maxMagnitude.value;
  return AXIS_Y - Math.sign(y) * Math.max(10, length);
}

const wire1X = computed(() => xFor(0));
const wire2X = computed(() => xFor(separation.value));
const probeX = computed(() => xFor(props.parameters.probeX));
const nullX = computed(() => result.value.nullPointX !== null
  ? xFor(result.value.nullPointX)
  : null);

function directionLabel(current: number): string {
  if (Math.abs(current) < 1e-6) return '无电流';
  return current > 0 ? '流出纸面' : '流入纸面';
}
</script>

<template>
  <section class="superposition-stage" aria-label="两根通电导线的合磁场">
    <header class="superposition-head">
      <div>
        <span>磁场合成</span>
        <b>I1 = {{ parameters.current1.toFixed(1) }} A · I2 = {{ parameters.current2.toFixed(1) }} A · d = {{ separation.toFixed(1) }} m</b>
      </div>
      <p data-visual-summary>
        B1 = {{ result.field1.magnitude.toFixed(3) }} μT ·
        B2 = {{ result.field2.magnitude.toFixed(3) }} μT ·
        B合 = {{ result.total.magnitude.toFixed(3) }} μT ·
        {{ result.nullPointX !== null ? `零场点 x = ${result.nullPointX.toFixed(2)} m` : '无有限零场点' }}
      </p>
    </header>

    <svg class="superposition-diagram" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img" aria-label="两根平行导线、探针位置与合磁场矢量">
      <defs>
        <marker id="superposition-arrow-1" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
          <path d="M0 0L8 4L0 8Z" fill="#2f6d8a" />
        </marker>
        <marker id="superposition-arrow-2" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
          <path d="M0 0L8 4L0 8Z" fill="#3f8a5f" />
        </marker>
        <marker id="superposition-arrow-total" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
          <path d="M0 0L8 4L0 8Z" fill="#4a5a9a" />
        </marker>
      </defs>

      <line class="superposition-axis" :x1="PAD" :y1="AXIS_Y" :x2="WIDTH - PAD" :y2="AXIS_Y" />

      <circle class="superposition-wire" :cx="wire1X" :cy="AXIS_Y" r="12" />
      <text class="superposition-wire-label" :x="wire1X" :y="AXIS_Y + 32" text-anchor="middle">
        I1 {{ directionLabel(parameters.current1) }}
      </text>
      <circle class="superposition-wire" :cx="wire2X" :cy="AXIS_Y" r="12" />
      <text class="superposition-wire-label" :x="wire2X" :y="AXIS_Y + 32" text-anchor="middle">
        I2 {{ directionLabel(parameters.current2) }}
      </text>

      <template v-if="nullX !== null">
        <line class="superposition-null" :x1="nullX" :y1="AXIS_Y - 120" :x2="nullX" :y2="AXIS_Y + 120" />
        <text class="superposition-null-label" :x="nullX" :y="AXIS_Y - 128" text-anchor="middle">零场点</text>
      </template>

      <line class="superposition-probe" :x1="probeX" :y1="AXIS_Y - 150" :x2="probeX" :y2="AXIS_Y + 100" />
      <text class="superposition-probe-label" :x="probeX" :y="AXIS_Y + 118" text-anchor="middle">探针</text>

      <line
        class="superposition-vector vector-one"
        :x1="probeX - 18"
        :y1="AXIS_Y"
        :x2="probeX - 18"
        :y2="arrowEnd(result.field1.y)"
        marker-end="url(#superposition-arrow-1)"
      />
      <line
        class="superposition-vector vector-two"
        :x1="probeX + 18"
        :y1="AXIS_Y"
        :x2="probeX + 18"
        :y2="arrowEnd(result.field2.y)"
        marker-end="url(#superposition-arrow-2)"
      />
      <line
        class="superposition-vector vector-total"
        :x1="probeX"
        :y1="AXIS_Y"
        :x2="probeX"
        :y2="arrowEnd(result.total.y)"
        marker-end="url(#superposition-arrow-total)"
      />
    </svg>

    <footer>
      <span>B = 0.2·I / r（μT）</span>
      <span>B合 = B1 + B2（矢量相加）</span>
      <span>零场点 x = d·I1 / (I1 + I2)</span>
      <span>{{ result.sameDirection ? '同向电流：零场点在两导线之间' : '反向电流：零场点在两导线外侧' }}</span>
    </footer>
  </section>
</template>

<style scoped src="./magnetic-superposition-stage.css"></style>

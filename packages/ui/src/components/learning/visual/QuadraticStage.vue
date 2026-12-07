<script setup lang="ts">
import { computed } from 'vue';
import {
  describeQuadratic,
  sampleQuadratic,
  type QuadraticParameters,
} from '@yan-zhi/shared';

const props = defineProps<{
  parameters: QuadraticParameters;
}>();

const WIDTH = 720;
const HEIGHT = 420;
const X_MIN = -8;
const X_MAX = 8;
const Y_MIN = -10;
const Y_MAX = 10;
const STEPS = 160;

const summary = computed(() => describeQuadratic(props.parameters));
const xs = Array.from({ length: STEPS + 1 }, (_, index) =>
  X_MIN + (X_MAX - X_MIN) * index / STEPS,
);
const points = computed(() => sampleQuadratic(props.parameters, xs));
const path = computed(() => points.value.map((point, index) =>
  `${index === 0 ? 'M' : 'L'} ${xPosition(point.x).toFixed(2)} ${yPosition(point.y).toFixed(2)}`,
).join(' '));
const xGrid = [-8, -6, -4, -2, 0, 2, 4, 6, 8];
const yGrid = [-8, -6, -4, -2, 2, 4, 6, 8];

function xPosition(x: number): number {
  return (x - X_MIN) / (X_MAX - X_MIN) * WIDTH;
}

function yPosition(y: number): number {
  return HEIGHT - (y - Y_MIN) / (Y_MAX - Y_MIN) * HEIGHT;
}
</script>

<template>
  <section class="quadratic-stage" aria-label="二次函数图像">
    <div class="quadratic-stage-head">
      <div>
        <span>函数图像</span>
        <b>y = {{ parameters.a.toFixed(1) }}(x - ({{ parameters.h.toFixed(1) }}))² + {{ parameters.k.toFixed(1) }}</b>
      </div>
      <p data-visual-summary>
        顶点：({{ summary.vertex.x.toFixed(0) }}, {{ summary.vertex.y.toFixed(0) }}) ·
        对称轴：{{ summary.axis }} · 开口：{{ summary.direction }} · {{ summary.stretch }}
      </p>
    </div>

    <svg
      class="quadratic-chart"
      :viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
      role="img"
      :aria-label="`二次函数图像，顶点 ${summary.vertex.x}，${summary.vertex.y}，开口${summary.direction}`"
    >
      <defs>
        <linearGradient id="quadratic-curve-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#2b6f77" stop-opacity=".22" />
          <stop offset="1" stop-color="#2b6f77" stop-opacity="0" />
        </linearGradient>
        <clipPath id="quadratic-chart-clip">
          <rect x="0" y="0" :width="WIDTH" :height="HEIGHT" />
        </clipPath>
      </defs>

      <g class="quadratic-grid" aria-hidden="true">
        <line v-for="x in xGrid" :key="`x-${x}`" :x1="xPosition(x)" y1="0" :x2="xPosition(x)" :y2="HEIGHT" />
        <line v-for="y in yGrid" :key="`y-${y}`" x1="0" :y1="yPosition(y)" :x2="WIDTH" :y2="yPosition(y)" />
      </g>

      <g class="quadratic-axis" aria-hidden="true">
        <line :x1="xPosition(0)" y1="0" :x2="xPosition(0)" :y2="HEIGHT" />
        <line x1="0" :y1="yPosition(0)" :x2="WIDTH" :y2="yPosition(0)" />
        <text :x="WIDTH - 18" :y="yPosition(0) - 10">x</text>
        <text :x="xPosition(0) + 12" y="18">y</text>
      </g>

      <path :d="path" class="quadratic-curve" clip-path="url(#quadratic-chart-clip)" />
      <line
        class="quadratic-axis-of-symmetry"
        :x1="xPosition(summary.vertex.x)"
        y1="0"
        :x2="xPosition(summary.vertex.x)"
        :y2="HEIGHT"
      />
      <circle
        class="quadratic-vertex"
        :cx="xPosition(summary.vertex.x)"
        :cy="yPosition(summary.vertex.y)"
        r="7"
      />
      <rect
        class="quadratic-vertex-label"
        :x="Math.min(WIDTH - 118, xPosition(summary.vertex.x) + 12)"
        :y="Math.max(12, Math.min(HEIGHT - 34, yPosition(summary.vertex.y) - 30))"
        width="108"
        height="24"
        rx="4"
      />
      <text
        class="quadratic-vertex-text"
        :x="Math.min(WIDTH - 108, xPosition(summary.vertex.x) + 20)"
        :y="Math.max(29, Math.min(HEIGHT - 17, yPosition(summary.vertex.y) - 13))"
      >
        顶点 ({{ summary.vertex.x.toFixed(0) }}, {{ summary.vertex.y.toFixed(0) }})
      </text>
    </svg>

    <p class="quadratic-note">
      虚线是对称轴。公式与图像同时变化，后续证明必须回到配方过程。
    </p>
  </section>
</template>

<style scoped>
.quadratic-stage {
  display: grid;
  min-height: 100%;
  grid-template-rows: auto minmax(260px, 1fr) auto;
  gap: 12px;
  padding: 16px;
  border: 1px solid color-mix(in srgb, #2b6f77 20%, var(--color-border, #d5ddda));
  border-radius: 8px;
  background:
    linear-gradient(180deg, color-mix(in srgb, #e7f2f1 48%, transparent), transparent 46%),
    var(--lv2-surface, #fff);
}

.quadratic-stage-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.quadratic-stage-head > div {
  display: grid;
  gap: 4px;
}

.quadratic-stage-head span {
  color: var(--color-text-muted, #66736e);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .08em;
}

.quadratic-stage-head b {
  color: var(--color-text, #17211e);
  font-size: 18px;
}

.quadratic-stage-head p,
.quadratic-note {
  margin: 0;
  color: var(--color-text-secondary, #52615c);
  font-size: 12px;
  line-height: 1.7;
}

.quadratic-stage-head p {
  max-width: 360px;
  text-align: right;
}

.quadratic-chart {
  width: 100%;
  min-height: 260px;
  border-radius: 6px;
  background: #fbfdfc;
}

.quadratic-grid line {
  stroke: #dfe8e4;
  stroke-width: 1;
}

.quadratic-axis line {
  stroke: #74847e;
  stroke-width: 1.4;
}

.quadratic-axis text {
  fill: #52615c;
  font-size: 13px;
  font-weight: 700;
}

.quadratic-curve {
  fill: none;
  stroke: #2b6f77;
  stroke-width: 4;
  stroke-linecap: round;
}

.quadratic-axis-of-symmetry {
  stroke: #b77a4c;
  stroke-width: 1.5;
  stroke-dasharray: 7 6;
}

.quadratic-vertex {
  fill: #fff;
  stroke: #2b6f77;
  stroke-width: 4;
}

.quadratic-vertex-label {
  fill: #173a3f;
}

.quadratic-vertex-text {
  fill: #fff;
  font-size: 11px;
  font-weight: 700;
}

.quadratic-note {
  padding-top: 8px;
  border-top: 1px solid color-mix(in srgb, #2b6f77 16%, transparent);
}

@media (max-width: 720px) {
  .quadratic-stage {
    min-height: auto;
    padding: 12px;
  }

  .quadratic-stage-head {
    flex-direction: column;
  }

  .quadratic-stage-head p {
    max-width: none;
    text-align: left;
  }

  .quadratic-chart {
    min-height: 220px;
  }
}
</style>

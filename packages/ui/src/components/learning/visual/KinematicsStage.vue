<script setup lang="ts">
import { computed } from 'vue';
import {
  sampleKinematics,
  type KinematicsParameters,
} from '@yan-zhi/shared';

const props = defineProps<{
  parameters: KinematicsParameters;
  time: number;
}>();

const CHART_WIDTH = 320;
const CHART_HEIGHT = 150;
const chartInset = 20;
const samples = computed(() => sampleKinematics(props.parameters));
const current = computed(() => {
  const t = Math.max(0, Math.min(props.parameters.duration, props.time));
  return {
    t,
    position: props.parameters.initialPosition
      + props.parameters.initialVelocity * t
      + 0.5 * props.parameters.acceleration * t ** 2,
    velocity: props.parameters.initialVelocity + props.parameters.acceleration * t,
  };
});
const maxPosition = computed(() =>
  Math.max(1, ...samples.value.map((sample) => Math.abs(sample.position))),
);
const maxVelocity = computed(() =>
  Math.max(1, ...samples.value.map((sample) => Math.abs(sample.velocity))),
);
const progress = computed(() =>
  props.parameters.duration > 0 ? current.value.t / props.parameters.duration : 0,
);
const positionPath = computed(() => chartPath(samples.value.map((sample) => sample.position), maxPosition.value));
const velocityPath = computed(() => chartPath(samples.value.map((sample) => sample.velocity), maxVelocity.value));

function chartX(index: number): number {
  return chartInset + index / Math.max(1, samples.value.length - 1) * (CHART_WIDTH - chartInset * 2);
}

function chartY(value: number, max: number): number {
  const normalized = Math.max(-1, Math.min(1, value / max));
  return CHART_HEIGHT / 2 - normalized * (CHART_HEIGHT / 2 - chartInset);
}

function chartPath(values: readonly number[], max: number): string {
  return values.map((value, index) =>
    `${index === 0 ? 'M' : 'L'} ${chartX(index).toFixed(2)} ${chartY(value, max).toFixed(2)}`,
  ).join(' ');
}
</script>

<template>
  <section class="kinematics-stage" aria-label="匀加速直线运动">
    <header class="kinematics-head">
      <div>
        <span>运动与图像</span>
        <b>同一时刻的数据必须互相解释</b>
      </div>
      <p data-visual-summary>
        t = {{ current.t.toFixed(2) }} s · x = {{ current.position.toFixed(2) }} m ·
        v = {{ current.velocity.toFixed(2) }} m/s · a = {{ parameters.acceleration.toFixed(1) }} m/s²
      </p>
    </header>

    <section class="kinematics-track" aria-label="运动位置">
      <div class="kinematics-ruler" aria-hidden="true">
        <i v-for="tick in 11" :key="tick" :class="{ major: tick === 1 || tick === 11 }"></i>
      </div>
      <div class="kinematics-car" :style="{ left: `${Math.max(2, Math.min(96, progress * 100))}%` }">
        <span>m</span>
      </div>
      <small>起点</small>
      <small>终点</small>
    </section>

    <div class="kinematics-charts">
      <figure>
        <figcaption>
          <span>位置 x(t)</span>
          <b>{{ current.position.toFixed(2) }} m</b>
        </figcaption>
        <svg :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`" role="img" aria-label="位置时间曲线">
          <line
            class="chart-zero"
            :x1="chartInset"
            :y1="chartY(0, maxPosition)"
            :x2="CHART_WIDTH - chartInset"
            :y2="chartY(0, maxPosition)"
          />
          <path class="chart-line position" :d="positionPath" />
          <circle
            class="chart-current"
            :cx="chartInset + progress * (CHART_WIDTH - chartInset * 2)"
            :cy="chartY(current.position, maxPosition)"
            r="5"
          />
        </svg>
        <p>曲线越陡，位置变化越快。</p>
      </figure>

      <figure>
        <figcaption>
          <span>速度 v(t)</span>
          <b>{{ current.velocity.toFixed(2) }} m/s</b>
        </figcaption>
        <svg :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`" role="img" aria-label="速度时间曲线">
          <line
            class="chart-zero"
            :x1="chartInset"
            :y1="chartY(0, maxVelocity)"
            :x2="CHART_WIDTH - chartInset"
            :y2="chartY(0, maxVelocity)"
          />
          <path class="chart-line velocity" :d="velocityPath" />
          <circle
            class="chart-current"
            :cx="chartInset + progress * (CHART_WIDTH - chartInset * 2)"
            :cy="chartY(current.velocity, maxVelocity)"
            r="5"
          />
        </svg>
        <p>直线斜率就是加速度。</p>
      </figure>
    </div>

    <table class="kinematics-table">
      <thead><tr><th>时间</th><th>位置</th><th>速度</th><th>加速度</th></tr></thead>
      <tbody>
        <tr>
          <td>{{ current.t.toFixed(2) }} s</td>
          <td>{{ current.position.toFixed(2) }} m</td>
          <td>{{ current.velocity.toFixed(2) }} m/s</td>
          <td>{{ parameters.acceleration.toFixed(2) }} m/s²</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
.kinematics-stage {
  display: grid;
  min-height: 100%;
  grid-template-rows: auto auto minmax(190px, 1fr) auto;
  gap: 14px;
  padding: 16px;
  border: 1px solid color-mix(in srgb, #9b5d32 20%, var(--color-border, #d5ddda));
  border-radius: 8px;
  background:
    linear-gradient(180deg, color-mix(in srgb, #f5ece5 46%, transparent), transparent 40%),
    var(--lv2-surface, #fff);
}

.kinematics-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.kinematics-head > div {
  display: grid;
  gap: 4px;
}

.kinematics-head span {
  color: var(--color-text-muted, #66736e);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .08em;
}

.kinematics-head b {
  color: var(--color-text, #17211e);
  font-size: 17px;
}

.kinematics-head p {
  max-width: 430px;
  margin: 0;
  color: #714626;
  font-size: 12px;
  font-weight: 650;
  line-height: 1.7;
  text-align: right;
}

.kinematics-track {
  position: relative;
  min-height: 74px;
  padding: 20px 8px 18px;
  overflow: hidden;
  border-radius: 6px;
  background: #fbf8f4;
}

.kinematics-ruler {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  height: 18px;
  border-top: 2px solid #b9865e;
}

.kinematics-ruler i {
  width: 1px;
  height: 6px;
  background: #b9865e;
}

.kinematics-ruler i.major {
  height: 12px;
}

.kinematics-car {
  position: absolute;
  top: 26px;
  display: grid;
  width: 30px;
  height: 22px;
  place-items: center;
  transform: translateX(-50%);
  border-radius: 5px 5px 3px 3px;
  background: #9b5d32;
  color: #fff;
  font-size: 10px;
  font-weight: 800;
  transition: left 80ms linear;
}

.kinematics-car::after {
  position: absolute;
  right: 4px;
  bottom: -4px;
  left: 4px;
  height: 4px;
  border-radius: 999px;
  background: #56341f;
  content: '';
}

.kinematics-track small {
  position: absolute;
  bottom: 4px;
  color: #876c58;
  font-size: 10px;
}

.kinematics-track small:first-of-type {
  left: 8px;
}

.kinematics-track small:last-of-type {
  right: 8px;
}

.kinematics-charts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.kinematics-charts figure {
  display: grid;
  grid-template-rows: auto minmax(130px, 1fr) auto;
  gap: 8px;
  margin: 0;
  padding: 12px;
  border: 1px solid #eadacc;
  border-radius: 6px;
  background: #fffdfb;
}

.kinematics-charts figcaption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.kinematics-charts figcaption span {
  color: #735b4a;
  font-size: 12px;
  font-weight: 700;
}

.kinematics-charts figcaption b {
  color: #743f1d;
  font-size: 16px;
}

.kinematics-charts svg {
  width: 100%;
  height: 100%;
  min-height: 130px;
}

.chart-zero {
  stroke: #cdb7a5;
  stroke-dasharray: 4 4;
}

.chart-line {
  fill: none;
  stroke-width: 3.5;
  stroke-linecap: round;
}

.chart-line.position {
  stroke: #9b5d32;
}

.chart-line.velocity {
  stroke: #416f74;
}

.chart-current {
  fill: #fff;
  stroke: #1c2a27;
  stroke-width: 3;
}

.kinematics-charts p {
  margin: 0;
  color: #6b615b;
  font-size: 11px;
}

.kinematics-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.kinematics-table th,
.kinematics-table td {
  padding: 8px 10px;
  border: 1px solid #e6ddd6;
  text-align: left;
}

.kinematics-table th {
  background: #f7f0ea;
  color: #6e4d36;
}

@media (max-width: 760px) {
  .kinematics-stage {
    min-height: auto;
    padding: 12px;
  }

  .kinematics-head {
    flex-direction: column;
  }

  .kinematics-head p {
    max-width: none;
    text-align: left;
  }

  .kinematics-charts {
    grid-template-columns: 1fr;
  }
}
</style>

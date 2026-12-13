<script setup lang="ts">
import { computed } from 'vue';
import {
  describeWave,
  sampleWave,
  type WaveParameters,
} from '@yan-zhi/shared';

const props = defineProps<{
  parameters: WaveParameters;
}>();

const WIDTH = 720;
const HEIGHT = 360;
const PAD_LEFT = 40;
const PAD_RIGHT = 24;
const AXIS_Y = 180;
const SAMPLE_COUNT = 121;

const summary = computed(() => describeWave(props.parameters));
const wavelength = computed(() => Math.max(0.1, props.parameters.wavelength));
const span = computed(() => Math.max(2, wavelength.value * 2));
const amplitude = computed(() => Math.max(0.1, Math.abs(props.parameters.amplitude)));
const xs = computed(() => Array.from({ length: SAMPLE_COUNT }, (_, index) =>
  span.value * index / (SAMPLE_COUNT - 1)));
const samples = computed(() => sampleWave(props.parameters, xs.value));
const verticalScale = computed(() => 120 / amplitude.value);

function xFor(x: number): number {
  return PAD_LEFT + (WIDTH - PAD_LEFT - PAD_RIGHT) * x / span.value;
}

function yFor(y: number): number {
  return AXIS_Y - y * verticalScale.value;
}

const curve = computed(() => samples.value
  .map((sample) => `${xFor(sample.x).toFixed(1)},${yFor(sample.y).toFixed(1)}`)
  .join(' '));
const wavelengthStart = computed(() => xFor(0));
const wavelengthEnd = computed(() => xFor(Math.min(wavelength.value, span.value)));
</script>

<template>
  <section class="wave-stage" aria-label="机械波波形">
    <header class="wave-head">
      <div>
        <span>机械波</span>
        <b>λ = {{ parameters.wavelength.toFixed(1) }} m · f = {{ parameters.frequency.toFixed(1) }} Hz</b>
      </div>
      <p data-visual-summary>
        v = {{ summary.waveSpeed.toFixed(2) }} m/s ·
        T = {{ Number.isFinite(summary.period) ? summary.period.toFixed(2) : '∞' }} s ·
        t = {{ parameters.time.toFixed(2) }} s
      </p>
    </header>

    <svg class="wave-diagram" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img" aria-label="沿传播方向展开的简谐波波形">
      <line class="wave-axis" :x1="PAD_LEFT" :y1="AXIS_Y" :x2="WIDTH - PAD_RIGHT" :y2="AXIS_Y" />
      <polyline class="wave-curve" :points="curve" />

      <line class="wave-mark" :x1="wavelengthStart" :y1="AXIS_Y + 140" :x2="wavelengthEnd" :y2="AXIS_Y + 140" />
      <text class="wave-mark-label" :x="(wavelengthStart + wavelengthEnd) / 2" :y="AXIS_Y + 160" text-anchor="middle">
        一个波长 λ
      </text>
      <text class="wave-axis-label" :x="WIDTH - PAD_RIGHT" :y="AXIS_Y - 8" text-anchor="end">传播方向 →</text>
    </svg>

    <footer>
      <span>y = A·sin(2π(x/λ − f·t))</span>
      <span>v = λ·f</span>
      <span>T = 1/f</span>
    </footer>
  </section>
</template>

<style scoped src="./wave-stage.css"></style>

<script setup lang="ts">
import { computed } from 'vue';
import {
  describeThermal,
  sampleThermal,
  type ThermalParameters,
} from '@yan-zhi/shared';

const props = defineProps<{
  parameters: ThermalParameters;
}>();

const WIDTH = 720;
const HEIGHT = 360;
const PAD_LEFT = 62;
const PAD_RIGHT = 24;
const PAD_TOP = 28;
const PAD_BOTTOM = 42;

const summary = computed(() => describeThermal(props.parameters));
const samples = computed(() => sampleThermal(props.parameters));
const duration = computed(() => Math.max(1, props.parameters.duration));
const minTemperature = computed(() => props.parameters.initialTemperature);
const maxTemperature = computed(() => Math.max(
  summary.value.finalTemperature,
  minTemperature.value + 1,
  summary.value.timeToBoil !== null ? 100 : minTemperature.value,
));

function xFor(t: number): number {
  return PAD_LEFT + (WIDTH - PAD_LEFT - PAD_RIGHT) * t / duration.value;
}

function yFor(temperature: number): number {
  const span = maxTemperature.value - minTemperature.value;
  const ratio = (temperature - minTemperature.value) / span;
  return HEIGHT - PAD_BOTTOM - (HEIGHT - PAD_TOP - PAD_BOTTOM) * ratio;
}

const curve = computed(() => samples.value
  .map((sample) => `${xFor(sample.t).toFixed(1)},${yFor(sample.temperature).toFixed(1)}`)
  .join(' '));
const boilingY = computed(() => yFor(100));
const showBoilingLine = computed(() => summary.value.timeToBoil !== null);
const boilX = computed(() => summary.value.timeToBoil !== null
  ? xFor(summary.value.timeToBoil)
  : 0);
</script>

<template>
  <section class="thermal-stage" aria-label="升温曲线">
    <header class="thermal-head">
      <div>
        <span>热学实验</span>
        <b>m = {{ parameters.mass.toFixed(1) }} kg · c = {{ parameters.specificHeat.toFixed(0) }} J/(kg·°C)</b>
      </div>
      <p data-visual-summary>
        Q = {{ summary.heat.toFixed(0) }} J ·
        ΔT = {{ summary.temperatureRise.toFixed(2) }} °C ·
        末温 {{ summary.finalTemperature.toFixed(2) }} °C ·
        {{ summary.timeToBoil !== null ? `沸腾需 ${summary.timeToBoil.toFixed(1)} s` : '当前时间内不沸腾' }}
      </p>
    </header>

    <svg class="thermal-diagram" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img" aria-label="温度随时间变化的升温曲线">
      <line class="thermal-axis" :x1="PAD_LEFT" :y1="HEIGHT - PAD_BOTTOM" :x2="WIDTH - PAD_RIGHT" :y2="HEIGHT - PAD_BOTTOM" />
      <line class="thermal-axis" :x1="PAD_LEFT" :y1="PAD_TOP" :x2="PAD_LEFT" :y2="HEIGHT - PAD_BOTTOM" />
      <text class="thermal-axis-label" :x="PAD_LEFT - 8" :y="HEIGHT - PAD_BOTTOM + 4" text-anchor="end">
        {{ minTemperature.toFixed(0) }} °C
      </text>
      <text class="thermal-axis-label" :x="PAD_LEFT - 8" :y="PAD_TOP + 4" text-anchor="end">
        {{ maxTemperature.toFixed(0) }} °C
      </text>
      <text class="thermal-axis-label" :x="WIDTH - PAD_RIGHT" :y="HEIGHT - PAD_BOTTOM + 20" text-anchor="end">
        {{ duration.toFixed(0) }} s
      </text>

      <template v-if="showBoilingLine">
        <line class="thermal-boiling" :x1="PAD_LEFT" :y1="boilingY" :x2="WIDTH - PAD_RIGHT" :y2="boilingY" />
        <text class="thermal-boiling-label" :x="PAD_LEFT + 8" :y="boilingY - 6">100 °C 沸点</text>
        <circle class="thermal-boil-point" :cx="boilX" :cy="boilingY" r="5" />
      </template>

      <polyline class="thermal-curve" :points="curve" />
    </svg>

    <footer>
      <span>Q = P·t</span>
      <span>ΔT = Q / (m·c)</span>
      <span>t沸腾 = m·c·(100 − T0) / P</span>
    </footer>
  </section>
</template>

<style scoped src="./thermal-stage.css"></style>

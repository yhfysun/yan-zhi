<script setup lang="ts">
import { computed } from 'vue';
import {
  binomialDistribution,
  type BinomialParameters,
} from '@yan-zhi/shared';

const props = defineProps<{
  parameters: BinomialParameters;
}>();

const WIDTH = 720;
const HEIGHT = 360;
const INSET_X = 54;
const INSET_Y = 34;
const summary = computed(() => binomialDistribution(props.parameters));
const trials = computed(() => summary.value.probabilities.length - 1);
const maxProbability = computed(() => Math.max(...summary.value.probabilities, 0.01));
const barStep = computed(() => (WIDTH - INSET_X * 2) / trials.value);
const barWidth = computed(() => Math.max(4, Math.min(34, barStep.value * 0.62)));
const expectedX = computed(() =>
  INSET_X + summary.value.expectedValue / trials.value * (WIDTH - INSET_X * 2),
);

function barHeight(probability: number): number {
  return probability / maxProbability.value * (HEIGHT - INSET_Y * 2);
}

function barX(success: number): number {
  return INSET_X + (success + 0.5) * barStep.value - barWidth.value / 2;
}

function shouldLabel(index: number): boolean {
  return trials.value <= 14 || index % 2 === 0 || index === trials.value;
}
</script>

<template>
  <section class="probability-stage" aria-label="二项分布概率柱图">
    <header class="probability-head">
      <div>
        <span>二项分布</span>
        <b>n = {{ trials }} · p = {{ parameters.probability.toFixed(2) }}</b>
      </div>
      <p data-visual-summary>
        E(X) = {{ summary.expectedValue.toFixed(2) }} ·
        Var(X) = {{ summary.variance.toFixed(2) }} ·
        最可能 k = {{ summary.mostLikely }}
      </p>
    </header>

    <svg class="probability-chart" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img" aria-label="二项分布概率柱图">
      <g class="probability-grid" aria-hidden="true">
        <line v-for="line in 5" :key="line" :x1="INSET_X" :y1="INSET_Y + (line - 1) * (HEIGHT - INSET_Y * 2) / 4" :x2="WIDTH - INSET_X" :y2="INSET_Y + (line - 1) * (HEIGHT - INSET_Y * 2) / 4" />
      </g>
      <rect
        v-for="(probability, success) in summary.probabilities"
        :key="success"
        class="probability-bar"
        :class="{ peak: success === summary.mostLikely }"
        :x="barX(success)"
        :y="HEIGHT - INSET_Y - barHeight(probability)"
        :width="barWidth"
        :height="barHeight(probability)"
        rx="3"
      />
      <line class="probability-mean" :x1="expectedX" :y1="INSET_Y" :x2="expectedX" :y2="HEIGHT - INSET_Y" />
      <text class="probability-mean-label" :x="expectedX + 6" :y="INSET_Y + 12">E(X)</text>
      <text
        v-for="(_, success) in summary.probabilities"
        v-show="shouldLabel(success)"
        :key="`label-${success}`"
        class="probability-axis-label"
        :x="INSET_X + (success + 0.5) * barStep"
        :y="HEIGHT - 10"
        text-anchor="middle"
      >
        {{ success }}
      </text>
    </svg>

    <footer>
      <span>每个柱高是 P(X = k)</span>
      <span>期望是长期平均值，不一定落在最高柱上</span>
    </footer>
  </section>
</template>

<style scoped src="./probability-stage.css"></style>

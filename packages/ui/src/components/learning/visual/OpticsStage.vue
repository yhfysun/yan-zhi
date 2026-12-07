<script setup lang="ts">
import { computed } from 'vue';
import {
  solveThinLens,
  type OpticsParameters,
} from '@yan-zhi/shared';

const props = defineProps<{
  parameters: OpticsParameters;
}>();

const WIDTH = 720;
const HEIGHT = 360;
const AXIS_Y = 190;
const LENS_X = 360;
const solution = computed(() => solveThinLens(props.parameters));
const renderScale = computed(() => {
  const imageDistance = Number.isFinite(solution.value.imageDistance)
    ? Math.abs(solution.value.imageDistance)
    : 0;
  const maxDistance = Math.max(props.parameters.objectDistance, imageDistance, props.parameters.focalLength * 2, 10);
  return Math.min(5.2, 280 / maxDistance);
});
const objectX = computed(() => LENS_X - props.parameters.objectDistance * renderScale.value);
const imageX = computed(() =>
  Number.isFinite(solution.value.imageDistance)
    ? LENS_X + solution.value.imageDistance * renderScale.value
    : LENS_X,
);
const objectTopY = computed(() => AXIS_Y - props.parameters.objectHeight * renderScale.value);
const imageTopY = computed(() =>
  Number.isFinite(solution.value.imageHeight)
    ? AXIS_Y - solution.value.imageHeight * renderScale.value
    : AXIS_Y,
);
const focalOffset = computed(() => props.parameters.focalLength * renderScale.value);
const imageIsVirtual = computed(() => solution.value.kind === '虚像');
const imageXClamped = computed(() => Math.max(36, Math.min(WIDTH - 36, imageX.value)));
const imageTopClamped = computed(() => Math.max(24, Math.min(HEIGHT - 24, imageTopY.value)));
</script>

<template>
  <section class="optics-stage" aria-label="凸透镜成像光路">
    <header class="optics-head">
      <div>
        <span>薄透镜成像</span>
        <b>f = {{ parameters.focalLength.toFixed(1) }} cm · do = {{ parameters.objectDistance.toFixed(1) }} cm</b>
      </div>
      <p data-visual-summary>
        di = {{ Number.isFinite(solution.imageDistance) ? solution.imageDistance.toFixed(2) : '∞' }} cm ·
        m = {{ Number.isFinite(solution.magnification) ? solution.magnification.toFixed(2) : '∞' }} ·
        {{ solution.kind }} {{ solution.orientation }}
      </p>
    </header>

    <svg class="optics-diagram" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img" aria-label="凸透镜主光轴、焦点、物和像">
      <defs>
        <marker id="optics-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
          <path d="M0 0L8 4L0 8Z" fill="#9a5a39" />
        </marker>
      </defs>

      <line class="optics-axis" x1="24" :y1="AXIS_Y" :x2="WIDTH - 24" :y2="AXIS_Y" />
      <line class="optics-lens" :x1="LENS_X" y1="52" :x2="LENS_X" y2="318" />
      <path class="optics-lens-shape" :d="`M${LENS_X} 52C336 105 336 265 ${LENS_X} 318C384 265 384 105 ${LENS_X} 52Z`" />
      <text class="optics-lens-label" :x="LENS_X + 8" y="76">凸透镜</text>

      <circle class="optics-focus" :cx="LENS_X - focalOffset" :cy="AXIS_Y" r="5" />
      <circle class="optics-focus" :cx="LENS_X + focalOffset" :cy="AXIS_Y" r="5" />
      <text class="optics-focus-label" :x="LENS_X - focalOffset - 4" :y="AXIS_Y + 22">F</text>
      <text class="optics-focus-label" :x="LENS_X + focalOffset - 4" :y="AXIS_Y + 22">F</text>

      <line class="optics-object" :x1="objectX" :y1="AXIS_Y" :x2="objectX" :y2="objectTopY" marker-end="url(#optics-arrow)" />
      <text class="optics-object-label" :x="objectX - 12" :y="objectTopY - 8">物</text>

      <line class="optics-ray ray-one" :x1="objectX" :y1="objectTopY" :x2="LENS_X" :y2="objectTopY" />
      <line class="optics-ray ray-one" :x1="LENS_X" :y1="objectTopY" :x2="WIDTH - 34" :y2="AXIS_Y + (AXIS_Y - objectTopY)" />
      <line class="optics-ray ray-two" :x1="objectX" :y1="objectTopY" :x2="LENS_X" :y2="AXIS_Y" />
      <line class="optics-ray ray-two" :x1="LENS_X" :y1="AXIS_Y" :x2="WIDTH - 34" :y2="AXIS_Y + (AXIS_Y - objectTopY) * 0.4" />

      <line
        class="optics-image"
        :class="{ virtual: imageIsVirtual }"
        :x1="imageXClamped"
        :y1="AXIS_Y"
        :x2="imageXClamped"
        :y2="imageTopClamped"
        marker-end="url(#optics-arrow)"
      />
      <text class="optics-image-label" :x="imageXClamped + 8" :y="imageTopClamped - 8">
        {{ solution.kind }}
      </text>
    </svg>

    <footer>
      <span>1/f = 1/do + 1/di</span>
      <span>m = -di/do</span>
      <span>{{ imageIsVirtual ? '虚线延长汇聚成虚像' : '实像可用光屏承接' }}</span>
    </footer>
  </section>
</template>

<style scoped src="./optics-stage.css"></style>

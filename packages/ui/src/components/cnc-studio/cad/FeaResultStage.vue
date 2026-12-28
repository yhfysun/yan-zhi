<template>
  <div ref="host" class="fea-stage" :class="`is-${status}`">
    <canvas ref="canvas" class="fea-stage__canvas" aria-label="线性静力仿真结果视口" />
    <div v-if="result" class="fea-stage__legend" aria-label="von Mises 应力图例">
      <span>0 MPa</span>
      <i />
      <strong>{{ result.maxVonMisesMpa.toFixed(2) }} MPa</strong>
    </div>
    <div v-if="result" class="fea-stage__scale">
      <span>变形显示</span>
      <strong>×{{ Math.max(0.01, autoScale).toFixed(1) }}</strong>
    </div>
    <div v-if="status === 'fallback'" class="fea-stage__fallback" role="status">
      <strong>三维视口暂不可用</strong>
      <span>求解数值与警告仍会保留。</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import * as THREE from 'three';
import { useThreeStageRuntime } from '../../learning/visual/threeStageRuntime';
import type { CncPrinterPreset } from '../cncStudioModel';
import {
  maxStressColor,
  type FeaResult,
} from './feaSolver';

const props = defineProps<{
  result: FeaResult | null;
  printer: CncPrinterPreset;
  exaggeration?: number;
}>();

const autoScale = computed(() => {
  const result = props.result;
  if (!result || !(result.maxDisplacementMm > 1e-9)) return 1;
  let longest = 0;
  const positions = result.surface.positions;
  const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let index = 0; index + 2 < positions.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis], positions[index + axis]);
      max[axis] = Math.max(max[axis], positions[index + axis]);
    }
  }
  longest = Math.max(1, ...max.map((value, axis) => value - min[axis]));
  return longest * 0.08 / result.maxDisplacementMm;
});

function resultBounds(result: FeaResult): {
  centerX: number;
  centerZ: number;
  minY: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  const positions = result.surface.positions;
  for (let index = 0; index + 2 < positions.length; index += 3) {
    minX = Math.min(minX, positions[index]);
    maxX = Math.max(maxX, positions[index]);
    minY = Math.min(minY, positions[index + 1]);
    minZ = Math.min(minZ, positions[index + 2]);
    maxZ = Math.max(maxZ, positions[index + 2]);
  }
  return {
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
    minY,
  };
}

const runtime = useThreeStageRuntime({
  watchSource: () => [props.result, props.printer.key, props.exaggeration],
  cameraPosition: [34, 27, 36],
  cameraTarget: [0, 3, 0],
  minDistance: 5,
  maxDistance: 118,
  autoRotateSpeed: 0.08,
  build: ({ group }) => {
    const plateWidth = props.printer.buildXMm / 10;
    const plateDepth = props.printer.buildYMm / 10;
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(plateWidth, 0.28, plateDepth),
      new THREE.MeshStandardMaterial({ color: 0x273038, roughness: 0.85 }),
    );
    plate.position.y = -0.14;
    group.add(plate);
    const grid = new THREE.GridHelper(
      Math.max(plateWidth, plateDepth),
      Math.round(Math.max(plateWidth, plateDepth)),
      0x7c8d99,
      0x414d57,
    );
    grid.position.y = 0.012;
    group.add(grid);

    const result = props.result;
    if (!result) return;
    const bounds = resultBounds(result);
    const scale = autoScale.value * (props.exaggeration ?? 1);
    const positions = new Float32Array(result.surface.positions.length);
    const colors = new Float32Array(result.surface.positions.length);
    for (
      let vertex = 0, offset = 0;
      offset + 2 < result.surface.positions.length;
      vertex += 1, offset += 3
    ) {
      const px = result.surface.positions[offset]
        + result.surface.displacementMm[vertex * 3] * scale;
      const py = result.surface.positions[offset + 1]
        + result.surface.displacementMm[vertex * 3 + 1] * scale;
      const pz = result.surface.positions[offset + 2]
        + result.surface.displacementMm[vertex * 3 + 2] * scale;
      positions[offset] = (px - bounds.centerX) * 0.1;
      positions[offset + 1] = (py - bounds.minY) * 0.1;
      positions[offset + 2] = (pz - bounds.centerZ) * 0.1;
      const color = maxStressColor(
        result.surface.vonMisesMpa[vertex],
        result.maxVonMisesMpa,
      );
      colors[offset] = color[0] / 255;
      colors[offset + 1] = color[1] / 255;
      colors[offset + 2] = color[2] / 255;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(result.surface.triangles, 1));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.58,
        metalness: 0.04,
        side: THREE.DoubleSide,
      }),
    );
    mesh.name = 'fea-result-surface';
    group.add(mesh);

    const wireframe = new THREE.LineSegments(
      new THREE.WireframeGeometry(geometry),
      new THREE.LineBasicMaterial({
        color: 0x1e2933,
        transparent: true,
        opacity: 0.22,
      }),
    );
    group.add(wireframe);
  },
});

const { canvas, host, status } = runtime;
</script>

<style scoped>
.fea-stage {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 260px;
  overflow: hidden;
  background:
    radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--color-surface) 76%, #91a5b3 24%), transparent 58%),
    linear-gradient(180deg, color-mix(in srgb, var(--color-bg) 84%, #1d2b35 16%), var(--color-bg));
}

.fea-stage__canvas {
  width: 100%;
  height: 100%;
  display: block;
  cursor: grab;
  touch-action: none;
}

.fea-stage__legend,
.fea-stage__scale {
  position: absolute;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 9px;
  border: 1px solid color-mix(in srgb, var(--color-border) 72%, transparent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 88%, transparent);
  box-shadow: var(--shadow-1);
  backdrop-filter: blur(10px);
  font-size: 9px;
}

.fea-stage__legend {
  left: 12px;
  bottom: 12px;
}

.fea-stage__legend span,
.fea-stage__legend strong {
  font-size: 9px;
}

.fea-stage__legend i {
  width: 110px;
  height: 7px;
  border-radius: 99px;
  background: linear-gradient(90deg, #26a69a, #dfe774, #f55622);
}

.fea-stage__scale {
  top: 12px;
  right: 12px;
}

.fea-stage__scale span { color: var(--color-text-tertiary); }

.fea-stage__fallback {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  place-content: center;
  gap: 6px;
  padding: 24px;
  color: var(--color-text-secondary);
  background: var(--color-bg);
  text-align: center;
}

.fea-stage__fallback strong { color: var(--color-text); }
</style>

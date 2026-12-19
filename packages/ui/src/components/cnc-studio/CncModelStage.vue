<template>
  <div ref="host" class="cnc-model-stage" :class="`is-${status}`">
    <canvas ref="canvas" class="cnc-model-stage__canvas" aria-label="三维打印模型视口" />
    <div v-if="status === 'fallback'" class="cnc-model-stage__fallback" role="status">
      <strong>三维视口暂不可用</strong>
      <span>当前设备无法创建 WebGL 上下文，参数与打印检查仍可正常使用。</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import * as THREE from 'three';
import { useThreeStageRuntime } from '../learning/visual/threeStageRuntime';
import { buildCncGeometry } from './cncStudioGeometry';
import type {
  CncParams,
  CncPreviewMode,
  CncPrinterPreset,
} from './cncStudioModel';

const props = defineProps<{
  params: CncParams;
  printer: CncPrinterPreset;
  previewMode: CncPreviewMode;
}>();

const scenePlate = computed(() => ({
  width: props.printer.buildXMm / 10,
  height: props.printer.buildZMm / 10,
  depth: props.printer.buildYMm / 10,
  maxHeight: props.printer.buildZMm / 10,
}));

function layerTexture(heightUnits: number): THREE.DataTexture {
  const width = 4;
  const height = 32;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const bright = y % 4 < 2 ? 245 : 175;
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      data[index] = bright;
      data[index + 1] = bright;
      data[index + 2] = bright;
      data[index + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1, Math.min(64, Math.max(10, Math.round(heightUnits * 2.4))));
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const runtime = useThreeStageRuntime({
  watchSource: () => [props.params, props.previewMode, props.printer.key],
  cameraPosition: [30, 23, 32],
  cameraTarget: [0, 4, 0],
  minDistance: 10,
  maxDistance: 74,
  autoRotateSpeed: 0.16,
  build: ({ group }) => {
    const plate = scenePlate.value;
    const plateGeometry = new THREE.BoxGeometry(plate.width, 0.28, plate.height);
    const plateMaterial = new THREE.MeshStandardMaterial({
      color: 0x273038,
      roughness: 0.82,
      metalness: 0.12,
    });
    const plateMesh = new THREE.Mesh(plateGeometry, plateMaterial);
    plateMesh.position.y = -0.14;
    plateMesh.name = 'cnc-build-plate';
    group.add(plateMesh);

    const grid = new THREE.GridHelper(
      Math.max(plate.width, plate.height),
      Math.round(Math.max(plate.width, plate.height)),
      0x7c8d99,
      0x414d57,
    );
    grid.position.y = 0.012;
    const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
    for (const material of gridMaterials) {
      material.transparent = true;
      material.opacity = 0.42;
      material.depthWrite = false;
    }
    group.add(grid);

    const volumeGeometry = new THREE.EdgesGeometry(
      new THREE.BoxGeometry(plate.width, plate.maxHeight, plate.height),
    );
    const volumeMaterial = new THREE.LineBasicMaterial({
      color: 0x88a3b5,
      transparent: true,
      opacity: 0.24,
    });
    const volume = new THREE.LineSegments(volumeGeometry, volumeMaterial);
    volume.position.y = plate.maxHeight / 2;
    group.add(volume);

    const geometry = buildCncGeometry(props.params);
    geometry.computeBoundingBox();
    const modelHeight = geometry.boundingBox?.max.y ?? 10;
    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(props.params.color),
      roughness: 0.62,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    if (props.previewMode === 'layers') {
      material.map = layerTexture(modelHeight);
      material.roughness = 0.76;
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'cnc-model';
    group.add(mesh);

    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(Math.max(2.2, Math.max(geometry.boundingBox!.max.x, geometry.boundingBox!.max.z) * 0.52), 48),
      new THREE.MeshBasicMaterial({
        color: 0x0b0f13,
        transparent: true,
        opacity: 0.23,
        depthWrite: false,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.016;
    group.add(shadow);
  },
});

const { canvas, host, status } = runtime;
</script>

<style scoped>
.cnc-model-stage {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 260px;
  overflow: hidden;
  background:
    radial-gradient(circle at 50% 38%, color-mix(in srgb, var(--color-surface) 82%, #91a5b3 18%), transparent 56%),
    linear-gradient(180deg, color-mix(in srgb, var(--color-bg) 88%, #1e2a34 12%), var(--color-bg));
}

.cnc-model-stage__canvas {
  width: 100%;
  height: 100%;
  display: block;
  cursor: grab;
  touch-action: none;
}

.cnc-model-stage__canvas:active {
  cursor: grabbing;
}

.cnc-model-stage__fallback {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  gap: 6px;
  padding: 24px;
  text-align: center;
  color: var(--color-text-secondary);
  background: var(--color-bg);
}

.cnc-model-stage__fallback strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.cnc-model-stage__fallback span {
  max-width: 320px;
  font-size: var(--font-size-xs);
  line-height: 1.6;
}
</style>

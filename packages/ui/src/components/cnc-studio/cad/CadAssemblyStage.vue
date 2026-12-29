<template>
  <div class="cas" :class="`is-${status}`">
    <canvas ref="canvas" class="cas-canvas" aria-label="装配体三维视口" />
    <div v-if="!items.length" class="cas-empty">
      <strong>装配体为空</strong>
      <span>从左侧添加零件实例。</span>
    </div>
    <div v-if="busy" class="cas-busy" role="status">
      <span />
      <strong>正在重算装配实例</strong>
    </div>
    <div v-if="error" class="cas-error" role="alert">{{ error }}</div>
    <div v-if="status === 'fallback'" class="cas-fallback">
      <strong>三维视口暂不可用</strong>
      <span>装配结构、配合求解和 BOM 仍可使用。</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import * as THREE from 'three';
import { useThreeStageRuntime } from '../../learning/visual/threeStageRuntime';
import type { CadMeshPayload } from './cadEvaluator';
import type { CadAssemblyTransform } from './cadAssembly';

interface CadAssemblyStageItem {
  componentId: string;
  name: string;
  color: string;
  payload: CadMeshPayload;
  transform: CadAssemblyTransform;
}

const props = defineProps<{
  items: CadAssemblyStageItem[];
  busy?: boolean;
  error?: string;
}>();

const PALETTE = [0x4a9a89, 0xd08d5d, 0x6d93c4, 0xc5b55f, 0xb47bc4, 0xd27e82];

function cadToThreeTranslation(translation: [number, number, number]): [number, number, number] {
  return [translation[0] * 0.1, translation[2] * 0.1, -translation[1] * 0.1];
}

function cadToThreeEuler(rotationDeg: [number, number, number]): [number, number, number] {
  return [
    rotationDeg[0] * Math.PI / 180,
    rotationDeg[2] * Math.PI / 180,
    -rotationDeg[1] * Math.PI / 180,
  ];
}

function payloadGeometry(payload: CadMeshPayload): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(payload.vertices), 3));
  geometry.setAttribute(
    'normal',
    new THREE.BufferAttribute(new Float32Array(payload.normals), 3),
  );
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(payload.triangles), 1));
  geometry.scale(0.1, 0.1, 0.1);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

const runtime = useThreeStageRuntime({
  watchSource: () => [props.items.map((item) => `${item.componentId}:${item.transform.translateMm.join(',')}:${item.transform.rotateDeg.join(',')}`).join('|')],
  cameraPosition: [42, 34, 46],
  cameraTarget: [0, 3, 0],
  minDistance: 8,
  maxDistance: 180,
  mouseButtons: {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.ROTATE,
    RIGHT: THREE.MOUSE.PAN,
  },
  build: ({ group }) => {
    const grid = new THREE.GridHelper(60, 60, 0x7d919a, 0x3f4b52);
    group.add(grid);
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(34, 0.12, 34),
      new THREE.MeshStandardMaterial({ color: 0x263137, roughness: 0.9 }),
    );
    plate.position.y = -0.07;
    group.add(plate);
    props.items.forEach((item, index) => {
      const geometry = payloadGeometry(item.payload);
      const material = new THREE.MeshStandardMaterial({
        color: PALETTE[index % PALETTE.length],
        roughness: 0.58,
        metalness: 0.08,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geometry, material);
      const wrapper = new THREE.Group();
      wrapper.name = `assembly-component:${item.componentId}`;
      wrapper.position.set(...cadToThreeTranslation(item.transform.translateMm));
      const euler = cadToThreeEuler(item.transform.rotateDeg);
      wrapper.rotation.set(euler[0], euler[1], euler[2], 'XYZ');
      wrapper.add(mesh);
      if (item.payload.edgeLines.length) {
        const edgeGeometry = new THREE.BufferGeometry();
        edgeGeometry.setAttribute(
          'position',
          new THREE.BufferAttribute(new Float32Array(item.payload.edgeLines), 3),
        );
        edgeGeometry.scale(0.1, 0.1, 0.1);
        const edges = new THREE.LineSegments(
          edgeGeometry,
          new THREE.LineBasicMaterial({
            color: 0xd6e9e4,
            transparent: true,
            opacity: 0.42,
          }),
        );
        wrapper.add(edges);
      }
      group.add(wrapper);
    });
  },
});

const { canvas, status } = runtime;
</script>

<style scoped>
.cas { position: relative; width: 100%; height: 100%; min-height: 280px; overflow: hidden; background: radial-gradient(circle at 50% 36%, #35464b, #192125 68%); }
.cas-canvas { width: 100%; height: 100%; display: block; cursor: grab; touch-action: none; }
.cas-canvas:active { cursor: grabbing; }
.cas-empty, .cas-busy, .cas-error, .cas-fallback { position: absolute; z-index: 2; display: flex; align-items: center; gap: 8px; border: 1px solid rgba(173,201,201,.18); border-radius: 6px; color: #cbd9d8; background: rgba(30,40,44,.88); box-shadow: 0 7px 24px rgba(0,0,0,.22); font-size: 11px; }
.cas-empty { left: 50%; top: 50%; transform: translate(-50%, -50%); flex-direction: column; padding: 16px 22px; }
.cas-busy { left: 12px; top: 12px; padding: 7px 10px; }
.cas-busy span { width: 8px; height: 8px; border-radius: 99px; background: #58b59c; animation: pulse 0.8s ease-in-out infinite alternate; }
.cas-error { left: 12px; right: 12px; bottom: 12px; padding: 9px 11px; border-color: rgba(236,112,88,.55); color: #f3b3a0; background: rgba(75,29,23,.9); }
.cas-fallback { inset: 0; border: 0; border-radius: 0; flex-direction: column; justify-content: center; background: #1c262a; }
@keyframes pulse { from { opacity: .35; transform: scale(.8); } to { opacity: 1; transform: scale(1.15); } }
</style>

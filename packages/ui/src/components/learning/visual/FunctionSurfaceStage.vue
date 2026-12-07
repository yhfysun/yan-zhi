<script setup lang="ts">
import { computed } from 'vue';
import * as THREE from 'three';
import {
  surfaceHeight,
  type SurfaceParameters,
} from '@yan-zhi/shared';
import { useThreeStageRuntime } from './threeStageRuntime';

const props = defineProps<{
  parameters: SurfaceParameters;
}>();

const POINT_X = 1;
const POINT_Y = -0.8;
const pointHeight = computed(() =>
  surfaceHeight(props.parameters, { x: POINT_X, y: POINT_Y }),
);
const derivativeX = computed(() =>
  2 * props.parameters.curvature * POINT_X + props.parameters.cross * POINT_Y,
);
const derivativeY = computed(() =>
  -2 * props.parameters.curvature * POINT_Y + props.parameters.cross * POINT_X,
);

const runtime = useThreeStageRuntime({
  watchSource: () => props.parameters,
  cameraPosition: [8.8, 6.5, 9.8],
  cameraTarget: [0, 0, 0],
  minDistance: 5,
  maxDistance: 22,
  autoRotateSpeed: 0.28,
  build: ({ group }) => {
    group.add(buildSurface(), buildTangentPlane());
    group.add(new THREE.AxesHelper(3.4));
  },
});
const { canvas, host, status } = runtime;

function buildSurface(): THREE.Mesh {
  const segments = 48;
  const extent = 3;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= segments; row += 1) {
    const y = -extent + row / segments * extent * 2;
    for (let column = 0; column <= segments; column += 1) {
      const x = -extent + column / segments * extent * 2;
      positions.push(x, y, surfaceHeight(props.parameters, { x, y }));
    }
  }
  for (let row = 0; row < segments; row += 1) {
    for (let column = 0; column < segments; column += 1) {
      const current = row * (segments + 1) + column;
      const nextRow = current + segments + 1;
      indices.push(current, nextRow, current + 1, current + 1, nextRow, nextRow + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    color: 0x73518c,
    roughness: 0.56,
    metalness: 0.06,
    transparent: true,
    opacity: 0.7,
    side: THREE.DoubleSide,
  });
  return new THREE.Mesh(geometry, material);
}

function buildTangentPlane(): THREE.Group {
  const root = new THREE.Group();
  const z = pointHeight.value;
  const fx = derivativeX.value;
  const fy = derivativeY.value;
  const size = 0.92;
  const p = new THREE.Vector3(POINT_X, POINT_Y, z);
  const u = new THREE.Vector3(1, 0, fx).multiplyScalar(size);
  const v = new THREE.Vector3(0, 1, fy).multiplyScalar(size);
  const corners = [
    p.clone().sub(u).sub(v),
    p.clone().add(u).sub(v),
    p.clone().add(u).add(v),
    p.clone().sub(u).add(v),
  ];
  const geometry = new THREE.BufferGeometry().setFromPoints(corners);
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.computeVertexNormals();
  const plane = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      color: 0xd7b96a,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  root.add(plane);

  const tangentX = makeLine(
    p.clone().sub(new THREE.Vector3(1, 0, fx).multiplyScalar(1.45)),
    p.clone().add(new THREE.Vector3(1, 0, fx).multiplyScalar(1.45)),
    0xc96b50,
  );
  const tangentY = makeLine(
    p.clone().sub(new THREE.Vector3(0, 1, fy).multiplyScalar(1.45)),
    p.clone().add(new THREE.Vector3(0, 1, fy).multiplyScalar(1.45)),
    0x4a9a72,
  );
  root.add(tangentX, tangentY);
  root.add(new THREE.Mesh(
    new THREE.SphereGeometry(0.07, 18, 12),
    new THREE.MeshBasicMaterial({ color: 0x2c1d36 }),
  ).translateX(POINT_X).translateY(POINT_Y).translateZ(z));
  return root;
}

function makeLine(from: THREE.Vector3, to: THREE.Vector3, color: number): THREE.Line {
  return new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([from, to]),
    new THREE.LineBasicMaterial({ color, linewidth: 2 }),
  );
}
</script>

<template>
  <section class="function-surface-stage" aria-label="空间曲面与切平面">
    <header class="function-surface-head">
      <div>
        <span>空间曲面</span>
        <b>紫面为曲面，金色为局部切平面</b>
      </div>
      <p data-visual-summary>
        兴趣点 ({{ POINT_X }}, {{ POINT_Y }}, {{ pointHeight.toFixed(2) }}) ·
        fx = {{ derivativeX.toFixed(2) }} · fy = {{ derivativeY.toFixed(2) }}
      </p>
    </header>

    <div ref="host" class="function-surface-viewport">
      <canvas
        v-show="status !== 'fallback'"
        ref="canvas"
        tabindex="0"
        aria-label="可旋转缩放的空间曲面与切平面"
      ></canvas>
      <div v-if="status === 'loading'" class="surface-loading" role="status">
        正在建立曲面
      </div>
      <div v-else-if="status === 'fallback'" class="surface-fallback" data-visual-3d-fallback>
        <svg viewBox="0 0 420 260" role="img" aria-label="空间曲面二维投影示意">
          <defs>
            <pattern id="surface-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M24 0H0V24" fill="none" stroke="#d9d0df" stroke-width="1" />
            </pattern>
          </defs>
          <rect width="420" height="260" fill="url(#surface-grid)" />
          <path d="M40 170C120 30 182 34 210 128s92 88 170-40" fill="none" stroke="#73518c" stroke-width="5" />
          <path d="M68 148L340 112" stroke="#d0ae5a" stroke-width="3" />
          <circle cx="210" cy="128" r="7" fill="#fff" stroke="#2c1d36" stroke-width="3" />
        </svg>
        <p>当前环境使用二维投影，公式与偏导读数仍然完整保留。</p>
      </div>
    </div>

    <footer>
      <span>曲面：z = c(x² - y²) + sxy + k</span>
      <span>切平面只保留兴趣点附近的一阶变化</span>
    </footer>
  </section>
</template>

<style scoped src="./function-surface-stage.css"></style>

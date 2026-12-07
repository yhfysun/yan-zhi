<script setup lang="ts">
import * as THREE from 'three';
import {
  magneticFieldAt,
  type ElectromagneticParameters,
} from '@yan-zhi/shared';
import { useThreeStageRuntime } from './threeStageRuntime';

const props = defineProps<{
  parameters: ElectromagneticParameters;
}>();

const runtime = useThreeStageRuntime({
  watchSource: () => props.parameters,
  cameraPosition: [6.4, 5.2, 7.8],
  cameraTarget: [0, 0, 0],
  minDistance: 4.5,
  maxDistance: 16,
  autoRotateSpeed: 0.25,
  build: ({ group }) => {
    group.add(buildWire(), buildFieldRings());
  },
});
const { canvas, host, status } = runtime;

function buildWire(): THREE.Group {
  const root = new THREE.Group();
  const wire = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.045, 8, 18),
    new THREE.MeshStandardMaterial({
      color: 0xb87333,
      roughness: 0.34,
      metalness: 0.55,
      emissive: 0x321305,
      emissiveIntensity: 0.25,
    }),
  );
  wire.rotation.x = Math.PI / 2;
  root.add(wire);

  const direction = props.parameters.current >= 0 ? 1 : -1;
  const arrow = new THREE.ArrowHelper(
    new THREE.Vector3(0, 0, direction),
    new THREE.Vector3(0, 0, direction > 0 ? 2.1 : -2.1),
    1.25,
    0x2f7fa8,
    0.24,
    0.14,
  );
  root.add(arrow);
  return root;
}

function buildFieldRings(): THREE.Group {
  const root = new THREE.Group();
  const radii = [0.9, 1.65, 2.45];
  for (const [index, radius] of radii.entries()) {
    const z = -2.2 + index * 2.2;
    const points = Array.from({ length: 97 }, (_, pointIndex) => {
      const angle = pointIndex / 96 * Math.PI * 2;
      return new THREE.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius, z);
    });
    root.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({
        color: 0x3d79b7,
        transparent: true,
        opacity: 0.35 + index * 0.15,
      }),
    ));

    for (let arrowIndex = 0; arrowIndex < 8; arrowIndex += 1) {
      const angle = arrowIndex / 8 * Math.PI * 2;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      const field = magneticFieldAt(props.parameters, { x, y, z });
      const length = Math.max(0.12, Math.min(0.78, field.magnitude * 0.42));
      if (length < 0.13) continue;
      const direction = new THREE.Vector3(field.x, field.y, 0).normalize();
      const arrow = new THREE.ArrowHelper(
        direction,
        new THREE.Vector3(x, y, z),
        length,
        0x417fc0,
        Math.min(0.16, length * 0.32),
        Math.min(0.1, length * 0.2),
      );
      root.add(arrow);
    }
  }
  return root;
}
</script>

<template>
  <section class="electromagnetism-stage" aria-label="直导线磁场">
    <header class="electromagnetism-head">
      <div>
        <span>直导线磁场</span>
        <b>电流方向决定磁感线绕行方向</b>
      </div>
      <p data-visual-summary>
        电流 {{ parameters.current.toFixed(1) }} A · 右侧磁场
        {{ parameters.current >= 0 ? '向屏幕内' : '向屏幕外' }} ·
        距离越远，箭头越短
      </p>
    </header>

    <div ref="host" class="electromagnetism-viewport">
      <canvas
        v-show="status !== 'fallback'"
        ref="canvas"
        tabindex="0"
        aria-label="可旋转缩放的直导线磁场三维视图"
      ></canvas>
      <div v-if="status === 'loading'" class="electromagnetism-loading" role="status">
        正在建立磁场
      </div>
      <div v-else-if="status === 'fallback'" class="electromagnetism-fallback" data-visual-3d-fallback>
        <svg viewBox="0 0 420 280" role="img" aria-label="直导线磁场俯视示意">
          <defs>
            <marker id="em-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0 0L8 4L0 8Z" fill="#417fc0" />
            </marker>
          </defs>
          <circle cx="210" cy="140" r="48" fill="none" stroke="#417fc0" stroke-width="3" marker-end="url(#em-arrow)" />
          <circle cx="210" cy="140" r="88" fill="none" stroke="#417fc0" stroke-width="2" marker-end="url(#em-arrow)" />
          <circle cx="210" cy="140" r="126" fill="none" stroke="#417fc0" stroke-width="1.5" marker-end="url(#em-arrow)" />
          <circle cx="210" cy="140" r="11" fill="#b87333" />
          <path d="M210 112V62" stroke="#2f7fa8" stroke-width="5" marker-end="url(#em-arrow)" />
          <text x="244" y="132" fill="#315c7b" font-size="13">俯视磁感线</text>
        </svg>
        <p>当前环境使用俯视投影，右手定则和电流方向仍然完整保留。</p>
      </div>
    </div>

    <footer>
      <span>理想无限长直导线</span>
      <span>箭头长度表示同一截面上的相对磁场大小</span>
      <span>电流为正时，拇指指向 +z</span>
    </footer>
  </section>
</template>

<style scoped src="./electromagnetism-stage.css"></style>

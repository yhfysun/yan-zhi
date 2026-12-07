<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  transformLinearPoint,
  type LinearTransformParameters,
} from '@yan-zhi/shared';

const props = defineProps<{
  parameters: LinearTransformParameters;
}>();

const canvas = ref<HTMLCanvasElement | null>(null);
const stageHost = ref<HTMLElement | null>(null);
const status = ref<'loading' | 'ready' | 'fallback'>('loading');
let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let controls: OrbitControls | null = null;
let transformGroup: THREE.Group | null = null;
let animationFrame = 0;
let resizeObserver: ResizeObserver | null = null;

const rotationDegrees = computed(() => Math.round(props.parameters.rotation * 180 / Math.PI));
const fallbackXAxis = computed(() => transformLinearPoint(props.parameters, { x: 1, y: 0, z: 0 }));
const fallbackYAxis = computed(() => transformLinearPoint(props.parameters, { x: 0, y: 1, z: 0 }));

function initScene(): void {
  const element = canvas.value;
  if (!element || !stageHost.value) return;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: element,
      antialias: true,
      alpha: true,
      powerPreference: 'low-power',
    });
  } catch {
    status.value = 'fallback';
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setClearColor(0x000000, 0);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  camera.position.set(6.6, 5.2, 7.4);
  camera.lookAt(0, 0, 0);

  controls = new OrbitControls(camera, element);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.minDistance = 4;
  controls.maxDistance = 15;
  controls.target.set(0, 0, 0);
  controls.autoRotate = !(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false);
  controls.autoRotateSpeed = 0.35;

  const ambient = new THREE.AmbientLight(0xffffff, 1.6);
  const directional = new THREE.DirectionalLight(0xffffff, 2.1);
  directional.position.set(4, 8, 6);
  scene.add(ambient, directional);

  status.value = 'ready';
  resize();
}

function disposeGroup(group: THREE.Group | null): void {
  if (!group || !scene) return;
  group.traverse((node) => {
    if (node instanceof THREE.LineSegments) {
      node.geometry.dispose();
      if (Array.isArray(node.material)) node.material.forEach((material) => material.dispose());
      else node.material.dispose();
    }
    if (node instanceof THREE.ArrowHelper) {
      node.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          if (Array.isArray(child.material)) child.material.forEach((material) => material.dispose());
          else child.material.dispose();
        }
      });
    }
  });
  scene.remove(group);
}

function buildGridLines(transformed: boolean): THREE.LineSegments {
  const points: number[] = [];
  const limit = 5;
  for (let value = -limit; value <= limit; value += 1) {
    for (let index = -limit; index < limit; index += 1) {
      const next = index + 1;
      points.push(...linePoint(value, index, transformed), ...linePoint(value, next, transformed));
      points.push(...linePoint(index, value, transformed), ...linePoint(next, value, transformed));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const material = new THREE.LineBasicMaterial({
    color: transformed ? 0x5169a8 : 0x9ca8a5,
    transparent: true,
    opacity: transformed ? 0.95 : 0.22,
  });
  return new THREE.LineSegments(geometry, material);
}

function linePoint(x: number, y: number, transformed: boolean): number[] {
  if (!transformed) return [x, y, 0];
  const point = transformLinearPoint(props.parameters, { x, y, z: 0 });
  return [point.x, point.y, point.z];
}

function rebuildTransform(): void {
  if (!scene) return;
  disposeGroup(transformGroup);
  transformGroup = new THREE.Group();
  transformGroup.add(buildGridLines(false));
  transformGroup.add(buildGridLines(true));

  const axes = [
    { point: { x: 1, y: 0, z: 0 }, color: 0xb85b45 },
    { point: { x: 0, y: 1, z: 0 }, color: 0x3b8a66 },
    { point: { x: 0, y: 0, z: 1 }, color: 0x4d70aa },
  ];
  for (const axis of axes) {
    const transformed = transformLinearPoint(props.parameters, axis.point);
    const direction = new THREE.Vector3(transformed.x, transformed.y, transformed.z);
    if (direction.lengthSq() < 0.0001) continue;
    const length = direction.length();
    const arrow = new THREE.ArrowHelper(
      direction.normalize(),
      new THREE.Vector3(0, 0, 0),
      length,
      axis.color,
      Math.min(0.24, length * 0.2),
      Math.min(0.13, length * 0.12),
    );
    transformGroup.add(arrow);
  }
  scene.add(transformGroup);
  if (renderer && camera) renderer.render(scene, camera);
}

function renderFrame(): void {
  if (!renderer || !scene || !camera) return;
  controls?.update();
  renderer.render(scene, camera);
  animationFrame = requestAnimationFrame(renderFrame);
}

function resize(): void {
  if (!renderer || !camera || !stageHost.value) return;
  const rect = stageHost.value.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width));
  const height = Math.max(1, Math.round(rect.height));
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

onMounted(async () => {
  await nextTick();
  initScene();
  if (status.value === 'ready') {
    rebuildTransform();
    renderFrame();
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(resize);
      if (stageHost.value) resizeObserver.observe(stageHost.value);
    } else {
      window.addEventListener('resize', resize);
    }
  }
});

watch(() => props.parameters, () => {
  if (status.value === 'ready') rebuildTransform();
}, { deep: true });

onBeforeUnmount(() => {
  cancelAnimationFrame(animationFrame);
  resizeObserver?.disconnect();
  resizeObserver = null;
  window.removeEventListener('resize', resize);
  disposeGroup(transformGroup);
  transformGroup = null;
  controls?.dispose();
  controls = null;
  renderer?.dispose();
  renderer = null;
  scene = null;
  camera = null;
});
</script>

<template>
  <section class="visual-three-stage" aria-label="三维线性变换">
    <header class="visual-three-head">
      <div>
        <span>三维线性变换</span>
        <b>原网格与变换后网格重叠对照</b>
      </div>
      <p data-visual-summary>
        旋转 {{ rotationDegrees }}° · x 轴 ×{{ parameters.scaleX.toFixed(1) }} ·
        y 轴 ×{{ parameters.scaleY.toFixed(1) }} · 斜切 {{ parameters.shear.toFixed(1) }}
      </p>
    </header>

    <div ref="stageHost" class="visual-three-viewport">
      <canvas
        v-show="status !== 'fallback'"
        ref="canvas"
        tabindex="0"
        aria-label="可旋转缩放的线性变换三维视图"
      ></canvas>
      <div v-if="status === 'loading'" class="visual-three-loading" role="status">
        正在建立三维视图
      </div>
      <div v-else-if="status === 'fallback'" class="visual-three-fallback" data-visual-3d-fallback>
        <svg viewBox="0 0 340 240" role="img" aria-label="线性变换二维投影">
          <defs>
            <marker id="visual-three-arrow-x" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0 0L8 4L0 8Z" fill="#b85b45" />
            </marker>
            <marker id="visual-three-arrow-y" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0 0L8 4L0 8Z" fill="#3b8a66" />
            </marker>
          </defs>
          <g class="fallback-grid">
            <line v-for="value in [-4, -3, -2, -1, 1, 2, 3, 4]" :key="`fx-${value}`" :x1="170 + value * 28" y1="20" :x2="170 + value * 28" y2="220" />
            <line v-for="value in [-4, -3, -2, -1, 1, 2, 3, 4]" :key="`fy-${value}`" x1="30" :y1="120 + value * 22" x2="310" :y2="120 + value * 22" />
          </g>
          <line class="fallback-axis" x1="30" y1="120" x2="310" y2="120" />
          <line class="fallback-axis" x1="170" y1="20" x2="170" y2="220" />
          <line
            class="fallback-vector x"
            x1="170"
            y1="120"
            :x2="170 + fallbackXAxis.x * 42"
            :y2="120 - fallbackXAxis.y * 42"
            marker-end="url(#visual-three-arrow-x)"
          />
          <line
            class="fallback-vector y"
            x1="170"
            y1="120"
            :x2="170 + fallbackYAxis.x * 42"
            :y2="120 - fallbackYAxis.y * 42"
            marker-end="url(#visual-three-arrow-y)"
          />
          <circle cx="170" cy="120" r="5" />
        </svg>
        <p>当前环境使用二维投影。原点仍在中心，箭头表示两个基向量的去向。</p>
      </div>
    </div>

    <footer class="visual-three-foot">
      <span>浅色网格：原坐标</span>
      <span>深色网格：变换后坐标</span>
      <span>原点固定为 (0, 0, 0)</span>
    </footer>
  </section>
</template>

<style scoped>
.visual-three-stage {
  display: grid;
  min-height: 100%;
  grid-template-rows: auto minmax(320px, 1fr) auto;
  gap: 12px;
  padding: 16px;
  border: 1px solid color-mix(in srgb, #4c5f93 22%, var(--color-border, #d5ddda));
  border-radius: 8px;
  background:
    radial-gradient(circle at 50% 42%, color-mix(in srgb, #eceef7 70%, transparent), transparent 48%),
    var(--lv2-surface, #fff);
}

.visual-three-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.visual-three-head > div {
  display: grid;
  gap: 4px;
}

.visual-three-head span {
  color: var(--color-text-muted, #66736e);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .08em;
}

.visual-three-head b {
  color: var(--color-text, #17211e);
  font-size: 17px;
}

.visual-three-head p {
  max-width: 430px;
  margin: 0;
  color: #4c5f93;
  font-size: 12px;
  font-weight: 650;
  line-height: 1.7;
  text-align: right;
}

.visual-three-viewport {
  position: relative;
  display: grid;
  min-height: 320px;
  place-items: center;
  overflow: hidden;
  border: 1px solid #d9ddea;
  border-radius: 6px;
  background: #f9faff;
}

.visual-three-viewport canvas {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 320px;
  touch-action: none;
}

.visual-three-viewport canvas:focus-visible {
  outline: 2px solid #4c5f93;
  outline-offset: -3px;
}

.visual-three-loading {
  color: #66708c;
  font-size: 12px;
}

.visual-three-fallback {
  display: grid;
  width: 100%;
  min-height: 320px;
  grid-template-rows: minmax(240px, 1fr) auto;
  place-items: center;
  padding: 14px;
}

.visual-three-fallback svg {
  width: min(100%, 520px);
  min-height: 240px;
}

.fallback-grid line {
  stroke: #dde1ed;
}

.fallback-axis {
  stroke: #7f879d;
  stroke-width: 1.5;
}

.fallback-vector {
  stroke-width: 4;
  stroke-linecap: round;
}

.fallback-vector.x {
  stroke: #b85b45;
}

.fallback-vector.y {
  stroke: #3b8a66;
}

.visual-three-fallback circle {
  fill: #fff;
  stroke: #30384f;
  stroke-width: 3;
}

.visual-three-fallback p {
  margin: 0;
  color: #65708b;
  font-size: 12px;
  line-height: 1.7;
  text-align: center;
}

.visual-three-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
  color: #63708c;
  font-size: 11px;
}

.visual-three-foot span::before {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-right: 6px;
  border-radius: 50%;
  background: #7b88aa;
  content: '';
}

@media (max-width: 720px) {
  .visual-three-stage {
    min-height: auto;
    padding: 12px;
  }

  .visual-three-head {
    flex-direction: column;
  }

  .visual-three-head p {
    max-width: none;
    text-align: left;
  }

  .visual-three-viewport,
  .visual-three-viewport canvas {
    min-height: 260px;
  }
}
</style>

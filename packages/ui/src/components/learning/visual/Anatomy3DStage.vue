<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import * as THREE from 'three';
import { useThreeStageRuntime } from './threeStageRuntime';
import {
  disposeVisualModelObject,
  loadVisualModelObject,
  type VisualModelAsset,
} from './visualModelLibrary';

const props = withDefaults(defineProps<{
  model?: VisualModelAsset | null;
}>(), {
  model: null,
});

const emit = defineEmits<{
  'load-time': [id: string, value: number];
}>();

type AnatomyLayer = 'all' | 'skeleton' | 'organs';
type PartId =
  | 'skull' | 'spine' | 'ribs' | 'pelvis'
  | 'brain' | 'lungs' | 'heart' | 'liver'
  | 'stomach' | 'kidneys' | 'bladder';

type PartDefinition = {
  id: PartId;
  label: string;
  layer: Exclude<AnatomyLayer, 'all'>;
  position: [number, number, number];
  clue: string;
};

const LAYERS: readonly { id: AnatomyLayer; label: string }[] = [
  { id: 'all', label: '完整关系' },
  { id: 'skeleton', label: '骨骼层' },
  { id: 'organs', label: '器官层' },
];

const PARTS: readonly PartDefinition[] = [
  { id: 'skull', label: '颅骨', layer: 'skeleton', position: [0, 1.86, 0], clue: '保护脑，位于头颈部' },
  { id: 'spine', label: '脊柱', layer: 'skeleton', position: [0, 0.72, -0.08], clue: '身体中轴，连接胸廓与骨盆' },
  { id: 'ribs', label: '胸廓', layer: 'skeleton', position: [0, 1.05, 0], clue: '保护心与肺' },
  { id: 'pelvis', label: '骨盆', layer: 'skeleton', position: [0, -0.24, 0], clue: '连接脊柱与下肢' },
  { id: 'brain', label: '脑', layer: 'organs', position: [0, 1.88, 0.02], clue: '中枢神经系统，位于颅腔' },
  { id: 'lungs', label: '肺', layer: 'organs', position: [0, 1.12, 0], clue: '左右胸腔，随呼吸扩张' },
  { id: 'heart', label: '心脏', layer: 'organs', position: [0.12, 0.92, 0.18], clue: '胸腔中部偏左，推动血液循环' },
  { id: 'liver', label: '肝', layer: 'organs', position: [-0.36, 0.38, 0.04], clue: '右上腹，位于膈下' },
  { id: 'stomach', label: '胃', layer: 'organs', position: [0.38, 0.34, 0.06], clue: '左上腹，与食管和十二指肠相连' },
  { id: 'kidneys', label: '肾', layer: 'organs', position: [0, 0.02, -0.12], clue: '腹膜后，左右各一' },
  { id: 'bladder', label: '膀胱', layer: 'organs', position: [0, -0.58, 0.08], clue: '盆腔前部，储存尿液' },
] as const;

const activeLayer = ref<AnatomyLayer>('all');
const selectedPartId = ref<PartId>('heart');
const modelState = ref<'idle' | 'loading' | 'ready' | 'fallback'>('idle');
const modelFallbackReason = ref('');
let loadedModelRoot: THREE.Object3D | null = null;
let modelLoadToken = 0;
const selectedPart = computed(() =>
  PARTS.find((part) => part.id === selectedPartId.value) || PARTS[4],
);
const visibleParts = computed(() =>
  activeLayer.value === 'all' ? PARTS : PARTS.filter((part) => part.layer === activeLayer.value),
);
const labelledParts = computed(() => {
  const ids = activeLayer.value === 'all'
    ? [selectedPartId.value]
    : visibleParts.value.slice(0, 4).map((part) => part.id);
  return [...new Set(ids)]
    .map((id) => PARTS.find((part) => part.id === id))
    .filter((part): part is PartDefinition => !!part);
});
const modelSourceLabel = computed(() => {
  if (modelState.value === 'ready' && props.model) return `审核版 GLB · ${props.model.name}`;
  if (modelState.value === 'loading' && props.model) return `正在载入 ${props.model.name}`;
  if (modelState.value === 'fallback') return 'GLB 不可用 · 程序化降级';
  return '程序化教学图鉴';
});

const runtime = useThreeStageRuntime({
  watchSource: () => [activeLayer.value, selectedPartId.value],
  cameraPosition: [4.8, 3.2, 6.3],
  cameraTarget: [0, 0.55, 0],
  minDistance: 4.2,
  maxDistance: 11,
  autoRotateSpeed: 0.18,
  build: ({ group }) => {
    if (!loadedModelRoot) {
      group.add(buildBodyOutline());
      if (activeLayer.value !== 'organs') group.add(buildSkeleton());
      if (activeLayer.value !== 'skeleton') group.add(buildOrgans());
    }
    group.add(buildAnatomyLabels());
  },
});
const { canvas, host, status, setOverlay, rebuild } = runtime;

const MODEL_PART_ALIASES: Record<PartId, readonly string[]> = {
  skull: ['skull'],
  spine: ['spine_cervical', 'spine_thoracic', 'spine_lumbar'],
  ribs: ['ribs_l', 'ribs_r', 'sternum'],
  pelvis: ['pelvis'],
  brain: ['brain', 'cerebellum', 'brainstem'],
  lungs: ['lung_l', 'lung_r'],
  heart: ['heart'],
  liver: ['liver'],
  stomach: ['stomach'],
  kidneys: ['kidney_l', 'kidney_r'],
  bladder: ['bladder'],
};

const ORGAN_COLORS: Readonly<Record<string, number>> = {
  brain: 0xd7989c,
  cerebellum: 0xc98991,
  brainstem: 0xb97882,
  lung_l: 0xb3cfd9,
  lung_r: 0xb3cfd9,
  heart: 0xb34f5f,
  liver: 0x9b6852,
  stomach: 0xc89c6e,
  kidney_l: 0x8c5e63,
  kidney_r: 0x8c5e63,
  bladder: 0xc7b47c,
};

function disposeMaterials(materials: THREE.Material | THREE.Material[]): void {
  const list = Array.isArray(materials) ? materials : [materials];
  for (const material of list) material.dispose();
}

function modelSystemFor(node: THREE.Object3D): string {
  let current: THREE.Object3D | null = node;
  while (current) {
    if (['skin', 'skeleton', 'muscles', 'organs', 'vessels', 'nerves'].includes(current.name)) {
      return current.name;
    }
    current = current.parent;
  }
  return '';
}

function prepareModelScene(root: THREE.Object3D): THREE.Object3D {
  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(root);
  const size = bounds.getSize(new THREE.Vector3());
  if (!Number.isFinite(size.y) || size.y <= 0) {
    throw new Error('模型包围盒无效');
  }
  root.scale.multiplyScalar(3.3 / size.y);
  root.updateMatrixWorld(true);
  bounds.setFromObject(root);
  const center = bounds.getCenter(new THREE.Vector3());
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y += 0.55 - center.y;
  root.updateMatrixWorld(true);

  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const system = modelSystemFor(node);
    if (!system) return;
    const baseColor = system === 'skeleton'
      ? 0xd9d6bf
      : ORGAN_COLORS[node.name] ?? 0xb98683;
    disposeMaterials(node.material);
    const material = new THREE.MeshStandardMaterial({
      color: baseColor,
      emissive: 0x000000,
      roughness: system === 'skeleton' ? 0.68 : 0.5,
      metalness: 0.02,
      side: system === 'organs' ? THREE.DoubleSide : THREE.FrontSide,
    });
    node.material = material;
    node.userData.visualModelBaseColor = baseColor;
  });
  applyModelLayerVisibility(root);
  applyModelSelection(root);
  return root;
}

function applyModelLayerVisibility(root: THREE.Object3D = loadedModelRoot as THREE.Object3D): void {
  if (!root) return;
  const visibility: Record<string, boolean> = {
    skin: false,
    skeleton: activeLayer.value !== 'organs',
    muscles: false,
    organs: activeLayer.value !== 'skeleton',
    vessels: false,
    nerves: false,
  };
  for (const [name, visible] of Object.entries(visibility)) {
    const object = root.getObjectByName(name);
    if (object) object.visible = visible;
  }
}

function applyModelSelection(root: THREE.Object3D = loadedModelRoot as THREE.Object3D): void {
  if (!root) return;
  const selectedAliases = MODEL_PART_ALIASES[selectedPartId.value];
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const standard = node.material instanceof THREE.MeshStandardMaterial ? node.material : null;
    if (!standard) return;
    const baseColor = Number(node.userData.visualModelBaseColor ?? 0xb98683);
    const selected = selectedAliases.includes(node.name);
    standard.color.setHex(selected ? 0xe89b45 : baseColor);
    standard.emissive.setHex(selected ? 0x5b2b08 : 0x000000);
    standard.emissiveIntensity = selected ? 0.65 : 0;
  });
}

async function loadSelectedModel(): Promise<void> {
  const token = ++modelLoadToken;
  if (status.value !== 'ready' || !props.model) {
    loadedModelRoot = null;
    modelState.value = 'idle';
    modelFallbackReason.value = '';
    setOverlay(null);
    rebuild();
    return;
  }

  modelState.value = 'loading';
  modelFallbackReason.value = '';
  try {
    const loaded = await loadVisualModelObject(props.model);
    if (token !== modelLoadToken) {
      disposeVisualModelObject(loaded.scene);
      return;
    }
    loadedModelRoot = prepareModelScene(loaded.scene);
    setOverlay(loadedModelRoot);
    modelState.value = 'ready';
    emit('load-time', props.model.id, loaded.loadTimeMs);
    rebuild();
  } catch (cause) {
    if (token !== modelLoadToken) return;
    loadedModelRoot = null;
    setOverlay(null);
    modelState.value = 'fallback';
    modelFallbackReason.value = cause instanceof Error ? cause.message : '模型载入失败';
    rebuild();
  }
}

watch(
  [() => props.model?.id, status],
  () => {
    void loadSelectedModel();
  },
  { immediate: true },
);

watch([activeLayer, selectedPartId], () => {
  applyModelLayerVisibility();
  applyModelSelection();
});

onBeforeUnmount(() => {
  modelLoadToken += 1;
  loadedModelRoot = null;
});

function buildBodyOutline(): THREE.Mesh {
  const geometry = new THREE.CapsuleGeometry(1.05, 2.15, 12, 28);
  geometry.scale(0.9, 1, 0.5);
  const body = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color: 0xd8e2df,
      transparent: true,
      opacity: 0.13,
      roughness: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  body.position.y = 0.45;
  return body;
}

function buildSkeleton(): THREE.Group {
  const group = new THREE.Group();
  group.add(sphere('skull', [0, 1.86, 0], 0.33, 0xd9d6bf));
  group.add(cylinder('spine', [0, 0.72, -0.08], 0.085, 2.15, 0xd9d6bf));
  for (const [index, radius] of [0.65, 0.58, 0.49].entries()) {
    group.add(torus('ribs', [0, 1.28 - index * 0.3, 0], radius, 0.035, 0xd9d6bf));
  }
  group.add(torus('pelvis', [0, -0.24, 0], 0.5, 0.08, 0xd9d6bf));
  group.add(cylinder('spine', [-0.48, -0.62, 0], 0.07, 1.0, 0xd9d6bf).rotateZ(-0.08));
  group.add(cylinder('spine', [0.48, -0.62, 0], 0.07, 1.0, 0xd9d6bf).rotateZ(0.08));
  return group;
}

function buildOrgans(): THREE.Group {
  const group = new THREE.Group();
  group.add(sphere('brain', [0, 1.88, 0.02], 0.25, 0xd7989c));
  const leftLung = sphere('lungs', [-0.34, 1.12, 0], 0.35, 0xb3cfd9);
  leftLung.scale.set(0.7, 1, 1);
  group.add(leftLung);
  const rightLung = sphere('lungs', [0.34, 1.12, 0], 0.35, 0xb3cfd9);
  rightLung.scale.set(0.7, 1, 1);
  group.add(rightLung);
  group.add(sphere('heart', [0.12, 0.92, 0.18], 0.24, 0xb34f5f));
  const liver = sphere('liver', [-0.36, 0.38, 0.04], 0.4, 0x9b6852);
  liver.scale.set(1, 1, 0.62);
  group.add(liver);
  const stomach = sphere('stomach', [0.38, 0.34, 0.06], 0.27, 0xc89c6e);
  stomach.scale.set(1, 0.75, 1);
  group.add(stomach);
  const leftKidney = sphere('kidneys', [-0.48, 0.02, -0.12], 0.2, 0x8c5e63);
  leftKidney.scale.set(1, 1.35, 1);
  group.add(leftKidney);
  const rightKidney = sphere('kidneys', [0.48, 0.02, -0.12], 0.2, 0x8c5e63);
  rightKidney.scale.set(1, 1.35, 1);
  group.add(rightKidney);
  const bladder = sphere('bladder', [0, -0.58, 0.08], 0.22, 0xc7b47c);
  bladder.scale.set(1, 0.8, 1);
  group.add(bladder);
  return group;
}

function buildAnatomyLabels(): THREE.Group {
  const group = new THREE.Group();
  for (const part of labelledParts.value) {
    const selected = selectedPartId.value === part.id;
    const [x, y, z] = part.position;
    const offset = LABEL_OFFSETS[part.id];
    const label = makeTextSprite(part.label, selected);
    label.position.set(x + offset[0], y + offset[1], z + 0.2);
    group.add(label);
  }
  return group;
}

const LABEL_OFFSETS: Record<PartId, [number, number]> = {
  skull: [0.5, 0.34],
  spine: [-0.64, 0.06],
  ribs: [-0.92, 0.26],
  pelvis: [0.54, -0.24],
  brain: [0.46, 0.18],
  lungs: [-0.82, 0.14],
  heart: [0.42, 0.06],
  liver: [-0.92, -0.08],
  stomach: [0.78, -0.12],
  kidneys: [0.72, -0.3],
  bladder: [0.48, -0.24],
};

function makeTextSprite(text: string, selected: boolean): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = selected ? 'rgba(139, 76, 76, .96)' : 'rgba(42, 45, 44, .82)';
    context.beginPath();
    context.roundRect(4, 4, 248, 56, 14);
    context.fill();
    context.fillStyle = '#fff';
    context.font = '600 28px sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, 128, 33);
  }
  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(0.9, 0.225, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function materialFor(partId: PartId, fallback: number): THREE.Material {
  const selected = selectedPartId.value === partId;
  return new THREE.MeshStandardMaterial({
    color: selected ? 0xe89b45 : fallback,
    emissive: selected ? 0x5b2b08 : 0x000000,
    emissiveIntensity: selected ? 0.65 : 0,
    roughness: 0.52,
    metalness: 0.04,
  });
}

function sphere(partId: PartId, position: [number, number, number], radius: number, color: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 24, 16),
    materialFor(partId, color),
  );
  mesh.position.set(...position);
  return mesh;
}

function cylinder(
  partId: PartId,
  position: [number, number, number],
  radius: number,
  length: number,
  color: number,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, length, 16),
    materialFor(partId, color),
  );
  mesh.position.set(...position);
  return mesh;
}

function torus(
  partId: PartId,
  position: [number, number, number],
  radius: number,
  tube: number,
  color: number,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.TorusGeometry(radius, tube, 10, 48),
    materialFor(partId, color),
  );
  mesh.position.set(...position);
  mesh.rotation.x = Math.PI / 2;
  return mesh;
}
</script>

<template>
  <section class="anatomy-3d-stage" aria-label="人体三维图鉴">
    <header class="anatomy-3d-head">
      <div>
        <span>{{ modelSourceLabel }}</span>
        <b>{{ modelState === 'ready' ? '审核版 GLB 优先生成结构画面' : '程序化图鉴保持可用与可解释' }}</b>
      </div>
      <p data-visual-summary>
        {{ LAYERS.find((layer) => layer.id === activeLayer)?.label }} ·
        {{ selectedPart.label }}：{{ selectedPart.clue }}
      </p>
    </header>

    <nav class="anatomy-layer-tabs" aria-label="解剖图层">
      <button
        v-for="layer in LAYERS"
        :key="layer.id"
        type="button"
        :class="{ active: activeLayer === layer.id }"
        :aria-pressed="activeLayer === layer.id"
        @click="activeLayer = layer.id"
      >
        {{ layer.label }}
      </button>
    </nav>

    <div
      ref="host"
      class="anatomy-3d-viewport"
      :data-visual-model-source="modelState === 'ready' ? 'glb' : 'procedural'"
    >
      <canvas
        v-show="status !== 'fallback'"
        ref="canvas"
        tabindex="0"
        :aria-label="modelState === 'ready' ? '可旋转缩放的审核版 GLB 人体模型' : '可旋转缩放的程序化骨骼与器官三维模型'"
      ></canvas>
      <div v-if="status === 'loading'" class="anatomy-loading" role="status">
        正在建立人体图鉴
      </div>
      <div v-else-if="status === 'fallback'" class="anatomy-fallback" data-visual-3d-fallback>
        <svg viewBox="0 0 300 420" role="img" aria-label="人体与器官二维示意">
          <circle cx="150" cy="52" r="31" fill="none" stroke="#7d7770" stroke-width="4" />
          <path d="M150 84v156M108 122c18-16 66-16 84 0M150 240l-42 112M150 240l42 112" fill="none" stroke="#7d7770" stroke-width="8" />
          <ellipse cx="123" cy="165" rx="24" ry="44" fill="#b3cfd9" opacity=".75" />
          <ellipse cx="177" cy="165" rx="24" ry="44" fill="#b3cfd9" opacity=".75" />
          <circle cx="158" cy="178" r="20" fill="#b34f5f" />
          <ellipse cx="124" cy="230" rx="36" ry="22" fill="#9b6852" />
          <circle cx="183" cy="236" r="22" fill="#c89c6e" />
        </svg>
        <p>当前环境使用前视示意图，图层、标签和使用边界仍然完整保留。</p>
      </div>
      <div v-if="modelState === 'loading'" class="anatomy-model-notice" role="status">
        正在载入审核版 GLB；完成前暂时显示程序化图鉴
      </div>
      <div v-else-if="modelState === 'fallback'" class="anatomy-model-notice is-warning" role="status">
        GLB 未能载入，已保留程序化降级：{{ modelFallbackReason }}
      </div>
    </div>

    <div class="anatomy-part-list" role="list" aria-label="选择解剖结构">
      <button
        v-for="part in visibleParts"
        :key="part.id"
        type="button"
        :class="{ active: selectedPartId === part.id }"
        :aria-pressed="selectedPartId === part.id"
        @click="selectedPartId = part.id"
      >
        <b>{{ part.label }}</b>
        <small>{{ part.clue }}</small>
      </button>
    </div>

    <footer>
      <span>模型只用于方位和相邻关系</span>
      <span>不用于诊断、影像判读、穿刺或真实解剖操作</span>
      <span v-if="modelState === 'ready' && model">
        {{ model.license }} ·
        <a v-if="model.licenseUrl" :href="model.licenseUrl" target="_blank" rel="noreferrer">许可原文</a>
      </span>
    </footer>
    <p v-if="modelState === 'ready' && model" class="anatomy-model-attribution">
      {{ model.attribution }}
    </p>
  </section>
</template>

<style scoped src="./anatomy-3d-stage.css"></style>

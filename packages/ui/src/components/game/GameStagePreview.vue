<template>
  <div class="game-stage-preview" :class="[`is-${variant}`, { 'is-ready': ready, 'is-failed': failed }]">
    <canvas ref="canvasRef" class="game-stage-canvas" aria-label="游戏场景三维预演" />
    <div v-if="variant === 'chibi'" class="game-stage-battlefield" aria-hidden="true">
      <div class="battle-haze" />
      <i
        v-for="n in 8"
        :key="`ship-${n}`"
        class="battle-ship"
        :class="`is-ship-${n}`"
        :style="{ backgroundPosition: `${((n - 1) / 7) * 100}% 0` }"
      />
      <span
        v-for="n in 10"
        :key="`squad-${n}`"
        class="battle-squad"
        :class="`is-squad-${n}`"
        :style="{ backgroundPosition: `${((n - 1) % 4) * (100 / 3)}% 0` }"
      />
      <b v-for="n in 5" :key="`fire-${n}`" class="battle-fire" :class="`is-fire-${n}`" />
      <span v-for="n in 4" :key="`smoke-${n}`" class="battle-smoke" :class="`is-smoke-${n}`" />
      <em class="battle-title">长江水战 · 火攻临界</em>
    </div>
    <div class="game-stage-wash" aria-hidden="true" />
    <div v-if="label" class="game-stage-label">
      <span class="game-stage-kicker">3D PREVIS</span>
      <strong>{{ label }}</strong>
      <span>{{ caption }}</span>
    </div>
    <div class="game-stage-status" :class="{ 'is-live': ready }">
      <span />
      {{ ready ? '舞台已就绪' : failed ? '静态舞台' : '正在搭建舞台' }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type {
  DramaProject,
  DramaSceneComposition,
  DramaSceneProp,
  DramaShot,
} from '@yan-zhi/shared';

type StageVariant = 'chibi' | 'neon' | 'stars' | 'studio';

const props = withDefaults(defineProps<{
  variant?: StageVariant;
  label?: string;
  caption?: string;
  interactive?: boolean;
}>(), {
  variant: 'chibi',
  label: '',
  caption: '镜头、灯光与空间预演',
  interactive: true,
});

const canvasRef = ref<HTMLCanvasElement | null>(null);
const ready = ref(false);
const failed = ref(false);
let renderer: import('../drama/dramaSceneRenderer').DramaSceneRenderer | null = null;
let disposed = false;

const preset = computed(() => {
  if (props.variant === 'neon') {
    return {
      lightPreset: 'night-city',
      environmentPreset: 'night',
      spacePreset: 'room',
      stylePreset: 'cinematic',
      effectPreset: 'rain',
      props: [
        prop('road', 'road-panel', 0, 0.02, 0, 1.05),
        prop('lamp-a', 'streetlight', -2.8, 0, 1.8, 1),
        prop('lamp-b', 'streetlight', 2.8, 0, 1.4, 1),
        prop('sign-a', 'neon-sign', 1.6, 1.4, -2.2, 1),
        prop('car', 'sedan', -1.4, 0, -0.5, 0.72),
      ],
    } satisfies Partial<DramaSceneComposition>;
  }
  if (props.variant === 'stars') {
    return {
      lightPreset: 'cold-fog',
      environmentPreset: 'night',
      spacePreset: 'none',
      stylePreset: 'anime',
      effectPreset: 'dust',
      props: [
        prop('rock-a', 'rock', -2.4, 0, 0.7, 1.25),
        prop('rock-b', 'rock', 2.1, 0, -0.8, 0.9),
        prop('tree-a', 'pine-tree', -3.2, 0, -1.7, 1.1),
        prop('lantern-a', 'lantern', 0.4, 0, 1.4, 1.2),
      ],
    } satisfies Partial<DramaSceneComposition>;
  }
  if (props.variant === 'studio') {
    return {
      lightPreset: 'warm-interior',
      environmentPreset: 'studio',
      spacePreset: 'room',
      stylePreset: 'cinematic',
      effectPreset: 'none',
      props: [
        prop('desk', 'desk', 0, 0, -0.8, 1),
        prop('monitor', 'monitor', 0, 0, -1.2, 1),
        prop('chair', 'office-chair', 0.2, 0, 0.8, 1),
        prop('shelf', 'bookshelf', 2.7, 0, -1.7, 1),
      ],
    } satisfies Partial<DramaSceneComposition>;
  }
  return {
    lightPreset: 'carriage-lantern',
    environmentPreset: 'sunset',
    spacePreset: 'none',
    stylePreset: 'cinematic',
    effectPreset: 'dust',
    props: [
      prop('water-a', 'water-panel', 0, 0.01, 0.9, 1.4),
      prop('bridge', 'stone-bridge', 0.4, 0, -0.8, 1),
      prop('pavilion', 'pavilion', -2.6, 0, -1.3, 0.9),
      prop('fire', 'campfire', 2.1, 0, 0.4, 1),
      prop('pine', 'pine-tree', 2.9, 0, -1.8, 1.1),
    ],
  } satisfies Partial<DramaSceneComposition>;
});

function prop(
  id: string,
  kind: DramaSceneProp['kind'],
  x: number,
  y: number,
  z: number,
  scale: number,
): DramaSceneProp {
  return {
    id,
    kind,
    label: id,
    x,
    y,
    z,
    rotationY: 0,
    scale,
  };
}

function createComposition(): DramaSceneComposition {
  return {
    lightPreset: preset.value.lightPreset || 'warm-interior',
    environmentPreset: preset.value.environmentPreset || 'studio',
    spacePreset: preset.value.spacePreset || 'none',
    stylePreset: preset.value.stylePreset || 'cinematic',
    effectPreset: preset.value.effectPreset || 'none',
    outfitPresetId: 'default',
    props: preset.value.props || [],
    camera: {
      x: 5.2,
      y: 3.4,
      z: 5.8,
      targetX: 0,
      targetY: 0.8,
      targetZ: 0,
      fov: 38,
    },
  };
}

function createProject(): DramaProject {
  const now = Date.now();
  return {
    version: 1,
    id: 'game-stage-previs',
    title: props.label || '游戏舞台预演',
    logline: '',
    genre: 'game',
    artStyle: props.variant,
    targetPlatform: 'desktop',
    aspect: '16:9',
    fps: 60,
    createdAt: now,
    updatedAt: now,
    activeStage: 'script',
    selectedEpisodeId: '',
    selectedShotId: 'game-stage-shot',
    selectedCharacterId: '',
    selectedProposalId: '',
    proposalLocked: true,
    episodes: [],
    characters: [],
    scenes: [{
      id: 'game-stage-scene',
      name: props.label || '游戏舞台',
      time: 'night',
      light: 'cinematic',
      palette: 'teal',
      anchor: 'center',
      referenceStatus: 'missing',
    }],
    proposals: [],
  };
}

function createShot(): DramaShot {
  return {
    id: 'game-stage-shot',
    no: 1,
    title: props.label || '游戏舞台',
    duration: 8,
    shotSize: 'wide',
    action: '',
    dialogue: '',
    characterIds: [],
    sceneId: 'game-stage-scene',
    status: 'draft',
    stage: {
      location: props.label || '游戏舞台',
      notes: '',
      camera: {
        angle: 'low',
        movement: 'push-in',
        axis: 'center',
      },
      actors: [],
    },
  };
}

onMounted(async () => {
  const canvas = canvasRef.value;
  if (!canvas) return;
  // jsdom / 未启用 WebGL 的壳层直接显示静态舞台，避免把测试与低端设备拖进渲染器初始化。
  if (typeof WebGLRenderingContext === 'undefined' || /jsdom/i.test(navigator.userAgent)) {
    failed.value = true;
    return;
  }
  try {
    const { DramaSceneRenderer } = await import('../drama/dramaSceneRenderer');
    renderer = new DramaSceneRenderer(canvas, createProject(), createShot(), createComposition(), {
      onWarning: () => undefined,
    });
    await renderer.init();
    if (disposed) {
      await renderer.dispose();
      return;
    }
    if (!props.interactive) {
      renderer.updateComposition(createComposition());
    }
    ready.value = true;
  } catch {
    failed.value = true;
  }
});

onBeforeUnmount(() => {
  disposed = true;
  const current = renderer;
  renderer = null;
  void current?.dispose();
});
</script>

<style scoped>
.game-stage-preview {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 180px;
  overflow: hidden;
  isolation: isolate;
  background:
    radial-gradient(circle at 70% 22%, rgba(255, 184, 96, 0.18), transparent 28%),
    linear-gradient(145deg, #162229 0%, #0b1014 48%, #1c1820 100%);
}
.game-stage-preview::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  opacity: 0;
  background:
    linear-gradient(90deg, transparent 49.8%, rgba(104, 235, 211, 0.08) 50%, transparent 50.2%),
    linear-gradient(0deg, transparent 49.8%, rgba(104, 235, 211, 0.06) 50%, transparent 50.2%);
  background-size: 48px 48px;
  transition: opacity 0.35s ease;
}
.game-stage-preview.is-ready::before { opacity: 1; }
.game-stage-preview.is-neon {
  background:
    radial-gradient(circle at 76% 18%, rgba(44, 230, 215, 0.2), transparent 30%),
    radial-gradient(circle at 20% 72%, rgba(255, 95, 122, 0.15), transparent 28%),
    linear-gradient(145deg, #07151a 0%, #081015 50%, #11111c 100%);
}
.game-stage-battlefield {
  position: absolute;
  inset: 0;
  z-index: 1;
  overflow: hidden;
  pointer-events: none;
  background:
    linear-gradient(180deg, rgba(5, 11, 15, 0.1), rgba(5, 9, 12, 0.28)),
    url('../../assets/danmaku/ground.png') center / 100% 100%;
}
.game-stage-battlefield::before {
  content: '';
  position: absolute;
  inset: 38% -12% 20%;
  opacity: 0.42;
  background:
    repeating-linear-gradient(168deg, transparent 0 17px, rgba(146, 210, 235, 0.15) 18px 19px, transparent 20px 31px);
  animation: battle-river 4.6s linear infinite;
}
.battle-haze {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(circle at 50% 62%, rgba(255, 144, 77, 0.18), transparent 22%),
    linear-gradient(180deg, transparent 45%, rgba(9, 12, 13, 0.36) 100%);
}
.battle-ship {
  position: absolute;
  width: 68px;
  height: 68px;
  background: url('../../assets/danmaku/ships.png') 0 0 / 800% 100% no-repeat;
  filter: drop-shadow(0 5px 4px rgba(0, 0, 0, 0.48));
  transform-origin: 50% 75%;
  animation: battle-bob 2.8s ease-in-out infinite;
}
.battle-ship:nth-of-type(1) { left: 28%; top: 47%; transform: scale(0.86); animation-delay: -0.4s; }
.battle-ship:nth-of-type(2) { left: 46%; top: 43%; transform: scale(1.05); animation-delay: -1.2s; }
.battle-ship:nth-of-type(3) { left: 64%; top: 48%; transform: scale(0.94); animation-delay: -2s; }
.battle-ship:nth-of-type(4) { right: 7%; top: 59%; transform: scale(1.22); animation-delay: -0.8s; }
.battle-ship.is-ship-5 { left: 11%; top: 62%; transform: scale(1.08); animation-delay: -1.7s; }
.battle-ship.is-ship-6 { left: 42%; top: 67%; transform: scale(0.78); animation-delay: -0.2s; }
.battle-ship.is-ship-7 { right: 25%; top: 72%; transform: scale(0.7); animation-delay: -2.3s; }
.battle-ship.is-ship-8 { left: 57%; top: 35%; transform: scale(1.34); animation-delay: -1.1s; }
.battle-squad {
  position: absolute;
  width: 48px;
  height: 48px;
  background: url('../../assets/danmaku/squads.png') 0 0 / 400% 100% no-repeat;
  filter: drop-shadow(0 3px 3px rgba(0, 0, 0, 0.42));
  animation: battle-bob 2.2s ease-in-out infinite;
}
.battle-squad.is-squad-1 { left: 8%; top: 44%; }
.battle-squad.is-squad-2 { left: 14%; top: 51%; animation-delay: -0.3s; }
.battle-squad.is-squad-3 { left: 6%; top: 58%; animation-delay: -0.8s; }
.battle-squad.is-squad-4 { left: 23%; top: 55%; animation-delay: -1.2s; }
.battle-squad.is-squad-5 { right: 8%; top: 42%; animation-delay: -0.5s; }
.battle-squad.is-squad-6 { right: 14%; top: 51%; animation-delay: -0.9s; }
.battle-squad.is-squad-7 { right: 6%; top: 60%; animation-delay: -1.5s; }
.battle-squad.is-squad-8 { right: 24%; top: 55%; animation-delay: -0.2s; }
.battle-squad.is-squad-9 { left: 34%; top: 38%; animation-delay: -1.8s; }
.battle-squad.is-squad-10 { right: 34%; top: 36%; animation-delay: -1.1s; }
.battle-fire {
  position: absolute;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  opacity: 0.86;
  background:
    radial-gradient(circle at 48% 66%, #fff3b0 0 8%, #ffb243 22%, rgba(255, 72, 37, 0.78) 48%, transparent 71%);
  filter: blur(0.4px);
  animation: battle-fire 1.3s ease-in-out infinite alternate;
}
.battle-fire.is-fire-1 { left: 35%; top: 48%; }
.battle-fire.is-fire-2 { left: 52%; top: 45%; animation-delay: -0.4s; }
.battle-fire.is-fire-3 { right: 13%; top: 60%; transform: scale(1.28); animation-delay: -0.8s; }
.battle-fire.is-fire-4 { left: 18%; top: 64%; transform: scale(0.82); animation-delay: -1.1s; }
.battle-fire.is-fire-5 { right: 28%; top: 54%; transform: scale(0.72); animation-delay: -0.2s; }
.battle-smoke {
  position: absolute;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  opacity: 0.32;
  background: radial-gradient(circle, rgba(88, 82, 78, 0.8), transparent 68%);
  filter: blur(5px);
  animation: battle-smoke 5s ease-in-out infinite;
}
.battle-smoke.is-smoke-1 { left: 35%; top: 35%; }
.battle-smoke.is-smoke-2 { left: 51%; top: 31%; animation-delay: -1.3s; }
.battle-smoke.is-smoke-3 { right: 12%; top: 45%; animation-delay: -2.4s; }
.battle-smoke.is-smoke-4 { right: 33%; top: 42%; animation-delay: -3.6s; }
.battle-title {
  position: absolute;
  top: 20%;
  left: 50%;
  transform: translateX(-50%);
  color: rgba(255, 220, 154, 0.78);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 8px;
  font-style: normal;
  font-weight: 700;
  letter-spacing: 0.22em;
  text-shadow: 0 2px 12px rgba(0, 0, 0, 0.75);
  white-space: nowrap;
}
.game-stage-preview.is-stars {
  background:
    radial-gradient(circle at 50% 36%, rgba(131, 156, 255, 0.26), transparent 26%),
    linear-gradient(160deg, #070b1a, #090b16 55%, #05060d);
}
.game-stage-preview.is-studio {
  background:
    radial-gradient(circle at 30% 20%, rgba(255, 196, 127, 0.2), transparent 32%),
    linear-gradient(145deg, #201812, #121416 56%, #171a1e);
}
.game-stage-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  touch-action: none;
}
.game-stage-wash {
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  background:
    linear-gradient(180deg, rgba(4, 8, 11, 0.08) 0%, transparent 35%, rgba(3, 5, 8, 0.46) 100%),
    linear-gradient(90deg, rgba(3, 5, 8, 0.25), transparent 28%, transparent 72%, rgba(3, 5, 8, 0.2));
}
.game-stage-label {
  position: absolute;
  left: 18px;
  bottom: 18px;
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  max-width: calc(100% - 140px);
  color: #eff8f6;
  text-shadow: 0 1px 12px rgba(0, 0, 0, 0.7);
  pointer-events: none;
}
.game-stage-kicker {
  color: #79e5d2;
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.16em;
}
.game-stage-label strong {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 17px;
  line-height: 1.25;
}
.game-stage-label span:last-child {
  color: rgba(231, 244, 242, 0.64);
  font-size: 10px;
}
.game-stage-status {
  position: absolute;
  right: 14px;
  bottom: 14px;
  z-index: 4;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  color: rgba(232, 245, 242, 0.58);
  background: rgba(4, 9, 11, 0.58);
  backdrop-filter: blur(8px);
  font-size: 10px;
  pointer-events: none;
}
.game-stage-status span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #68757e;
}
.game-stage-status.is-live {
  color: #a8f1e5;
  border-color: rgba(97, 224, 205, 0.22);
}
.game-stage-status.is-live span {
  background: #5ddfc8;
  box-shadow: 0 0 0 3px rgba(93, 223, 200, 0.14);
}
.game-stage-preview.is-failed .game-stage-status span { background: #d2a052; }
@media (max-width: 720px) {
  .game-stage-label {
    left: 14px;
    bottom: 14px;
    max-width: calc(100% - 118px);
  }
  .game-stage-label strong { font-size: 15px; }
  .game-stage-status { right: 10px; bottom: 10px; }
}
@keyframes battle-river {
  from { transform: translate3d(-12px, 0, 0); }
  to { transform: translate3d(12px, 0, 0); }
}
@keyframes battle-bob {
  0%, 100% { translate: 0 0; }
  50% { translate: 0 -3px; }
}
@keyframes battle-fire {
  from { opacity: 0.64; scale: 0.88; }
  to { opacity: 0.98; scale: 1.12; }
}
@keyframes battle-smoke {
  0%, 100% { opacity: 0.18; translate: 0 2px; scale: 0.9; }
  50% { opacity: 0.4; translate: 4px -12px; scale: 1.24; }
}
</style>

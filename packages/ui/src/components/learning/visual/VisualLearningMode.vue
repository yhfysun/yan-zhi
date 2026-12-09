<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, type Component } from 'vue';
import { useRouter } from 'vue-router';
import {
  Activity,
  ArrowLeft,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Flame,
  Gamepad2,
  Gauge,
  HeartPulse,
  Layers,
  Magnet,
  Pause,
  Play,
  Presentation,
  RotateCcw,
  Settings2,
  Sparkles,
  Waves,
  X,
  Zap,
} from 'lucide-vue-next';
import {
  VISUAL_LEARNING_SCENES,
  getVisualLearningScene,
  CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES,
  type KnowledgeGameRef,
  type LinearTransformParameters,
  type ElectromagneticParameters,
  type CircuitMode,
  type BinomialParameters,
  type MagneticSuperpositionParameters,
  type OpticsParameters,
  type SurfaceParameters,
  type ThermalParameters,
  type VisualLearningSceneId,
  type VisualLearningSubject,
  type VisualModeActivity,
  type WaveParameters,
} from '@yan-zhi/shared';
import QuadraticStage from './QuadraticStage.vue';
import KinematicsStage from './KinematicsStage.vue';
import VisualThreeStage from './VisualThreeStage.vue';
import FunctionSurfaceStage from './FunctionSurfaceStage.vue';
import ElectromagnetismStage from './ElectromagnetismStage.vue';
import Anatomy3DStage from './Anatomy3DStage.vue';
import CircuitStage from './CircuitStage.vue';
import ProbabilityStage from './ProbabilityStage.vue';
import OpticsStage from './OpticsStage.vue';
import ThermalStage from './ThermalStage.vue';
import WaveStage from './WaveStage.vue';
import MagneticSuperpositionStage from './MagneticSuperpositionStage.vue';
import KnowledgeGameLab from '../v2/KnowledgeGameLab.vue';
import RhythmKnowledgeGameLab from '../v2/RhythmKnowledgeGameLab.vue';
import VisualModelLibrary from './VisualModelLibrary.vue';
import { useVisualModelLibrary } from './visualModelLibrary';

const props = withDefaults(defineProps<{
  embedded?: boolean;
  initialSubject?: VisualLearningSubject;
  initialSceneId?: VisualLearningSceneId;
  contextCourse?: string;
  sceneIds?: readonly VisualLearningSceneId[];
  activities?: readonly VisualModeActivity[];
  modeTitle?: string;
  modeDescription?: string;
  profileMode?: boolean;
  showAuthoringEntry?: boolean;
}>(), {
  embedded: false,
  initialSubject: undefined,
  initialSceneId: undefined,
  contextCourse: '',
  sceneIds: () => [],
  activities: () => [],
  modeTitle: '',
  modeDescription: '',
  profileMode: false,
  showAuthoringEntry: true,
});
const emit = defineEmits<{
  close: [];
}>();
const router = useRouter();

const COMPLETED_KEY = 'yz.learning.visual.completed.v1';
const SUBJECT_PREF_KEY = 'yz.visual-learning.subjects.v1';
const SCENE_PREF_KEY = 'yz.visual-learning.scenes.v1';
const ALL_SUBJECTS = ['数学', '物理', '医学'] as const;
type VisualSubject = VisualLearningSubject;
const modeRoot = ref<HTMLElement | null>(null);
const stageRoot = ref<HTMLElement | null>(null);
const selectedSceneId = ref<VisualLearningSceneId | null>(null);
const selectedGameRef = ref<KnowledgeGameRef | null>(null);

const GAME_ACTIVITY_META: Record<KnowledgeGameRef, {
  title: string;
  label: string;
  lab: Component;
}> = {
  'game.sorting-dispatch.v1': {
    title: CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES[0].title,
    label: '判断排序方法',
    lab: KnowledgeGameLab,
  },
  'game.rhythm-meter.v1': {
    title: CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES[1].title,
    label: '判断节拍时值',
    lab: RhythmKnowledgeGameLab,
  },
};
const selectedGame = computed(() =>
  selectedGameRef.value ? GAME_ACTIVITY_META[selectedGameRef.value] : null,
);
const activeSubject = ref<'全部' | VisualSubject>(props.initialSubject || '全部');
const enabledSubjects = ref<VisualSubject[]>(readEnabledSubjects());
const enabledSceneIds = ref<VisualLearningSceneId[]>(readEnabledScenes());
const subjectSettingsOpen = ref(false);
const stepIndex = ref(0);
const playing = ref(false);
const presentationMode = ref(false);
const kinematicsTime = ref(0);
const waveTime = ref(0);
const WAVE_PLAY_SPAN = 4;
const waveParameters = computed<WaveParameters>(() => ({ ...wave, time: waveTime.value }));
const rotationDegrees = ref(22);
let playTimer: ReturnType<typeof setInterval> | null = null;

const quadratic = reactive({ a: 1, h: 0, k: 0 });
const kinematics = reactive({
  initialPosition: 0,
  initialVelocity: 0,
  acceleration: 2,
  duration: 4,
  samples: 49,
});
const linearTransform = reactive({
  scaleX: 1.4,
  scaleY: 0.8,
  shear: 0,
  rotation: 0,
});
const surface = reactive<SurfaceParameters>({ curvature: 0.35, cross: 0.2, offset: 0 });
const electromagnetic = reactive<ElectromagneticParameters>({ current: 2, fieldScale: 0.5 });
const circuit = reactive<{
  mode: CircuitMode;
  voltage: number;
  resistance1: number;
  resistance2: number;
}>({
  mode: 'series',
  voltage: 12,
  resistance1: 2,
  resistance2: 4,
});
const probability = reactive<BinomialParameters>({ trials: 10, probability: 0.4 });
const optics = reactive<OpticsParameters>({ objectDistance: 30, focalLength: 10, objectHeight: 4 });
const thermal = reactive<ThermalParameters>({
  mass: 1,
  specificHeat: 4200,
  power: 1000,
  initialTemperature: 20,
  duration: 300,
});
const wave = reactive<WaveParameters>({
  amplitude: 0.5,
  wavelength: 2,
  frequency: 1,
  time: 0,
});
const superposition = reactive<MagneticSuperpositionParameters>({
  current1: 2,
  current2: 3,
  separation: 2,
  probeX: 0.8,
});
const completedScenes = ref<VisualLearningSceneId[]>(readCompletedScenes());
const {
  models: visualModels,
  activeModel: activeVisualModel,
  activeModelId,
  loadTimes: visualModelLoadTimes,
  loading: visualModelsLoading,
  busy: visualModelBusy,
  message: visualModelMessage,
  error: visualModelError,
  load: loadVisualModels,
  selectModel: selectVisualModel,
  importGlb: importVisualModel,
  approveModel: approveVisualModel,
  rejectModel: rejectVisualModel,
  removeModel: removeVisualModel,
  recordLoadTime: recordVisualModelLoadTime,
} = useVisualModelLibrary();

const selectedScene = computed(() =>
  selectedSceneId.value ? getVisualLearningScene(selectedSceneId.value) : null,
);
const currentStep = computed(() =>
  selectedScene.value?.steps[Math.min(stepIndex.value, selectedScene.value.steps.length - 1)] || null,
);
const sceneCompleted = computed(() =>
  !!selectedSceneId.value && completedScenes.value.includes(selectedSceneId.value),
);
const transformParameters = computed<LinearTransformParameters>(() => ({
  ...linearTransform,
  rotation: rotationDegrees.value * Math.PI / 180,
}));
const sceneSubjects = computed(() => [
  '全部' as const,
  ...ALL_SUBJECTS.filter((subject) => effectiveSubjects.value.includes(subject)),
]);
const profileSceneIds = computed(() => {
  const ordered = props.activities.length
    ? props.activities
      .filter((activity): activity is Extract<VisualModeActivity, { kind: 'scene' }> =>
        activity.kind === 'scene')
      .map((activity) => activity.sceneId)
    : [...props.sceneIds];
  const allowed = new Set<VisualLearningSceneId>(
    VISUAL_LEARNING_SCENES.map((scene) => scene.id),
  );
  return [...new Set(ordered.filter((id) => allowed.has(id)))];
});
const profileMode = computed(() =>
  props.profileMode || props.activities.length > 0 || profileSceneIds.value.length > 0);
const profileScenes = computed(() =>
  profileSceneIds.value.map((id) => getVisualLearningScene(id)),
);
const profileGameActivities = computed(() => {
  if (!profileMode.value) return [];
  const allowed = new Set<KnowledgeGameRef>(
    CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES.map((game) => game.gameRef),
  );
  return props.activities
    .filter((activity): activity is Extract<VisualModeActivity, { kind: 'knowledge-game' }> =>
      activity.kind === 'knowledge-game' && allowed.has(activity.gameRef),
    )
    .map((activity) => activity.gameRef);
});
const effectiveSubjects = computed<VisualSubject[]>(() => {
  if (profileMode.value) {
    return ALL_SUBJECTS.filter((subject) =>
      profileScenes.value.some((scene) => scene.subject === subject),
    );
  }
  return enabledSubjects.value;
});
const availableScenes = computed(() => {
  if (profileMode.value) return profileScenes.value;
  return VISUAL_LEARNING_SCENES.filter((scene) =>
    enabledSubjects.value.includes(scene.subject)
    && enabledSceneIds.value.includes(scene.id),
  );
});
const filteredScenes = computed(() =>
  activeSubject.value === '全部'
    ? availableScenes.value
    : availableScenes.value.filter((scene) => scene.subject === activeSubject.value),
);
const completedAvailableScenes = computed(() => {
  const available = new Set(availableScenes.value.map((scene) => scene.id));
  return completedScenes.value.filter((id) => available.has(id));
});

const SCENE_ICONS = {
  quadratic: Activity,
  kinematics: Gauge,
  'linear-transform': Box,
  surface: Activity,
  'electromagnetic-field': Magnet,
  'medical-anatomy': HeartPulse,
  circuit: Zap,
  'probability-distribution': Activity,
  optics: Sparkles,
  'thermal-transfer': Flame,
  'mechanical-wave': Waves,
  'magnetic-superposition': Layers,
} as const;

function readCompletedScenes(): VisualLearningSceneId[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(COMPLETED_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const allowed = new Set(VISUAL_LEARNING_SCENES.map((scene) => scene.id));
    return parsed.filter((item): item is VisualLearningSceneId => allowed.has(item));
  } catch {
    return [];
  }
}

function readEnabledSubjects(): VisualSubject[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SUBJECT_PREF_KEY) || '[]');
    if (!Array.isArray(parsed)) return [...ALL_SUBJECTS];
    const allowed = new Set<string>(ALL_SUBJECTS);
    const enabled = parsed.filter((item): item is VisualSubject => typeof item === 'string' && allowed.has(item));
    return enabled.length ? enabled : [...ALL_SUBJECTS];
  } catch {
    return [...ALL_SUBJECTS];
  }
}

function readEnabledScenes(): VisualLearningSceneId[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SCENE_PREF_KEY) || '[]');
    if (!Array.isArray(parsed)) return VISUAL_LEARNING_SCENES.map((scene) => scene.id);
    const allowed = new Set<VisualLearningSceneId>(VISUAL_LEARNING_SCENES.map((scene) => scene.id));
    const enabled = parsed.filter((item): item is VisualLearningSceneId =>
      typeof item === 'string' && allowed.has(item as VisualLearningSceneId),
    );
    return enabled.length ? enabled : VISUAL_LEARNING_SCENES.map((scene) => scene.id);
  } catch {
    return VISUAL_LEARNING_SCENES.map((scene) => scene.id);
  }
}

function toggleSubject(subject: VisualSubject): void {
  if (profileMode.value) return;
  const enabled = enabledSubjects.value.includes(subject);
  if (enabled && enabledSubjects.value.length === 1) return;
  enabledSubjects.value = enabled
    ? enabledSubjects.value.filter((item) => item !== subject)
    : [...enabledSubjects.value, subject];
  if (activeSubject.value !== '全部' && !enabledSubjects.value.includes(activeSubject.value)) {
    activeSubject.value = '全部';
  }
  try {
    localStorage.setItem(SUBJECT_PREF_KEY, JSON.stringify(enabledSubjects.value));
  } catch {
    // 配置只影响本机范围选择，不阻塞学习。
  }
}

function toggleScene(sceneId: VisualLearningSceneId): void {
  if (profileMode.value) return;
  const enabled = enabledSceneIds.value.includes(sceneId);
  if (enabled && enabledSceneIds.value.length === 1) return;
  enabledSceneIds.value = enabled
    ? enabledSceneIds.value.filter((item) => item !== sceneId)
    : [...enabledSceneIds.value, sceneId];
  try {
    localStorage.setItem(SCENE_PREF_KEY, JSON.stringify(enabledSceneIds.value));
  } catch {
    // 配置只影响本机场景可见范围。
  }
}

function persistCompletedScenes(): void {
  try {
    localStorage.setItem(COMPLETED_KEY, JSON.stringify(completedScenes.value));
  } catch {
    // 学习模式仍可继续；完成状态只是本机辅助记录。
  }
}

function resetSceneParameters(sceneId: VisualLearningSceneId): void {
  stopPlayback();
  stepIndex.value = 0;
  if (sceneId === 'quadratic') {
    Object.assign(quadratic, { a: 1, h: 0, k: 0 });
  }
  if (sceneId === 'kinematics') {
    Object.assign(kinematics, {
      initialPosition: 0,
      initialVelocity: 0,
      acceleration: 2,
      duration: 4,
      samples: 49,
    });
    kinematicsTime.value = 0;
  }
  if (sceneId === 'linear-transform') {
    Object.assign(linearTransform, { scaleX: 1.4, scaleY: 0.8, shear: 0, rotation: 0 });
    rotationDegrees.value = 22;
  }
  if (sceneId === 'surface') {
    Object.assign(surface, { curvature: 0.35, cross: 0.2, offset: 0 });
  }
  if (sceneId === 'electromagnetic-field') {
    Object.assign(electromagnetic, { current: 2, fieldScale: 0.5 });
  }
  if (sceneId === 'circuit') {
    Object.assign(circuit, { mode: 'series', voltage: 12, resistance1: 2, resistance2: 4 });
  }
  if (sceneId === 'probability-distribution') {
    Object.assign(probability, { trials: 10, probability: 0.4 });
  }
  if (sceneId === 'optics') {
    Object.assign(optics, { objectDistance: 30, focalLength: 10, objectHeight: 4 });
  }
  if (sceneId === 'thermal-transfer') {
    Object.assign(thermal, {
      mass: 1,
      specificHeat: 4200,
      power: 1000,
      initialTemperature: 20,
      duration: 300,
    });
  }
  if (sceneId === 'mechanical-wave') {
    Object.assign(wave, { amplitude: 0.5, wavelength: 2, frequency: 1, time: 0 });
    waveTime.value = 0;
  }
  if (sceneId === 'magnetic-superposition') {
    Object.assign(superposition, { current1: 2, current2: 3, separation: 2, probeX: 0.8 });
  }
}

async function openScene(sceneId: VisualLearningSceneId): Promise<void> {
  selectedGameRef.value = null;
  selectedSceneId.value = sceneId;
  resetSceneParameters(sceneId);
  await nextTick();
  stageRoot.value?.focus({ preventScroll: true });
}

async function openGame(gameRef: KnowledgeGameRef): Promise<void> {
  stopPlayback();
  selectedSceneId.value = null;
  selectedGameRef.value = gameRef;
  await nextTick();
  stageRoot.value?.focus({ preventScroll: true });
}

async function showOverview(): Promise<void> {
  stopPlayback();
  presentationMode.value = false;
  selectedSceneId.value = null;
  selectedGameRef.value = null;
  await nextTick();
  modeRoot.value?.focus({ preventScroll: true });
}

function closeMode(): void {
  stopPlayback();
  presentationMode.value = false;
  emit('close');
}

function openAuthoring(): void {
  void router.push('/visual-mode-author');
}

function resetCurrentScene(): void {
  if (selectedSceneId.value) resetSceneParameters(selectedSceneId.value);
}

function previousStep(): void {
  stepIndex.value = Math.max(0, stepIndex.value - 1);
}

function nextStep(): void {
  if (!selectedScene.value) return;
  if (stepIndex.value >= selectedScene.value.steps.length - 1) {
    completeScene();
    return;
  }
  stepIndex.value += 1;
}

function completeScene(): void {
  if (!selectedSceneId.value) return;
  if (!completedScenes.value.includes(selectedSceneId.value)) {
    completedScenes.value = [...completedScenes.value, selectedSceneId.value];
    persistCompletedScenes();
  }
}

function stopPlayback(): void {
  playing.value = false;
  if (playTimer) clearInterval(playTimer);
  playTimer = null;
}

function togglePlayback(): void {
  if (playing.value) {
    stopPlayback();
    return;
  }
  const playsWave = selectedSceneId.value === 'mechanical-wave';
  if (playsWave) {
    if (waveTime.value >= WAVE_PLAY_SPAN) waveTime.value = 0;
  } else if (kinematicsTime.value >= kinematics.duration) {
    kinematicsTime.value = 0;
  }
  playing.value = true;
  playTimer = setInterval(() => {
    if (playsWave) {
      waveTime.value = Math.min(WAVE_PLAY_SPAN, waveTime.value + 0.04);
      if (waveTime.value >= WAVE_PLAY_SPAN) stopPlayback();
      return;
    }
    kinematicsTime.value = Math.min(kinematics.duration, kinematicsTime.value + 0.04);
    if (kinematicsTime.value >= kinematics.duration) stopPlayback();
  }, 40);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (presentationMode.value) {
    event.preventDefault();
    presentationMode.value = false;
    return;
  }
  if (selectedSceneId.value || selectedGameRef.value) {
    event.preventDefault();
    void showOverview();
  } else if (!props.embedded) {
    event.preventDefault();
    closeMode();
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  modeRoot.value?.focus({ preventScroll: true });
  void loadVisualModels();
  if (props.initialSubject && !enabledSubjects.value.includes(props.initialSubject)) {
    enabledSubjects.value = [...enabledSubjects.value, props.initialSubject];
  }
  if (!profileMode.value && props.initialSceneId && !enabledSceneIds.value.includes(props.initialSceneId)) {
    enabledSceneIds.value = [...enabledSceneIds.value, props.initialSceneId];
  }
  if (
    props.initialSceneId
    && availableScenes.value.some((scene) => scene.id === props.initialSceneId)
  ) {
    void openScene(props.initialSceneId);
  }
});

onBeforeUnmount(() => {
  stopPlayback();
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <section
    ref="modeRoot"
    class="visual-learning-mode"
    :class="{ 'is-scene': !!selectedScene || !!selectedGameRef, 'is-game': !!selectedGameRef, 'is-embedded': embedded, 'is-presentation': presentationMode }"
    :style="{
      '--visual-accent': selectedScene?.accent || '#2b6f77',
      '--visual-tint': selectedScene?.tint || '#e7f2f1',
    }"
    data-visual-mode
    tabindex="-1"
  >
    <template v-if="!selectedScene && !selectedGameRef">
      <header class="visual-mode-overview-head">
        <div class="visual-mode-brand">
          <span><Sparkles :size="18" /></span>
          <div>
            <b>{{ modeTitle || '视觉学习模式' }}</b>
            <small>{{ contextCourse ? `当前课程：${contextCourse}` : modeDescription || '图形、运动与三维空间' }}</small>
          </div>
        </div>
        <div class="visual-mode-head-tools">
          <button
            v-if="showAuthoringEntry && !profileMode"
            type="button"
            class="visual-author-open"
            @click="openAuthoring"
          >
            <Settings2 :size="16" /><span>模式作者台</span>
          </button>
          <button v-if="!embedded" type="button" class="visual-close" data-visual-close @click="closeMode">
            <X :size="17" /><span>退出视觉模式</span>
          </button>
        </div>
      </header>

      <main class="visual-mode-overview" data-visual-overview>
        <div class="visual-mode-intro">
          <div>
            <span>视觉实验台</span>
            <h1>场景总览</h1>
            <p>选择知识点进入单步实验；模型、参数、证据和降级状态集中在这里管理。</p>
          </div>
          <dl>
            <div><dt>场景</dt><dd>{{ availableScenes.length }}</dd></div>
            <div><dt>科目</dt><dd>{{ effectiveSubjects.length }}</dd></div>
            <div><dt>完成</dt><dd>{{ completedAvailableScenes.length }} / {{ availableScenes.length }}</dd></div>
          </dl>
        </div>

        <VisualModelLibrary
          :models="visualModels"
          :active-model-id="activeModelId"
          :load-times="visualModelLoadTimes"
          :loading="visualModelsLoading"
          :busy="visualModelBusy"
          :message="visualModelMessage"
          :error="visualModelError"
          @import-file="importVisualModel"
          @select="selectVisualModel"
          @approve="approveVisualModel"
          @reject="rejectVisualModel"
          @remove="removeVisualModel"
        />

        <section class="visual-scene-library" aria-labelledby="visual-scene-library-title">
          <header>
            <div>
              <span>实验场景</span>
              <h2 id="visual-scene-library-title">知识点与三维场景</h2>
            </div>
            <div v-if="!profileMode" class="visual-scene-library-actions">
              <button
                type="button"
                :aria-expanded="subjectSettingsOpen"
                @click="subjectSettingsOpen = !subjectSettingsOpen"
              >
                科目配置
              </button>
            </div>
          </header>
          <nav class="visual-subject-filter" aria-label="按科目筛选视觉场景">
            <button
              v-for="subject in sceneSubjects"
              :key="subject"
              type="button"
              :class="{ active: activeSubject === subject }"
              :aria-pressed="activeSubject === subject"
              @click="activeSubject = subject"
            >
              {{ subject }}
              <span>
                {{ subject === '全部'
                  ? availableScenes.length
                  : availableScenes.filter((scene) => scene.subject === subject).length }}
              </span>
            </button>
          </nav>
          <section v-if="!profileMode && subjectSettingsOpen" class="visual-subject-settings" aria-label="视觉学习科目配置">
            <div>
              <b>启用科目</b>
              <p>这里决定当前模式显示哪些科目的视觉场景，至少保留一个科目。</p>
            </div>
            <label v-for="subject in ALL_SUBJECTS" :key="subject">
              <input
                type="checkbox"
                :checked="enabledSubjects.includes(subject)"
                :disabled="enabledSubjects.length === 1 && enabledSubjects.includes(subject)"
                @change="toggleSubject(subject)"
              />
              <span>{{ subject }}</span>
              <small>{{ VISUAL_LEARNING_SCENES.filter((scene) => scene.subject === subject).length }} 个场景</small>
            </label>
            <div class="visual-scene-settings">
              <div>
                <b>启用场景</b>
                <p>可以进一步隐藏不需要的场景；课程上下文指定的场景会自动启用。</p>
              </div>
              <label
                v-for="scene in VISUAL_LEARNING_SCENES"
                :key="scene.id"
                :class="{ muted: !enabledSubjects.includes(scene.subject) }"
              >
                <input
                  type="checkbox"
                  :checked="enabledSceneIds.includes(scene.id)"
                  :disabled="!enabledSubjects.includes(scene.subject) || (enabledSceneIds.length === 1 && enabledSceneIds.includes(scene.id))"
                  @change="toggleScene(scene.id)"
                />
                <span>{{ scene.title }}</span>
                <small>{{ scene.subject }} · {{ scene.label }}</small>
              </label>
            </div>
          </section>
          <div class="visual-scene-list">
            <button
              v-for="scene in filteredScenes"
              :key="scene.id"
              type="button"
              class="visual-scene-entry"
              :class="{ completed: completedScenes.includes(scene.id) }"
              :data-visual-scene="scene.id"
              :style="{ '--scene-accent': scene.accent, '--scene-tint': scene.tint }"
              @click="openScene(scene.id)"
            >
              <span class="visual-scene-icon">
                <component :is="SCENE_ICONS[scene.id]" :size="24" />
              </span>
              <span class="visual-scene-copy">
                <small>{{ scene.subject }} · {{ scene.label }}</small>
                <b>{{ scene.title }}</b>
                <span>{{ scene.description }}</span>
              </span>
              <span class="visual-scene-meta">
                <i>{{ scene.kind === 'three' ? '3D' : scene.kind === 'simulation' ? '动态' : '2D' }}</i>
                <em v-if="completedScenes.includes(scene.id)"><Check :size="12" />已完成</em>
                <ChevronRight :size="18" />
              </span>
            </button>
          </div>
          <div v-if="profileGameActivities.length" class="visual-game-list">
            <button
              v-for="gameRef in profileGameActivities"
              :key="gameRef"
              type="button"
              class="visual-game-entry"
              :data-visual-game="gameRef"
              @click="openGame(gameRef)"
            >
              <span class="visual-scene-icon"><Gamepad2 :size="24" /></span>
              <span class="visual-scene-copy">
                <small>知识游戏 · {{ GAME_ACTIVITY_META[gameRef].label }}</small>
                <b>{{ GAME_ACTIVITY_META[gameRef].title }}</b>
                <span>用真实计分判断你的选择是否正确。</span>
              </span>
              <span class="visual-scene-meta">
                <i>游戏</i>
                <ChevronRight :size="18" />
              </span>
            </button>
          </div>
        </section>
      </main>
    </template>

    <template v-else-if="selectedScene">
      <header class="visual-mode-scene-head">
        <button type="button" class="visual-back" data-visual-back="overview" @click="showOverview">
          <ArrowLeft :size="17" /><span>场景库</span>
        </button>
        <div class="visual-scene-title">
          <span>{{ selectedScene.subject }} · {{ selectedScene.label }}</span>
          <b>{{ selectedScene.title }}</b>
        </div>
        <div class="visual-step-progress">
          <span>{{ stepIndex + 1 }} / {{ selectedScene.steps.length }}</span>
        </div>
        <button
          type="button"
          class="visual-presentation-toggle"
          :class="{ active: presentationMode }"
          :aria-pressed="presentationMode"
          @click="presentationMode = !presentationMode"
        >
          <Presentation :size="16" />
          <span>{{ presentationMode ? '退出演示' : '演示' }}</span>
        </button>
        <button v-if="!embedded" type="button" class="visual-close" data-visual-close @click="closeMode">
          <X :size="17" /><span>退出</span>
        </button>
      </header>

      <main class="visual-mode-workbench">
        <aside class="visual-step-rail" aria-label="当前场景学习步骤">
          <header>
            <span>本课步骤</span>
            <b>{{ selectedScene.steps.length }} 步</b>
          </header>
          <nav>
            <button
              v-for="(step, index) in selectedScene.steps"
              :key="step.title"
              type="button"
              :class="{ active: index === stepIndex, passed: index < stepIndex }"
              :aria-current="index === stepIndex ? 'step' : undefined"
              @click="stepIndex = index"
            >
              <i>{{ String(index + 1).padStart(2, '0') }}</i>
              <span>
                <b :data-visual-step-title="index === stepIndex ? step.title : undefined">{{ step.title }}</b>
                <small>{{ index === stepIndex ? step.body : step.observe }}</small>
              </span>
            </button>
          </nav>
        </aside>

        <section ref="stageRoot" class="visual-step-surface" tabindex="-1" data-visual-stage-root>
          <p class="visual-step-inline" data-visual-step-body>{{ currentStep?.body }}</p>
          <div class="visual-stage-frame" :data-visual-stage="selectedScene.id">
            <QuadraticStage v-if="selectedScene.id === 'quadratic'" :parameters="quadratic" />
            <KinematicsStage
              v-else-if="selectedScene.id === 'kinematics'"
              :parameters="kinematics"
              :time="kinematicsTime"
            />
            <VisualThreeStage
              v-else-if="selectedScene.id === 'linear-transform'"
              :parameters="transformParameters"
            />
            <FunctionSurfaceStage
              v-else-if="selectedScene.id === 'surface'"
              :parameters="surface"
            />
            <ElectromagnetismStage
              v-else-if="selectedScene.id === 'electromagnetic-field'"
              :parameters="electromagnetic"
            />
            <Anatomy3DStage
              v-else-if="selectedScene.id === 'medical-anatomy'"
              :model="activeVisualModel"
              @load-time="recordVisualModelLoadTime"
            />
            <CircuitStage
              v-else-if="selectedScene.id === 'circuit'"
              :parameters="circuit"
            />
            <ProbabilityStage
              v-else-if="selectedScene.id === 'probability-distribution'"
              :parameters="probability"
            />
            <OpticsStage
              v-else-if="selectedScene.id === 'optics'"
              :parameters="optics"
            />
            <ThermalStage
              v-else-if="selectedScene.id === 'thermal-transfer'"
              :parameters="thermal"
            />
            <WaveStage
              v-else-if="selectedScene.id === 'mechanical-wave'"
              :parameters="waveParameters"
            />
            <MagneticSuperpositionStage
              v-else-if="selectedScene.id === 'magnetic-superposition'"
              :parameters="superposition"
            />
          </div>

          <section class="visual-controls" aria-label="场景参数">
            <header>
              <div>
                <span>参数控制</span>
                <b>{{ selectedScene.question }}</b>
              </div>
              <button type="button" @click="resetCurrentScene">
                <RotateCcw :size="15" />重置
              </button>
            </header>

            <template v-if="selectedScene.id === 'quadratic'">
              <label>
                <span>a <output>{{ quadratic.a.toFixed(1) }}</output></span>
                <input v-model.number="quadratic.a" data-visual-control="a" type="range" min="-3" max="3" step=".1" aria-label="二次函数参数 a" />
              </label>
              <label>
                <span>h <output>{{ quadratic.h.toFixed(1) }}</output></span>
                <input v-model.number="quadratic.h" data-visual-control="h" type="range" min="-4" max="4" step=".1" aria-label="二次函数参数 h" />
              </label>
              <label>
                <span>k <output>{{ quadratic.k.toFixed(1) }}</output></span>
                <input v-model.number="quadratic.k" data-visual-control="k" type="range" min="-6" max="6" step=".1" aria-label="二次函数参数 k" />
              </label>
            </template>

            <template v-else-if="selectedScene.id === 'kinematics'">
              <label>
                <span>初速度 <output>{{ kinematics.initialVelocity.toFixed(1) }} m/s</output></span>
                <input v-model.number="kinematics.initialVelocity" data-visual-control="initialVelocity" type="range" min="-6" max="6" step=".5" aria-label="初速度" />
              </label>
              <label>
                <span>加速度 <output>{{ kinematics.acceleration.toFixed(1) }} m/s²</output></span>
                <input v-model.number="kinematics.acceleration" data-visual-control="acceleration" type="range" min="-4" max="4" step=".5" aria-label="加速度" />
              </label>
              <label>
                <span>总时间 <output>{{ kinematics.duration.toFixed(1) }} s</output></span>
                <input v-model.number="kinematics.duration" data-visual-control="duration" type="range" min="2" max="8" step=".5" aria-label="总时间" />
              </label>
              <div class="visual-time-control">
                <button type="button" :aria-label="playing ? '暂停运动' : '播放运动'" @click="togglePlayback">
                  <Pause v-if="playing" :size="16" />
                  <Play v-else :size="16" />
                  <span>{{ playing ? '暂停' : '播放' }}</span>
                </button>
                <label>
                  <span>时间 <output>{{ kinematicsTime.toFixed(2) }} s</output></span>
                  <input
                    v-model.number="kinematicsTime"
                    data-visual-control="time"
                    type="range"
                    min="0"
                    :max="kinematics.duration"
                    step=".02"
                    aria-label="运动时间"
                    @input="stopPlayback"
                  />
                </label>
              </div>
            </template>

            <template v-else-if="selectedScene.id === 'linear-transform'">
              <label>
                <span>旋转 <output>{{ rotationDegrees }}°</output></span>
                <input v-model.number="rotationDegrees" data-visual-control="rotation" type="range" min="-180" max="180" step="1" aria-label="旋转变换角度" />
              </label>
              <label>
                <span>x 轴伸缩 <output>×{{ linearTransform.scaleX.toFixed(1) }}</output></span>
                <input v-model.number="linearTransform.scaleX" data-visual-control="scaleX" type="range" min=".4" max="2.2" step=".1" aria-label="x 轴伸缩" />
              </label>
              <label>
                <span>y 轴伸缩 <output>×{{ linearTransform.scaleY.toFixed(1) }}</output></span>
                <input v-model.number="linearTransform.scaleY" data-visual-control="scaleY" type="range" min=".4" max="2.2" step=".1" aria-label="y 轴伸缩" />
              </label>
              <label>
                <span>斜切 <output>{{ linearTransform.shear.toFixed(1) }}</output></span>
                <input v-model.number="linearTransform.shear" data-visual-control="shear" type="range" min="-1.2" max="1.2" step=".1" aria-label="斜切参数" />
              </label>
            </template>

            <template v-else-if="selectedScene.id === 'surface'">
              <label>
                <span>曲率 c <output>{{ surface.curvature.toFixed(2) }}</output></span>
                <input v-model.number="surface.curvature" data-visual-control="curvature" type="range" min="-.8" max=".8" step=".05" aria-label="曲面曲率" />
              </label>
              <label>
                <span>交叉项 s <output>{{ surface.cross.toFixed(2) }}</output></span>
                <input v-model.number="surface.cross" data-visual-control="cross" type="range" min="-.6" max=".6" step=".05" aria-label="曲面交叉项" />
              </label>
              <label>
                <span>高度 k <output>{{ surface.offset.toFixed(2) }}</output></span>
                <input v-model.number="surface.offset" data-visual-control="offset" type="range" min="-1" max="1" step=".05" aria-label="曲面高度偏移" />
              </label>
            </template>

            <template v-else-if="selectedScene.id === 'electromagnetic-field'">
              <label>
                <span>电流 I <output>{{ electromagnetic.current.toFixed(1) }} A</output></span>
                <input v-model.number="electromagnetic.current" data-visual-control="current" type="range" min="-4" max="4" step=".2" aria-label="导线电流" />
              </label>
              <label>
                <span>图示比例 <output>{{ electromagnetic.fieldScale.toFixed(2) }}</output></span>
                <input v-model.number="electromagnetic.fieldScale" data-visual-control="fieldScale" type="range" min=".2" max="1.2" step=".05" aria-label="磁场图示比例" />
              </label>
              <p class="visual-control-note">
                只反转电流时，磁感线方向反转；只改变图示比例时，方向不变。
              </p>
            </template>

            <template v-else-if="selectedScene.id === 'circuit'">
              <div class="visual-segmented-control" role="group" aria-label="电路连接方式">
                <button type="button" :class="{ active: circuit.mode === 'series' }" @click="circuit.mode = 'series'">串联</button>
                <button type="button" :class="{ active: circuit.mode === 'parallel' }" @click="circuit.mode = 'parallel'">并联</button>
              </div>
              <label>
                <span>电源电压 <output>{{ circuit.voltage.toFixed(1) }} V</output></span>
                <input v-model.number="circuit.voltage" data-visual-control="voltage" type="range" min="1" max="24" step=".5" aria-label="电源电压" />
              </label>
              <label>
                <span>R1 <output>{{ circuit.resistance1.toFixed(1) }} Ω</output></span>
                <input v-model.number="circuit.resistance1" data-visual-control="resistance1" type="range" min="1" max="20" step=".5" aria-label="电阻 R1" />
              </label>
              <label>
                <span>R2 <output>{{ circuit.resistance2.toFixed(1) }} Ω</output></span>
                <input v-model.number="circuit.resistance2" data-visual-control="resistance2" type="range" min="1" max="20" step=".5" aria-label="电阻 R2" />
              </label>
            </template>

            <template v-else-if="selectedScene.id === 'probability-distribution'">
              <label>
                <span>试验次数 n <output>{{ probability.trials }}</output></span>
                <input v-model.number="probability.trials" data-visual-control="trials" type="range" min="1" max="30" step="1" aria-label="试验次数" />
              </label>
              <label>
                <span>成功概率 p <output>{{ probability.probability.toFixed(2) }}</output></span>
                <input v-model.number="probability.probability" data-visual-control="probability" type="range" min=".05" max=".95" step=".01" aria-label="单次成功概率" />
              </label>
            </template>

            <template v-else-if="selectedScene.id === 'optics'">
              <label>
                <span>物距 do <output>{{ optics.objectDistance.toFixed(1) }} cm</output></span>
                <input v-model.number="optics.objectDistance" data-visual-control="objectDistance" type="range" min="2" max="60" step=".5" aria-label="物距" />
              </label>
              <label>
                <span>焦距 f <output>{{ optics.focalLength.toFixed(1) }} cm</output></span>
                <input v-model.number="optics.focalLength" data-visual-control="focalLength" type="range" min="5" max="20" step=".5" aria-label="焦距" />
              </label>
              <label>
                <span>物高 <output>{{ optics.objectHeight.toFixed(1) }} cm</output></span>
                <input v-model.number="optics.objectHeight" data-visual-control="objectHeight" type="range" min="2" max="8" step=".5" aria-label="物高" />
              </label>
            </template>

            <template v-else-if="selectedScene.id === 'thermal-transfer'">
              <label>
                <span>质量 m <output>{{ thermal.mass.toFixed(1) }} kg</output></span>
                <input v-model.number="thermal.mass" data-visual-control="mass" type="range" min="0.2" max="5" step=".1" aria-label="质量" />
              </label>
              <label>
                <span>比热容 c <output>{{ thermal.specificHeat.toFixed(0) }} J/(kg·°C)</output></span>
                <input v-model.number="thermal.specificHeat" data-visual-control="specificHeat" type="range" min="400" max="4500" step="100" aria-label="比热容" />
              </label>
              <label>
                <span>加热功率 P <output>{{ thermal.power.toFixed(0) }} W</output></span>
                <input v-model.number="thermal.power" data-visual-control="power" type="range" min="100" max="3000" step="100" aria-label="加热功率" />
              </label>
              <label>
                <span>初温 T0 <output>{{ thermal.initialTemperature.toFixed(0) }} °C</output></span>
                <input v-model.number="thermal.initialTemperature" data-visual-control="initialTemperature" type="range" min="0" max="90" step="1" aria-label="初始温度" />
              </label>
              <label>
                <span>加热时间 t <output>{{ thermal.duration.toFixed(0) }} s</output></span>
                <input v-model.number="thermal.duration" data-visual-control="duration" type="range" min="60" max="600" step="10" aria-label="加热时间" />
              </label>
            </template>

            <template v-else-if="selectedScene.id === 'mechanical-wave'">
              <label>
                <span>振幅 A <output>{{ wave.amplitude.toFixed(2) }} m</output></span>
                <input v-model.number="wave.amplitude" data-visual-control="amplitude" type="range" min="0.1" max="1" step=".05" aria-label="振幅" />
              </label>
              <label>
                <span>波长 λ <output>{{ wave.wavelength.toFixed(1) }} m</output></span>
                <input v-model.number="wave.wavelength" data-visual-control="wavelength" type="range" min="0.5" max="4" step=".1" aria-label="波长" />
              </label>
              <label>
                <span>频率 f <output>{{ wave.frequency.toFixed(1) }} Hz</output></span>
                <input v-model.number="wave.frequency" data-visual-control="frequency" type="range" min="0.5" max="4" step=".1" aria-label="频率" />
              </label>
              <div class="visual-time-control">
                <button type="button" :aria-label="playing ? '暂停传播' : '播放传播'" @click="togglePlayback">
                  <Pause v-if="playing" :size="16" />
                  <Play v-else :size="16" />
                  <span>{{ playing ? '暂停' : '播放' }}</span>
                </button>
                <label>
                  <span>时间 <output>{{ waveTime.toFixed(2) }} s</output></span>
                  <input
                    v-model.number="waveTime"
                    data-visual-control="waveTime"
                    type="range"
                    min="0"
                    :max="WAVE_PLAY_SPAN"
                    step=".02"
                    aria-label="波传播时间"
                    @input="stopPlayback"
                  />
                </label>
              </div>
            </template>

            <template v-else-if="selectedScene.id === 'magnetic-superposition'">
              <label>
                <span>电流 I1 <output>{{ superposition.current1.toFixed(1) }} A</output></span>
                <input v-model.number="superposition.current1" data-visual-control="current1" type="range" min="-4" max="4" step=".5" aria-label="导线一电流" />
              </label>
              <label>
                <span>电流 I2 <output>{{ superposition.current2.toFixed(1) }} A</output></span>
                <input v-model.number="superposition.current2" data-visual-control="current2" type="range" min="-4" max="4" step=".5" aria-label="导线二电流" />
              </label>
              <label>
                <span>间距 d <output>{{ superposition.separation.toFixed(1) }} m</output></span>
                <input v-model.number="superposition.separation" data-visual-control="separation" type="range" min="0.5" max="4" step=".1" aria-label="导线间距" />
              </label>
              <label>
                <span>探针位置 x <output>{{ superposition.probeX.toFixed(1) }} m</output></span>
                <input v-model.number="superposition.probeX" data-visual-control="probeX" type="range" min="-3" max="6" step=".1" aria-label="探针位置" />
              </label>
              <p class="visual-control-note">
                只反转其中一根电流时，零场点会从两导线之间移到外侧。
              </p>
            </template>

            <template v-else>
              <p class="visual-control-note">
                人体图鉴的图层与结构选择在三维画面内完成。空间关系只用于学习，不用于诊断或真实操作。
              </p>
            </template>
          </section>

          <section class="visual-step-check">
            <div>
              <span>完成检查</span>
              <p>{{ currentStep?.checkpoint }}</p>
            </div>
            <div>
              <span>本课产出</span>
              <p>{{ selectedScene.output }}</p>
            </div>
          </section>
        </section>

        <aside class="visual-evidence-rail">
          <section>
            <span>观察目标</span>
            <b>{{ currentStep?.observe }}</b>
          </section>
          <section>
            <span>操作边界</span>
            <p>{{ selectedScene.boundary }}</p>
          </section>
          <section>
            <span>降级方案</span>
            <p>{{ selectedScene.fallback }}</p>
          </section>
          <section>
            <span>来源</span>
            <p>{{ selectedScene.source }}</p>
          </section>
        </aside>
      </main>

      <footer class="visual-mode-footer">
        <p><b>{{ sceneCompleted ? '已完成' : '进行中' }}</b>{{ selectedScene.title }}</p>
        <div>
          <button type="button" :disabled="stepIndex === 0" @click="previousStep">
            <ChevronLeft :size="16" />上一步
          </button>
          <button
            v-if="!sceneCompleted || stepIndex < selectedScene.steps.length - 1"
            type="button"
            class="primary"
            @click="nextStep"
          >
            {{ stepIndex >= selectedScene.steps.length - 1 ? '完成本场景' : '下一步' }}
            <ChevronRight :size="16" />
          </button>
          <button v-else type="button" class="primary" @click="completeScene">
            <Check :size="16" />已完成
          </button>
        </div>
      </footer>
    </template>

    <template v-else-if="selectedGame && selectedGameRef">
      <header class="visual-mode-scene-head">
        <button type="button" class="visual-back" data-visual-back="overview" @click="showOverview">
          <ArrowLeft :size="17" /><span>活动库</span>
        </button>
        <div class="visual-scene-title">
          <span>知识游戏 · {{ selectedGame.label }}</span>
          <b>{{ selectedGame.title }}</b>
        </div>
        <button v-if="!embedded" type="button" class="visual-close" data-visual-close @click="closeMode">
          <X :size="17" /><span>退出</span>
        </button>
      </header>
      <main class="visual-mode-workbench visual-game-workbench">
        <section class="visual-game-stage" ref="stageRoot" tabindex="-1" aria-label="知识游戏">
          <component :is="selectedGame.lab" />
        </section>
      </main>
    </template>
  </section>
</template>

<style scoped src="./visual-learning-mode.css"></style>

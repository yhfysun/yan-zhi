<template>
  <div ref="rootRef" class="drama-studio" :class="{ 'is-embedded': embedded }" tabindex="-1" :role="embedded ? 'region' : 'dialog'" :aria-modal="embedded ? undefined : 'true'" aria-label="短剧制片台" @keydown.esc="closeStudio">
    <!-- ★ 头部只在浮层形态（剪辑页）渲染。独立模式（/director）下这条头是冗余的：
         「返回剪辑台」不属于本模式，标题由应用顶栏的模式下拉表达，
         关闭按钮在独立页里也没有意义。2026-12-02 用户实拍指出该头部应删除。 -->
    <header v-if="!embedded" class="drs-top">
      <button type="button" class="drs-back" :title="studioOpen ? '返回作品库' : '返回剪辑台'" @click="studioOpen ? backToLibrary() : closeStudio()">
        <ArrowLeft :size="15" />
        {{ studioOpen ? '作品库' : '剪辑台' }}
      </button>
      <span class="drs-brand">
        <Clapperboard :size="16" />
        短剧制片台
      </span>
      <span v-if="activeProject" class="drs-project-title">{{ activeProject.title }}</span>
      <span v-if="activeProject" class="drs-progress">{{ Math.round(projectProgress * 100) }}% 已通过</span>
      <span class="drs-spacer"></span>
      <button v-if="activeProject" type="button" class="drs-top-btn" @click="exportProject">
        <Download :size="14" />
        导出方案
      </button>
      <button type="button" class="drs-icon-btn" aria-label="关闭短剧制片台" title="关闭" @click="closeStudio">
        <X :size="16" />
      </button>
    </header>

    <main v-if="!studioOpen" class="drs-library">
      <div class="drs-library-head">
        <div>
          <h1>短剧作品</h1>
          <p>{{ projects.length }} 部作品。先建立剧集和资产，再进入分集生产与剪辑。</p>
        </div>
        <button type="button" class="drs-primary" @click="openNewProject">
          <Plus :size="14" />
          新建作品
        </button>
      </div>

      <div class="drs-works">
        <article v-for="project in projects" :key="project.id" class="drs-work" @click="openProject(project.id)">
          <div class="drs-cover" :style="{ '--work-color': project.characters[0]?.color || '#64748B' }">
            <span>{{ project.aspect }}</span>
            <strong>{{ project.episodes.length }}</strong>
            <small>集</small>
            <div class="drs-cover-rate">
              <i :style="{ width: `${dramaProjectProgress(project) * 100}%` }"></i>
            </div>
          </div>
          <div class="drs-work-copy">
            <div class="drs-work-title">
              <h2>{{ project.title }}</h2>
              <span>{{ DRAMA_STAGE_LABEL[project.activeStage] }}</span>
            </div>
            <p>{{ project.logline || '尚未填写作品简介。' }}</p>
            <div class="drs-work-meta">
              <span>{{ project.genre }}</span>
              <span>{{ project.episodes.flatMap((episode) => episode.shots).length }} 镜</span>
              <span>{{ timeAgo(project.updatedAt) }}</span>
            </div>
          </div>
          <ChevronRight :size="16" class="drs-work-arrow" />
          <button type="button" class="drs-delete" title="删除作品" @click.stop="deleteProject(project.id)">
            <X :size="13" />
          </button>
        </article>

        <button type="button" class="drs-new-work" @click="openNewProject">
          <Plus :size="22" />
          <strong>新建短剧作品</strong>
          <span>剧本、角色、场景和分集放在同一个项目里</span>
        </button>
      </div>

      <div class="drs-library-note">
        <Library :size="15" />
        <span>作品同步到服务端，本机保留离线缓存。AI 导演与制片台共用同一份剧集项目和镜头产物。</span>
      </div>
    </main>

    <section v-else-if="activeProject" class="drs-project">
      <div class="drs-project-head">
        <div class="drs-project-copy">
          <span>{{ activeProject.genre }} · {{ activeProject.artStyle }}</span>
          <input
            :value="activeProject.title"
            class="drs-project-name"
            aria-label="作品名称"
            @change="renameProject"
          />
          <p>{{ activeProject.logline || '尚未填写作品简介。' }}</p>
        </div>
        <dl class="drs-project-facts">
          <div><dt>剧集</dt><dd>{{ activeProject.episodes.length }}</dd></div>
          <div><dt>镜头</dt><dd>{{ allShotCount }}</dd></div>
          <div><dt>画幅</dt><dd>{{ activeProject.aspect }}</dd></div>
          <div><dt>制作配方</dt><dd>{{ activeProject.proposalLocked ? '已锁定' : '未锁定' }}</dd></div>
        </dl>
      </div>

      <nav class="drs-stage-tabs" role="tablist" aria-label="短剧制作阶段">
        <button
          v-for="item in STAGES"
          :key="item.key"
          type="button"
          role="tab"
          :aria-selected="activeProject.activeStage === item.key"
          :class="{ active: activeProject.activeStage === item.key }"
          @click="setStage(item.key)"
        >
          <component :is="item.icon" :size="14" />
          <span>{{ item.label }}</span>
          <small>{{ item.hint }}</small>
        </button>
      </nav>

      <DramaScriptStage
        v-if="activeProject.activeStage === 'script'"
        :project="activeProject"
        @select-episode="selectEpisode"
        @select-shot="selectShot"
        @select-character="selectCharacter"
        @patch-shot="patchShot"
        @patch-stage="patchStage"
        @open-scene-studio="openSceneStudio"
        @notify="notify"
      />
      <DramaAssetsStage
        v-else-if="activeProject.activeStage === 'assets'"
        :project="activeProject"
        @select-character="selectCharacter"
        @patch-character="patchCharacter"
        @select-variant="selectVariant"
        @add-variant="addVariant"
        @patch-scene="patchScene"
        @open-scene-studio="openSceneStudio"
      />
      <DramaProposalStage
        v-else-if="activeProject.activeStage === 'proposal'"
        :project="activeProject"
        :web-connectors="webConnectors"
        :selected-web-connector-id="selectedWebConnectorId"
        :selected-web-model-row-id="selectedWebModelRowId"
        @select-proposal="selectProposal"
        @toggle-lock="toggleProposalLock"
        @generate-proposal="generateProposal"
        @update:web-connector="selectWebConnector"
        @update:web-model="selectWebModel"
        @start-production="(channel) => startProduction(channel)"
      />
      <DramaEpisodesStage
        v-else
        :project="activeProject"
        :production-job="currentProductionJob"
        @select-episode="selectEpisode"
        @generate-episode="generateEpisode"
        @start-production="() => startProduction('agent')"
        @approve-shot="approveShot"
        @retry-shot="retryShot"
        @open-shot="openShot"
        @open-production="emit('open-production', $event)"
        @control-production="controlProduction"
      />
    </section>

    <div v-if="newProjectOpen" class="drs-dialog-mask" @click.self="newProjectOpen = false">
      <section class="drs-dialog" role="dialog" aria-modal="true" aria-labelledby="drama-new-title">
        <div class="drs-dialog-head">
          <div>
            <span>新作品</span>
            <h2 id="drama-new-title">建立剧集项目</h2>
          </div>
          <button type="button" aria-label="关闭" @click="newProjectOpen = false"><X :size="15" /></button>
        </div>
        <label class="drs-field">
          <span>作品名称</span>
          <input v-model="newProject.title" autofocus placeholder="例如：雾隐镇的来客" @keydown.enter="createProject" />
        </label>
        <div class="drs-dialog-grid">
          <label class="drs-field">
            <span>题材</span>
            <input v-model="newProject.genre" placeholder="都市悬疑" />
          </label>
          <label class="drs-field">
            <span>画幅</span>
            <select v-model="newProject.aspect">
              <option value="9:16">竖屏 9:16</option>
              <option value="16:9">横屏 16:9</option>
              <option value="1:1">方形 1:1</option>
            </select>
          </label>
        </div>
        <label class="drs-field">
          <span>美术风格</span>
          <input v-model="newProject.artStyle" placeholder="电影感写实，低饱和青灰与暖黄点光" />
        </label>
        <p>首版会创建一集、一名主角和一个主场景，后续在资产与剧本阶段继续补充。</p>
        <div class="drs-dialog-actions">
          <button type="button" class="drs-secondary" @click="newProjectOpen = false">取消</button>
          <button type="button" class="drs-primary" :disabled="!newProject.title.trim()" @click="createProject">创建作品</button>
        </div>
      </section>
    </div>

    <DramaSceneStudio
      v-if="sceneStudioShot && activeProject"
      :open="!!sceneStudioShotId"
      :project="activeProject"
      :shot="sceneStudioShot"
      @close="sceneStudioShotId = ''"
      @saved="applySceneRender"
      @composition-change="applySceneComposition"
      @actor-transform="applyActorTransform"
      @generate-video="generateShotVideo"
      @patch-scene="patchScene"
      @patch-character="patchCharacter"
      @notify="notify"
    />

    <transition name="drs-toast">
      <div v-if="toast" class="drs-toast" role="status">{{ toast }}</div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  ArrowLeft, BookOpen, ChevronRight, Clapperboard, Download, Library, ListVideo, Plus, Sparkles, Users, X,
} from 'lucide-vue-next';
import {
  DRAMA_STAGE_LABEL,
  createBlankDramaProject,
  createSeedDramaProjects,
  buildDramaEpisodePromptPack,
  buildDramaShotPromptPack,
  buildDramaShotPrompt,
  dramaProjectProgress,
  findDramaEpisode,
  findDramaShot,
  normalizeDramaProject,
  type DramaCharacter,
  type DramaEpisodeStatus,
  type DramaProject,
  type DramaProposalStatus,
  type DramaRenderReference,
  type DramaScene,
  type DramaSceneComposition,
  type DramaShot,
  type DramaShotStatus,
  type DramaStageKey,
  type DramaStageActor,
  type DramaStagePlan,
} from '@yan-zhi/shared';
import { api } from '../../api/client';
import DramaAssetsStage from './DramaAssetsStage.vue';
import DramaEpisodesStage from './DramaEpisodesStage.vue';
import DramaProposalStage from './DramaProposalStage.vue';
import DramaSceneStudio from './DramaSceneStudio.vue';
import DramaScriptStage from './DramaScriptStage.vue';

const STORAGE_KEY = 'yz:drama-projects:v1';
interface DramaWebConnectorOption {
  id: string;
  name: string;
  models: Array<{ id: string; modelId: string; name: string; type: string }>;
}
interface DramaProductionJobView {
  jobId: string;
  kind: string;
  status: string;
  title: string;
  conversationId: string;
  taskId?: string | null;
  progress?: number | null;
  artifactPaths?: string[];
  result?: {
    projectId?: string;
    episodeId?: string;
    handoffId?: string;
    completedShots?: number;
    totalShots?: number;
    outputCount?: number;
    costCny?: number;
    finalFile?: string;
  } | null;
  error?: string | null;
  controlCapabilities?: { pause?: boolean; resume?: boolean; cancel?: boolean } | null;
  createdAt?: number;
  startedAt?: number | null;
  updatedAt?: number;
  terminalAt?: number | null;
}
const props = defineProps<{
  webConnectors?: DramaWebConnectorOption[];
  /**
   * 内嵌模式（AI 导演独立模式 /director 使用）：本组件不再自己铺全屏浮层
   * （原先 `position: fixed; top: titlebar-h` 是为剪辑页浮层设计的），
   * 而是作为普通流式块填满父容器 —— 否则会和宿主视图的顶栏、侧栏重叠。
   */
  embedded?: boolean;
}>();
const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'start-production', payload: {
    projectId: string;
    episodeId: string;
    handoffId: string;
    retryShotId?: string;
    targetShotId?: string;
    title: string;
    episodeTitle: string;
    tier: string;
    estimatedCost: number;
    productionPack: string;
    previewPrompt: string;
    channel: 'agent' | 'web';
    webConnectorId?: string;
    webModelRowId?: string;
  }): void;
  (event: 'open-production', conversationId: string): void;
}>();

const STAGES = [
  { key: 'script' as const, label: '剧本', hint: '分集与分镜', icon: BookOpen },
  { key: 'assets' as const, label: '资产', hint: '角色与场景', icon: Users },
  { key: 'proposal' as const, label: '提案', hint: '试片与配方', icon: Sparkles },
  { key: 'episodes' as const, label: '分集', hint: '生产与审片', icon: ListVideo },
];

const rootRef = ref<HTMLElement | null>(null);
const projects = ref<DramaProject[]>([]);
const activeProjectId = ref('');
const studioOpen = ref(false);
const newProjectOpen = ref(false);
const selectedWebConnectorId = ref('');
const selectedWebModelRowId = ref('');
const toast = ref('');
const productionJobs = ref<DramaProductionJobView[]>([]);
const sceneStudioShotId = ref('');
const generationRuns = new Map<string, number>();
const timers = new Set<ReturnType<typeof setTimeout>>();
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let serverPersistTimer: ReturnType<typeof setTimeout> | null = null;
let serverProjectsReady = false;
let productionPollTimer: ReturnType<typeof setInterval> | null = null;
let isolatedUnderlay: HTMLElement | null = null;
let underlayPrevAriaHidden: string | null = null;
let underlayPrevInert: boolean | null = null;

const newProject = reactive({
  title: '',
  genre: '都市悬疑',
  artStyle: '电影感写实，低饱和青灰与暖黄点光',
  aspect: '9:16' as DramaProject['aspect'],
});

const activeProject = computed(() => projects.value.find((project) => project.id === activeProjectId.value));
const sceneStudioShot = computed(() => {
  if (!activeProject.value || !sceneStudioShotId.value) return null;
  return findDramaShot(activeProject.value, sceneStudioShotId.value) || null;
});
const projectProgress = computed(() => activeProject.value ? dramaProjectProgress(activeProject.value) : 0);
const allShotCount = computed(() => activeProject.value?.episodes.flatMap((episode) => episode.shots).length || 0);
const webConnectors = computed(() => props.webConnectors || []);
const selectedWebConnector = computed(() => webConnectors.value.find((connector) => connector.id === selectedWebConnectorId.value));
const selectedWebModels = computed(() => selectedWebConnector.value?.models || []);
const currentProductionJob = computed(() => {
  const jobId = activeProject.value?.productionHandoff?.jobId;
  return jobId ? productionJobs.value.find((job) => job.jobId === jobId) || null : null;
});
const productionJobTerminal = computed(() => ['completed', 'failed', 'cancelled', 'stalled'].includes(String(currentProductionJob.value?.status || '')));

watch(webConnectors, () => {
  if (!webConnectors.value.length) {
    selectedWebConnectorId.value = '';
    selectedWebModelRowId.value = '';
    return;
  }
  let saved: { connectorId?: string; modelRowId?: string } = {};
  try {
    saved = JSON.parse(localStorage.getItem('yz:webConnectorSelection') || '{}');
  } catch { /* 忽略坏缓存 */ }
  const connector = webConnectors.value.find((item) => item.id === saved.connectorId)
    || webConnectors.value.find((item) => /豆包/.test(item.name))
    || webConnectors.value[0];
  if (!connector) return;
  selectedWebConnectorId.value = connector.id;
  // ★ connector.models 可能为空（独立导演模式里连接器存在但未启用任何模型）——
  //   此前直接取 connector.models[0].id，空数组时抛 TypeError 导致整个制片台组件挂载失败
  //   （表现为 /director 页面全白）。空模型时保持空选择，生成器会走「无可用网页模型」提示。
  const models = connector.models || [];
  if (!models.length) {
    selectedWebModelRowId.value = '';
    return;
  }
  selectedWebModelRowId.value = models.some((model) => model.id === saved.modelRowId)
    ? String(saved.modelRowId)
    : models[0].id;
}, { immediate: true, deep: true });

onMounted(() => {
  isolatedUnderlay = document.querySelector<HTMLElement>('.clip-page');
  if (isolatedUnderlay) {
    underlayPrevAriaHidden = isolatedUnderlay.getAttribute('aria-hidden');
    underlayPrevInert = isolatedUnderlay.hasAttribute('inert');
    isolatedUnderlay.setAttribute('aria-hidden', 'true');
    isolatedUnderlay.setAttribute('inert', '');
  }
  document.body.classList.add('yz-drama-studio-open');
  projects.value = loadProjects();
  void syncServerProjects();
  productionPollTimer = setInterval(() => {
    if (studioOpen.value && activeProjectId.value) void refreshProductionJobs();
  }, 2000);
  void nextTick(() => rootRef.value?.focus());
});

onBeforeUnmount(() => {
  document.body.classList.remove('yz-drama-studio-open');
  if (isolatedUnderlay) {
    if (underlayPrevAriaHidden === null) isolatedUnderlay.removeAttribute('aria-hidden');
    else isolatedUnderlay.setAttribute('aria-hidden', underlayPrevAriaHidden);
    if (!underlayPrevInert) isolatedUnderlay.removeAttribute('inert');
  }
  isolatedUnderlay = null;
  underlayPrevAriaHidden = null;
  underlayPrevInert = null;
  for (const timer of timers) clearTimeout(timer);
  if (toastTimer) clearTimeout(toastTimer);
  if (serverPersistTimer) clearTimeout(serverPersistTimer);
  if (productionPollTimer) clearInterval(productionPollTimer);
  productionPollTimer = null;
  if (serverProjectsReady) void saveServerProjects();
});

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function loadProjects(): DramaProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as Partial<DramaProject>[] : [];
    const normalized = parsed.map((project) => normalizeDramaProject(project)).filter((project): project is DramaProject => !!project);
    if (normalized.length) return normalized;
  } catch {
    // 坏草稿回落到种子作品，避免制片台首发即空白。
  }
  return createSeedDramaProjects();
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(projects.value));
  } catch {
    notify('保存失败：本机存储不可用');
  }
  if (!serverProjectsReady) return;
  if (serverPersistTimer) clearTimeout(serverPersistTimer);
  serverPersistTimer = setTimeout(() => {
    serverPersistTimer = null;
    void saveServerProjects();
  }, 260);
}

async function syncServerProjects(): Promise<void> {
  const r = await api.get<{ projects: DramaProject[] }>('/plugin/clip-mode/drama-projects');
  if ('error' in r) return;
  const remote = (r.data.projects || [])
    .map((project) => normalizeDramaProject(project))
    .filter((project): project is DramaProject => !!project);
  const merged = new Map<string, DramaProject>();
  for (const project of remote) merged.set(project.id, project);
  for (const project of projects.value) {
    const existing = merged.get(project.id);
    if (!existing || project.updatedAt >= existing.updatedAt) merged.set(project.id, project);
  }
  projects.value = [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  serverProjectsReady = true;
  const hasLocalNewer = projects.value.some((project) => {
    const remoteProject = remote.find((item) => item.id === project.id);
    return !remoteProject || project.updatedAt > remoteProject.updatedAt;
  });
  if (!remote.length || hasLocalNewer) await saveServerProjects();
}

async function saveServerProjects(): Promise<void> {
  const r = await api.put<{ projects: DramaProject[] }>('/plugin/clip-mode/drama-projects', {
    projects: projects.value,
  });
  if ('error' in r) {
    notify(`服务端保存失败：${r.error}`);
  }
}

function openProject(projectId: string): void {
  activeProjectId.value = projectId;
  studioOpen.value = true;
  void nextTick(refreshProductionJobs);
}

function backToLibrary(): void {
  studioOpen.value = false;
  activeProjectId.value = '';
  productionJobs.value = [];
}

function closeStudio(): void {
  emit('close');
}

function openNewProject(): void {
  newProject.title = '';
  newProject.genre = '都市悬疑';
  newProject.artStyle = '电影感写实，低饱和青灰与暖黄点光';
  newProject.aspect = '9:16';
  newProjectOpen.value = true;
}

function createProject(): void {
  const title = newProject.title.trim();
  if (!title) return;
  const project = createBlankDramaProject({
    title,
    genre: newProject.genre.trim() || '都市悬疑',
    artStyle: newProject.artStyle.trim() || '电影感写实',
    aspect: newProject.aspect,
  });
  projects.value = [project, ...projects.value];
  persist();
  newProjectOpen.value = false;
  openProject(project.id);
  notify(`已创建《${project.title}》`);
}

function deleteProject(projectId: string): void {
  const project = projects.value.find((item) => item.id === projectId);
  if (!project) return;
  if (!window.confirm(`删除《${project.title}》？本机草稿将无法恢复。`)) return;
  projects.value = projects.value.filter((item) => item.id !== projectId);
  if (activeProjectId.value === projectId) backToLibrary();
  persist();
  notify('作品已删除');
}

function patchProject(mutator: (project: DramaProject) => void): void {
  const project = activeProject.value;
  if (!project) return;
  const next = clone(project);
  mutator(next);
  next.updatedAt = Date.now();
  projects.value = projects.value.map((item) => item.id === next.id ? next : item);
  persist();
}

function setStage(stage: DramaStageKey): void {
  patchProject((project) => { project.activeStage = stage; });
}

function selectEpisode(episodeId: string): void {
  patchProject((project) => {
    const episode = project.episodes.find((item) => item.id === episodeId);
    if (!episode) return;
    project.selectedEpisodeId = episodeId;
    project.selectedShotId = episode.shots[0]?.id || '';
    project.selectedCharacterId = episode.shots[0]?.characterIds[0] || project.selectedCharacterId;
  });
}

function selectShot(shotId: string): void {
  patchProject((project) => {
    project.selectedShotId = shotId;
    const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === shotId);
    if (shot?.characterIds[0]) project.selectedCharacterId = shot.characterIds[0];
  });
}

function selectCharacter(characterId: string): void {
  patchProject((project) => { project.selectedCharacterId = characterId; });
}

function patchShot(payload: { shotId: string; patch: Partial<DramaShot> }): void {
  patchProject((project) => {
    const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === payload.shotId);
    if (shot) Object.assign(shot, payload.patch);
  });
}

function patchStage(payload: { shotId: string; stage: DramaStagePlan }): void {
  patchProject((project) => {
    const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === payload.shotId);
    if (shot) shot.stage = payload.stage;
  });
}

function patchCharacter(payload: { characterId: string; patch: Partial<DramaCharacter> }): void {
  patchProject((project) => {
    const character = project.characters.find((item) => item.id === payload.characterId);
    if (character) Object.assign(character, payload.patch);
  });
}

function selectVariant(payload: { characterId: string; variantId: string }): void {
  patchProject((project) => {
    const character = project.characters.find((item) => item.id === payload.characterId);
    if (character?.variants.some((variant) => variant.id === payload.variantId)) {
      character.selectedVariantId = payload.variantId;
    }
  });
}

function addVariant(characterId: string): void {
  patchProject((project) => {
    const character = project.characters.find((item) => item.id === characterId);
    if (!character) return;
    const active = character.variants.find((variant) => variant.id === character.selectedVariantId);
    const id = `variant-${Date.now()}`;
    character.variants.push({
      id,
      name: `造型 ${character.variants.length + 1}`,
      outfit: active?.outfit || '待填写服装',
      anchor: active?.anchor || character.baseAnchor,
      referenceStatus: 'missing',
    });
    character.selectedVariantId = id;
  });
  notify('已新增造型变体');
}

function patchScene(payload: { sceneId: string; patch: Partial<DramaScene> }): void {
  patchProject((project) => {
    const scene = project.scenes.find((item) => item.id === payload.sceneId);
    if (scene) Object.assign(scene, payload.patch);
  });
}

function selectProposal(proposalId: string): void {
  patchProject((project) => {
    if (project.proposals.some((proposal) => proposal.id === proposalId)) {
      project.selectedProposalId = proposalId;
    }
  });
}

function toggleProposalLock(): void {
  patchProject((project) => { project.proposalLocked = !project.proposalLocked; });
  notify(activeProject.value?.proposalLocked ? '制作配方已锁定' : '已解除制作配方锁定');
}

function setProposalStatus(projectId: string, proposalId: string, status: DramaProposalStatus): void {
  projects.value = projects.value.map((project) => {
    if (project.id !== projectId) return project;
    return {
      ...project,
      updatedAt: Date.now(),
      proposals: project.proposals.map((proposal) => proposal.id === proposalId ? { ...proposal, status } : proposal),
    };
  });
  persist();
}

function generateProposal(proposalId: string): void {
  const projectId = activeProjectId.value;
  if (!projectId) return;
  setProposalStatus(projectId, proposalId, 'generating');
  notify('正在预演提案流程，不会调用真实模型');
  const timer = setTimeout(() => {
    timers.delete(timer);
    setProposalStatus(projectId, proposalId, 'ready');
    notify('提案预演完成，可以进入审片与配方锁定');
  }, 900);
  timers.add(timer);
}

function openSceneStudio(shotId: string): void {
  const shot = activeProject.value ? findDramaShot(activeProject.value, shotId) : undefined;
  if (!shot) {
    notify('当前镜头不存在');
    return;
  }
  sceneStudioShotId.value = shotId;
}

function applySceneRender(reference: DramaRenderReference): void {
  if (!activeProject.value || !sceneStudioShotId.value) return;
  const shotId = sceneStudioShotId.value;
  patchProject((project) => {
    const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === shotId);
    if (!shot) return;
    shot.renderReferences = [
      ...(shot.renderReferences || []).filter((item) => item.id !== reference.id),
      reference,
    ].slice(-8);
    if (reference.composition) shot.sceneComposition = reference.composition;
    if (reference.kind === 'still' && shot.status === 'draft') shot.status = 'ready';
  });
}

function applySceneComposition(composition: DramaSceneComposition): void {
  if (!activeProject.value || !sceneStudioShotId.value) return;
  const shotId = sceneStudioShotId.value;
  patchProject((project) => {
    const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === shotId);
    if (shot) shot.sceneComposition = composition;
  });
}

function applyActorTransform(payload: {
  characterId: string;
  x: number;
  y: number;
  rotationY: number;
}): void {
  if (!activeProject.value || !sceneStudioShotId.value) return;
  const shotId = sceneStudioShotId.value;
  const facing: DramaStageActor['facing'] = Math.sin(payload.rotationY) < -0.55
    ? 'left'
    : Math.sin(payload.rotationY) > 0.55
      ? 'right'
      : 'camera';
  patchProject((project) => {
    const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === shotId);
    if (!shot) return;
    const existing = shot.stage.actors.find((actor) => actor.characterId === payload.characterId);
    if (existing) {
      existing.x = Math.max(0, Math.min(1, payload.x));
      existing.y = Math.max(0, Math.min(1, payload.y));
      existing.facing = facing;
    } else {
      shot.stage.actors.push({
        characterId: payload.characterId,
        x: Math.max(0, Math.min(1, payload.x)),
        y: Math.max(0, Math.min(1, payload.y)),
        facing,
      });
      if (!shot.characterIds.includes(payload.characterId)) shot.characterIds.push(payload.characterId);
    }
  });
}

function generateShotVideo(shotId: string): void {
  if (!activeProject.value?.proposalLocked) {
    notify('请先在提案阶段锁定制作配方，再启动镜头视频生成');
    return;
  }
  sceneStudioShotId.value = '';
  startProduction('agent', { targetShotId: shotId });
}

function startProduction(
  channel: 'agent' | 'web',
  options?: { retryShotId?: string; targetShotId?: string },
): void {
  const project = activeProject.value;
  if (!project) return;
  if (currentProductionJob.value && !productionJobTerminal.value) {
    notify('当前作品已有进行中的导演任务，请完成、继续或终止后再发起新任务');
    return;
  }
  if (!project.proposalLocked) {
    notify('请先锁定制作配方，再启动真实生产');
    return;
  }
  const retryShot = options?.retryShotId ? findDramaShot(project, options.retryShotId) : undefined;
  const targetShot = options?.targetShotId ? findDramaShot(project, options.targetShotId) : undefined;
  const focusedShot = retryShot || targetShot;
  const focusedEpisode = focusedShot
    ? project.episodes.find((item) => item.shots.some((shot) => shot.id === focusedShot.id))
    : undefined;
  const episode = focusedEpisode || findDramaEpisode(project, project.selectedEpisodeId) || project.episodes[0];
  const proposal = project.proposals.find((item) => item.id === project.selectedProposalId) || project.proposals[0];
  if (!episode || !proposal) {
    notify('当前作品缺少可生产的剧集或提案');
    return;
  }
  const previewShot = focusedShot
    || findDramaShot(project, project.selectedShotId)
    || episode.shots[0];
  const stillReference = previewShot?.renderReferences
    ? [...previewShot.renderReferences].reverse().find((item) => item.kind === 'still')
    : undefined;
  const handoffId = `handoff-${Date.now()}`;
  const now = Date.now();
  patchProject((next) => {
    next.productionHandoff = {
      id: handoffId,
      episodeId: episode.id,
      channel,
      tier: proposal.tier,
      estimatedCost: proposal.estimatedCost,
      status: 'dispatching',
      createdAt: now,
      updatedAt: now,
    };
  });
  emit('start-production', {
    projectId: project.id,
    episodeId: episode.id,
    handoffId,
    ...(options?.retryShotId ? { retryShotId: options.retryShotId } : {}),
    ...(options?.targetShotId ? { targetShotId: options.targetShotId } : {}),
    title: project.title,
    episodeTitle: `第${episode.no}集 ${episode.title}`,
    tier: proposal.tier,
    estimatedCost: proposal.estimatedCost,
    productionPack: targetShot
      ? buildDramaShotPromptPack(project, targetShot, proposal.tier)
      : buildDramaEpisodePromptPack(project, episode, proposal.tier),
    previewPrompt: previewShot
      ? [
        buildDramaShotPrompt(project, previewShot),
        stillReference ? `已保存 3D 演播首帧：${stillReference.file}` : '',
        `请生成这一镜的高质量关键帧，${project.aspect}，1080p，无文字、无水印。`,
      ].filter(Boolean).join('\n')
      : '',
    channel,
    webConnectorId: selectedWebConnectorId.value || undefined,
    webModelRowId: selectedWebModelRowId.value || undefined,
  });
}

async function refreshProductionJobs(): Promise<void> {
  const projectId = activeProjectId.value;
  if (!projectId) {
    productionJobs.value = [];
    return;
  }
  const result = await api.get<{ jobs: DramaProductionJobView[] }>(
    `/background-jobs/drama-production?projectId=${encodeURIComponent(projectId)}`,
  );
  if ('error' in result) return;
  productionJobs.value = Array.isArray(result.data.jobs) ? result.data.jobs : [];
}

async function controlProduction(operation: 'pause' | 'resume' | 'cancel'): Promise<void> {
  const job = currentProductionJob.value;
  if (!job) {
    notify('当前没有可控制的导演任务');
    return;
  }
  const result = await api.post<any>(
    `/background-jobs/${encodeURIComponent(job.jobId)}/control`,
    { operation },
  );
  if ('error' in result) {
    notify(result.error || '导演任务控制失败');
    return;
  }
  await refreshProductionJobs();
  notify(operation === 'pause' ? '已请求暂停导演任务' : operation === 'resume' ? '已继续导演任务' : '已终止导演任务');
}

function selectWebConnector(connectorId: string): void {
  selectedWebConnectorId.value = connectorId;
  const connector = webConnectors.value.find((item) => item.id === connectorId);
  selectedWebModelRowId.value = connector?.models[0]?.id || '';
  persistWebConnectorSelection();
}

function selectWebModel(modelRowId: string): void {
  selectedWebModelRowId.value = modelRowId;
  persistWebConnectorSelection();
}

function persistWebConnectorSelection(): void {
  const connector = selectedWebConnector.value;
  const model = connector?.models.find((item) => item.id === selectedWebModelRowId.value);
  if (!connector || !model) return;
  try {
    localStorage.setItem('yz:webConnectorSelection', JSON.stringify({
      connectorId: connector.id,
      connectorName: connector.name,
      modelRowId: model.id,
      modelId: model.modelId,
      modelName: model.name,
      modelType: model.type,
    }));
  } catch { /* 忽略存储失败 */ }
}

function setShotStatus(projectId: string, shotId: string, status: DramaShotStatus): void {
  projects.value = projects.value.map((project) => {
    if (project.id !== projectId) return project;
    return {
      ...project,
      updatedAt: Date.now(),
      episodes: project.episodes.map((episode) => ({
        ...episode,
        shots: episode.shots.map((shot) => shot.id === shotId ? { ...shot, status } : shot),
      })),
    };
  });
  persist();
}

function setEpisodeStatus(projectId: string, episodeId: string, status: DramaEpisodeStatus): void {
  projects.value = projects.value.map((project) => {
    if (project.id !== projectId) return project;
    return {
      ...project,
      updatedAt: Date.now(),
      episodes: project.episodes.map((episode) => episode.id === episodeId ? { ...episode, status } : episode),
    };
  });
  persist();
}

function generateEpisode(episodeId: string): void {
  const projectId = activeProjectId.value;
  if (!projectId || !activeProject.value) return;
  const episode = activeProject.value.episodes.find((item) => item.id === episodeId);
  if (!episode?.shots.length) {
    notify('本集还没有镜头，无法开始生成');
    return;
  }
  const run = (generationRuns.get(episodeId) || 0) + 1;
  generationRuns.set(episodeId, run);
  const pending = episode.shots.filter((shot) => shot.status !== 'approved');
  if (!pending.length) {
    notify('本集所有镜头都已通过');
    return;
  }
  setEpisodeStatus(projectId, episodeId, 'generating');
  for (const shot of pending) setShotStatus(projectId, shot.id, 'queued');
  notify('正在预演分集生产状态，不会调用真实模型');

  let index = 0;
  const advance = (): void => {
    if (generationRuns.get(episodeId) !== run) return;
    const shot = pending[index];
    if (!shot) {
      setEpisodeStatus(projectId, episodeId, 'review');
      notify('分集流程预演完成，进入审片');
      return;
    }
    setShotStatus(projectId, shot.id, 'generating');
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (generationRuns.get(episodeId) !== run) return;
      setShotStatus(projectId, shot.id, 'review');
      index += 1;
      advance();
    }, 520);
    timers.add(timer);
  };
  advance();
}

function approveShot(shotId: string): void {
  const projectId = activeProjectId.value;
  if (!projectId) return;
  setShotStatus(projectId, shotId, 'approved');
  const project = projects.value.find((item) => item.id === projectId);
  if (!project) return;
  for (const episode of project.episodes) {
    if (!episode.shots.some((shot) => shot.id === shotId)) continue;
    if (episode.shots.every((shot) => shot.id === shotId || shot.status === 'approved')) {
      setEpisodeStatus(projectId, episode.id, 'ready');
    }
    break;
  }
  notify('镜头已通过');
}

/**
 * 「加入剪辑素材库」：把本集镜头产物（成片/视频/图片）与演播帧
 * 登记到关联剪辑工程（episode.clipProjectId 即剪辑会话 id）的素材库。
 * 产物文件都是本机绝对路径，剪辑端本来就是引用式登记，直接 POST conversation_file 即可。
 */
async function importEpisodeToClip(episodeId: string): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  const episode = findDramaEpisode(project, episodeId);
  const clipId = episode?.clipProjectId;
  if (!episode || !clipId) {
    notify('本集尚未关联剪辑工程');
    return;
  }
  const files = new Set<string>();
  for (const shot of episode.shots) {
    for (const output of shot.outputs || []) {
      if (output.file && output.kind !== 'subtitle') files.add(output.file);
    }
    for (const reference of shot.renderReferences || []) {
      if (reference.file) files.add(reference.file);
    }
  }
  for (const output of episode.outputs || []) {
    if (output.file && output.kind !== 'subtitle') files.add(output.file);
  }
  if (!files.size) {
    notify('还没有可导入的产物或演播帧');
    return;
  }
  let ok = 0;
  for (const file of files) {
    const path = file.replace(/\\/g, '/');
    const name = path.split('/').pop() || path;
    const r = await api.post(`/conversations/${encodeURIComponent(clipId)}/files`, {
      name, path, category: 'upload', source: 'user',
    });
    if (!('error' in r)) ok += 1;
  }
  notify(ok ? `已把 ${ok} 个产物加入剪辑素材库` : '加入剪辑素材库失败，请重试');
}

function retryShot(shotId: string): void {
  const projectId = activeProjectId.value;
  if (!projectId) return;
  if (activeProject.value?.productionHandoff?.conversationId) {
    if (currentProductionJob.value && !productionJobTerminal.value) {
      notify('当前导演任务仍在运行，完成后再重试失败镜头');
      return;
    }
    startProduction('agent', { retryShotId: shotId });
    return;
  }
  setShotStatus(projectId, shotId, 'queued');
  const timer = setTimeout(() => {
    timers.delete(timer);
    setShotStatus(projectId, shotId, 'review');
    notify('失败镜头已单独重试并进入待审');
  }, 700);
  timers.add(timer);
  notify('正在单独重试该镜头');
}

function openShot(payload: { episodeId: string; shotId: string }): void {
  patchProject((project) => {
    project.activeStage = 'script';
    project.selectedEpisodeId = payload.episodeId;
    project.selectedShotId = payload.shotId;
    const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === payload.shotId);
    if (shot?.characterIds[0]) project.selectedCharacterId = shot.characterIds[0];
  });
}

function renameProject(event: Event): void {
  const title = (event.target as HTMLInputElement).value.trim();
  if (!title) return;
  patchProject((project) => { project.title = title; });
}

function exportProject(): void {
  if (!activeProject.value) return;
  const blob = new Blob([JSON.stringify(activeProject.value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${activeProject.value.title || '短剧方案'}.drama.json`;
  anchor.click();
  URL.revokeObjectURL(url);
  notify('方案 JSON 已导出');
}

function notify(message: string): void {
  toast.value = message;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.value = ''; }, 2200);
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  return `${Math.floor(diff / 86400000)} 天前`;
}
</script>

<style scoped>
.drama-studio {
  position: fixed;
  top: var(--titlebar-h, 56px);
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 5000;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  /* 皮肤模式会把 page 背景设成 transparent；制片台是独立工作面，必须使用不透明的
     overlay 表面，避免底层剪辑项目和壁纸透出形成双层界面。 */
  background: color-mix(
    in srgb,
    var(--el-bg-color-overlay, #f7f8fa) 96%,
    var(--el-color-primary, #64748b) 4%
  );
  color: var(--el-text-color-primary);
  padding-bottom: env(safe-area-inset-bottom);
  isolation: isolate;
}

/* ★ 内嵌模式（/director 独立视图）：去掉自带的 fixed 全屏定位，改为填满父容器。
   剪辑页浮层形态（默认）保持不变 —— 那条链路仍是 fixed + titlebar 偏移。 */
.drama-studio.is-embedded {
  position: relative;
  inset: auto;
  top: auto;
  right: auto;
  bottom: auto;
  left: auto;
  z-index: auto;
  flex: 1 1 auto;
  height: 100%;
  min-height: 0;
}

:global(body.yz-drama-studio-open .clip-page) {
  visibility: hidden;
}

.drama-studio:focus {
  outline: none;
}

.drs-top {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 52px;
  padding: 0 14px;
  border-bottom: 1px solid var(--el-border-color);
  background: color-mix(
    in srgb,
    var(--el-bg-color-overlay, #f7f8fa) 97%,
    var(--el-color-primary, #64748b) 3%
  );
  flex-shrink: 0;
}

.drs-back,
.drs-top-btn,
.drs-icon-btn,
.drs-primary,
.drs-secondary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 32px;
  border-radius: 4px;
  font-size: 11px;
  cursor: pointer;
}

.drs-back,
.drs-top-btn,
.drs-icon-btn {
  border: 1px solid var(--el-border-color-lighter);
  background: transparent;
  color: var(--el-text-color-regular);
}

.drs-back {
  padding: 0 9px;
}

.drs-top-btn {
  padding: 0 9px;
}

.drs-icon-btn {
  width: 32px;
}

.drs-brand {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--el-color-primary);
  font-size: 12px;
  font-weight: 650;
  white-space: nowrap;
}

.drs-project-title {
  max-width: 280px;
  overflow: hidden;
  padding-left: 8px;
  border-left: 1px solid var(--el-border-color-lighter);
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.drs-progress {
  color: var(--el-text-color-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.drs-spacer {
  flex: 1;
}

.drs-library {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 22px clamp(18px, 4vw, 54px) 36px;
}

.drs-library-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  max-width: 1120px;
  margin: 0 auto;
}

.drs-library-head h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 650;
}

.drs-library-head p {
  margin: 5px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 11px;
}

.drs-primary {
  padding: 0 12px;
  border: 1px solid var(--el-color-primary);
  background: var(--el-color-primary);
  color: #FFF;
}

.drs-primary:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.drs-secondary {
  padding: 0 12px;
  border: 1px solid var(--el-border-color);
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-regular);
}

.drs-works {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  max-width: 1120px;
  margin: 18px auto 0;
}

.drs-work,
.drs-new-work {
  min-width: 0;
  min-height: 220px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-bg-color);
}

.drs-work {
  position: relative;
  display: grid;
  grid-template-columns: 108px minmax(0, 1fr) 20px;
  gap: 12px;
  padding: 12px;
  cursor: pointer;
}

.drs-work:hover {
  border-color: color-mix(in srgb, var(--el-color-primary) 45%, var(--el-border-color));
}

.drs-cover {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 194px;
  overflow: hidden;
  border-radius: 4px;
  background: color-mix(in srgb, var(--work-color) 18%, #111827);
  color: #F8FAFC;
}

.drs-cover::before {
  position: absolute;
  inset: 12px;
  border: 1px solid rgb(255 255 255 / 18%);
  content: '';
}

.drs-cover > span {
  position: absolute;
  top: 8px;
  left: 8px;
  color: rgb(255 255 255 / 72%);
  font-size: 8px;
}

.drs-cover strong {
  font-size: 36px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.drs-cover small {
  margin-top: 3px;
  color: rgb(255 255 255 / 70%);
  font-size: 9px;
}

.drs-cover-rate {
  position: absolute;
  right: 8px;
  bottom: 10px;
  left: 8px;
  height: 3px;
  overflow: hidden;
  border-radius: 2px;
  background: rgb(255 255 255 / 18%);
}

.drs-cover-rate i {
  display: block;
  height: 100%;
  background: #FBBF24;
}

.drs-work-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding: 6px 0;
}

.drs-work-title {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
}

.drs-work-title h2 {
  margin: 0;
  overflow: hidden;
  font-size: 15px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.drs-work-title span {
  flex-shrink: 0;
  color: var(--el-color-primary);
  font-size: 9px;
}

.drs-work-copy > p {
  display: -webkit-box;
  margin: 10px 0;
  overflow: hidden;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.55;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}

.drs-work-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: auto;
}

.drs-work-meta span {
  padding: 2px 5px;
  border-radius: 3px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
  font-size: 8px;
}

.drs-work-arrow {
  align-self: center;
  color: var(--el-text-color-placeholder);
}

.drs-delete {
  position: absolute;
  top: 6px;
  right: 6px;
  display: none;
  width: 24px;
  height: 24px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  background: var(--el-bg-color);
  color: var(--el-text-color-secondary);
  cursor: pointer;
}

.drs-work:hover .drs-delete {
  display: grid;
  place-items: center;
}

.drs-new-work {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-style: dashed;
  color: var(--el-text-color-secondary);
  cursor: pointer;
}

.drs-new-work strong {
  color: var(--el-text-color-primary);
  font-size: 12px;
}

.drs-new-work span {
  max-width: 220px;
  font-size: 9px;
  line-height: 1.45;
  text-align: center;
}

.drs-library-note {
  display: flex;
  align-items: center;
  gap: 7px;
  max-width: 1120px;
  margin: 16px auto 0;
  color: var(--el-text-color-placeholder);
  font-size: 9px;
}

.drs-project {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
}

.drs-project-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  padding: 14px 18px 12px;
  background: var(--el-bg-color);
}

.drs-project-copy {
  min-width: 0;
}

.drs-project-copy > span {
  color: var(--el-color-primary);
  font-size: 9px;
  font-weight: 600;
}

.drs-project-name {
  display: block;
  width: min(520px, 70vw);
  margin: 3px 0 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 20px;
  font-weight: 650;
}

.drs-project-name:focus {
  outline: 1px dashed var(--el-color-primary);
  outline-offset: 3px;
}

.drs-project-copy p {
  max-width: 680px;
  margin: 4px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.5;
}

.drs-project-facts {
  display: grid;
  grid-template-columns: repeat(4, minmax(72px, auto));
  margin: 0;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 5px;
}

.drs-project-facts div {
  padding: 7px 10px;
}

.drs-project-facts div + div {
  border-left: 1px solid var(--el-border-color-lighter);
}

.drs-project-facts dt {
  color: var(--el-text-color-placeholder);
  font-size: 8px;
}

.drs-project-facts dd {
  margin: 2px 0 0;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  white-space: nowrap;
}

.drs-stage-tabs {
  display: flex;
  gap: 2px;
  padding: 0 18px;
  border-bottom: 1px solid var(--el-border-color);
  background: var(--el-bg-color);
}

.drs-stage-tabs button {
  position: relative;
  display: grid;
  grid-template-columns: 18px auto;
  align-items: center;
  min-width: 128px;
  min-height: 48px;
  padding: 5px 12px;
  border: 0;
  background: transparent;
  color: var(--el-text-color-secondary);
  text-align: left;
  cursor: pointer;
}

.drs-stage-tabs button::after {
  position: absolute;
  right: 10px;
  bottom: -1px;
  left: 10px;
  height: 2px;
  background: transparent;
  content: '';
}

.drs-stage-tabs button.active {
  color: var(--el-color-primary);
}

.drs-stage-tabs button.active::after {
  background: var(--el-color-primary);
}

.drs-stage-tabs span {
  font-size: 12px;
  font-weight: 600;
}

.drs-stage-tabs small {
  grid-column: 2;
  color: var(--el-text-color-placeholder);
  font-size: 8px;
}

.drs-dialog-mask {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgb(15 23 42 / 48%);
}

.drs-dialog {
  width: min(500px, 100%);
  padding: 18px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-bg-color);
  box-shadow: 0 18px 60px rgb(15 23 42 / 28%);
}

.drs-dialog-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}

.drs-dialog-head span {
  color: var(--el-color-primary);
  font-size: 9px;
  font-weight: 600;
}

.drs-dialog-head h2 {
  margin: 2px 0 0;
  font-size: 17px;
  font-weight: 600;
}

.drs-dialog-head button {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 0;
  background: transparent;
  color: var(--el-text-color-secondary);
  cursor: pointer;
}

.drs-dialog-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.drs-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  margin-bottom: 10px;
}

.drs-field > span {
  color: var(--el-text-color-secondary);
  font-size: 9px;
  font-weight: 600;
}

.drs-field input,
.drs-field select {
  width: 100%;
  min-height: 34px;
  padding: 6px 8px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  outline: none;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-primary);
  font: inherit;
  font-size: 11px;
}

.drs-field input:focus,
.drs-field select:focus {
  border-color: var(--el-color-primary);
}

.drs-dialog > p {
  margin: 0;
  color: var(--el-text-color-placeholder);
  font-size: 9px;
  line-height: 1.5;
}

.drs-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}

.drs-toast {
  position: absolute;
  right: 16px;
  bottom: calc(16px + env(safe-area-inset-bottom));
  z-index: 20;
  max-width: 360px;
  padding: 9px 12px;
  border: 1px solid var(--el-border-color);
  border-radius: 5px;
  background: var(--el-bg-color-overlay);
  box-shadow: 0 10px 30px rgb(15 23 42 / 18%);
  color: var(--el-text-color-primary);
  font-size: 11px;
}

.drs-toast-enter-active,
.drs-toast-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.drs-toast-enter-from,
.drs-toast-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

@media (max-width: 1080px) {
  .drs-works {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .drs-project-head {
    flex-direction: column;
  }
}

@media (max-width: 760px) {
  .drs-brando,
  .drs-project-title,
  .drs-progress {
    display: none;
  }

  .drs-brand {
    max-width: 150px;
  }

  .drs-library {
    padding: 18px 14px 30px;
  }

  .drs-works {
    grid-template-columns: 1fr;
  }

  .drs-work {
    grid-template-columns: 94px minmax(0, 1fr) 20px;
    min-height: 172px;
  }

  .drs-cover {
    min-height: 146px;
  }

  .drs-project-head {
    padding: 12px 14px;
  }

  .drs-project-facts {
    width: 100%;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .drs-project-facts div:nth-child(3) {
    border-top: 1px solid var(--el-border-color-lighter);
    border-left: 0;
  }

  .drs-project-facts div:nth-child(4) {
    border-top: 1px solid var(--el-border-color-lighter);
  }

  .drs-stage-tabs {
    overflow-x: auto;
    padding: 0 8px;
  }

  .drs-stage-tabs button {
    flex: 0 0 116px;
    min-width: 116px;
    padding-right: 8px;
    padding-left: 8px;
  }
}

@media (max-width: 460px) {
  .drs-top {
    padding: 0 8px;
  }

  .drs-back {
    padding: 0 7px;
  }

  .drs-top-btn {
    display: none;
  }

  .drs-library-head {
    align-items: stretch;
    flex-direction: column;
  }

  .drs-library-head .drs-primary {
    align-self: flex-start;
  }

  .drs-project-name {
    width: 100%;
    font-size: 18px;
  }

  .drs-stage-tabs {
    overflow: visible;
    gap: 0;
    padding: 0 4px;
  }

  .drs-stage-tabs button {
    min-width: 0;
    flex: 1 1 0;
    grid-template-columns: 1fr;
    justify-items: center;
    gap: 1px;
    padding: 6px 2px;
  }

  .drs-stage-tabs button > svg {
    grid-row: 1;
  }

  .drs-stage-tabs span {
    font-size: 11px;
  }

  .drs-stage-tabs small {
    grid-column: 1;
    max-width: 100%;
    overflow: hidden;
    font-size: 7px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .drs-dialog-grid {
    grid-template-columns: 1fr;
  }
}
</style>

<template>
  <!-- ★ 2026-12-02 外壳重做（方案 C）：
       本组件只是 /director 模式里的普通流式工作区，不再是剪辑页全屏浮层。
       因此没有自带 header（回到剪辑台、关闭这类按钮属于浮层残留），也不遮蔽任何同级路由视图。
       两级导航：作品库（无面包屑）⇄ 作品内（面包屑 + 阶段导航）。
       所有色值/字号/圆角/间距引用 tokens.css，禁止硬编码。 -->
  <div ref="rootRef" class="ds" role="region" aria-label="短剧制片台">

    <!-- ===== 一级：作品库 ===== -->
    <main v-if="!studioOpen" class="ds-library">
      <header class="ds-library-head">
        <div class="ds-library-copy">
          <span class="ds-library-kicker">短剧 / 漫剧</span>
          <div class="ds-library-title">
            <h1>作品库</h1>
            <span class="ds-library-count">{{ projects.length }} 部作品</span>
          </div>
          <p>管理剧本、角色、分镜与逐镜生产。</p>
        </div>
        <div class="ds-library-head-side">
          <dl class="ds-library-stats" aria-label="工作室数据">
            <div><dt>剧集</dt><dd>{{ libraryStats.episodes }}</dd></div>
            <div><dt>镜头</dt><dd>{{ libraryStats.shots }}</dd></div>
            <div><dt>已通过</dt><dd>{{ libraryStats.approved }}</dd></div>
          </dl>
          <button type="button" class="ds-btn ds-btn-primary" @click="openNewProject">
            <Plus :size="14" />
            新建作品
          </button>
        </div>
      </header>

      <div v-if="sortedProjects.length" class="ds-library-body">
        <section class="ds-library-main" aria-label="全部作品">
          <div class="ds-section-head">
            <div>
              <h2>全部作品</h2>
              <span>按最近更新排序</span>
            </div>
            <input v-model="libraryQuery" class="ds-filter" type="search" placeholder="搜索作品" aria-label="搜索作品" />
            <select v-model="libraryStage" class="ds-filter" aria-label="按阶段筛选">
              <option value="">全部阶段</option>
              <option v-for="(label, key) in DRAMA_STAGE_LABEL" :key="key" :value="key">{{ label }}</option>
            </select>
            <span class="ds-section-count">{{ filteredProjects.length }}</span>
          </div>

          <div class="ds-works-wrap">
            <p v-if="!filteredProjects.length" class="ds-filter-empty">没有匹配的作品</p>
            <div v-else class="ds-works">
            <article
              v-for="project in filteredProjects"
              :key="project.id"
              class="ds-work"
              @click="openProject(project.id)"
            >
              <div class="ds-cover" :style="{ '--work-color': project.characters[0]?.color || 'var(--viz-accent)' }">
                <span class="ds-cover-aspect">{{ project.aspect }}</span>
                <div class="ds-cover-count">
                  <strong>{{ project.episodes.length }}</strong>
                  <small>集</small>
                </div>
                <div class="ds-cover-rate"><i :style="{ width: `${dramaProjectProgress(project) * 100}%` }"></i></div>
              </div>
              <div class="ds-work-copy">
                <div class="ds-work-title">
                  <h2>{{ project.title }}</h2>
                  <span class="ds-stage-badge">{{ DRAMA_STAGE_LABEL[project.activeStage] }}</span>
                  <button
                    type="button"
                    class="ds-work-open"
                    title="继续制作"
                    aria-label="继续制作"
                    @click.stop="openProject(project.id)"
                  >
                    继续制作
                    <ArrowUpRight :size="14" />
                  </button>
                </div>
                <p>{{ project.logline || '尚未填写作品简介。' }}</p>
                <div class="ds-work-progress">
                  <div class="ds-progress-track">
                    <i :style="{ width: `${dramaProjectProgress(project) * 100}%` }"></i>
                  </div>
                  <span>{{ Math.round(dramaProjectProgress(project) * 100) }}% 已通过</span>
                </div>
                <div class="ds-work-meta">
                  <span>{{ project.genre }}</span>
                  <span>{{ project.episodes.length }} 集</span>
                  <span>{{ project.episodes.flatMap((episode) => episode.shots).length }} 镜</span>
                  <span>{{ project.characters.length }} 角色</span>
                  <span>{{ timeAgo(project.updatedAt) }}</span>
                </div>
              </div>
              <button
                type="button"
                class="ds-work-delete"
                title="删除作品"
                aria-label="删除作品"
                @click.stop="deleteProject(project.id)"
              >
                <X :size="13" />
              </button>
            </article>
            </div>
          </div>

          <section v-if="latestProject && latestEpisodes.length" class="ds-episode-strip" aria-label="最近分集">
            <header class="ds-episode-strip-head">
              <div>
                <h2>分集进度</h2>
                <span>{{ latestProject.title }}</span>
              </div>
              <span>{{ latestEpisodes.length }} 集</span>
            </header>
            <div class="ds-episode-list">
              <button
                v-for="episode in latestEpisodes"
                :key="episode.id"
                type="button"
                class="ds-episode-row"
                @click="openLibraryEpisode(latestProject.id, episode.id)"
              >
                <span class="ds-episode-no">{{ String(episode.no).padStart(2, '0') }}</span>
                <span class="ds-episode-copy">
                  <strong>{{ episode.title }}</strong>
                  <small>{{ episode.shots.length }} 镜 · {{ DRAMA_EPISODE_STATUS_LABEL[episode.status] }}</small>
                </span>
                <ChevronRight :size="14" />
              </button>
            </div>
          </section>
        </section>

        <aside class="ds-library-aside" aria-label="制作概览">
          <section class="ds-panel">
            <header class="ds-panel-head">
              <h2>制作流程</h2>
              <span>{{ latestProject?.title || '' }}</span>
            </header>
            <ol class="ds-flow">
              <li
                v-for="stage in libraryFlow"
                :key="stage.key"
                :class="`is-${stage.status}`"
              >
                <span class="ds-flow-mark">
                  <CheckCircle2 v-if="stage.status === 'done'" :size="14" />
                  <span v-else></span>
                </span>
                <span class="ds-flow-copy">
                  <strong>{{ stage.label }}</strong>
                  <small>{{ stage.detail }}</small>
                </span>
              </li>
            </ol>
          </section>

          <section v-if="latestProject" class="ds-panel">
            <header class="ds-panel-head">
              <h2>待处理镜头</h2>
              <span>{{ libraryStats.pending }} 镜</span>
            </header>
            <div v-if="pendingShots.length" class="ds-pending-list">
              <button
                v-for="shot in pendingShots"
                :key="shot.id"
                type="button"
                class="ds-pending-row"
                @click="openLibraryShot(latestProject.id, shot.episodeId, shot.id)"
              >
                <span class="ds-pending-dot" :class="`is-${shot.status}`"></span>
                <span class="ds-pending-copy">
                  <strong>{{ shot.title }}</strong>
                  <small>{{ shot.episodeTitle }} · {{ DRAMA_SHOT_STATUS_LABEL[shot.status] }}</small>
                </span>
                <ChevronRight :size="13" />
              </button>
            </div>
            <p v-else class="ds-panel-empty">镜头已全部通过。</p>
          </section>

          <p class="ds-library-note">
            <Library :size="14" />
            <span>作品同步到服务端，本机保留离线缓存；与独立剪辑模式共用同一份项目和镜头产物。</span>
          </p>
        </aside>
      </div>

      <div v-else class="ds-library-empty">
        <span class="ds-library-empty-icon"><Film :size="24" /></span>
        <h2>还没有短剧作品</h2>
        <p>先建立剧集、角色和场景，再从剧本进入分镜与逐镜生产。</p>
        <button type="button" class="ds-btn ds-btn-primary" @click="openNewProject">
          <Plus :size="14" />
          新建第一部作品
        </button>
      </div>
    </main>

    <!-- ===== 二级：作品内 ===== -->
    <section v-else-if="activeProject" class="ds-project">
      <nav class="ds-crumb" aria-label="面包屑">
        <button type="button" class="ds-crumb-back" @click="backToLibrary">
          <ArrowLeft :size="14" />
          作品库
        </button>
        <span class="ds-crumb-sep" aria-hidden="true">/</span>
        <span class="ds-crumb-current">{{ activeProject.title }}</span>
        <span class="ds-crumb-spacer"></span>
        <span class="ds-progress">{{ Math.round(projectProgress * 100) }}% 已通过</span>
        <button
          type="button"
          class="ds-btn ds-btn-quiet ds-canvas-entry"
          :class="{ 'is-active': canvasOpen }"
          @click="canvasOpen = !canvasOpen"
        >
          <Workflow :size="13" />
          {{ canvasOpen ? '制作台' : '创作画布' }}
        </button>
        <button type="button" class="ds-btn ds-btn-quiet" @click="exportProject">
          <Download :size="13" />
          导出方案
        </button>
      </nav>

      <header v-if="!canvasOpen" class="ds-project-head">
        <div class="ds-project-copy">
          <span class="ds-project-kicker">{{ activeProject.genre }} · {{ activeProject.artStyle }}</span>
          <input
            :value="activeProject.title"
            class="ds-project-name"
            aria-label="作品名称"
            @change="renameProject"
          />
          <p>{{ activeProject.logline || '尚未填写作品简介。' }}</p>
        </div>
        <dl class="ds-project-facts">
          <div><dt>剧集</dt><dd>{{ activeProject.episodes.length }}</dd></div>
          <div><dt>镜头</dt><dd>{{ allShotCount }}</dd></div>
          <div><dt>画幅</dt><dd>{{ activeProject.aspect }}</dd></div>
          <div><dt>制作配方</dt><dd>{{ activeProject.proposalLocked ? '已锁定' : '未锁定' }}</dd></div>
        </dl>
      </header>

      <DramaCrewBoard
        v-if="!canvasOpen"
        :project="activeProject"
        :model-label="crewModelLabel"
        :layout="isMobile ? 'list' : 'building'"
        @dispatch="handleCrewDispatch"
      />

      <nav v-if="!canvasOpen" class="ds-stages" role="tablist" aria-label="短剧制作阶段">
        <button
          v-for="item in STAGES"
          :key="item.key"
          type="button"
          role="tab"
          :aria-selected="activeProject.activeStage === item.key"
          :class="{ 'is-active': activeProject.activeStage === item.key }"
          @click="setStage(item.key)"
        >
          <component :is="item.icon" :size="14" />
          <span>{{ item.label }}</span>
          <small>{{ item.hint }}</small>
        </button>
      </nav>

      <div v-if="!canvasOpen" class="ds-stage-body">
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
          :libtv-connected="libtvConnected"
          :libtv-detail="libtvDetail"
          :libtv-authorizing="libtvAuthorizing"
          :happywan-status="happywanStatus"
          :happywan-busy="happywanBusy"
          :libtv="libtv"
          @select-proposal="selectProposal"
          @toggle-lock="toggleProposalLock"
          @generate-proposal="generateProposal"
          @update:web-connector="selectWebConnector"
          @update:web-model="selectWebModel"
          @start-production="(channel) => startProduction(channel)"
          @select-engine="selectProposalEngine"
          @connect-libtv="connectLibtv"
          @refresh-happywan="refreshHappywan"
          @notify="notify"
        />
        <DramaEpisodesStage
          v-else
          :project="activeProject"
          :production-job="currentProductionJob"
          :cost-report="costReport"
          :batch-items="batchItems"
          :cost-loading="costReportLoading"
          :retrying="batchRetrying"
          :libtv="libtv"
          :libtv-connected="libtvConnected"
          @select-episode="selectEpisode"
          @generate-episode="generateEpisode"
          @start-production="() => startProduction('agent')"
          @approve-shot="approveShot"
          @retry-shot="retryShot"
          @open-shot="openShot"
          @open-production="emit('open-production', $event)"
          @control-production="controlProduction"
          @request-cost-report="requestCostReport"
          @retry-failed="retryFailedShots"
          @notify="notify"
        />
      </div>
      <DramaCreativeCanvas
        v-else
        :project="activeProject"
        :libtv="libtv"
        :shot-id="sceneStudioShotId || activeProject.selectedShotId"
        @close="canvasOpen = false"
        @patch-canvas="applyCanvasState"
        @image-derived="applyImageDerived"
        @patch-shot="patchShot"
        @notify="notify"
      />
    </section>

    <div v-if="newProjectOpen" class="ds-dialog-mask" @click.self="newProjectOpen = false">
      <section class="ds-dialog" role="dialog" aria-modal="true" aria-labelledby="drama-new-title">
        <header class="ds-dialog-head">
          <div>
            <span class="ds-dialog-kicker">新作品</span>
            <h2 id="drama-new-title">建立剧集项目</h2>
          </div>
          <button type="button" class="ds-icon-btn" aria-label="关闭" @click="newProjectOpen = false">
            <X :size="15" />
          </button>
        </header>
        <label class="ds-field">
          <span>作品名称</span>
          <input v-model="newProject.title" autofocus placeholder="例如：雾隐镇的来客" @keydown.enter="createProject" />
        </label>
        <label class="ds-field">
          <span>作品简介</span>
          <input v-model="newProject.logline" placeholder="一句话梗概（可选）" />
        </label>
        <div class="ds-dialog-grid">
          <label class="ds-field">
            <span>题材</span>
            <input v-model="newProject.genre" placeholder="都市悬疑" />
          </label>
          <label class="ds-field">
            <span>画幅</span>
            <select v-model="newProject.aspect">
              <option value="9:16">竖屏 9:16</option>
              <option value="16:9">横屏 16:9</option>
              <option value="1:1">方形 1:1</option>
            </select>
          </label>
        </div>
        <label class="ds-field">
          <span>美术风格</span>
          <input v-model="newProject.artStyle" placeholder="电影感写实，低饱和青灰与暖黄点光" />
        </label>
        <p class="ds-dialog-note">首版会创建一集、一名主角和一个主场景，后续在资产与剧本阶段继续补充。</p>
        <div class="ds-dialog-actions">
          <button type="button" class="ds-btn" @click="newProjectOpen = false">取消</button>
          <button type="button" class="ds-btn ds-btn-primary" :disabled="!newProject.title.trim()" @click="createProject">
            创建作品
          </button>
        </div>
      </section>
    </div>

    <DramaSceneStudio
      v-if="sceneStudioShot && activeProject"
      :open="!!sceneStudioShotId"
      :project="activeProject"
      :shot="sceneStudioShot"
      :libtv="libtv"
      :libtv-connected="libtvConnected"
      :session-skill-ids="currentSessionSkillIds"
      @close="sceneStudioShotId = ''"
      @saved="applySceneRender"
      @composition-change="applySceneComposition"
      @actor-transform="applyActorTransform"
      @generate-video="generateShotVideo"
      @compare-submit="compareShotSubmit"
      @patch-shot="patchShot"
      @set-shot-skill="setShotSkill"
      @set-project-skill="setProjectSkill"
      @set-session-skills="setSessionSkills"
      @camera-spec-change="applyCameraSpec"
      @image-derived="applyImageDerived"
      @patch-scene="patchScene"
      @patch-character="patchCharacter"
      @notify="notify"
    />

    <!-- 方案 §5.4 生产前确认：消费 production_confirm 确认单，试拍与批量分开授权 -->
    <DramaProductionConfirmDialog
      v-if="confirmPlan"
      :plan="confirmPlan"
      @confirm="() => void onConfirmPlan(true)"
      @cancel="() => { void onConfirmPlan(false); }"
    />

    <transition name="ds-toast">
      <div v-if="toast" class="ds-toast" role="status">{{ toast }}</div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  ArrowLeft, ArrowUpRight, BookOpen, CheckCircle2, ChevronRight, Download, Film, Library, ListVideo, Plus, Sparkles, Users, Workflow, X,
} from 'lucide-vue-next';
import {
  DRAMA_EPISODE_STATUS_LABEL,
  DRAMA_SHOT_STATUS_LABEL,
  DRAMA_STAGE_LABEL,
  createBlankDramaProject,
  createSeedDramaProjects,
  buildDramaEpisodePromptPack,
  buildDramaShotPromptPack,
  buildDramaShotPrompt,
  dramaCameraLegacyFields,
  dramaCameraSnapshotFromSpec,
  dramaCameraSpecForShot,
  mergeDramaCameraSpecWithSnapshot,
  dramaProjectProgress,
  findDramaEpisode,
  findDramaShot,
  normalizeDramaProject,
  normalizeDramaSceneComposition,
  resolveDramaEngine,
  type DramaCharacter,
  type DramaEngineId,
  type DramaEpisodeStatus,
  type DramaExternalBatchPlanItem,
  type DramaExternalCostReport,
  type DramaExternalRenderTask,
  type DramaCameraSpec,
  type DramaImageDerivation,
  type DramaMediaReference,
  type DramaProductionConfirmPlan,
  type DramaProject,
  type DramaProposalStatus,
  type DramaRenderReference,
  type DramaScene,
  type DramaSceneComposition,
  type DramaShot,
  type DramaShotStatus,
  type DramaSkillBinding,
  type DramaStageKey,
  type DramaStageActor,
  type DramaStagePlan,
  type DramaVideoModelContract,
} from '@yan-zhi/shared';
import { api } from '../../api/client';
import DramaAssetsStage from './DramaAssetsStage.vue';
import DramaCrewBoard from './DramaCrewBoard.vue';
import type { DramaCrewStage } from './dramaCrewBoard';
import DramaEpisodesStage from './DramaEpisodesStage.vue';
import DramaProductionConfirmDialog from './DramaProductionConfirmDialog.vue';
import DramaProposalStage from './DramaProposalStage.vue';
import DramaSceneStudio from './DramaSceneStudio.vue';
import DramaCreativeCanvas from './DramaCreativeCanvas.vue';
import DramaScriptStage from './DramaScriptStage.vue';
import { useDramaLibtvChannel } from './useDramaLibtvChannel';
import { useIsMobile } from '../../composables/useIsMobile';
import { recipeContract } from './dramaLibtvUi';
import {
  countPendingShots,
  type DirectorWorkbenchContext,
} from './directorMode';

const isMobile = useIsMobile();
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
   * 兼容旧调用方（剪辑页浮层时期）。2026-12-02 外壳重做后本组件恒为流式工作区，
   * 该 prop 不再影响布局，仅保留以免外部传入时报未声明属性。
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
  (event: 'context-change', context: DirectorWorkbenchContext | null): void;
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

const newProject = reactive({
  title: '',
  logline: '',
  genre: '都市悬疑',
  artStyle: '电影感写实，低饱和青灰与暖黄点光',
  aspect: '9:16' as DramaProject['aspect'],
});
const libraryQuery = ref('');
const libraryStage = ref('');

const sortedProjects = computed(() => [...projects.value].sort((a, b) => b.updatedAt - a.updatedAt));
const filteredProjects = computed(() => {
  const q = libraryQuery.value.trim().toLowerCase();
  return sortedProjects.value.filter((p) => {
    if (libraryStage.value && p.activeStage !== libraryStage.value) return false;
    return !q || `${p.title} ${p.genre} ${p.logline || ''}`.toLowerCase().includes(q);
  });
});
const latestProject = computed(() => sortedProjects.value[0] || null);
const latestEpisodes = computed(() => latestProject.value?.episodes || []);
const libraryStats = computed(() => {
  const episodes = projects.value.flatMap((project) => project.episodes);
  const shots = episodes.flatMap((episode) => episode.shots);
  return {
    episodes: episodes.length,
    shots: shots.length,
    approved: shots.filter((shot) => shot.status === 'approved').length,
    pending: shots.filter((shot) => shot.status !== 'approved').length,
  };
});
const libraryFlow = computed(() => {
  const project = latestProject.value;
  if (!project) return [];
  const currentIndex = STAGES.findIndex((stage) => stage.key === project.activeStage);
  const shots = project.episodes.flatMap((episode) => episode.shots);
  const approved = shots.filter((shot) => shot.status === 'approved').length;
  return STAGES.map((stage, index) => {
    let detail = stage.hint;
    if (stage.key === 'script') detail = `${project.episodes.length} 集 · ${shots.length} 镜`;
    else if (stage.key === 'assets') detail = `${project.characters.length} 角色 · ${project.scenes.length} 场景`;
    else if (stage.key === 'proposal') detail = project.proposalLocked ? '制作配方已锁定' : '制作配方未锁定';
    else if (stage.key === 'episodes') detail = shots.length ? `${approved}/${shots.length} 镜已通过` : '等待分镜';
    return {
      ...stage,
      detail,
      status: index < currentIndex ? 'done' : index === currentIndex ? 'active' : 'pending',
    };
  });
});
const pendingShots = computed(() => {
  const project = latestProject.value;
  if (!project) return [];
  return project.episodes
    .flatMap((episode) => episode.shots
      .filter((shot) => shot.status !== 'approved')
      .map((shot) => ({
        id: shot.id,
        title: shot.title,
        status: shot.status,
        episodeId: episode.id,
        episodeTitle: `第${episode.no}集 ${episode.title}`,
      })))
    .slice(0, 3);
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
/** 岗位卡看板里 LLM 岗位的模型展示名：生产交接记录 > 当前选中的网页模型 > 首个可用模型。 */
const crewModelLabel = computed(() => {
  const project = activeProject.value;
  const picked = selectedWebModels.value.find((m) => m.id === selectedWebModelRowId.value) || selectedWebModels.value[0];
  return project?.productionHandoff?.modelLabel || picked?.name || webConnectors.value[0]?.models?.[0]?.name || '';
});
const currentProductionJob = computed(() => {
  const jobId = activeProject.value?.productionHandoff?.jobId;
  return jobId ? productionJobs.value.find((job) => job.jobId === jobId) || null : null;
});

// ===== LibTV 执行引擎通道（方案 §5.1）：全站唯一实例，向提案 / 镜头工作面透传 =====
const libtv = useDramaLibtvChannel();
const libtvConnected = computed(() => libtv.isConnected.value);
const libtvDetail = computed(() => libtv.connection.value.detail);
const libtvAuthorizing = computed(() => libtv.connection.value.status === 'authorizing');
const happywanStatus = computed(() => libtv.happywan.value);
const happywanBusy = ref(false);
const canvasOpen = ref(false);
const SESSION_SKILLS_KEY = 'yz:drama:session-skills';
const sessionSkillMap = ref<Record<string, string[]>>((() => {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(SESSION_SKILLS_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
})());
const currentSessionSkillIds = computed(() => (
  activeProject.value ? sessionSkillMap.value[activeProject.value.id] || [] : []
));

function setSessionSkills(skillIds: string[]): void {
  const projectId = activeProject.value?.id;
  if (!projectId) return;
  const ids = [...new Set(skillIds)].filter(Boolean).slice(0, 8);
  const next = { ...sessionSkillMap.value };
  if (ids.length) next[projectId] = ids;
  else delete next[projectId];
  sessionSkillMap.value = next;
  try { sessionStorage.setItem(SESSION_SKILLS_KEY, JSON.stringify(next)); } catch {}
}

function setShotSkill(payload: { shotId: string; binding?: DramaSkillBinding }): void {
  patchProject((project) => {
    const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === payload.shotId);
    if (!shot) return;
    if (payload.binding) shot.skillBinding = payload.binding;
    else delete shot.skillBinding;
  });
}

function setProjectSkill(binding?: DramaSkillBinding): void {
  patchProject((project) => {
    if (binding) project.productionSkills = binding;
    else delete project.productionSkills;
  });
}

function applyCameraSpec(payload: { shotId: string; cameraSpec: DramaCameraSpec }): void {
  patchProject((project) => {
    const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === payload.shotId);
    if (!shot) return;
    const snapshot = dramaCameraSnapshotFromSpec(payload.cameraSpec, shot.sceneComposition?.camera);
    const merged = mergeDramaCameraSpecWithSnapshot(payload.cameraSpec, snapshot);
    const legacy = dramaCameraLegacyFields(merged);
    shot.cameraSpec = merged;
    shot.shotSize = legacy.shotSize;
    shot.stage = {
      ...shot.stage,
      camera: {
        ...shot.stage.camera,
        ...legacy.camera,
      },
    };
    shot.sceneComposition = normalizeDramaSceneComposition({
      ...(shot.sceneComposition || {}),
      camera: snapshot,
    });
  });
}

function applyImageDerived(payload: {
  shotId: string;
  derivation: DramaImageDerivation;
  reference?: DramaMediaReference;
}): void {
  patchProject((project) => {
    project.imageDerivations = [
      ...(project.imageDerivations || []).filter((item) => item.id !== payload.derivation.id),
      payload.derivation,
    ];
    if (!payload.reference) return;
    const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === payload.shotId);
    if (!shot) return;
    shot.references = [
      ...(shot.references || []).filter((item) => item.id !== payload.reference!.id),
      payload.reference,
    ];
  });
}

function applyCanvasState(canvas: DramaProject['creativeCanvas']): void {
  patchProject((project) => {
    if (canvas) project.creativeCanvas = canvas;
    else delete project.creativeCanvas;
  });
}

function externalEngineOf(plan: DramaProductionConfirmPlan): 'libtv' | 'happywan' | null {
  return plan.engine === 'libtv' || plan.engine === 'happywan' ? plan.engine : null;
}

function ensureExternalEngineReady(engine: 'libtv' | 'happywan'): boolean {
  if (engine === 'libtv') {
    if (libtvConnected.value) return true;
    notify('LibTV 尚未连接：请先完成授权');
    void connectLibtv();
    return false;
  }
  if (happywanStatus.value.status === 'ready') return true;
  notify(`HappyWan CLI 未就绪：${happywanStatus.value.detail}`);
  void refreshHappywan();
  return false;
}

function mergeExternalRenderTask(task?: DramaExternalRenderTask): void {
  if (!task) return;
  patchProject((next) => {
    for (const episode of next.episodes) {
      const shot = episode.shots.find((item) => item.id === task.shotId);
      if (!shot) continue;
      const tasks = shot.externalTasks || [];
      const index = tasks.findIndex((item) => item.id === task.id);
      shot.externalTasks = index >= 0
        ? tasks.map((item, taskIndex) => (taskIndex === index ? task : item))
        : [...tasks, task];
      if (task.status === 'queued') shot.status = 'queued';
      else if (task.status === 'running') shot.status = 'generating';
      else if (task.status === 'review' || task.status === 'completed') shot.status = 'review';
      else if (task.status === 'failed') shot.status = 'failed';
      return;
    }
  });
}

function mergeExternalRenderResult(result: {
  task?: DramaExternalRenderTask;
  project?: Record<string, unknown>;
}): void {
  const serverProject = result.project as DramaProject | undefined;
  if (!serverProject) {
    mergeExternalRenderTask(result.task);
    return;
  }
  patchProject((next) => {
    if (next.id !== serverProject.id) return;
    const remoteShots = new Map(
      serverProject.episodes.flatMap((episode) => episode.shots).map((shot) => [shot.id, shot]),
    );
    for (const episode of next.episodes) {
      for (const shot of episode.shots) {
        const remote = remoteShots.get(shot.id);
        if (!remote) continue;
        if (remote.externalTasks) shot.externalTasks = remote.externalTasks;
        if (remote.outputs) shot.outputs = remote.outputs;
        if (remote.evidence) shot.evidence = remote.evidence;
        if (shot.id === result.task?.shotId) {
          if (remote.skillBinding) shot.skillBinding = remote.skillBinding;
          else delete shot.skillBinding;
        }
        shot.status = remote.status;
      }
    }
  });
}

/** 生成前确认单（方案 §5.4）：试拍与批量分开授权。 */
const confirmPlan = ref<DramaProductionConfirmPlan | null>(null);
const confirmTarget = ref<{
  shotId?: string;
  episodeId: string;
  scope: 'shot' | 'episode';
  /** P2 对比试拍：确认后按变体逐任务提交（模型 key / 语言）。 */
  variants?: Array<{ modelKey?: string; language?: string }>;
} | null>(null);
const confirmBusy = ref(false);

async function connectLibtv(): Promise<void> {
  const started = await libtv.startAuthorization();
  if (!started) {
    notify('LibTV 授权发起失败，可稍后重试');
    return;
  }
  notify('已打开 LibTV 授权窗口，完成后回到本页自动生效');
  // 授权在外部窗口完成，本页轮询回连状态（最多 10 次）。
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (libtv.connection.value.status === 'connected') return;
      void libtv.refreshConnection();
    }, 3000 * (attempt + 1));
    timers.add(timer);
  }
}

function selectProposalEngine(engine: DramaEngineId): void {
  if (engine === 'libtv' && !libtvConnected.value) {
    notify('LibTV 尚未连接：请先完成授权，引擎配方会由运行时动态发现');
    void connectLibtv();
    return;
  }
  if (engine === 'happywan' && happywanStatus.value.status !== 'ready') {
    void refreshHappywan();
  }
  const project = activeProject.value;
  const proposalId = project?.selectedProposalId || project?.proposals[0]?.id;
  if (!project || !proposalId) {
    notify('还没有可选的提案');
    return;
  }
  patchProject((next) => {
    const proposal = next.proposals.find((item) => item.id === proposalId);
    if (!proposal) return;
    proposal.recipe = {
      ...proposal.recipe,
      engineRecipe: { engine },
    };
  });
  notify(
    engine === 'libtv'
      ? '本提案已切换到 LibTV 连接器执行'
      : engine === 'happywan'
        ? '本提案已切换到 HappyWan 官方 CLI 执行'
        : '本提案已切回言智原生通道',
  );
  if (engine === 'happywan' && happywanStatus.value.status === 'ready') {
    void hydrateHappywanRecipe();
  }
}

async function refreshHappywan(): Promise<void> {
  if (happywanBusy.value) return;
  happywanBusy.value = true;
  try {
    const status = await libtv.refreshHappywanStatus();
    notify(status.status === 'ready' ? 'HappyWan CLI 已就绪' : status.detail);
    if (status.status === 'ready') await hydrateHappywanRecipe();
  } finally {
    happywanBusy.value = false;
  }
}

async function hydrateHappywanRecipe(): Promise<void> {
  const project = activeProject.value;
  const proposalId = project?.selectedProposalId || project?.proposals[0]?.id;
  if (!project || !proposalId) return;
  const proposal = project.proposals.find((item) => item.id === proposalId);
  if (!proposal || resolveDramaEngine(proposal.recipe).engine !== 'happywan') return;
  try {
    const discovered = (await libtv.discoverEngineModels(
      'happywan',
      happywanStatus.value.status === 'ready',
    )) as DramaVideoModelContract[];
    if (!discovered.length) {
      notify('HappyWan CLI 未返回可用视频模型，已保留默认模型并继续使用运行时校验');
      return;
    }
    const current = resolveDramaEngine(proposal.recipe);
    const picked = discovered.find((item) => item.modelKey === current.modelKey)
      || discovered.find((item) => item.modelKey === 'happywan')
      || discovered[0];
    patchProject((next) => {
      const target = next.proposals.find((item) => item.id === proposalId);
      if (!target) return;
      target.recipe = {
        ...target.recipe,
        engineRecipe: {
          engine: 'happywan',
          modelKey: picked.modelKey,
          ...(picked.maxDurationSec > 0 ? { maxDurationSec: picked.maxDurationSec } : {}),
          ...(picked.maxReferences > 0 ? { maxReferences: picked.maxReferences } : {}),
          nativeAudio: picked.nativeAudio,
          ...(picked.supportedLanguages.length ? { supportedLanguages: picked.supportedLanguages } : {}),
          ...(picked.inputKinds.length ? { inputKinds: picked.inputKinds } : {}),
          ...(picked.pricing ? { pricing: picked.pricing } : {}),
        },
      };
    });
    notify(`已发现 ${discovered.length} 个 HappyWan 模型，当前使用 ${picked.modelKey}`);
  } catch (error) {
    notify(`HappyWan 模型发现失败：${error instanceof Error ? error.message : String(error)}`);
  }
}
const productionJobTerminal = computed(() => ['completed', 'failed', 'cancelled', 'stalled'].includes(String(currentProductionJob.value?.status || '')));
const directorContext = computed<DirectorWorkbenchContext | null>(() => {
  const project = activeProject.value;
  if (!project) return null;
  const episode = project.episodes.find((item) => item.id === project.selectedEpisodeId) || project.episodes[0];
  const shot = episode?.shots.find((item) => item.id === project.selectedShotId) || episode?.shots[0];
  const allShots = project.episodes.flatMap((item) => item.shots);
  const latestStill = shot?.renderReferences
    ? [...shot.renderReferences].reverse().find((item) => item.kind === 'still')
    : undefined;
  const characterNames = (shot?.characterIds || [])
    .map((id) => project.characters.find((character) => character.id === id)?.name || '')
    .filter(Boolean);
  return {
    projectId: project.id,
    projectTitle: project.title,
    posteredAt: project.updatedAt,
    stage: project.activeStage,
    progress: dramaProjectProgress(project),
    episodeId: episode?.id || '',
    episodeTitle: episode ? `第${episode.no}集 ${episode.title}` : '未选择剧集',
    shotId: shot?.id || '',
    shotTitle: shot?.title || '未选择镜头',
    shotStatus: shot?.status || 'draft',
    shotDuration: shot?.duration || 0,
    characterNames,
    characterCount: project.characters.length,
    sceneCount: project.scenes.length,
    shotCount: allShots.length,
    pendingShotCount: countPendingShots(allShots),
    previsCount: allShots.reduce((total, item) => total + (item.renderReferences?.length || 0), 0),
    approvedShotCount: allShots.filter((item) => item.status === 'approved').length,
    proposalLocked: project.proposalLocked,
    productionStatus: currentProductionJob.value?.status || project.productionHandoff?.status || '',
    shots: (episode?.shots || []).map((item) => ({
      id: item.id,
      title: item.title,
      status: item.status,
      duration: item.duration,
      ...(item.renderReferences?.find((reference) => reference.kind === 'still')?.url
        ? { stillUrl: item.renderReferences.find((reference) => reference.kind === 'still')?.url }
        : {}),
    })),
  };
});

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

watch(directorContext, (context) => {
  emit('context-change', context);
}, { immediate: true, deep: true });

onMounted(() => {
  projects.value = loadProjects();
  void syncServerProjects();
  void libtv.refreshConnection();
  void libtv.refreshHappywanStatus().then((status) => {
    if (status.status === 'ready') void hydrateHappywanRecipe();
  });
  productionPollTimer = setInterval(() => {
    if (studioOpen.value && activeProjectId.value) void refreshProductionJobs();
  }, 2000);
  void nextTick(() => rootRef.value?.focus());
});

onBeforeUnmount(() => {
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
  canvasOpen.value = false;
  void nextTick(refreshProductionJobs);
}

function openLibraryEpisode(projectId: string, episodeId: string): void {
  openProject(projectId);
  void nextTick(() => {
    if (episodeId) selectEpisode(episodeId);
  });
}

function openLibraryShot(projectId: string, episodeId: string, shotId: string): void {
  openProject(projectId);
  void nextTick(() => {
    if (episodeId) selectEpisode(episodeId);
    if (shotId) selectShot(shotId);
    setStage('episodes');
  });
}

function backToLibrary(): void {
  studioOpen.value = false;
  canvasOpen.value = false;
  activeProjectId.value = '';
  productionJobs.value = [];
}

function closeStudio(): void {
  // 仅保留为对外出口：浮层时期的 header「关闭」已删除，宿主如需关页可监听 close。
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
  if (newProject.logline.trim()) project.logline = newProject.logline.trim();
  projects.value = [project, ...projects.value];
  persist();
  newProjectOpen.value = false;
  newProject.logline = '';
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

/** 岗位卡派活：切到该岗位对应的制作阶段，并提示当前负责模型。 */
function handleCrewDispatch(stage: DramaCrewStage): void {
  setStage(stage.targetStage);
  const stageLabel = STAGES.find((item) => item.key === stage.targetStage)?.label || stage.targetStage;
  notify(`已派活：${stage.label}（${stage.model}）→ 已切到「${stageLabel}」阶段`);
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
    if (!shot) return;
    shot.sceneComposition = composition;
    if (composition.camera) {
      shot.cameraSpec = mergeDramaCameraSpecWithSnapshot(
        dramaCameraSpecForShot(shot),
        composition.camera,
      );
    }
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

async function generateShotVideo(shotId: string): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  if (!project.proposalLocked) {
    notify('请先在提案阶段锁定制作配方，再启动镜头视频生成');
    return;
  }
  // 方案 §5.4：任何「开始生成」都先出确认单（引擎 / 真实模型 / 预算 / 授权范围）。
  const proposal = project.proposals.find((item) => item.id === project.selectedProposalId) || project.proposals[0];
  const episode = project.episodes.find((item) => item.shots.some((shot) => shot.id === shotId));
  if (!episode || !proposal) {
    notify('当前镜头缺少所属剧集或提案配方');
    return;
  }
  const contract = recipeContract(proposal.recipe.engineRecipe);
  confirmTarget.value = { shotId, episodeId: episode.id, scope: 'shot' };
  confirmBusy.value = true;
  try {
    const result = await libtv.fetchConfirmPlan({
      projectId: project.id,
      episodeId: episode.id,
      shotId,
      scope: 'shot',
      authorizationScope: 'trial-shot',
      ...(contract ? { contract } : {}),
    });
    confirmPlan.value = result.plan;
  } catch (error) {
    notify(`获取生产确认单失败：${error instanceof Error ? error.message : String(error)}`);
    confirmTarget.value = null;
  } finally {
    confirmBusy.value = false;
  }
}

/** 整集批量（方案 §5.4）：先出批量授权确认单，确认后按 batch_plan 逐镜提交。 */
async function startLibtvBatchConfirm(options?: { retryShotId?: string; targetShotId?: string }): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  const proposal = project.proposals.find((item) => item.id === project.selectedProposalId) || project.proposals[0];
  const focusedShot = options?.retryShotId || options?.targetShotId;
  const episode = (focusedShot
    ? project.episodes.find((item) => item.shots.some((shot) => shot.id === focusedShot))
    : undefined)
    || findDramaEpisode(project, project.selectedEpisodeId)
    || project.episodes[0];
  if (!episode || !proposal) {
    notify('当前作品缺少可生产的剧集或提案');
    return;
  }
  const engine = resolveDramaEngine(proposal.recipe).engine;
  if (engine !== 'native' && !ensureExternalEngineReady(engine)) {
    return;
  }
  const contract = recipeContract(proposal.recipe.engineRecipe);
  confirmTarget.value = { episodeId: episode.id, scope: 'episode' };
  confirmBusy.value = true;
  try {
    const result = await libtv.fetchConfirmPlan({
      projectId: project.id,
      episodeId: episode.id,
      scope: 'episode',
      authorizationScope: 'batch',
      ...(contract ? { contract } : {}),
    });
    confirmPlan.value = result.plan;
  } catch (error) {
    notify(`获取批量确认单失败：${error instanceof Error ? error.message : String(error)}`);
    confirmTarget.value = null;
  } finally {
    confirmBusy.value = false;
  }
}

/** 按 batch_plan 逐镜执行：submit / retry 直接提交，resume 由幂等键回读，skip 保留原因。 */
async function runLibtvBatch(plan: DramaProductionConfirmPlan, episodeId: string): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  const proposal = project.proposals.find((item) => item.id === project.selectedProposalId) || project.proposals[0];
  const contract = recipeContract(proposal?.recipe.engineRecipe);
  confirmBusy.value = true;
  let submitted = 0;
  let resumed = 0;
  const skipped: string[] = [];
  try {
    const batch = await libtv.fetchBatchPlan({ projectId: project.id, episodeId });
    const items = batch.items || [];
    for (const item of items as DramaExternalBatchPlanItem[]) {
      if (item.action === 'skip') {
        skipped.push(`SC-${item.shotId}：${item.reason}`);
        continue;
      }
      try {
        const result = await libtv.dispatchExternalRender({
          projectId: project.id,
          episodeId,
          shotId: item.shotId,
          engine: plan.engine,
          ...(currentSessionSkillIds.value.length
            ? { skillIds: currentSessionSkillIds.value, skillScope: 'session' as const }
            : {}),
          ...(item.action === 'retry' ? { retryFailed: true } : {}),
          ...(contract ? { contract } : {}),
        });
        const isDispatched = Boolean((result as { dispatched?: boolean }).dispatched);
        if (isDispatched) submitted += 1;
        else resumed += 1;
        mergeExternalRenderResult(result as {
          task?: DramaExternalRenderTask;
          project?: Record<string, unknown>;
        });
      } catch (error) {
        skipped.push(`SC-${item.shotId}：提交失败 ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const parts = [
      `批量生产已按原幂等键执行：新提交 ${submitted} 镜、恢复 ${resumed} 镜`,
      skipped.length ? `，跳过 ${skipped.length} 镜` : '',
    ];
    notify(parts.join(''));
    if (skipped.length) {
      notify(`跳过明细：${skipped.slice(0, 3).join('；')}${skipped.length > 3 ? '…' : ''}`);
    }
    void plan;
  } catch (error) {
    notify(`批量任务计划读取失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    confirmBusy.value = false;
  }
}

/** P2 · 对比试拍入口：先出确认单，确认后按变体逐任务提交。 */
async function compareShotSubmit(payload: { shotId: string; models: string[]; language?: string }): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  if (!project.proposalLocked) {
    notify('请先锁定制作配方，再发起对比试拍');
    return;
  }
  const proposal = project.proposals.find((item) => item.id === project.selectedProposalId) || project.proposals[0];
  const episode = project.episodes.find((item) => item.shots.some((shot) => shot.id === payload.shotId));
  if (!episode || !proposal) {
    notify('当前镜头缺少所属剧集或提案配方');
    return;
  }
  const engine = resolveDramaEngine(proposal.recipe).engine;
  if (engine !== 'native' && !ensureExternalEngineReady(engine)) {
    return;
  }
  const contract = recipeContract(proposal.recipe.engineRecipe);
  const variants = [
    ...payload.models.map((modelKey) => ({ modelKey })),
    ...(payload.language ? [{ language: payload.language }] : []),
  ];
  confirmTarget.value = { shotId: payload.shotId, episodeId: episode.id, scope: 'shot', variants };
  confirmBusy.value = true;
  try {
    const result = await libtv.fetchConfirmPlan({
      projectId: project.id,
      episodeId: episode.id,
      shotId: payload.shotId,
      scope: 'shot',
      authorizationScope: 'trial-shot',
      ...(contract ? { contract } : {}),
    });
    confirmPlan.value = result.plan;
  } catch (error) {
    notify(`获取对比试拍确认单失败：${error instanceof Error ? error.message : String(error)}`);
    confirmTarget.value = null;
  } finally {
    confirmBusy.value = false;
  }
}

/** 变体逐任务提交：contract 由引擎配方推导并覆盖模型 key，语言变体走独立幂等键。 */
async function runVariantSubmissions(
  plan: DramaProductionConfirmPlan,
  target: NonNullable<typeof confirmTarget.value>,
): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  const shot = findDramaShot(project, target.shotId || '');
  if (!shot) return;
  const baseContract = recipeContract(
    (project.proposals.find((item) => item.id === project.selectedProposalId) || project.proposals[0])?.recipe?.engineRecipe,
  );
  const stillReference = shot.renderReferences
    ? [...shot.renderReferences].reverse().find((item) => item.kind === 'still')
    : undefined;
  confirmBusy.value = true;
  let done = 0;
  const failures: string[] = [];
  try {
    for (const variant of target.variants || []) {
      const contract = variant.modelKey && baseContract
        ? { ...baseContract, modelKey: variant.modelKey }
        : variant.modelKey
          ? undefined
          : baseContract || undefined;
      try {
        const result = await libtv.dispatchExternalRender({
          projectId: project.id,
          episodeId: target.episodeId,
          shotId: shot.id,
          engine: plan.engine,
          ...(currentSessionSkillIds.value.length
            ? { skillIds: currentSessionSkillIds.value, skillScope: 'session' as const }
            : {}),
          prompt: buildDramaShotPrompt(project, shot),
          durationSec: shot.duration || 5,
          ...(stillReference ? { stillFile: stillReference.file } : {}),
          ...(plan.size ? { size: plan.size } : {}),
          ...(variant.language ? { language: variant.language } : {}),
          references: shot.references || [],
          ...(contract ? { contract } : {}),
        });
        mergeExternalRenderResult(result as {
          task?: DramaExternalRenderTask;
          project?: Record<string, unknown>;
        });
        done += 1;
      } catch (error) {
        failures.push(`${variant.modelKey || variant.language}：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    notify(`对比试拍已提交 ${done} 个变体${failures.length ? `，失败 ${failures.length} 个：${failures[0]}` : ''}`);
    if (failures.length > 1) notify(failures.slice(1).join('；'));
  } finally {
    confirmBusy.value = false;
  }
}

async function onConfirmPlan(confirmed: boolean): Promise<void> {
  const plan = confirmPlan.value;
  const target = confirmTarget.value;
  const project = activeProject.value;
  if (!plan || !target || !project) return;
  confirmPlan.value = null;
  confirmTarget.value = null;
  if (!confirmed) return;
  const externalEngine = externalEngineOf(plan);
  if (!externalEngine) {
    // 原生通道：沿用既有 AI 短剧导演派发链路。
    startProduction('agent', target.shotId ? { targetShotId: target.shotId } : undefined);
    return;
  }
  if (!ensureExternalEngineReady(externalEngine)) {
    return;
  }
  if (target.scope === 'episode') {
    await runLibtvBatch(plan, target.episodeId);
    return;
  }
  if (target.variants?.length) {
    await runVariantSubmissions(plan, target);
    return;
  }
  if (!target.shotId) return;
  const shot = findDramaShot(project, target.shotId);
  const proposal = project.proposals.find((item) => item.id === project.selectedProposalId) || project.proposals[0];
  const contract = recipeContract(proposal?.recipe.engineRecipe);
  const stillReference = shot?.renderReferences
    ? [...shot.renderReferences].reverse().find((item) => item.kind === 'still')
    : undefined;
  confirmBusy.value = true;
  try {
    const result = await libtv.dispatchExternalRender({
      projectId: project.id,
      episodeId: target.episodeId,
      shotId: target.shotId,
      engine: plan.engine,
      ...(currentSessionSkillIds.value.length
        ? { skillIds: currentSessionSkillIds.value, skillScope: 'session' as const }
        : {}),
      prompt: shot ? buildDramaShotPrompt(project, shot) : '',
      durationSec: shot?.duration || 5,
      ...(stillReference ? { stillFile: stillReference.file } : {}),
      ...(plan.size ? { size: plan.size } : {}),
      references: shot?.references || [],
      ...(contract ? { contract } : {}),
    });
    const task = result.task as DramaExternalRenderTask | undefined;
    mergeExternalRenderResult(result as {
      task?: DramaExternalRenderTask;
      project?: Record<string, unknown>;
    });
    notify(task?.status === 'review'
      ? `${externalEngine === 'happywan' ? 'HappyWan' : 'LibTV'} 已返回产物，等待验收`
      : `${externalEngine === 'happywan' ? 'HappyWan' : 'LibTV'} 真实外部任务已提交，进度见镜头工作面`);
  } catch (error) {
    notify(`外部渲染提交失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    confirmBusy.value = false;
  }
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
  const preProposal = project.proposals.find((item) => item.id === project.selectedProposalId) || project.proposals[0];
  // 方案 §5.1 / §5.4：LibTV 引擎不走导演会话，整集批量先出批量授权确认单，
  // 确认后按 batch_plan 逐镜提交（幂等恢复优先，不重复付费）。
  if (preProposal && resolveDramaEngine(preProposal.recipe).engine !== 'native' && channel === 'agent') {
    void startLibtvBatchConfirm(options);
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

// ===== 外部渲染成本报表 + 批量任务计划（方案 §5 / P2）：消费 cost_report 与 batch_plan =====
const costReport = ref<DramaExternalCostReport | null>(null);
const batchItems = ref<DramaExternalBatchPlanItem[]>([]);
const costReportLoading = ref(false);

async function requestCostReport(): Promise<void> {
  const project = activeProject.value;
  if (!project) return;
  costReportLoading.value = true;
  try {
    const result = await libtv.fetchCostReport(project.id);
    costReport.value = result.report;
  } catch (error) {
    notify(`成本报表读取失败：${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    const batch = await libtv.fetchBatchPlan({ projectId: project.id });
    batchItems.value = batch.items || [];
  } catch {
    // 批量计划读取失败不阻塞成本报表展示。
    batchItems.value = [];
  } finally {
    costReportLoading.value = false;
  }
}

// ===== P2 · 部分失败重试：按 batch_plan 的 retry 动作逐镜按原幂等键重跑 =====
const batchRetrying = ref(false);

async function retryFailedShots(): Promise<void> {
  const project = activeProject.value;
  if (!project || batchRetrying.value) return;
  const proposal = project.proposals.find((item) => item.id === project.selectedProposalId) || project.proposals[0];
  const engine = resolveDramaEngine(proposal?.recipe).engine;
  if (engine === 'native') return;
  if (!ensureExternalEngineReady(engine)) return;
  const contract = recipeContract(proposal?.recipe.engineRecipe);
  batchRetrying.value = true;
  let retried = 0;
  const failures: string[] = [];
  try {
    const batch = await libtv.fetchBatchPlan({ projectId: project.id });
    for (const item of (batch.items || []) as DramaExternalBatchPlanItem[]) {
      if (item.action !== 'retry') continue;
      const episodeId = project.episodes.find((episode) =>
        episode.shots.some((shot) => shot.id === item.shotId))?.id;
      try {
        const result = await libtv.dispatchExternalRender({
          projectId: project.id,
          ...(episodeId ? { episodeId } : {}),
          shotId: item.shotId,
          engine,
          ...(currentSessionSkillIds.value.length
            ? { skillIds: currentSessionSkillIds.value, skillScope: 'session' as const }
            : {}),
          retryFailed: true,
          ...(contract ? { contract } : {}),
        });
        mergeExternalRenderResult(result as {
          task?: DramaExternalRenderTask;
          project?: Record<string, unknown>;
        });
        retried += 1;
      } catch (error) {
        failures.push(`${item.shotId}：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    notify(`已按原幂等键重试 ${retried} 个失败镜头${failures.length ? `，${failures.length} 个失败：${failures[0]}` : ''}`);
    await requestCostReport();
  } catch (error) {
    notify(`重试计划读取失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    batchRetrying.value = false;
  }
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

defineExpose({
  startProduction,
  backToLibrary,
  focusShot(shotId: string): void {
    selectShot(shotId);
    setStage('episodes');
  },
});

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  return `${Math.floor(diff / 86400000)} 天前`;
}
</script>

<style scoped>
/* ============================================================
   短剧制片台外壳（2026-12-02 重做）
   ------------------------------------------------------------
   规则：
   ① 普通流式 flex，禁止 position:fixed（本组件是 /director 路由里的工作区）
   ② 所有颜色/字号/圆角/间距/动效只引用 tokens.css 变量，零 hex / 零 rgb()
   ③ 类名 .ds-*（Drama Studio 外壳），状态后缀用 .is-*
   守门：packages/ui/test/dramaTokens.test.ts
   ============================================================ */

.ds {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-canvas);
  color: var(--color-text);
  font-family: var(--font-body);
}

.ds:focus {
  outline: none;
}

/* ===== 通用按钮：图标 + 文字，控件档圆角 ===== */
.ds-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-height: 30px;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-family: inherit;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-sm);
  white-space: nowrap;
  cursor: pointer;
  transition: border-color var(--motion-fast) var(--ease-standard),
              color var(--motion-fast) var(--ease-standard),
              background-color var(--motion-fast) var(--ease-standard);
}

.ds-btn:hover:not(:disabled) {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.ds-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.ds-btn-primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--viz-on-solid);
}

.ds-btn-primary:hover:not(:disabled) {
  background: var(--color-primary-dark);
  border-color: var(--color-primary-dark);
  color: var(--viz-on-solid);
}

.ds-btn-quiet {
  background: transparent;
}

.ds-canvas-entry.is-active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.ds-icon-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
  transition: background-color var(--motion-fast) var(--ease-standard),
              color var(--motion-fast) var(--ease-standard);
}

.ds-icon-btn:hover {
  background: var(--color-surface-hover);
  color: var(--color-text);
}

/* ============================================================
   一级：作品库
   ============================================================ */
.ds-library {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: var(--space-3) clamp(var(--space-4), 2.4vw, var(--space-6));
}

.ds-library-head,
.ds-library-body,
.ds-library-empty {
  max-width: 1180px;
  margin-right: auto;
  margin-left: auto;
}

.ds-library-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--space-4);
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--color-border);
}

.ds-library-copy {
  min-width: 0;
}

.ds-library-kicker {
  display: block;
  color: var(--color-primary);
  font-size: var(--font-size-xs);
  font-weight: 600;
}

.ds-library-title {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  margin-top: 2px;
}

.ds-library-copy h1 {
  margin: 0;
  color: var(--color-text);
  font-size: 20px;
  font-weight: 650;
  line-height: 1.25;
}

.ds-library-count {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--color-surface-hover);
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.ds-library-copy p {
  margin: 2px 0 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-sm);
}

.ds-library-head-side {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-4);
}

.ds-library-stats {
  display: flex;
  align-items: center;
  margin: 0;
}

.ds-library-stats div {
  min-width: 56px;
  padding: 0 var(--space-3);
  border-left: 1px solid var(--color-border);
}

.ds-library-stats div:first-child {
  padding-left: 0;
  border-left: 0;
}

.ds-library-stats dt {
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.2;
}

.ds-library-stats dd {
  margin: 2px 0 0;
  color: var(--color-text);
  font-size: var(--font-size-md);
  font-variant-numeric: tabular-nums;
  font-weight: 650;
  line-height: 1.2;
}

.ds-library-head { flex: 0 0 auto; }
.ds-library-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 264px;
  align-items: start;
  gap: var(--space-4);
  margin-top: var(--space-4);
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.ds-library-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.ds-works-wrap { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding-right: 4px; }
.ds-library-aside { min-height: 0; overflow-y: auto; }
.ds-filter {
  border: 1px solid var(--color-border); border-radius: var(--radius-sm);
  background: var(--color-bg); color: var(--color-text); padding: 5px 8px; font-size: var(--font-size-xs);
}
.ds-filter-empty { font-size: var(--font-size-xs); color: var(--color-text-tertiary); padding: var(--space-4) 0; text-align: center; }

.ds-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
  flex: 0 0 auto;
}

.ds-section-head > div {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
}

.ds-section-head h2,
.ds-panel-head h2,
.ds-episode-strip-head h2 {
  margin: 0;
  color: var(--color-text);
  font-size: var(--font-size-base);
  font-weight: 600;
  line-height: 1.3;
}

.ds-section-head span {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.ds-section-count {
  min-width: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--color-surface-hover);
  color: var(--color-text-secondary) !important;
  font-size: 10px !important;
  line-height: 18px;
  text-align: center;
}

/* 卡片墙：auto-fit 让单作品铺满主栏，多作品自动分栏。 */
.ds-works {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 390px), 1fr));
  gap: var(--space-3);
}

.ds-work,
.ds-episode-strip,
.ds-panel {
  min-width: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
}

.ds-work {
  position: relative;
  display: grid;
  grid-template-columns: 104px minmax(0, 1fr);
  gap: var(--space-3);
  padding: var(--space-3);
  transition: border-color var(--motion-fast) var(--ease-standard),
              box-shadow var(--motion-fast) var(--ease-standard);
  cursor: pointer;
}

.ds-work:hover {
  border-color: var(--color-primary-ring);
  box-shadow: var(--shadow-1);
}

.ds-work:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* 封面：深底 + 作品主色（--work-color 由角色色注入），内部文字走反白。 */
.ds-cover {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 104px;
  height: 142px;
  overflow: hidden;
  border-radius: var(--radius-xs);
  background: color-mix(in srgb, var(--work-color) 24%, var(--viz-bg-raised));
  color: var(--viz-text);
}

.ds-cover::before {
  position: absolute;
  inset: var(--space-2);
  border: 1px solid var(--viz-glass-line);
  border-radius: var(--radius-xs);
  content: '';
  pointer-events: none;
}

.ds-cover-aspect {
  position: absolute;
  top: var(--space-2);
  left: var(--space-2);
  color: var(--viz-text-tertiary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.ds-cover-count {
  display: flex;
  align-items: baseline;
  gap: 2px;
}

.ds-cover-count strong {
  color: var(--viz-text-strong);
  font-size: 32px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  line-height: 1;
}

.ds-cover-count small {
  color: var(--viz-text-tertiary);
  font-size: var(--font-size-xs);
}

.ds-cover-rate {
  position: absolute;
  right: var(--space-2);
  bottom: var(--space-2);
  left: var(--space-2);
  height: 3px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--viz-glass-line);
}

.ds-cover-rate i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--viz-warning);
  transition: width var(--motion-base) var(--ease-out);
}

.ds-work-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding: 1px 0;
}

.ds-work-title {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.ds-work-title h2 {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-md);
  font-weight: 600;
  line-height: var(--line-height-md);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-stage-badge {
  flex: none;
  padding: 1px 6px;
  border-radius: var(--radius-xs);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: 10px;
  white-space: nowrap;
}

.ds-work-open {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 28px;
  margin-left: auto;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 11px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
}

.ds-work:hover .ds-work-open,
.ds-work-open:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.ds-work-copy > p {
  display: -webkit-box;
  margin: var(--space-2) 0;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-sm);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}

.ds-work-progress {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.ds-progress-track {
  flex: 1 1 auto;
  min-width: 0;
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--color-surface-hover);
}

.ds-progress-track i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--color-primary);
}

.ds-work-progress > span {
  flex: none;
  color: var(--color-text-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ds-work-meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  margin-top: auto;
  padding-top: var(--space-2);
  padding-right: 28px;
}

.ds-work-meta span {
  padding: 1px 6px;
  border-radius: var(--radius-xs);
  background: var(--color-surface-hover);
  color: var(--color-text-tertiary);
  font-size: 10px;
  white-space: nowrap;
}

.ds-work-delete {
  position: absolute;
  right: var(--space-2);
  bottom: var(--space-2);
  display: none;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-surface);
  color: var(--color-text-tertiary);
  cursor: pointer;
}

.ds-work-delete:hover {
  border-color: var(--color-danger);
  color: var(--color-danger);
}

.ds-work:hover .ds-work-delete,
.ds-work:focus-within .ds-work-delete {
  display: grid;
}

.ds-episode-strip {
  margin-top: var(--space-4);
  padding: var(--space-3);
}

.ds-episode-strip-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}

.ds-episode-strip-head > div {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
}

.ds-episode-strip-head span {
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-episode-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  gap: var(--space-2);
}

.ds-episode-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) 14px;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-surface);
  color: var(--color-text-tertiary);
  text-align: left;
  cursor: pointer;
}

.ds-episode-row:hover {
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.ds-episode-no {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-episode-copy {
  min-width: 0;
}

.ds-episode-copy strong,
.ds-episode-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-episode-copy strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: 550;
}

.ds-episode-copy small {
  margin-top: 1px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.ds-library-aside {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.ds-panel {
  padding: 8px 10px;
}

.ds-panel-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: 2px;
}

.ds-panel-head > span {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-flow {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ds-flow li {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  align-items: center;
  gap: var(--space-2);
  padding: 1px 0;
}

.ds-flow-mark {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--color-surface-hover);
  color: var(--color-text-tertiary);
}

.ds-flow-mark > span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-text-tertiary);
  opacity: .6;
}

.ds-flow li.is-done .ds-flow-mark {
  background: var(--color-success-soft);
  color: var(--color-success);
}

.ds-flow li.is-active .ds-flow-mark {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.ds-flow li.is-active .ds-flow-mark > span {
  background: var(--color-primary);
  opacity: 1;
}

.ds-flow-copy strong,
.ds-flow-copy small {
  display: block;
}

.ds-flow-copy strong {
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
  font-weight: 550;
  line-height: 1.3;
}

.ds-flow li.is-active .ds-flow-copy strong {
  color: var(--color-text);
}

.ds-flow-copy small {
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.25;
}

.ds-pending-list {
  display: grid;
  gap: 1px;
}

.ds-pending-row {
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr) 13px;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  padding: 3px 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-tertiary);
  text-align: left;
  cursor: pointer;
}

.ds-pending-row:hover {
  border-color: var(--color-border);
  background: var(--color-surface-hover);
}

.ds-pending-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-text-tertiary);
}

.ds-pending-dot.is-queued,
.ds-pending-dot.is-generating {
  background: var(--color-primary);
}

.ds-pending-dot.is-review {
  background: var(--color-warning);
}

.ds-pending-dot.is-failed {
  background: var(--color-danger);
}

.ds-pending-copy {
  min-width: 0;
}

.ds-pending-copy strong,
.ds-pending-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-pending-copy strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: 550;
  line-height: 1.3;
}

.ds-pending-copy small {
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.3;
}

.ds-panel-empty {
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.ds-library-note {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  margin: 0;
  padding: 0 2px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.5;
}

.ds-library-note svg {
  flex: none;
  margin-top: 1px;
}

.ds-library-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: 320px;
  padding: var(--space-5);
  text-align: center;
}

.ds-library-empty-icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: var(--radius-sm);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.ds-library-empty h2 {
  margin: var(--space-2) 0 0;
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: 600;
}

.ds-library-empty p {
  max-width: 360px;
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-sm);
}

.ds-library-empty .ds-btn {
  margin-top: var(--space-2);
}

/* ============================================================
   二级：作品内 —— 面包屑 / 头信息 / 阶段导航 / 内容
   ============================================================ */
.ds-project {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  flex-direction: column;
}

/* 面包屑条：与剪辑台 .cp-compound-nav 同构（一条细横条，右侧放进度与导出） */
.ds-crumb {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: none;
  min-height: 34px;
  padding: 0 clamp(var(--space-3), 2vw, var(--space-4));
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.ds-crumb-back {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 2px var(--space-1);
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-secondary);
  font-family: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
  transition: color var(--motion-fast) var(--ease-standard);
}

.ds-crumb-back:hover {
  color: var(--color-primary);
}

.ds-crumb-sep {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-sm);
}

.ds-crumb-current {
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-crumb-spacer {
  flex: 1;
  min-width: 0;
}

.ds-progress {
  flex-shrink: 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ds-project-head {
  display: flex;
  flex: none;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-5);
  padding: var(--space-3) clamp(var(--space-3), 2vw, var(--space-4));
  border-bottom: 1px solid var(--color-border);
}

.ds-project-copy {
  min-width: 0;
}

.ds-project-kicker {
  color: var(--color-primary);
  font-size: var(--font-size-xs);
  font-weight: 600;
}

.ds-project-name {
  display: block;
  width: min(520px, 70%);
  margin: 2px 0 0;
  padding: 1px var(--space-1);
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-lg);
  font-weight: 600;
  line-height: var(--line-height-lg);
  transition: border-color var(--motion-fast) var(--ease-standard),
              background-color var(--motion-fast) var(--ease-standard);
}

.ds-project-name:hover {
  border-color: var(--color-border);
}

.ds-project-name:focus {
  outline: none;
  border-color: var(--color-primary);
  background: var(--color-surface);
}

.ds-project-copy p {
  max-width: 680px;
  margin: var(--space-1) 0 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-sm);
}

.ds-project-facts {
  display: grid;
  flex-shrink: 0;
  grid-template-columns: repeat(4, minmax(72px, auto));
  margin: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.ds-project-facts div {
  padding: var(--space-2) var(--space-3);
}

.ds-project-facts div + div {
  border-left: 1px solid var(--color-border);
}

.ds-project-facts dt {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.ds-project-facts dd {
  margin: 2px 0 0;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  white-space: nowrap;
}

/* 阶段导航：下划线式页签（选中态用主色指示条，不做色块） */
.ds-stages {
  display: flex;
  flex: none;
  gap: 2px;
  padding: 0 clamp(var(--space-3), 2vw, var(--space-4));
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.ds-stages button {
  position: relative;
  display: grid;
  grid-template-columns: 16px auto;
  align-items: center;
  column-gap: var(--space-2);
  min-width: 120px;
  min-height: 46px;
  padding: var(--space-1) var(--space-3);
  border: 0;
  border-radius: var(--radius-xs) var(--radius-xs) 0 0;
  background: transparent;
  color: var(--color-text-secondary);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: color var(--motion-fast) var(--ease-standard),
              background-color var(--motion-fast) var(--ease-standard);
}

.ds-stages button::after {
  position: absolute;
  right: var(--space-2);
  bottom: -1px;
  left: var(--space-2);
  height: 2px;
  border-radius: 999px;
  background: transparent;
  content: '';
  transition: background-color var(--motion-fast) var(--ease-standard);
}

.ds-stages button:hover {
  background: var(--color-surface-hover);
}

.ds-stages button.is-active {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.ds-stages button.is-active::after {
  background: var(--color-primary);
}

.ds-stages span {
  font-size: var(--font-size-base);
  font-weight: 600;
}

.ds-stages small {
  grid-column: 2;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.ds-stages button.is-active small {
  color: var(--color-primary);
}

/* 阶段内容：子组件自带布局，这里只负责撑满剩余高度并裁切 */
.ds-stage-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  flex-direction: column;
  overflow: hidden;
}

.ds-stage-body > * {
  flex: 1 1 auto;
  min-height: 0;
}

/* ============================================================
   新建作品弹窗
   ============================================================ */
.ds-dialog-mask {
  position: absolute;
  inset: 0;
  z-index: var(--z-overlay);
  display: grid;
  place-items: center;
  padding: var(--space-5);
  background: color-mix(in srgb, var(--color-text) 32%, transparent);
}

.ds-dialog {
  width: min(480px, 100%);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--overlay-radius);
  background: var(--color-surface);
  box-shadow: var(--overlay-shadow);
}

.ds-dialog-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
  margin-bottom: var(--space-3);
}

.ds-dialog-kicker {
  color: var(--color-primary);
  font-size: var(--font-size-xs);
  font-weight: 600;
}

.ds-dialog-head h2 {
  margin: 2px 0 0;
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: 600;
  line-height: var(--line-height-lg);
}

.ds-dialog-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-3);
}

.ds-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  margin-bottom: var(--space-3);
}

.ds-field > span {
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  font-weight: 600;
}

.ds-field input,
.ds-field select {
  width: 100%;
  min-height: 32px;
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  outline: none;
  background: var(--color-surface);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-base);
  transition: border-color var(--motion-fast) var(--ease-standard);
}

.ds-field input:focus,
.ds-field select:focus {
  border-color: var(--color-primary);
}

.ds-dialog-note {
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  line-height: var(--line-height-xs);
}

.ds-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-4);
}

/* ============================================================
   提示条
   ============================================================ */
.ds-toast {
  position: absolute;
  right: var(--space-4);
  bottom: var(--space-4);
  z-index: var(--z-message);
  max-width: 360px;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  box-shadow: var(--shadow-2);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-sm);
}

.ds-toast-enter-active,
.ds-toast-leave-active {
  transition: opacity var(--motion-base) var(--ease-out),
              transform var(--motion-base) var(--ease-out);
}

.ds-toast-enter-from,
.ds-toast-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

/* ============================================================
   响应式
   ============================================================ */
@media (max-width: 1080px) {
  .ds-library-body {
    grid-template-columns: minmax(0, 1fr);
  }

  .ds-library-aside {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }

  .ds-library-note {
    grid-column: 1 / -1;
  }

  .ds-project-head {
    flex-direction: column;
    gap: var(--space-3);
  }

  .ds-project-facts {
    width: 100%;
  }
}

@media (max-width: 760px) {
  .ds-library {
    padding: var(--space-4) var(--space-3) var(--space-5);
  }

  .ds-library-head {
    align-items: flex-start;
    flex-direction: column;
  }

  .ds-library-head-side {
    width: 100%;
    justify-content: space-between;
  }

  .ds-library-stats div {
    min-width: 0;
    padding: 0 var(--space-2);
  }

  .ds-library-aside {
    grid-template-columns: minmax(0, 1fr);
  }

  .ds-works {
    grid-template-columns: 1fr;
  }

  .ds-work {
    grid-template-columns: 92px minmax(0, 1fr);
  }

  .ds-cover {
    width: 92px;
    height: 128px;
  }

  .ds-project-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .ds-project-facts div:nth-child(3) {
    border-top: 1px solid var(--color-border);
    border-left: 0;
  }

  .ds-project-facts div:nth-child(4) {
    border-top: 1px solid var(--color-border);
  }

  .ds-stages {
    overflow-x: auto;
    scrollbar-width: none;
  }

  .ds-stages::-webkit-scrollbar {
    display: none;
  }

  .ds-stages button {
    flex: 0 0 auto;
    min-width: 104px;
    padding-right: var(--space-2);
    padding-left: var(--space-2);
  }
}

@media (max-width: 900px) {
  .ds-canvas-entry {
    display: none;
  }
}

@media (max-width: 460px) {
  .ds-library-head {
    align-items: stretch;
    flex-direction: column;
  }

  .ds-library-head .ds-btn-primary {
    align-self: flex-start;
  }

  .ds-project-name {
    width: 100%;
    font-size: var(--font-size-md);
  }

  .ds-progress {
    display: none;
  }

  .ds-stages {
    overflow: visible;
    gap: 0;
    padding: 0 var(--space-1);
  }

  .ds-stages button {
    flex: 1 1 0;
    min-width: 0;
    grid-template-columns: 1fr;
    justify-items: center;
    row-gap: 1px;
    padding: var(--space-1) 2px;
  }

  .ds-stages span {
    font-size: var(--font-size-sm);
  }

  .ds-stages small {
    grid-column: 1;
    max-width: 100%;
    overflow: hidden;
    font-size: var(--font-size-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ds-dialog-grid {
    grid-template-columns: 1fr;
  }
}
</style>

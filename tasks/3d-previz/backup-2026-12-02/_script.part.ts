<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  ArrowLeft, BookOpen, ChevronRight, Download, Library, ListVideo, Plus, Sparkles, Users, X,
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
  // ★ 2026-12-02：删掉剪辑页浮层时期的 `.clip-page` aria-hidden/inert 遮蔽与
  //   body.yz-drama-studio-open 类 —— 本组件已是 /director 里的普通工作区，
  //   底下没有剪辑页，再去做遮蔽只会把同级路由视图误伤成不可见。
  projects.value = loadProjects();
  void syncServerProjects();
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
  void nextTick(refreshProductionJobs);
}

function backToLibrary(): void {
  studioOpen.value = false;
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


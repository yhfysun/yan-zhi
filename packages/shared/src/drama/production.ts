import {
  latestDramaStillReference,
  normalizeDramaRenderReferences,
  normalizeDramaSceneComposition,
  type DramaRenderReference,
  type DramaSceneComposition,
} from './scene';
import type {
  DramaEngineRecipe,
  DramaExternalRenderTask,
  DramaMediaReference,
  DramaShotEvidence,
} from './libtv';
import type { DramaExternalBatchQueue, DramaLibtvSyncState } from './libtv-p2';
import type { DramaSkillBinding } from './skills';
import { normalizeDramaSkillBinding } from './skills';
import type { DramaCameraSpec } from './camera';
import {
  describeDramaCameraSpec,
  dramaCameraSpecForShot,
  normalizeDramaCameraSpec,
} from './camera';
import type { DramaCreativeCanvasState } from './canvas';
import { normalizeDramaCreativeCanvas } from './canvas';
import type { DramaImageDerivation } from './image-process';
import { normalizeDramaImageDerivation } from './image-process';

export const DRAMA_PROJECT_VERSION = 1 as const;

export type DramaStageKey = 'script' | 'assets' | 'proposal' | 'episodes';
export type DramaShotStatus = 'draft' | 'ready' | 'queued' | 'generating' | 'review' | 'approved' | 'failed';
export type DramaEpisodeStatus = 'draft' | 'storyboard' | 'generating' | 'review' | 'ready';
export type DramaProposalTier = 'fast' | 'balanced' | 'quality';
export type DramaProposalStatus = 'idle' | 'generating' | 'ready';
export type DramaFacing = 'left' | 'right' | 'camera';

export interface DramaOutput {
  id: string;
  kind: 'image' | 'video' | 'audio' | 'subtitle' | 'final';
  file: string;
  url?: string;
  model?: string;
  note?: string;
  /** 视频等产物的补充元数据：分辨率、执行通道、升级来源产物 id。 */
  meta?: Record<string, unknown>;
  createdAt: number;
}

export interface DramaStageActor {
  characterId: string;
  x: number;
  y: number;
  facing: DramaFacing;
  note?: string;
}

export interface DramaStagePlan {
  location: string;
  notes: string;
  camera: {
    angle: string;
    movement: string;
    axis: string;
  };
  actors: DramaStageActor[];
}

export interface DramaShot {
  id: string;
  no: number;
  title: string;
  duration: number;
  shotSize: string;
  action: string;
  dialogue: string;
  characterIds: string[];
  sceneId: string;
  status: DramaShotStatus;
  stage: DramaStagePlan;
  /** 3D 场景预演导出的演播帧与转台视频。它们不是最终成片产物。 */
  renderReferences?: DramaRenderReference[];
  /** 当前镜头最后一次 3D 场景合成设置，用于重新打开预演台。 */
  sceneComposition?: DramaSceneComposition;
  outputs?: DramaOutput[];
  /** 结构化参考矩阵：多模态参考按角色登记，生成前按模型契约校验。 */
  references?: DramaMediaReference[];
  /** 外部引擎（如 LibTV）渲染任务。挂在镜头下，应用重启后可恢复。 */
  externalTasks?: DramaExternalRenderTask[];
  /** 结构化相机规格；旧文本字段保留，由 cameraSpec 统一归一。 */
  cameraSpec?: DramaCameraSpec;
  /** 本镜下一次生成使用的 Skill；任务创建后清空。 */
  skillBinding?: DramaSkillBinding;
  /** 逐镜验收证据：视频有文件不等于镜头完成。 */
  evidence?: DramaShotEvidence;
}

export interface DramaEpisode {
  id: string;
  no: number;
  title: string;
  synopsis: string;
  hook: string;
  /** 本集目标时长（秒）。用于分镜完整度与最低调用生产计划。 */
  targetDurationSec?: number;
  status: DramaEpisodeStatus;
  clipProjectId?: string;
  shots: DramaShot[];
  outputs?: DramaOutput[];
}

export interface DramaCharacterVariant {
  id: string;
  name: string;
  outfit: string;
  anchor: string;
  referenceStatus: 'missing' | 'ready';
}

export type DramaCharacterModelKind = 'none' | 'reference' | 'vrm' | 'mesh';
export type DramaCharacterModelStatus = 'unbound' | 'missing' | 'proxy' | 'ready';
export type DramaModelAssetSource = 'builtin' | 'local';
export type DramaModelAssetFormat = 'vrm' | 'glb';

/**
 * 角色建模依据与可选 3D 替身。
 *
 * `proxy` 明确表示只用于导演站位、轴线与构图预演的内置 VRM 替身。
 * 用户导入的 VRM / GLB 则是真实模型，状态使用 `ready`。
 */
export interface DramaCharacterModelAsset {
  kind: DramaCharacterModelKind;
  status: DramaCharacterModelStatus;
  /** 内置 VRM id 或本机 IndexedDB 中的模型资产 id。 */
  assetId: string;
  label: string;
  basis: string;
  source?: DramaModelAssetSource;
  format?: DramaModelAssetFormat;
  fileName?: string;
  size?: number;
  updatedAt?: number;
}

export interface DramaCharacter {
  id: string;
  name: string;
  role: string;
  color: string;
  voiceId: string;
  voiceName: string;
  voiceStyle: string;
  baseAnchor: string;
  selectedVariantId: string;
  variants: DramaCharacterVariant[];
  modelAsset?: DramaCharacterModelAsset;
}

export interface DramaScene {
  id: string;
  name: string;
  time: string;
  light: string;
  palette: string;
  anchor: string;
  referenceStatus: 'missing' | 'ready';
  modelAsset?: DramaSceneModelAsset;
}

export interface DramaSceneModelAsset {
  kind: 'none' | 'mesh';
  status: 'unbound' | 'missing' | 'ready';
  assetId: string;
  label: string;
  format: 'glb';
  fileName?: string;
  size?: number;
  updatedAt?: number;
}

export interface DramaProposalRecipe {
  imageModel: string;
  videoModel: string;
  voiceEngine: string;
  sampleEpisodes: number;
  draftFirst: boolean;
  /**
   * 可选执行引擎配方（LibTV 连接器等）。旧项目缺省时继续走原生通道。
   * 时长上限、参考数量与价格必须来自模型实时契约，不硬编码。
   */
  engineRecipe?: DramaEngineRecipe;
}

export interface DramaProposal {
  id: string;
  tier: DramaProposalTier;
  title: string;
  description: string;
  estimatedCost: number;
  estimatedMinutes: number;
  recommended: boolean;
  status: DramaProposalStatus;
  recipe: DramaProposalRecipe;
}

export type DramaProductionHandoffStatus =
  | 'dispatching'
  | 'dispatched'
  | 'producing'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed';

/** 最近一次从制片台交给 AI 导演的真实任务锚点。 */
export interface DramaProductionHandoff {
  id: string;
  episodeId: string;
  channel: 'agent' | 'web';
  tier: DramaProposalTier;
  estimatedCost: number;
  status: DramaProductionHandoffStatus;
  conversationId?: string;
  jobId?: string;
  taskId?: string;
  modelLabel?: string;
  error?: string;
  costCny?: number;
  completedShots?: number;
  totalShots?: number;
  lastSyncedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface DramaProject {
  version: typeof DRAMA_PROJECT_VERSION;
  id: string;
  title: string;
  logline: string;
  genre: string;
  artStyle: string;
  targetPlatform: string;
  aspect: '9:16' | '16:9' | '1:1';
  fps: number;
  createdAt: number;
  updatedAt: number;
  activeStage: DramaStageKey;
  selectedEpisodeId: string;
  selectedShotId: string;
  selectedCharacterId: string;
  selectedProposalId: string;
  proposalLocked: boolean;
  productionHandoff?: DramaProductionHandoff;
  /**
   * P2 与外部媒体平台（LibTV）项目的受控同步状态：远端项目 id + 各实体内容指纹。
   * 只记录「已经推出去的事实」，删除与覆盖都必须先看同步计划。
   */
  libtvSync?: DramaLibtvSyncState;
  /** P2 批量任务队列：持久化队列项，支持部分失败重试与进度回读。 */
  externalQueues?: DramaExternalBatchQueue[];
  /** 项目级 Skill 绑定：作用于本项目后续生产。 */
  productionSkills?: DramaSkillBinding;
  /** 非破坏式图片处理派生记录：原图与派生图的血缘。 */
  imageDerivations?: DramaImageDerivation[];
  /** AI 导演内的可选创作画布状态。 */
  creativeCanvas?: DramaCreativeCanvasState;
  episodes: DramaEpisode[];
  characters: DramaCharacter[];
  scenes: DramaScene[];
  proposals: DramaProposal[];
}

export interface NewDramaProjectInput {
  title: string;
  genre?: string;
  artStyle?: string;
  aspect?: DramaProject['aspect'];
  targetPlatform?: string;
}

export type DramaShotRenderMode =
  | 'still-motion'
  | 'image-to-video'
  | 'text-to-video'
  | 'reference-to-video'
  | 'long-take-video';

export interface DramaShotProductionDecision {
  shotId: string;
  shotNo: number;
  mode: DramaShotRenderMode;
  quality: 'draft' | 'standard' | 'hero';
  reason: string;
  imageCalls: number;
  videoCalls: number;
  ttsCalls: number;
  localOperations: string[];
}

export interface DramaEpisodeProductionPlan {
  episodeId: string;
  targetDurationSec: number;
  plannedDurationSec: number;
  recommendedShotCount: number;
  actualShotCount: number;
  llmCalls: number;
  imageCalls: number;
  videoCalls: number;
  ttsCalls: number;
  totalModelCalls: number;
  stillMotionShots: number;
  imageToVideoShots: number;
  textToVideoShots: number;
  reuseOrSheetSavings: number;
  decisions: DramaShotProductionDecision[];
  durationStrategy: {
    speedHack: false;
    maxSingleGenerationSec: number;
    explanation: string;
  };
  qualityGuard: {
    minShortSide: 1080;
    allowQualityDowngrade: false;
    protectedShotIds: string[];
    budgetFallback: 'reduce-batch-scope';
    rules: string[];
  };
  postProcess: DramaPostProcessPlan;
}

export interface DramaPostProcessPlan {
  targetSize: string;
  sourceGuidance: string;
  steps: Array<{ id: string; label: string; detail: string }>;
  recoveryLimit: string;
}

export interface DramaEpisodeAuditIssue {
  id: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
  shotId?: string;
}

export interface DramaEpisodeAudit {
  score: number;
  issues: DramaEpisodeAuditIssue[];
  metrics: {
    shotCount: number;
    targetDurationSec: number;
    plannedDurationSec: number;
    dialogueShots: number;
    stagedShots: number;
    uniqueShotSizes: number;
    uniqueScenes: number;
  };
}

export const DRAMA_SHOT_STATUS_LABEL: Record<DramaShotStatus, string> = {
  draft: '草稿',
  ready: '待生成',
  queued: '排队中',
  generating: '生成中',
  review: '待审',
  approved: '已通过',
  failed: '失败',
};

export const DRAMA_EPISODE_STATUS_LABEL: Record<DramaEpisodeStatus, string> = {
  draft: '未拆分',
  storyboard: '分镜完成',
  generating: '生产中',
  review: '待审片',
  ready: '已就绪',
};

export const DRAMA_STAGE_LABEL: Record<DramaStageKey, string> = {
  script: '剧本',
  assets: '资产',
  proposal: '提案',
  episodes: '分集',
};

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function normalizeActor(actor: DramaStageActor): DramaStageActor | null {
  const characterId = String(actor?.characterId || '').trim();
  if (!characterId) return null;
  const facing: DramaFacing = actor.facing === 'left' || actor.facing === 'camera' ? actor.facing : 'right';
  return {
    characterId,
    x: Number.isFinite(actor.x) ? clamp01(actor.x) : 0.5,
    y: Number.isFinite(actor.y) ? clamp01(actor.y) : 0.5,
    facing,
    ...(actor.note ? { note: String(actor.note) } : {}),
  };
}

function normalizeStage(stage: Partial<DramaStagePlan> | undefined): DramaStagePlan {
  return {
    location: String(stage?.location || '待定场景'),
    notes: String(stage?.notes || ''),
    camera: {
      angle: String(stage?.camera?.angle || '平视'),
      movement: String(stage?.camera?.movement || '定镜'),
      axis: String(stage?.camera?.axis || '180°轴线待确认'),
    },
    actors: Array.isArray(stage?.actors)
      ? stage.actors.map((actor) => normalizeActor(actor)).filter((actor): actor is DramaStageActor => !!actor)
      : [],
  };
}

function normalizeCharacterModelAsset(
  input: Partial<DramaCharacterModelAsset> | null | undefined,
  character: Partial<DramaCharacter>,
): DramaCharacterModelAsset {
  const declaredKind: DramaCharacterModelKind = input?.kind === 'vrm'
    || input?.kind === 'mesh'
    || input?.kind === 'reference'
    ? input.kind
    : 'none';
  // 旧版本把内置 VRM 自动塞进每个角色。没有 source 的 vrm/proxy 是那批
  // 自动注入的数据，迁移为未绑定；用户后来手动选择的样例都会显式写 source=builtin。
  const legacyAutoProxy = declaredKind === 'vrm' && !input?.source && input?.status === 'proxy';
  const kind: DramaCharacterModelKind = legacyAutoProxy ? 'none' : declaredKind;
  const status: DramaCharacterModelStatus = input?.status === 'ready'
    || input?.status === 'proxy'
    || input?.status === 'missing'
    ? legacyAutoProxy
      ? 'unbound'
      : input.status
    : kind === 'none'
      ? 'unbound'
      : 'missing';
  return {
    kind,
    status,
    assetId: kind === 'vrm' || kind === 'mesh' ? String(input?.assetId || '') : '',
    label: String(legacyAutoProxy
      ? '尚未绑定真实 3D 模型'
      : input?.label || (
        kind === 'vrm'
          ? '3D 站位替身'
          : kind === 'mesh'
            ? '真实 3D 模型'
            : '未绑定模型'
      )),
    basis: String(input?.basis || character.baseAnchor || ''),
    ...(kind === 'vrm' || kind === 'mesh'
      ? {
        source: input?.source === 'local' || kind === 'mesh' ? 'local' as const : 'builtin' as const,
        format: kind === 'mesh' ? 'glb' as const : input?.format === 'glb' ? 'glb' as const : 'vrm' as const,
      }
      : {}),
    ...(input?.fileName ? { fileName: String(input?.fileName || '') } : {}),
    ...(Number(input?.size) > 0 ? { size: Number(input?.size) } : {}),
    ...(Number(input?.updatedAt) > 0 ? { updatedAt: Number(input?.updatedAt) } : {}),
  };
}

function normalizeSceneModelAsset(
  input: Partial<DramaSceneModelAsset> | null | undefined,
): DramaSceneModelAsset {
  const kind: DramaSceneModelAsset['kind'] = input?.kind === 'mesh' ? 'mesh' : 'none';
  const status: DramaSceneModelAsset['status'] = input?.status === 'ready'
    || input?.status === 'missing'
    ? input.status
    : kind === 'none'
      ? 'unbound'
      : 'missing';
  return {
    kind,
    status,
    assetId: kind === 'mesh' ? String(input?.assetId || '') : '',
    label: String(input?.label || (kind === 'mesh' ? '真实场景模型' : '尚未绑定场景模型')),
    format: 'glb',
    ...(input?.fileName ? { fileName: String(input?.fileName || '') } : {}),
    ...(Number(input?.size) > 0 ? { size: Number(input?.size) } : {}),
    ...(Number(input?.updatedAt) > 0 ? { updatedAt: Number(input?.updatedAt) } : {}),
  };
}

function normalizeProductionHandoff(
  input: Partial<DramaProductionHandoff> | null | undefined,
): DramaProductionHandoff | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const status: DramaProductionHandoffStatus = input.status === 'dispatched'
    || input.status === 'producing'
    || input.status === 'paused'
    || input.status === 'completed'
    || input.status === 'cancelled'
    || input.status === 'failed'
    ? input.status
    : 'dispatching';
  return {
    id: String(input.id || `handoff-${Date.now()}`),
    episodeId: String(input.episodeId || ''),
    channel: input.channel === 'web' ? 'web' : 'agent',
    tier: input.tier === 'fast' || input.tier === 'quality' ? input.tier : 'balanced',
    estimatedCost: Math.max(0, Number(input.estimatedCost) || 0),
    status,
    ...(input.conversationId ? { conversationId: String(input.conversationId) } : {}),
    ...(input.jobId ? { jobId: String(input.jobId) } : {}),
    ...(input.taskId ? { taskId: String(input.taskId) } : {}),
    ...(input.modelLabel ? { modelLabel: String(input.modelLabel) } : {}),
    ...(input.error ? { error: String(input.error) } : {}),
    ...(Number.isFinite(Number(input.costCny)) ? { costCny: Math.max(0, Number(input.costCny)) } : {}),
    ...(Number.isFinite(Number(input.completedShots)) ? { completedShots: Math.max(0, Number(input.completedShots)) } : {}),
    ...(Number.isFinite(Number(input.totalShots)) ? { totalShots: Math.max(0, Number(input.totalShots)) } : {}),
    ...(Number.isFinite(Number(input.lastSyncedAt)) ? { lastSyncedAt: Number(input.lastSyncedAt) } : {}),
    createdAt: Number(input.createdAt) || Date.now(),
    updatedAt: Number(input.updatedAt) || Number(input.createdAt) || Date.now(),
  };
}

export function normalizeDramaProject(input: Partial<DramaProject> | null | undefined): DramaProject | null {
  if (!input || typeof input !== 'object') return null;
  const seed = createSeedDramaProjects()[0];
  const episodes = Array.isArray(input.episodes)
    ? input.episodes.map((episode, episodeIndex) => ({
      id: String(episode?.id || `episode-${episodeIndex + 1}`),
      no: Number(episode?.no) || episodeIndex + 1,
      title: String(episode?.title || `第${episodeIndex + 1}集`),
      synopsis: String(episode?.synopsis || ''),
      hook: String(episode?.hook || ''),
      targetDurationSec: Math.max(15, Math.min(600, Number(episode?.targetDurationSec) || 150)),
      status: (episode?.status || 'draft') as DramaEpisodeStatus,
      ...(episode?.clipProjectId ? { clipProjectId: String(episode.clipProjectId) } : {}),
      shots: Array.isArray(episode?.shots)
        ? episode.shots.map((shot, shotIndex) => ({
          id: String(shot?.id || `shot-${episodeIndex + 1}-${shotIndex + 1}`),
          no: Number(shot?.no) || shotIndex + 1,
          title: String(shot?.title || `镜头 ${shotIndex + 1}`),
          duration: Math.max(1, Math.min(60, Number(shot?.duration) || 3)),
          shotSize: String(shot?.shotSize || '中景'),
          action: String(shot?.action || ''),
          dialogue: String(shot?.dialogue || ''),
          characterIds: Array.isArray(shot?.characterIds) ? shot.characterIds.map(String) : [],
          sceneId: String(shot?.sceneId || ''),
          status: (shot?.status || 'draft') as DramaShotStatus,
          stage: normalizeStage(shot?.stage),
          ...(Array.isArray(shot?.renderReferences)
            ? { renderReferences: normalizeDramaRenderReferences(shot.renderReferences) }
            : {}),
          ...(shot?.sceneComposition
            ? { sceneComposition: normalizeDramaSceneComposition(shot.sceneComposition) }
            : {}),
          ...(Array.isArray(shot?.outputs) ? { outputs: clone(shot.outputs).filter((item) => item && item.id && item.file) } : {}),
          ...(Array.isArray(shot?.references)
            ? { references: clone(shot.references).filter((item) => item && item.id && item.role) }
            : {}),
          ...(Array.isArray(shot?.externalTasks)
            ? (() => {
              const externalTasks = clone(shot.externalTasks).filter(
                (item) => item && item.id && item.shotId && item.idempotencyKey,
              );
              return externalTasks.length ? { externalTasks } : {};
            })()
            : {}),
          ...(shot?.cameraSpec ? { cameraSpec: normalizeDramaCameraSpec(shot.cameraSpec) } : {}),
          ...(normalizeDramaSkillBinding(shot?.skillBinding, 'once')
            ? { skillBinding: normalizeDramaSkillBinding(shot?.skillBinding, 'once') }
            : {}),
          ...(shot?.evidence && Array.isArray(shot.evidence.checklist)
            ? { evidence: shot.evidence }
            : {}),
        }))
        : [],
      ...(Array.isArray(episode?.outputs) ? { outputs: clone(episode.outputs).filter((item) => item && item.id && item.file) } : {}),
    }))
    : [];
  const characters = Array.isArray(input.characters)
    ? clone(input.characters)
      .filter((character) => character && character.id && character.name)
      .map((character) => ({
        ...character,
        modelAsset: normalizeCharacterModelAsset(character.modelAsset, character),
      }))
    : [];
  const scenes = Array.isArray(input.scenes)
    ? clone(input.scenes)
      .filter((scene) => scene && scene.id && scene.name)
      .map((scene) => ({
        ...scene,
        modelAsset: normalizeSceneModelAsset(scene.modelAsset),
      }))
    : [];
  if (!episodes.length || !characters.length) return null;

  const selectedEpisodeId = episodes.some((episode) => episode.id === input.selectedEpisodeId)
    ? String(input.selectedEpisodeId)
    : episodes[0].id;
  const selectedEpisode = episodes.find((episode) => episode.id === selectedEpisodeId) || episodes[0];
  const selectedShotId = selectedEpisode.shots.some((shot) => shot.id === input.selectedShotId)
    ? String(input.selectedShotId)
    : selectedEpisode.shots[0]?.id || '';
  const publicProposals = Array.isArray(input.proposals) && input.proposals.length
    ? clone(input.proposals)
    : seed.proposals;
  const productionHandoff = normalizeProductionHandoff(input.productionHandoff);
  const productionSkills = normalizeDramaSkillBinding(input.productionSkills, 'project');
  const imageDerivations = Array.isArray(input.imageDerivations)
    ? input.imageDerivations
      .map((item) => normalizeDramaImageDerivation(item))
      .filter((item): item is DramaImageDerivation => !!item)
    : [];
  const creativeCanvas = normalizeDramaCreativeCanvas(input.creativeCanvas);

  return {
    version: DRAMA_PROJECT_VERSION,
    id: String(input.id || `drama-${Date.now()}`),
    title: String(input.title || '未命名短剧'),
    logline: String(input.logline || ''),
    genre: String(input.genre || '剧情'),
    artStyle: String(input.artStyle || '电影感写实'),
    targetPlatform: String(input.targetPlatform || '抖音 / 快手'),
    aspect: input.aspect === '16:9' || input.aspect === '1:1' ? input.aspect : '9:16',
    fps: Number(input.fps) || 30,
    createdAt: Number(input.createdAt) || Date.now(),
    updatedAt: Number(input.updatedAt) || Date.now(),
    activeStage: (input.activeStage || 'script') as DramaStageKey,
    selectedEpisodeId,
    selectedShotId,
    selectedCharacterId: characters.some((character) => character.id === input.selectedCharacterId)
      ? String(input.selectedCharacterId)
      : characters[0].id,
    selectedProposalId: publicProposals.some((proposal) => proposal.id === input.selectedProposalId)
      ? String(input.selectedProposalId)
      : publicProposals[0].id,
    proposalLocked: !!input.proposalLocked,
    ...(productionHandoff ? { productionHandoff } : {}),
    ...(input.libtvSync && typeof input.libtvSync === 'object' && input.libtvSync.entities
      ? { libtvSync: input.libtvSync }
      : {}),
    ...(Array.isArray(input.externalQueues) && input.externalQueues.length
      ? { externalQueues: input.externalQueues }
      : {}),
    ...(productionSkills ? { productionSkills } : {}),
    ...(imageDerivations.length ? { imageDerivations } : {}),
    ...(creativeCanvas ? { creativeCanvas } : {}),
    episodes,
    characters,
    scenes,
    proposals: publicProposals,
  };
}

export function createBlankDramaProject(input: NewDramaProjectInput): DramaProject {
  const now = Date.now();
  const character: DramaCharacter = {
    id: 'character-lead',
    name: '主角',
    role: '主角',
    color: '#D97706',
    voiceId: 'local:21',
    voiceName: '沉稳青年',
    voiceStyle: '克制、偏低、语速中等',
    baseAnchor: '二十五岁青年，短黑发，眉骨清晰，穿深色旧夹克',
    selectedVariantId: 'variant-default',
    variants: [{
      id: 'variant-default',
      name: '默认造型',
      outfit: '深色旧夹克与灰衬衫',
      anchor: '黑色旧夹克、灰衬衫、右手戴旧银戒',
      referenceStatus: 'missing',
    }],
    modelAsset: {
      kind: 'none',
      status: 'unbound',
      assetId: '',
      label: '尚未绑定 3D 站位替身',
      basis: '二十五岁青年，短黑发，眉骨清晰，穿深色旧夹克；默认造型为深色旧夹克与灰衬衫。',
    },
  };
  const scene: DramaScene = {
    id: 'scene-default',
    name: '主场景',
    time: '夜',
    light: '侧逆光，冷色环境',
    palette: '墨蓝、灰、暖黄点光',
    anchor: '旧城区室内，斑驳墙面，窗外霓虹反光',
    referenceStatus: 'missing',
    modelAsset: {
      kind: 'none',
      status: 'unbound',
      assetId: '',
      label: '尚未绑定场景模型',
      format: 'glb',
    },
  };
  const shot: DramaShot = {
    id: 'shot-1-1',
    no: 1,
    title: '主角进入场景',
    duration: 4,
    shotSize: '中景',
    action: '主角从画面左侧进入，停顿后看向画面右侧。',
    dialogue: '',
    characterIds: [character.id],
    sceneId: scene.id,
    status: 'draft',
    stage: {
      location: scene.name,
      notes: '先建立人物与空间关系',
      camera: { angle: '平视', movement: '缓慢推近', axis: '由左向右' },
      actors: [{ characterId: character.id, x: 0.42, y: 0.56, facing: 'right' }],
    },
  };
  return {
    version: DRAMA_PROJECT_VERSION,
    id: `drama-${now}`,
    title: input.title.trim() || '未命名短剧',
    logline: '',
    genre: input.genre || '都市悬疑',
    artStyle: input.artStyle || '电影感写实',
    targetPlatform: input.targetPlatform || '抖音 / 快手',
    aspect: input.aspect || '9:16',
    fps: 30,
    createdAt: now,
    updatedAt: now,
    activeStage: 'script',
    selectedEpisodeId: 'episode-1',
    selectedShotId: shot.id,
    selectedCharacterId: character.id,
    selectedProposalId: 'proposal-balanced',
    proposalLocked: false,
    episodes: [{
      id: 'episode-1',
      no: 1,
      title: '第一集',
      synopsis: '',
      hook: '',
      targetDurationSec: 150,
      status: 'draft',
      shots: [shot],
    }],
    characters: [character],
    scenes: [scene],
    proposals: createDefaultProposals(),
  };
}

export function createDefaultProposals(): DramaProposal[] {
  return [
    {
      id: 'proposal-fast',
      tier: 'fast',
      title: '快速定调',
      description: '低成本确认人物、构图与节奏，适合剧本早期。',
      estimatedCost: 3.2,
      estimatedMinutes: 6,
      recommended: false,
      status: 'idle',
      recipe: { imageModel: '快速图片模型', videoModel: '草稿视频模型', voiceEngine: '本地语音包', sampleEpisodes: 1, draftFirst: true },
    },
    {
      id: 'proposal-balanced',
      tier: 'balanced',
      title: '均衡提案',
      description: '先出代表镜头，再生成一集样片，兼顾稳定性与成本。',
      estimatedCost: 8.6,
      estimatedMinutes: 16,
      recommended: true,
      status: 'idle',
      recipe: { imageModel: '主力图片模型', videoModel: '均衡视频模型', voiceEngine: '高自然度 TTS', sampleEpisodes: 1, draftFirst: true },
    },
    {
      id: 'proposal-quality',
      tier: 'quality',
      title: '精品提案',
      description: '高质量模型和完整样片，用于对外评审或正式制作。',
      estimatedCost: 18.9,
      estimatedMinutes: 34,
      recommended: false,
      status: 'idle',
      recipe: { imageModel: '高质量图片模型', videoModel: '电影级视频模型', voiceEngine: '精品语音模型', sampleEpisodes: 2, draftFirst: true },
    },
  ];
}

export function createSeedDramaProjects(): DramaProject[] {
  const now = Date.now();
  const project: DramaProject = {
    version: DRAMA_PROJECT_VERSION,
    id: 'drama-wuyin-town',
    title: '雾隐镇的来客',
    logline: '一个失去记忆的旅人来到终年有雾的小镇，发现每个人都认识他。',
    genre: '悬疑 / 民国奇谈',
    artStyle: '电影感写实，低饱和青灰与暖黄点光',
    targetPlatform: '抖音 / 快手',
    aspect: '9:16',
    fps: 30,
    createdAt: now - 86400000 * 3,
    updatedAt: now - 1000 * 60 * 18,
    activeStage: 'script',
    selectedEpisodeId: 'wuyin-ep-1',
    selectedShotId: 'wuyin-shot-2',
    selectedCharacterId: 'wuyin-char-shen',
    selectedProposalId: 'wuyin-proposal-balanced',
    proposalLocked: true,
    episodes: [
      {
        id: 'wuyin-ep-1',
        no: 1,
        title: '雾中的车票',
        synopsis: '沈砚在末班车上醒来，车票背面写着一个陌生地址。',
        hook: '司机说，这趟车十年前就停运了。',
        targetDurationSec: 150,
        status: 'review',
        shots: [
          {
            id: 'wuyin-shot-1',
            no: 1,
            title: '末班车驶入浓雾',
            duration: 4,
            shotSize: '远景',
            action: '老式巴士沿湿滑山路缓慢驶入浓雾，车灯照亮雨丝。',
            dialogue: '',
            characterIds: [],
            sceneId: 'wuyin-scene-road',
            status: 'approved',
            stage: {
              location: '雾中山路',
              notes: '先建立孤立空间',
              camera: { angle: '俯拍', movement: '缓慢跟移', axis: '车头由左向右' },
              actors: [],
            },
          },
          {
            id: 'wuyin-shot-2',
            no: 2,
            title: '沈砚在最后一排醒来',
            duration: 5,
            shotSize: '中近景',
            action: '沈砚从最后一排猛然醒来，车窗上倒映出他身后空无一人的座位。',
            dialogue: '沈砚：这是哪一站？',
            characterIds: ['wuyin-char-shen'],
            sceneId: 'wuyin-scene-bus',
            status: 'review',
            stage: {
              location: '末班车车厢',
              notes: '人物保持画面左侧，给右侧空座留出悬念',
              camera: { angle: '平视', movement: '轻微手持', axis: '人物看向画面右侧' },
              actors: [
                { characterId: 'wuyin-char-shen', x: 0.4, y: 0.58, facing: 'right', note: '坐在窗口位' },
              ],
            },
          },
          {
            id: 'wuyin-shot-3',
            no: 3,
            title: '司机从后视镜看向他',
            duration: 4,
            shotSize: '特写',
            action: '司机帽檐压低，只露出半张脸，从后视镜中注视沈砚。',
            dialogue: '司机：你终于回来了。',
            characterIds: ['wuyin-char-driver'],
            sceneId: 'wuyin-scene-bus',
            status: 'generating',
            stage: {
              location: '末班车车厢',
              notes: '司机方向与沈砚相反，保持对话轴线',
              camera: { angle: '过肩', movement: '定镜', axis: '由右向左' },
              actors: [
                { characterId: 'wuyin-char-driver', x: 0.62, y: 0.46, facing: 'left' },
              ],
            },
          },
          {
            id: 'wuyin-shot-4',
            no: 4,
            title: '车票背面的地址',
            duration: 4,
            shotSize: '大特写',
            action: '沈砚翻开车票，背面墨迹慢慢洇出一行地址和日期。',
            dialogue: '',
            characterIds: ['wuyin-char-shen'],
            sceneId: 'wuyin-scene-bus',
            status: 'ready',
            stage: {
              location: '末班车车厢',
              notes: '手部动作要慢，给字幕留时间',
              camera: { angle: '俯拍', movement: '推近', axis: '无轴线' },
              actors: [],
            },
          },
        ],
      },
      {
        id: 'wuyin-ep-2',
        no: 2,
        title: '不存在的门牌',
        synopsis: '沈砚按车票地址来到一间早已烧毁的照相馆。',
        hook: '门牌号却在第二天出现在新的旅店房间门外。',
        targetDurationSec: 120,
        status: 'storyboard',
        shots: [
          {
            id: 'wuyin-shot-2-1',
            no: 1,
            title: '烧毁的照相馆',
            duration: 5,
            shotSize: '全景',
            action: '沈砚站在焦黑门框前，街对面却映出一间仍在营业的照相馆。',
            dialogue: '沈砚：地址没错。',
            characterIds: ['wuyin-char-shen'],
            sceneId: 'wuyin-scene-studio',
            status: 'draft',
            stage: {
              location: '烧毁照相馆外',
              notes: '人物居中，不让站位抢过场景信息',
                camera: { angle: '平视', movement: '缓慢后拉', axis: '正面' },
              actors: [{ characterId: 'wuyin-char-shen', x: 0.5, y: 0.62, facing: 'camera' }],
            },
          },
        ],
      },
      {
        id: 'wuyin-ep-3',
        no: 3,
        title: '照片里的人',
        synopsis: '照相馆橱窗里挂着一张十年前的全镇合影。',
        hook: '照片中央的人和他长得一模一样。',
        targetDurationSec: 150,
        status: 'draft',
        shots: [],
      },
    ],
    characters: [
      {
        id: 'wuyin-char-shen',
        name: '沈砚',
        role: '主角',
        color: '#D97706',
        voiceId: 'local:21',
        voiceName: '沉稳青年',
        voiceStyle: '克制、偏低、语速中等',
        baseAnchor: '二十八岁男性，短黑发，眉骨清晰，左眉有浅疤，穿深灰旧夹克',
        selectedVariantId: 'wuyin-shen-default',
        variants: [
          {
            id: 'wuyin-shen-default',
            name: '初到雾隐镇',
            outfit: '深灰旧夹克、白衬衫、黑色长裤',
            anchor: '深灰旧夹克、白衬衫、左手提旧皮箱',
            referenceStatus: 'ready',
          },
          {
            id: 'wuyin-shen-rain',
            name: '雨夜',
            outfit: '湿透的深灰夹克，衣领竖起',
            anchor: '深灰夹克被雨淋湿，头发微乱，肩上有水痕',
            referenceStatus: 'missing',
          },
        ],
        modelAsset: {
          kind: 'none',
          status: 'unbound',
          assetId: '',
          label: '尚未绑定真实 3D 模型',
          basis: '依据二十八岁男性、短黑发、左眉浅疤与深灰旧夹克建立；等待导入真实 VRM / GLB 模型。',
        },
      },
      {
        id: 'wuyin-char-driver',
        name: '司机',
        role: '关键配角',
        color: '#2563EB',
        voiceId: 'local:38',
        voiceName: '低沉中年',
        voiceStyle: '沙哑、缓慢、尾音压低',
        baseAnchor: '五十岁男性，瘦长脸，深色司机制服，帽檐压住眼睛',
        selectedVariantId: 'wuyin-driver-default',
        variants: [{
          id: 'wuyin-driver-default',
          name: '末班车司机',
          outfit: '深色旧式司机制服',
          anchor: '深色旧式制服、铜扣、压低帽檐',
          referenceStatus: 'ready',
        }],
        modelAsset: {
          kind: 'none',
          status: 'unbound',
          assetId: '',
          label: '尚未绑定真实 3D 模型',
          basis: '依据五十岁男性、瘦长脸、深色司机制服和压低帽檐建立；等待导入真实 VRM / GLB 模型。',
        },
      },
      {
        id: 'wuyin-char-lantern',
        name: '提灯女人',
        role: '神秘人物',
        color: '#B45309',
        voiceId: 'local:66',
        voiceName: '冷静女声',
        voiceStyle: '轻、慢、没有明显情绪',
        baseAnchor: '三十岁女性，长发挽起，穿暗红长衣，手提旧式煤油灯',
        selectedVariantId: 'wuyin-lantern-default',
        variants: [{
          id: 'wuyin-lantern-default',
          name: '雾中提灯',
          outfit: '暗红长衣、黑色披肩',
          anchor: '暗红长衣、黑色披肩、左手提煤油灯',
          referenceStatus: 'missing',
        }],
        modelAsset: {
          kind: 'reference',
          status: 'missing',
          assetId: '',
          label: '提灯女人 · 待补建模依据',
          basis: '依据三十岁女性、长发挽起、暗红长衣和旧式煤油灯建立；参考图尚未补齐。',
        },
      },
    ],
    scenes: [
      {
        id: 'wuyin-scene-road',
        name: '雾中山路',
        time: '深夜',
        light: '车灯与冷雾，远处无光源',
        palette: '青灰、墨蓝、车灯暖黄',
        anchor: '狭窄盘山路、湿滑石面、两侧枯树、能见度不足二十米',
        referenceStatus: 'ready',
      },
      {
        id: 'wuyin-scene-bus',
        name: '末班车车厢',
        time: '深夜',
        light: '顶部冷白灯，窗外偶有暖黄灯光掠过',
        palette: '旧木色、墨绿座椅、冷白灯',
        anchor: '老式巴士车厢、墨绿皮座椅、木质扶手、雨雾贴窗',
        referenceStatus: 'ready',
      },
      {
        id: 'wuyin-scene-studio',
        name: '烧毁的照相馆',
        time: '清晨',
        light: '阴天散射光，门内深黑',
        palette: '焦黑、灰蓝、暗金',
        anchor: '焦黑木门框、碎玻璃、墙上残留相框痕迹',
        referenceStatus: 'missing',
      },
    ],
    proposals: [
      {
        id: 'wuyin-proposal-fast',
        tier: 'fast',
        title: '快速定调',
        description: '生成第 1 集 3 个代表镜头，验证人物与雾镇氛围。',
        estimatedCost: 2.8,
        estimatedMinutes: 5,
        recommended: false,
        status: 'ready',
        recipe: { imageModel: '快速图片模型', videoModel: '草稿视频模型', voiceEngine: '本地语音包', sampleEpisodes: 1, draftFirst: true },
      },
      {
        id: 'wuyin-proposal-balanced',
        tier: 'balanced',
        title: '均衡提案',
        description: '先生成第 1 集完整样片，保留可替换镜头并锁定音色。',
        estimatedCost: 7.9,
        estimatedMinutes: 14,
        recommended: true,
        status: 'ready',
        recipe: { imageModel: '主力图片模型', videoModel: '均衡视频模型', voiceEngine: '高自然度 TTS', sampleEpisodes: 1, draftFirst: true },
      },
      {
        id: 'wuyin-proposal-quality',
        tier: 'quality',
        title: '精品提案',
        description: '两集关键镜头高规格试拍，用于对外发布前审片。',
        estimatedCost: 16.4,
        estimatedMinutes: 31,
        recommended: false,
        status: 'idle',
        recipe: { imageModel: '高质量图片模型', videoModel: '电影级视频模型', voiceEngine: '精品语音模型', sampleEpisodes: 2, draftFirst: true },
      },
    ],
  };
  return [project];
}

export function episodeProgress(episode: DramaEpisode): number {
  if (!episode.shots.length) return 0;
  return episode.shots.filter((shot) => shot.status === 'approved').length / episode.shots.length;
}

export function dramaProjectProgress(project: DramaProject): number {
  const shots = project.episodes.flatMap((episode) => episode.shots);
  if (!shots.length) return 0;
  return shots.filter((shot) => shot.status === 'approved').length / shots.length;
}

export function findDramaEpisode(project: DramaProject, episodeId: string): DramaEpisode | undefined {
  return project.episodes.find((episode) => episode.id === episodeId);
}

export function findDramaShot(project: DramaProject, shotId: string): DramaShot | undefined {
  for (const episode of project.episodes) {
    const shot = episode.shots.find((item) => item.id === shotId);
    if (shot) return shot;
  }
  return undefined;
}

export function findDramaCharacter(project: DramaProject, characterId: string): DramaCharacter | undefined {
  return project.characters.find((character) => character.id === characterId);
}

export function selectedCharacterVariant(character: DramaCharacter): DramaCharacterVariant | undefined {
  return character.variants.find((variant) => variant.id === character.selectedVariantId) || character.variants[0];
}

export function moveStageActor(
  stage: DramaStagePlan,
  characterId: string,
  x: number,
  y: number,
): DramaStagePlan {
  return {
    ...stage,
    actors: stage.actors.map((actor) => actor.characterId === characterId
      ? { ...actor, x: clamp01(x), y: clamp01(y) }
      : actor),
  };
}

export function buildDramaShotPrompt(
  project: DramaProject,
  shot: DramaShot,
): string {
  const scene = project.scenes.find((item) => item.id === shot.sceneId);
  const characterLines = shot.characterIds
    .map((id) => project.characters.find((character) => character.id === id))
    .filter((character): character is DramaCharacter => !!character)
    .map((character) => {
      const variant = selectedCharacterVariant(character);
      return `角色 ${character.name}：${character.baseAnchor}；当前造型：${variant?.anchor || character.baseAnchor}`;
    });
  const stageLines = shot.stage.actors.map((actor) => {
    const character = project.characters.find((item) => item.id === actor.characterId);
    const horizontal = actor.x < 0.34 ? '画面左侧' : actor.x > 0.66 ? '画面右侧' : '画面中部';
    const vertical = actor.y < 0.34 ? '前景偏上' : actor.y > 0.66 ? '后景偏下' : '中景位置';
    const facing = actor.facing === 'left' ? '面朝画面左侧' : actor.facing === 'right' ? '面朝画面右侧' : '面向镜头';
    return `${character?.name || actor.characterId}位于${horizontal}${vertical}，${facing}`;
  });
  const stillReference = latestDramaStillReference(shot.renderReferences);
  const cameraSpec = dramaCameraSpecForShot(shot);
  return [
    `项目风格：${project.artStyle}，${project.aspect}，${project.fps}fps`,
    `场景：${scene?.name || shot.stage.location}；${scene?.anchor || shot.stage.location}`,
    ...characterLines,
    `导演站位：${stageLines.join('；') || '无人物站位'}`,
    `机位：${describeDramaCameraSpec(cameraSpec)}`,
    ...(stillReference ? [`3D 场景预演首帧：${stillReference.file}（必须保持人物、场景、道具和灯光构图）`] : []),
    `镜头：${cameraSpec.shotSizeLabel || shot.shotSize}，${shot.duration}秒`,
    `动作：${shot.action}`,
    ...(shot.dialogue ? [`台词：${shot.dialogue}`] : []),
  ].join('\n');
}

/**
 * 单镜生产包：由 3D 场景预演导出首帧后直接交给现有 AI 导演链路。
 * 它只描述当前镜头，避免为了验证一个镜头重跑整集。
 */
export function buildDramaShotPromptPack(
  project: DramaProject,
  shot: DramaShot,
  tier: DramaProposalTier = 'balanced',
): string {
  const episode = project.episodes.find((item) => item.shots.some((candidate) => candidate.id === shot.id));
  const scene = project.scenes.find((item) => item.id === shot.sceneId);
  const still = latestDramaStillReference(shot.renderReferences);
  const previs = [...(shot.renderReferences || [])].reverse().find((item) => item.kind === 'previs');
  return JSON.stringify({
    format: 'yan-zhi-drama-shot-prompt-pack',
    version: 1,
    targetShotId: shot.id,
    project: {
      id: project.id,
      title: project.title,
      artStyle: project.artStyle,
      aspect: project.aspect,
      fps: project.fps,
      tier,
    },
    episode: episode
      ? { id: episode.id, no: episode.no, title: episode.title }
      : null,
    shot: {
      id: shot.id,
      no: shot.no,
      title: shot.title,
      duration: shot.duration,
      shotSize: shot.shotSize,
      action: shot.action,
      dialogue: shot.dialogue,
      stage: shot.stage,
      prompt: buildDramaShotPrompt(project, shot),
      sceneComposition: shot.sceneComposition || null,
      renderReferences: shot.renderReferences || [],
    },
    assets: {
      characters: shot.characterIds.map((id) => {
        const character = project.characters.find((item) => item.id === id);
        if (!character) return { id };
        const variant = selectedCharacterVariant(character);
        return {
          id,
          name: character.name,
          baseAnchor: character.baseAnchor,
          variant: variant ? { id: variant.id, anchor: variant.anchor } : null,
          modelAsset: character.modelAsset || null,
        };
      }),
      scene: scene
        ? {
          id: scene.id,
          name: scene.name,
          anchor: scene.anchor,
          light: scene.light,
          palette: scene.palette,
          modelAsset: scene.modelAsset || null,
        }
        : null,
    },
    videoGeneration: {
      preferredMode: still ? 'image-to-video' : 'text-to-video',
      firstFrameFile: still?.file || '',
      previsFile: previs?.file || '',
      requiredTool: 'api_video_generate',
      outputTarget: { kind: 'video', shotId: shot.id },
      rules: [
        still
          ? `优先调用 api_video_generate 并把 firstFrame 设为 ${still.file}，保持演播帧的人物、道具、场景和灯光构图。`
          : '没有 3D 演播帧时才使用文生视频。',
        '视频时长按镜头 duration 请求，单次不超过 8 秒；更长镜头用切镜，不通过倍速伪造。',
        '只生产 targetShotId，不得重做本集其他镜头。',
        '生成完成后用 drama_project.record_output 把真实视频文件写回 targetShotId。',
        '如果当前视频平台不支持 firstFrame，明确记录降级原因，不得谎称使用了图生视频。',
      ],
    },
    generationRules: [
      '真实角色 VRM/GLB 与场景 GLB 只作为几何、空间、灯光和构图参考，不把 Three.js 实时预览冒充最终成片。',
      '3D 转台预演视频只用于检查空间与灯光，不能替代视频模型的表演和镜头运动生成。',
      'sceneComposition.stylePreset / effectPreset 是导演确认的画面风格与特效；生成提示词必须与之保持一致。',
      '用户自定义道具的模型和贴图保存在本机 3D 素材库，视频模型只使用导出的演播帧作为视觉参考，不要声称能直接读取浏览器 IndexedDB。',
      '最终产物必须是视频模型返回的真实视频文件，并回写镜头 outputs。',
    ],
  }, null, 2);
}

const MOTION_ACTION_RE = /(跑|冲过|冲进|冲出|追逐|打斗|摔倒|倒下|倒地|跌倒|跌落|飞过|跳起|驶入|驶过|进入|离开|转身|回头|挥手|抬手|伸手|推门|开门|拥抱|后退|奔跑|爆炸|坠落|穿过|走过|撞开|踢开|砸开)/;

function dialogueSpeaker(line: string): string {
  const text = String(line || '').trim();
  if (!text) return '';
  const match = text.match(/^([^：:]{1,12})[：:]/);
  return match ? match[1].trim() : '旁白';
}

function hasStrongMotion(shot: DramaShot): boolean {
  return MOTION_ACTION_RE.test(shot.action)
    || (shot.characterIds.length >= 2 && shot.stage.actors.length >= 2);
}

export function decideDramaShotRenderMode(shot: DramaShot): Pick<DramaShotProductionDecision, 'mode' | 'reason'> {
  if (shot.characterIds.length === 0) {
    return {
      mode: 'text-to-video',
      reason: '空镜或环境镜头需要真实运动与光线变化，直接文生视频，避免先生图再生成的多一次调用。',
    };
  }
  if (hasStrongMotion(shot)) {
    return {
      mode: 'image-to-video',
      reason: '存在明确动作或多角色互动，先用角色/场景锚点生成关键帧，再由图生视频保持构图。',
    };
  }
  return {
    mode: 'still-motion',
    reason: '对白、静态构图或轻微镜头运动，用单张关键帧加程序推拉摇移即可，不调用视频模型。',
  };
}

export function recommendedDramaShotCount(targetDurationSec: number): number {
  const duration = Math.max(15, Number(targetDurationSec) || 150);
  return Math.max(1, Math.ceil(duration / 4.5));
}

export function dramaDurationStrategy(targetDurationSec: number): DramaEpisodeProductionPlan['durationStrategy'] {
  return {
    speedHack: false,
    maxSingleGenerationSec: 8,
    explanation:
      `目标 ${Math.round(targetDurationSec)} 秒不能靠“2 倍速生成后慢放”得到。`
      + '那样只会把 1 段视频拉长，并放大抖动、糊帧和动作不自然。'
      + '应拆成 3~8 秒镜头，通过切镜、静态图运镜、局部慢动作和转场把时长做出来。',
  };
}

export function dramaPostProcessPlan(
  project: Pick<DramaProject, 'aspect' | 'fps'>,
  tier: DramaProposalTier = 'balanced',
): DramaPostProcessPlan {
  const targetSize = project.aspect === '16:9' ? '1920x1080' : project.aspect === '1:1' ? '1080x1080' : '1080x1920';
  const sharpness = tier === 'quality' ? '0.8' : tier === 'balanced' ? '0.55' : '0.35';
  return {
    targetSize,
    sourceGuidance: '重要人物近景尽量直接生成 1080p；不要先出 480p/540p 再重度放大。',
    steps: [
      { id: 'denoise', label: '轻量降噪', detail: 'hqdn3d 只做低强度时域/空域降噪，避免把皮肤和衣料磨成塑料。' },
      { id: 'scale', label: 'Lanczos 缩放', detail: `统一到 ${targetSize}；源分辨率低于目标 75% 时标记为“增强”而非原生清晰。` },
      { id: 'sharpen', label: '局部锐化', detail: `unsharp 强度 ${sharpness}，只恢复边缘对比，不制造虚假五官。` },
      { id: 'interpolate', label: '按需补帧', detail: `源帧率低于 ${project.fps}fps 时优先 blend，动作镜头再试 mci；对白镜头可不补。` },
      { id: 'grain', label: '极轻颗粒', detail: '少量颗粒可以掩盖压缩块和插值涂抹，但不会真的恢复细节。' },
    ],
    recoveryLimit: '程序可以改善边缘、噪声、帧率和压缩观感，但无法从严重模糊的视频里恢复不存在的眼睛、文字和服装纹理。',
  };
}

function dramaShotQuality(
  shot: DramaShot,
  episode: DramaEpisode,
  shotIndex: number,
  tier: DramaProposalTier,
): DramaShotProductionDecision['quality'] {
  const text = `${shot.title} ${shot.action} ${shot.dialogue}`;
  const closeShot = /(特写|近景)/.test(shot.shotSize);
  const important = /(反转|揭示|高潮|关键|哭|吻|告别|受伤|打斗|真相)/.test(text);
  if (
    closeShot
    || important
    || shot.no <= 2
    || shotIndex === episode.shots.length - 1
    || (tier === 'quality' && !/(大远景|远景|全景)/.test(shot.shotSize))
  ) {
    return 'hero';
  }
  return tier === 'fast' ? 'draft' : 'standard';
}

export function buildDramaEpisodeProductionPlan(
  project: DramaProject,
  episode: DramaEpisode,
  tier: DramaProposalTier = 'balanced',
): DramaEpisodeProductionPlan {
  const decisions: DramaShotProductionDecision[] = [];
  const stillByScene = new Map<string, number>();
  let imageCalls = 0;
  let videoCalls = 0;
  let ttsCalls = 0;
  let individualImageCalls = 0;
  let sheetImageCalls = 0;
  const protectedShotIds: string[] = [];

  for (const [shotIndex, shot] of episode.shots.entries()) {
    const choice = decideDramaShotRenderMode(shot);
    const quality = dramaShotQuality(shot, episode, shotIndex, tier);
    if (quality === 'hero') protectedShotIds.push(shot.id);
    let shotImageCalls = 0;
    let shotVideoCalls = 0;
    const localOperations: string[] = [];

    if (choice.mode === 'image-to-video') {
      shotImageCalls = 1;
      shotVideoCalls = 1;
      individualImageCalls += 1;
    } else if (choice.mode === 'text-to-video') {
      shotVideoCalls = 1;
    } else {
      if (quality === 'hero') {
        // 关键近景/开场/结尾绝不进 2x2 拼图，必须单独生成高质量关键帧。
        shotImageCalls = 1;
        individualImageCalls += 1;
        localOperations.push('高质量关键帧', 'Ken Burns 推拉摇移', '字幕/音效时间轴对齐');
      } else {
        // 非关键同场景静态镜头每 4 个拼一张 2x2，程序裁切后分别运镜。
        const count = (stillByScene.get(shot.sceneId) || 0) + 1;
        stillByScene.set(shot.sceneId, count);
        if (count % 4 === 1) sheetImageCalls += 1;
        localOperations.push('关键帧拼图裁切', 'Ken Burns 推拉摇移', '字幕/音效时间轴对齐');
      }
    }

    if (shot.dialogue.trim()) ttsCalls += 1;
    imageCalls += shotImageCalls;
    videoCalls += shotVideoCalls;
    decisions.push({
      shotId: shot.id,
      shotNo: shot.no,
      mode: choice.mode,
      quality,
      reason: choice.reason,
      imageCalls: shotImageCalls,
      videoCalls: shotVideoCalls,
      ttsCalls: shot.dialogue.trim() ? 1 : 0,
      localOperations,
    });
  }

  imageCalls += sheetImageCalls;
  const rawIndividualImageCalls = individualImageCalls + episode.shots.filter((shot) => decideDramaShotRenderMode(shot).mode === 'still-motion').length;
  const reuseOrSheetSavings = Math.max(0, rawIndividualImageCalls - imageCalls);
  const plannedDurationSec = episode.shots.reduce((sum, shot) => sum + shot.duration, 0);
  const targetDurationSec = Math.max(15, Number(episode.targetDurationSec) || plannedDurationSec || 150);
  const llmCalls = episode.shots.length ? 1 : 0;

  return {
    episodeId: episode.id,
    targetDurationSec,
    plannedDurationSec,
    recommendedShotCount: recommendedDramaShotCount(targetDurationSec),
    actualShotCount: episode.shots.length,
    llmCalls,
    imageCalls,
    videoCalls,
    ttsCalls,
    totalModelCalls: llmCalls + imageCalls + videoCalls + ttsCalls,
    stillMotionShots: decisions.filter((decision) => decision.mode === 'still-motion').length,
    imageToVideoShots: decisions.filter((decision) => decision.mode === 'image-to-video').length,
    textToVideoShots: decisions.filter((decision) => decision.mode === 'text-to-video').length,
    reuseOrSheetSavings,
    decisions,
    durationStrategy: dramaDurationStrategy(targetDurationSec),
    qualityGuard: {
      minShortSide: 1080,
      allowQualityDowngrade: false,
      protectedShotIds,
      budgetFallback: 'reduce-batch-scope',
      rules: [
        '预算不足时减少试片集数或批量镜头范围，不降低关键镜头质量。',
        '近景、特写、开场、结尾和剧情反转镜头禁止进入低质量拼图批次。',
        '最终交付短片短边不得低于 1080px，草稿模型只用于非关键静态探索。',
        '人物脸、手指、文字和标志性道具出现崩坏时必须重做该镜，不靠锐化掩盖。',
      ],
    },
    postProcess: dramaPostProcessPlan(project, tier),
  };
}

export function auditDramaEpisode(project: DramaProject, episode: DramaEpisode): DramaEpisodeAudit {
  const issues: DramaEpisodeAuditIssue[] = [];
  let score = 100;
  const plannedDurationSec = episode.shots.reduce((sum, shot) => sum + shot.duration, 0);
  const targetDurationSec = Math.max(15, Number(episode.targetDurationSec) || plannedDurationSec || 150);
  const recommended = recommendedDramaShotCount(targetDurationSec);

  if (!episode.shots.length) {
    issues.push({ id: 'empty', severity: 'error', message: '本集还没有分镜，无法进入生产。' });
  }
  if (Math.abs(plannedDurationSec - targetDurationSec) > Math.max(12, targetDurationSec * 0.18)) {
    issues.push({
      id: 'duration-gap',
      severity: 'warning',
      message: `当前分镜合计 ${plannedDurationSec} 秒，与目标 ${targetDurationSec} 秒差距较大。`,
    });
    score -= 12;
  }
  if (episode.shots.length < Math.floor(recommended * 0.65)) {
    issues.push({
      id: 'shot-density-low',
      severity: 'warning',
      message: `目标时长建议约 ${recommended} 镜，当前只有 ${episode.shots.length} 镜，容易变成一张图硬撑时间。`,
    });
    score -= 12;
  }
  if (!episode.hook.trim()) {
    issues.push({ id: 'missing-hook', severity: 'warning', message: '本集缺少结尾钩子，连续观看动机不足。' });
    score -= 8;
  }

  let sameShotSizeRun = 0;
  let previousShotSize = '';
  for (const shot of episode.shots) {
    if (shot.duration > 8) {
      issues.push({
        id: `long-shot-${shot.id}`,
        severity: 'warning',
        message: `SC-${String(shot.no).padStart(3, '0')} 超过 8 秒，单个生成镜头更容易漂移，建议拆镜或局部慢动作。`,
        shotId: shot.id,
      });
      score -= 4;
    }
    if (shot.dialogue.length > 32) {
      issues.push({
        id: `long-dialogue-${shot.id}`,
        severity: 'warning',
        message: `SC-${String(shot.no).padStart(3, '0')} 台词过长，建议拆成两句或补反应镜头。`,
        shotId: shot.id,
      });
      score -= 3;
    }
    if (shot.characterIds.length > 0 && shot.stage.actors.length === 0) {
      issues.push({
        id: `missing-stage-${shot.id}`,
        severity: 'warning',
        message: `SC-${String(shot.no).padStart(3, '0')} 有人物但没有导演站位，跨镜容易出现左右关系漂移。`,
        shotId: shot.id,
      });
      score -= 5;
    }
    sameShotSizeRun = shot.shotSize === previousShotSize ? sameShotSizeRun + 1 : 1;
    previousShotSize = shot.shotSize;
    if (sameShotSizeRun >= 3) {
      issues.push({
        id: `same-size-${shot.id}`,
        severity: 'info',
        message: `SC-${String(shot.no).padStart(3, '0')} 已连续使用 ${shot.shotSize}，可穿插特写或全景改善节奏。`,
        shotId: shot.id,
      });
      score -= 2;
      sameShotSizeRun = 0;
    }
  }

  for (const character of project.characters) {
    if (!character.voiceName.trim()) {
      issues.push({
        id: `voice-${character.id}`,
        severity: 'warning',
        message: `角色 ${character.name} 没有固定音色。`,
      });
      score -= 3;
    }
  }

  const uniqueShotSizes = new Set(episode.shots.map((shot) => shot.shotSize)).size;
  const uniqueScenes = new Set(episode.shots.map((shot) => shot.sceneId)).size;
  if (episode.shots.length >= 8 && uniqueShotSizes < 3) {
    issues.push({ id: 'shot-size-flat', severity: 'warning', message: '景别过于单一，叙事层次会变平。' });
    score -= 6;
  }

  return {
    score: Math.max(0, score),
    issues,
    metrics: {
      shotCount: episode.shots.length,
      targetDurationSec,
      plannedDurationSec,
      dialogueShots: episode.shots.filter((shot) => !!shot.dialogue.trim()).length,
      stagedShots: episode.shots.filter((shot) => shot.stage.actors.length > 0).length,
      uniqueShotSizes,
      uniqueScenes,
    },
  };
}

export function buildDramaEpisodePromptPack(
  project: DramaProject,
  episode: DramaEpisode,
  tier: DramaProposalTier = 'balanced',
): string {
  const plan = buildDramaEpisodeProductionPlan(project, episode, tier);
  const audit = auditDramaEpisode(project, episode);
  return JSON.stringify({
    format: 'yan-zhi-drama-prompt-pack',
    version: 1,
    project: {
      id: project.id,
      title: project.title,
      logline: project.logline,
      artStyle: project.artStyle,
      aspect: project.aspect,
      fps: project.fps,
    },
    episode: {
      id: episode.id,
      title: episode.title,
      targetDurationSec: episode.targetDurationSec || plan.targetDurationSec,
      synopsis: episode.synopsis,
      hook: episode.hook,
    },
    assets: {
      characters: project.characters.map((character) => {
        const variant = selectedCharacterVariant(character);
        return {
          id: character.id,
          name: character.name,
          voiceId: character.voiceId,
          baseAnchor: character.baseAnchor,
          selectedVariant: variant ? { id: variant.id, anchor: variant.anchor } : null,
          modelAsset: character.modelAsset || null,
        };
      }),
      scenes: project.scenes.map((scene) => ({
        id: scene.id,
        name: scene.name,
        anchor: scene.anchor,
        light: scene.light,
        palette: scene.palette,
        modelAsset: scene.modelAsset || null,
      })),
    },
    audit,
    productionPlan: plan,
    shots: episode.shots.map((shot) => ({
      id: shot.id,
      no: shot.no,
      duration: shot.duration,
      renderMode: plan.decisions.find((decision) => decision.shotId === shot.id)?.mode,
      prompt: buildDramaShotPrompt(project, shot),
      renderReferences: shot.renderReferences || [],
      sceneComposition: shot.sceneComposition || null,
    })),
    generationRules: [
      '一次模型调用产出整集分镜与逐镜提示词，不为每个镜头单独请求脚本。',
      '静态镜头每 4 帧使用一张 2x2 关键帧拼图，程序裁切后做运镜。',
      '只有动作、多人互动或真实环境运动才调用视频模型。',
      '预算不足时缩小批量和试片范围，不降低关键镜头、人物近景和最终 1080p 清晰度。',
      '近景、特写、开场、结尾、反转和关键道具镜头必须单独高质量生成，禁止塞进 2x2 拼图。',
      '所有单镜控制在 3~8 秒，不通过 2 倍速生成再慢放模拟长视频。',
      '清晰度优先原生 1080p，后期只做轻度降噪、Lanczos、锐化和按需补帧。',
      '角色 modelAsset.source=local 时可作为真实 VRM/GLB 模型引用；source=builtin 时只能作为站位替身，不得误报成最终角色模型。场景 modelAsset 是真实 GLB 场景参考，不应被描述成生成结果。',
      '镜头带 renderReferences 时，优先使用 kind="still" 的演播帧作为 api_video_generate.firstFrame；kind="previs" 只用于检查灯光和空间。',
      'sceneComposition 中的 stylePreset 与 effectPreset 表示写实/动漫/纪实/黑色电影及雨雾尘火星等确认效果；镜头提示词和后期要沿用这些选择。',
    ],
  }, null, 2);
}

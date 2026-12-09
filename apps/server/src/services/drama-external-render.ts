/**
 * 外部渲染任务网关（LibTV 等外部媒体引擎）。
 *
 * 职责（docs/LibTV-HappyWan视频创作融合方案-2026-12-08.md §6.3 / §7 P0）：
 * - 把镜头生产包归一化为外部生成请求，时长/参考/价格上限全部来自运行时模型契约；
 * - 稳定幂等键：同一镜头 + 同一参数重复提交时先按原任务回读，**不重复发起付费生成**；
 * - 任务挂在镜头下（DramaShot.externalTasks），应用重启后仍能恢复状态与失败原因；
 * - 产物回写 DramaShot.outputs，并生成 7 项验收证据清单——有文件不等于镜头完成。
 *
 * 本模块不直接调用外部平台：真正的 MCP 工具调用由导演智能体执行，
 * 再用 update / complete 把真实任务 ID、进度、产物与费用回写到这里。
 */
import { randomBytes } from 'node:crypto';
import {
  applyDramaLibtvSyncResult,
  buildDramaAbTestPlan,
  buildDramaExternalCostReport,
  buildDramaLanguageVariantMatrix,
  buildDramaLibtvSyncPlan,
  buildDramaModelComparisonPlan,
  buildDramaProductionConfirmPlan,
  buildDramaShotEditPlan,
  buildLibtvVideoGenerateRequest,
  buildDramaShotPrompt,
  computeDramaContentFingerprint,
  computeDramaRenderIdempotencyKey,
  createDramaExternalBatchQueue,
  createDramaExternalRenderTask,
  createDramaShotEvidence,
  decideDramaShotRenderMode,
  dramaExternalBatchQueueProgress,
  estimateLibtvVideoCostCny,
  evaluateDramaShotEvidence,
  latestDramaStillReference,
  markDramaExternalBatchQueueItem,
  planDramaExternalBatch,
  resolveDramaEngine,
  resolveDramaShotProductionState,
  retryFailedDramaExternalBatchQueue,
  summarizeDramaModelComparison,
  toDramaOutputFromExternalTask,
  transitionDramaExternalTask,
  validateDramaReferencesAgainstContract,
  type DramaAbTestAxis,
  type DramaEngineRecipe,
  type DramaEvidenceChecklistItem,
  type DramaEvidenceChecklistKey,
  type DramaExternalBatchPlanItem,
  type DramaExternalBatchQueue,
  type DramaExternalCostReport,
  type DramaExternalRenderTask,
  type DramaExternalTaskStatus,
  type DramaLibtvSyncState,
  type DramaMediaReference,
  type DramaOutput,
  type DramaProductionConfirmPlan,
  type DramaProject,
  type DramaShot,
  type DramaShotEditKind,
  type DramaShotEvidence,
  type DramaShotProductionState,
  type DramaShotRenderMode,
  type DramaVideoModelContract,
  type LibtvVideoGenerateRequest,
} from '@yan-zhi/shared';
import { getDramaProject, upsertDramaProject } from './drama-store.js';

/** 运行时模型契约入参：必须由 search_models / get_model 动态发现后传入。 */
export type DramaExternalRenderContract = Pick<DramaVideoModelContract, 'modelKey' | 'maxDurationSec' | 'nativeAudio'>
  & Partial<DramaVideoModelContract>;

export class DramaExternalRenderBlockedError extends Error {
  readonly issues: { code: string; message: string; referenceId?: string }[];
  readonly removableReferenceIds: string[];
  constructor(issues: { code: string; message: string; referenceId?: string }[], removableReferenceIds: string[]) {
    super(`生成前校验未通过：${issues.map((issue) => issue.message).join('；')}`);
    this.name = 'DramaExternalRenderBlockedError';
    this.issues = issues;
    this.removableReferenceIds = removableReferenceIds;
  }
}

function requireProject(userId: string | null | undefined, projectId: string): DramaProject {
  const project = getDramaProject(userId, projectId);
  if (!project) throw new Error(`剧集项目不存在: ${projectId}`);
  return project;
}

function requireShot(project: DramaProject, shotId: string): DramaShot {
  const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === shotId);
  if (!shot) throw new Error(`镜头不存在: ${shotId}`);
  return shot;
}

function selectedRecipe(project: DramaProject): DramaEngineRecipe | undefined {
  const proposal = project.proposals.find((item) => item.id === project.selectedProposalId) || project.proposals[0];
  return proposal?.recipe?.engineRecipe;
}

/** still-motion 不是外部引擎的生成模式：有演播帧走图生视频，否则文生视频。 */
function resolveDesiredMode(shot: DramaShot, explicit: DramaShotRenderMode | undefined, stillFile: string | undefined): DramaShotRenderMode {
  if (explicit) return explicit;
  if (shot.references?.length) return 'reference-to-video';
  const decided = decideDramaShotRenderMode(shot).mode;
  if (decided === 'still-motion') return stillFile ? 'image-to-video' : 'text-to-video';
  return decided;
}

function persist(userId: string | null | undefined, project: DramaProject): DramaProject {
  project.updatedAt = Date.now();
  return upsertDramaProject(userId, project);
}

export interface SubmitDramaExternalRenderInput {
  userId?: string | null;
  projectId: string;
  shotId: string;
  /** 缺省用镜头生产包提示词（buildDramaShotPrompt）。 */
  prompt?: string;
  desiredMode?: DramaShotRenderMode;
  /** 缺省用镜头时长；实际时长仍按模型契约裁剪。 */
  durationSec?: number;
  contract?: DramaExternalRenderContract;
  /** 缺省用镜头上的结构化参考矩阵。 */
  references?: DramaMediaReference[];
  /** 缺省用最新 3D 演播帧。 */
  stillFile?: string;
  size?: string;
  language?: string;
  /** 外部平台项目 id（LibTV target_project）。 */
  externalProjectId?: string;
  /** P2：对比 / 变体 / 时间窗分组与标识。 */
  comparisonGroupId?: string;
  variantGroup?: string;
  variantLabel?: string;
  edit?: DramaExternalRenderTask['edit'];
  /** P2：幂等盐（同一镜头不同意图必须不同盐，否则会被当成恢复）。 */
  salt?: string;
}

export interface SubmitDramaExternalRenderResult {
  task: DramaExternalRenderTask;
  request: LibtvVideoGenerateRequest;
  /** true = 命中已有幂等键，按原任务回读，未重新提交。 */
  resumed: boolean;
  estimatedCostCny?: number;
  project: DramaProject;
}

/**
 * 幂等提交外部渲染任务。
 * 同一镜头 + 同一参数重复调用只会返回原任务（resumed=true），不会重复发起付费生成。
 */
export function submitDramaExternalRender(input: SubmitDramaExternalRenderInput): SubmitDramaExternalRenderResult {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const recipe = selectedRecipe(project);
  const references = input.references || shot.references || [];
  const stillFile = input.stillFile ?? latestDramaStillReference(shot.renderReferences)?.file;
  const prompt = String(input.prompt || '').trim() || buildDramaShotPrompt(project, shot);
  const durationSec = Number(input.durationSec) > 0 ? Number(input.durationSec) : shot.duration;
  const desiredMode = resolveDesiredMode(shot, input.desiredMode, stillFile);

  // 生成前按当前模型契约校验参考矩阵：不通过就在本地阻止，并说明可删除项。
  if (input.contract) {
    const validation = validateDramaReferencesAgainstContract(
      references,
      {
        maxReferences: input.contract.maxReferences ?? references.length,
        supportedReferenceRoles: input.contract.supportedReferenceRoles ?? [],
        supportsFirstFrame: input.contract.supportsFirstFrame,
        nativeAudio: input.contract.nativeAudio,
        ...(input.contract.maxDurationSec ? { maxDurationSec: input.contract.maxDurationSec } : {}),
      },
      { requestedDurationSec: durationSec },
    );
    if (!validation.ok) {
      throw new DramaExternalRenderBlockedError(validation.issues, validation.removableReferenceIds);
    }
  }

  const idempotencyKey = computeDramaRenderIdempotencyKey({
    shotId: shot.id,
    engine: 'libtv',
    ...(input.contract?.modelKey ? { modelKey: input.contract.modelKey } : {}),
    prompt,
    durationSec,
    ...(input.size ? { size: input.size } : {}),
    ...(input.language && (input.contract?.nativeAudio ?? recipe?.nativeAudio) ? { language: input.language } : {}),
    referenceIds: references.map((reference) => reference.id),
    ...(input.salt ? { salt: input.salt } : {}),
  });

  const request = buildLibtvVideoGenerateRequest({
    shotId: shot.id,
    prompt,
    idempotencyKey,
    desiredMode,
    durationSec,
    ...(input.contract ? { contract: input.contract } : {}),
    ...(recipe ? { recipe } : {}),
    references,
    ...(stillFile ? { stillFile } : {}),
    ...(input.size ? { size: input.size } : {}),
    ...(input.language ? { language: input.language } : {}),
  });

  const existing = (shot.externalTasks || []).find((task) => task.idempotencyKey === idempotencyKey);
  if (existing) {
    return { task: existing, request, resumed: true, project };
  }

  const referenceCounts = references.reduce<Record<string, number>>((acc, reference) => {
    acc[reference.role] = (acc[reference.role] || 0) + 1;
    return acc;
  }, {});
  const estimatedCostCny = estimateLibtvVideoCostCny(request, input.contract?.pricing || recipe?.pricing);
  const task = createDramaExternalRenderTask({
    id: `ext-${randomBytes(6).toString('hex')}`,
    shotId: shot.id,
    idempotencyKey,
    ...(request.modelKey ? { modelKey: request.modelKey } : {}),
    ...(request.language ? { language: request.language } : {}),
    requestedDurationSec: request.durationSec,
    ...(Object.keys(referenceCounts).length ? { referenceCounts } : {}),
    ...(estimatedCostCny !== undefined ? { estimatedCostCny } : {}),
    ...(input.externalProjectId ? { projectId: input.externalProjectId } : {}),
    ...(input.comparisonGroupId ? { comparisonGroupId: input.comparisonGroupId } : {}),
    ...(input.variantGroup ? { variantGroup: input.variantGroup } : {}),
    ...(input.variantLabel ? { variantLabel: input.variantLabel } : {}),
    ...(input.edit ? { edit: input.edit } : {}),
  });
  shot.externalTasks = [...(shot.externalTasks || []), task];
  shot.status = 'queued';
  return {
    task,
    request,
    resumed: false,
    ...(estimatedCostCny !== undefined ? { estimatedCostCny } : {}),
    project: persist(input.userId, project),
  };
}

const SHOT_STATUS_BY_TASK: Partial<Record<DramaExternalTaskStatus, DramaShot['status']>> = {
  queued: 'queued',
  running: 'generating',
  review: 'review',
  failed: 'failed',
  cancelled: 'ready',
};

export function updateDramaExternalRenderTask(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  taskId: string;
  status: DramaExternalTaskStatus;
  patch?: Partial<Pick<DramaExternalRenderTask, 'taskId' | 'nodeId' | 'projectId' | 'actualCostCny' | 'error' | 'modelKey'>>;
}): { task: DramaExternalRenderTask; project: DramaProject } {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const index = (shot.externalTasks || []).findIndex((task) => task.id === input.taskId);
  if (index < 0) throw new Error(`外部任务不存在: ${input.taskId}`);
  const next = transitionDramaExternalTask(shot.externalTasks![index], input.status, input.patch || {});
  shot.externalTasks![index] = next;
  const shotStatus = SHOT_STATUS_BY_TASK[input.status];
  if (shotStatus) shot.status = shotStatus;
  return { task: next, project: persist(input.userId, project) };
}

export function completeDramaExternalRender(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  taskId: string;
  file: string;
  url?: string;
  note?: string;
}): { task: DramaExternalRenderTask; output: DramaOutput; evidence: DramaShotEvidence; project: DramaProject } {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const index = (shot.externalTasks || []).findIndex((task) => task.id === input.taskId);
  if (index < 0) throw new Error(`外部任务不存在: ${input.taskId}`);
  if (!input.file) throw new Error('file 必填');
  let task = shot.externalTasks![index];
  // 本地可能漏掉了 running 更新（上游直接返回产物）：先归一为 running，再进待验收。
  if (task.status === 'queued') task = transitionDramaExternalTask(task, 'running');
  if (task.status === 'running') {
    task = transitionDramaExternalTask(task, 'review');
    shot.externalTasks![index] = task;
  } else if (task.status !== 'review') {
    throw new Error(`任务状态 ${task.status} 不能回写产物`);
  }
  const output = toDramaOutputFromExternalTask({
    task,
    file: input.file,
    ...(input.url ? { url: input.url } : {}),
    ...(input.note ? { note: input.note } : {}),
  });
  shot.outputs = [...(shot.outputs || []), output];
  shot.status = 'review';
  // 有文件不等于镜头完成：回写产物时同步建立验收证据清单。
  const evidence = shot.evidence || createDramaShotEvidence();
  shot.evidence = evidence;
  return { task, output, evidence, project: persist(input.userId, project) };
}

export function reviewDramaShotEvidence(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  checklist?: Array<{ key: DramaEvidenceChecklistKey; status: DramaEvidenceChecklistItem['status']; note?: string }>;
  reviewer?: 'user' | 'agent';
  redoHint?: string;
}): {
  evidence: DramaShotEvidence;
  verdict: DramaShotEvidence['verdict'];
  failedKeys: DramaEvidenceChecklistKey[];
  pendingKeys: DramaEvidenceChecklistKey[];
  productionState: DramaShotProductionState;
  project: DramaProject;
} {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const base = shot.evidence || createDramaShotEvidence();
  const updates = new Map((input.checklist || []).map((item) => [item.key, item]));
  const checklist = base.checklist.map((item) => {
    const update = updates.get(item.key);
    if (!update) return item;
    return { ...item, status: update.status, ...(update.note !== undefined ? { note: update.note } : {}) };
  });
  const evaluated = evaluateDramaShotEvidence({ ...base, checklist });
  const evidence: DramaShotEvidence = {
    checklist,
    reviewedAt: Date.now(),
    ...(input.reviewer ? { reviewer: input.reviewer } : {}),
    verdict: evaluated.verdict,
    ...(input.redoHint ? { redoHint: input.redoHint } : {}),
  };
  shot.evidence = evidence;
  if (evaluated.verdict === 'approved') shot.status = 'approved';
  else if (shot.status !== 'failed') shot.status = 'review';
  const productionState = resolveDramaShotProductionState({
    hasRecipe: true,
    hasModel: true,
    hasOutput: !!shot.outputs?.length,
    evidenceVerdict: evaluated.verdict,
    evidenceFailedKeys: evaluated.failedKeys,
  });
  return {
    evidence,
    verdict: evaluated.verdict,
    failedKeys: evaluated.failedKeys,
    pendingKeys: evaluated.pendingKeys,
    productionState,
    project: persist(input.userId, project),
  };
}

function scopeShots(project: DramaProject, scope: 'shot' | 'scene' | 'episode', input: { shotId?: string; episodeId?: string; sceneId?: string }): DramaShot[] {
  const all = project.episodes.flatMap((episode) => episode.shots);
  if (scope === 'shot') {
    const shot = input.shotId ? all.find((item) => item.id === input.shotId) : undefined;
    if (!shot) throw new Error(`镜头不存在: ${input.shotId || '(未指定)'}`);
    return [shot];
  }
  if (scope === 'scene') {
    const shots = all.filter((item) => item.sceneId === input.sceneId);
    if (!shots.length) throw new Error(`场景下没有镜头: ${input.sceneId || '(未指定)'}`);
    return shots;
  }
  const episode = project.episodes.find((item) => item.id === (input.episodeId || project.selectedEpisodeId));
  if (!episode) throw new Error(`剧集不存在: ${input.episodeId || project.selectedEpisodeId}`);
  return episode.shots;
}

/** “开始生成”前的固定确认单：引擎、模型、范围、时长、参考、实时价格与预算余量。 */
export function buildDramaExternalRenderConfirmPlan(input: {
  userId?: string | null;
  projectId: string;
  scope?: 'shot' | 'scene' | 'episode';
  shotId?: string;
  episodeId?: string;
  sceneId?: string;
  contract?: Pick<DramaVideoModelContract, 'modelKey' | 'nativeAudio' | 'supportedLanguages' | 'pricing'>;
  budgetRemainingCny?: number;
  skill?: string;
  authorizationScope?: 'trial-shot' | 'batch';
}): DramaProductionConfirmPlan {
  const project = requireProject(input.userId, input.projectId);
  const scope = input.scope || 'shot';
  const shots = scopeShots(project, scope, input);
  const proposal = project.proposals.find((item) => item.id === project.selectedProposalId) || project.proposals[0];
  return buildDramaProductionConfirmPlan({
    ...(proposal ? { recipe: proposal.recipe } : {}),
    ...(input.contract ? { contract: input.contract } : {}),
    scope,
    shotCount: shots.length,
    totalDurationSec: shots.reduce((sum, shot) => sum + (Number(shot.duration) || 0), 0),
    referenceCount: shots.reduce((sum, shot) => sum + (shot.references?.length || 0), 0),
    ...(input.budgetRemainingCny !== undefined ? { budgetRemainingCny: input.budgetRemainingCny } : {}),
    ...(input.skill ? { skill: input.skill } : {}),
    ...(input.authorizationScope ? { authorizationScope: input.authorizationScope } : {}),
  });
}

/** 批量任务队列计划：恢复优先，失败按原幂等键重试，超预算跳过而不是静默重跑。 */
export function planDramaExternalRenderBatch(input: {
  userId?: string | null;
  projectId: string;
  episodeId?: string;
  shotIds?: string[];
  approvedShotIds?: string[];
  budgetRemainingCny?: number;
}): { items: DramaExternalBatchPlanItem[]; project: DramaProject } {
  const project = requireProject(input.userId, input.projectId);
  const shots = input.shotIds?.length
    ? input.shotIds.map((shotId) => requireShot(project, shotId))
    : scopeShots(project, 'episode', { ...(input.episodeId ? { episodeId: input.episodeId } : {}) });
  const tasksByShotId: Record<string, DramaExternalRenderTask[]> = {};
  const estimatedCostByShotId: Record<string, number | undefined> = {};
  for (const shot of shots) {
    const tasks = shot.externalTasks || [];
    tasksByShotId[shot.id] = tasks;
    const latest = tasks.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0];
    estimatedCostByShotId[shot.id] = latest?.estimatedCostCny;
  }
  const items = planDramaExternalBatch({
    shotIds: shots.map((shot) => shot.id),
    tasksByShotId,
    ...(input.approvedShotIds ? { approvedShotIds: input.approvedShotIds } : {}),
    ...(input.budgetRemainingCny !== undefined ? { budgetRemainingCny: input.budgetRemainingCny } : {}),
    estimatedCostByShotId,
  });
  return { items, project };
}

export function reportDramaExternalRenderCost(input: {
  userId?: string | null;
  projectId: string;
}): DramaExternalCostReport {
  const project = requireProject(input.userId, input.projectId);
  const tasks = project.episodes.flatMap((episode) => episode.shots).flatMap((shot) => shot.externalTasks || []);
  return buildDramaExternalCostReport(tasks);
}

// ---------------------------------------------------------------------------
// P2：项目受控同步（方案 §九 P2）——剧本/分镜/角色/时间线/节点的受控推送
// ---------------------------------------------------------------------------

/** 同步计划：只读，不写项目。真正推送由智能体走 MCP 工具完成后回写 ack。 */
export function planDramaProjectSync(input: {
  userId?: string | null;
  projectId: string;
  includeUnchanged?: boolean;
}): ReturnType<typeof buildDramaLibtvSyncPlan> & { project: DramaProject } {
  const project = requireProject(input.userId, input.projectId);
  const plan = buildDramaLibtvSyncPlan({
    project,
    ...(project.libtvSync ? { state: project.libtvSync } : {}),
    ...(input.includeUnchanged ? { includeUnchanged: true } : {}),
  });
  return { ...plan, project };
}

/** 推送完成后回写：远端项目 id + 各实体的远端引用与指纹。 */
export function recordDramaProjectSync(input: {
  userId?: string | null;
  projectId: string;
  externalProjectId?: string;
  results: Array<{ entityKey: string; externalRef?: string; revision?: string; syncedAt?: number }>;
}): { state: DramaLibtvSyncState; project: DramaProject } {
  const project = requireProject(input.userId, input.projectId);
  const state = applyDramaLibtvSyncResult({
    ...(project.libtvSync ? { state: project.libtvSync } : {}),
    ...(input.externalProjectId ? { externalProjectId: input.externalProjectId } : {}),
    results: input.results,
  });
  project.libtvSync = state;
  return { state, project: persist(input.userId, project) };
}

// ---------------------------------------------------------------------------
// P2：多模型同一提示词对比
// ---------------------------------------------------------------------------

export interface SubmitDramaModelComparisonResult {
  groupId: string;
  submitted: Array<{ modelKey: string; task: DramaExternalRenderTask; resumed: boolean }>;
  blocked: Array<{ modelKey: string; issues: { code: string; message: string }[] }>;
  project: DramaProject;
}

/**
 * 同一提示词 + 同一参考矩阵，对每个候选模型各提交一个任务。
 * 契约不通过的模型进入 blocked（带可删除项），不静默剔除；
 * 相同镜头 + 相同提示词 + 相同参考重复调用会按原任务回读。
 */
export function submitDramaModelComparison(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  candidates: DramaVideoModelContract[];
  prompt?: string;
  durationSec?: number;
  size?: string;
}): SubmitDramaModelComparisonResult {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const recipe = selectedRecipe(project);
  const references = shot.references || [];
  const stillFile = latestDramaStillReference(shot.renderReferences)?.file;
  const prompt = String(input.prompt || '').trim() || buildDramaShotPrompt(project, shot);
  const requestedDurationSec = Number(input.durationSec) > 0 ? Number(input.durationSec) : shot.duration;

  // 组 id 用内容指纹：重复发起同一组对比不会产生第二组任务。
  const groupId = `cmp-${computeDramaContentFingerprint([
    shot.id,
    prompt,
    references.map((reference) => reference.id).sort(),
  ])}`;
  const plan = buildDramaModelComparisonPlan({
    groupId,
    shotId: shot.id,
    prompt,
    candidates: input.candidates,
    references,
    requestedDurationSec,
  });

  const submitted: SubmitDramaModelComparisonResult['submitted'] = [];
  const blocked: SubmitDramaModelComparisonResult['blocked'] = [];
  for (const candidate of plan.candidates) {
    if (!candidate.ok) {
      blocked.push({ modelKey: candidate.modelKey, issues: candidate.issues });
      continue;
    }
    const contract = input.candidates.find((item) => item.modelKey === candidate.modelKey);
    const result = submitDramaExternalRender({
      userId: input.userId,
      projectId: project.id,
      shotId: shot.id,
      prompt,
      ...(contract ? { contract } : {}),
      ...(stillFile ? { stillFile } : {}),
      ...(input.size ? { size: input.size } : {}),
      comparisonGroupId: groupId,
    });
    submitted.push({ modelKey: candidate.modelKey, task: result.task, resumed: result.resumed });
  }
  return {
    groupId,
    submitted,
    blocked,
    // submitDramaExternalRender 内部对每个非 resumed 任务已各自 persist，
    // 此处不再用初始快照覆盖，否则会丢失本轮新增的外部任务（P2 对比/变体幂等性依赖此）。
    project,
  };
}

export function reportDramaModelComparison(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  groupId: string;
  modelKeys?: string[];
}): ReturnType<typeof summarizeDramaModelComparison> {
  const project = requireProject(input.userId, input.projectId);
  const tasks = project.episodes.flatMap((episode) => episode.shots).flatMap((shot) => shot.externalTasks || []);
  return summarizeDramaModelComparison({
    groupId: input.groupId,
    ...(input.modelKeys ? { modelKeys: input.modelKeys } : {}),
    tasks,
  });
}

// ---------------------------------------------------------------------------
// P2：时间戳编辑 / 局部重生成 / 配音 / 字幕变体
// ---------------------------------------------------------------------------

export interface SubmitDramaShotEditResult {
  plan: ReturnType<typeof buildDramaShotEditPlan>;
  /** true = 已创建外部付费任务（局部重生成）；false = 本地后期动作，无需付费。 */
  task?: DramaExternalRenderTask;
  resumed?: boolean;
  project: DramaProject;
}

export function submitDramaShotEdit(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  kind: DramaShotEditKind;
  startSec: number;
  endSec: number;
  instruction?: string;
  sourceTaskId?: string;
  contract?: DramaExternalRenderContract;
}): SubmitDramaShotEditResult {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const recipe = selectedRecipe(project);
  const prompt = String(input.instruction || '').trim() || buildDramaShotPrompt(project, shot);
  const plan = buildDramaShotEditPlan({
    shotId: shot.id,
    kind: input.kind,
    shotDurationSec: shot.duration,
    startSec: input.startSec,
    endSec: input.endSec,
    ...(input.instruction ? { instruction: input.instruction } : {}),
    ...(input.sourceTaskId ? { sourceTaskId: input.sourceTaskId } : {}),
    hasOutput: (shot.outputs || []).length > 0,
    ...(input.contract?.modelKey ? { modelKey: input.contract.modelKey } : {}),
    ...(input.contract ? { contract: input.contract } : {}),
    ...(input.contract?.pricing || recipe?.pricing
      ? { pricing: input.contract?.pricing || recipe?.pricing }
      : {}),
  });
  if (plan.issues.length) {
    throw new DramaExternalRenderBlockedError(
      plan.issues.map((issue) => ({ code: issue.code, message: issue.message })),
      [],
    );
  }
  if (!plan.requiresExternalGeneration) {
    // 时间戳裁剪 / 配音 / 字幕是本地后期动作：不出付费任务，交给剪辑台执行。
    return { plan, project };
  }
  const references = shot.references || [];
  const stillFile = latestDramaStillReference(shot.renderReferences)?.file;
  const desiredMode: DramaShotRenderMode = references.length
    ? 'reference-to-video'
    : stillFile
      ? 'image-to-video'
      : 'text-to-video';
  const result = submitDramaExternalRender({
    userId: input.userId,
    projectId: project.id,
    shotId: shot.id,
    prompt: `${prompt}（局部重生成窗口 ${plan.window.startSec}-${plan.window.endSec} 秒，前后段保持不变）`,
    desiredMode,
    durationSec: plan.window.lengthSec,
    ...(input.contract ? { contract: input.contract } : {}),
    ...(stillFile ? { stillFile } : {}),
    salt: plan.salt,
    edit: {
      kind: input.kind,
      startSec: plan.window.startSec,
      endSec: plan.window.endSec,
      ...(input.instruction ? { instruction: input.instruction } : {}),
      ...(input.sourceTaskId ? { sourceTaskId: input.sourceTaskId } : {}),
    },
  });
  return { plan, task: result.task, resumed: result.resumed, project: result.project };
}

// ---------------------------------------------------------------------------
// P2：多语言矩阵与广告 A/B 变体
// ---------------------------------------------------------------------------

export interface SubmitDramaVariantMatrixResult {
  groupId: string;
  submitted: Array<{ label: string; language?: string; task: DramaExternalRenderTask; resumed: boolean }>;
  skipped: Array<{ label: string; reason: string }>;
  project: DramaProject;
}

/** 对比计划预览：只算不提交，供确认单与 UI 展示阻断原因。 */
export function previewDramaModelComparison(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  candidates: DramaVideoModelContract[];
  prompt?: string;
  durationSec?: number;
}): ReturnType<typeof buildDramaModelComparisonPlan> {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const references = shot.references || [];
  const prompt = String(input.prompt || '').trim() || buildDramaShotPrompt(project, shot);
  const requestedDurationSec = Number(input.durationSec) > 0 ? Number(input.durationSec) : shot.duration;
  const groupId = `cmp-${computeDramaContentFingerprint([shot.id, prompt, references.map((reference) => reference.id).sort()])}`;
  return buildDramaModelComparisonPlan({
    groupId,
    shotId: shot.id,
    prompt,
    candidates: input.candidates,
    references,
    requestedDurationSec,
  });
}

/** 共用的变体提交：预算不够时按顺序跳过余下变体，绝不静默超预算。 */
function submitVariantTasks(input: {
  userId?: string | null;
  project: DramaProject;
  shot: DramaShot;
  groupId: string;
  contract?: DramaExternalRenderContract;
  stillFile?: string;
  size?: string;
  variants: Array<{ label: string; language?: string; prompt: string; durationSec: number; salt: string; estimatedCostCny?: number }>;
}): SubmitDramaVariantMatrixResult {
  const submitted: SubmitDramaVariantMatrixResult['submitted'] = [];
  const skipped: SubmitDramaVariantMatrixResult['skipped'] = [];
  for (const variant of input.variants) {
    const result = submitDramaExternalRender({
      userId: input.userId,
      projectId: input.project.id,
      shotId: input.shot.id,
      prompt: variant.prompt,
      durationSec: variant.durationSec,
      ...(variant.language ? { language: variant.language } : {}),
      ...(input.contract ? { contract: input.contract } : {}),
      ...(input.stillFile ? { stillFile: input.stillFile } : {}),
      ...(input.size ? { size: input.size } : {}),
      variantGroup: input.groupId,
      variantLabel: variant.label,
      salt: variant.salt,
    });
    submitted.push({
      label: variant.label,
      ...(variant.language ? { language: variant.language } : {}),
      task: result.task,
      resumed: result.resumed,
    });
  }
  return {
    groupId: input.groupId,
    submitted,
    skipped,
    // 每个 submitDramaExternalRender 调用内部已持久化新任务；
    // 此处不能用初始快照覆盖，否则后续调用读磁盘时看不到前面的新增任务（幂等键失效，重复扣费）。
    project: input.project,
  };
}

/** 时间窗计划预览：返回窗口校验结果，不创建任务、不抛阻断错误。 */
export function previewDramaShotEdit(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  kind: DramaShotEditKind;
  startSec: number;
  endSec: number;
  instruction?: string;
  sourceTaskId?: string;
  contract?: DramaExternalRenderContract;
}): ReturnType<typeof buildDramaShotEditPlan> {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const recipe = selectedRecipe(project);
  return buildDramaShotEditPlan({
    shotId: shot.id,
    kind: input.kind,
    shotDurationSec: shot.duration,
    startSec: input.startSec,
    endSec: input.endSec,
    ...(input.instruction ? { instruction: input.instruction } : {}),
    ...(input.sourceTaskId ? { sourceTaskId: input.sourceTaskId } : {}),
    hasOutput: (shot.outputs || []).length > 0,
    ...(input.contract?.modelKey ? { modelKey: input.contract.modelKey } : {}),
    ...(input.contract ? { contract: input.contract } : {}),
    ...(input.contract?.pricing || recipe?.pricing
      ? { pricing: input.contract?.pricing || recipe?.pricing }
      : {}),
  });
}

/** 变体矩阵预览：多语言与 A/B 都只出计划，提交需要显式动作。 */
export function previewDramaVariantMatrix(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  mode: 'language' | 'ab';
  languages?: string[];
  baseLanguage?: string;
  axes?: DramaAbTestAxis[];
  contract?: DramaExternalRenderContract;
  prompt?: string;
  durationSec?: number;
}): {
  groupId: string;
  basePrompt: string;
  durationSec: number;
  languageMatrix?: ReturnType<typeof buildDramaLanguageVariantMatrix>;
  abPlan?: ReturnType<typeof buildDramaAbTestPlan>;
} {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const recipe = selectedRecipe(project);
  const basePrompt = String(input.prompt || '').trim() || buildDramaShotPrompt(project, shot);
  const durationSec = Number(input.durationSec) > 0 ? Number(input.durationSec) : shot.duration;
  if (input.mode === 'ab') {
    const axes = input.axes || [];
    const groupId = `ab-${computeDramaContentFingerprint([shot.id, basePrompt, axes.map((axis) => axis.key).sort()])}`;
    return {
      groupId,
      basePrompt,
      durationSec,
      abPlan: buildDramaAbTestPlan({
        groupId,
        shotId: shot.id,
        basePrompt,
        axes,
        durationSec,
        ...(input.contract?.modelKey ? { modelKey: input.contract.modelKey } : {}),
        references: shot.references || [],
        ...(input.contract?.pricing || recipe?.pricing
          ? { pricing: input.contract?.pricing || recipe?.pricing }
          : {}),
      }),
    };
  }
  const languages = input.languages || [];
  const groupId = `lang-${computeDramaContentFingerprint([shot.id, basePrompt, [...languages].sort()])}`;
  return {
    groupId,
    basePrompt,
    durationSec,
    languageMatrix: buildDramaLanguageVariantMatrix({
      groupId,
      shotId: shot.id,
      languages,
      ...(input.baseLanguage ? { baseLanguage: input.baseLanguage } : {}),
      contract: (input.contract || {
        modelKey: recipe?.modelKey || 'unknown',
        maxDurationSec: durationSec,
        nativeAudio: Boolean(recipe?.nativeAudio),
        supportedLanguages: recipe?.supportedLanguages || [],
      }) as DramaVideoModelContract,
      durationSec,
    }),
  };
}

export function submitDramaLanguageVariants(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  languages: string[];
  baseLanguage?: string;
  contract?: DramaExternalRenderContract;
  prompt?: string;
  durationSec?: number;
  size?: string;
}): SubmitDramaVariantMatrixResult {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const prompt = String(input.prompt || '').trim() || buildDramaShotPrompt(project, shot);
  const durationSec = Number(input.durationSec) > 0 ? Number(input.durationSec) : shot.duration;
  const recipe = selectedRecipe(project);
  const groupId = `lang-${computeDramaContentFingerprint([shot.id, prompt, [...input.languages].sort()])}`;
  const matrix = buildDramaLanguageVariantMatrix({
    groupId,
    shotId: shot.id,
    languages: input.languages,
    ...(input.baseLanguage ? { baseLanguage: input.baseLanguage } : {}),
    contract: (input.contract || {
      modelKey: recipe?.modelKey || 'unknown',
      maxDurationSec: durationSec,
      nativeAudio: Boolean(recipe?.nativeAudio),
      supportedLanguages: recipe?.supportedLanguages || [],
      ...(recipe?.pricing ? { pricing: recipe.pricing } : {}),
    }) as DramaVideoModelContract,
    durationSec,
  });
  const supported = matrix.items.filter((item) => item.supported);
  const skipped = matrix.items
    .filter((item) => !item.supported)
    .map((item) => ({ label: item.language, reason: item.reason }));
  const stillFile = latestDramaStillReference(shot.renderReferences)?.file;
  return {
    ...submitVariantTasks({
      userId: input.userId,
      project,
      shot,
      groupId,
      ...(input.contract ? { contract: input.contract } : {}),
      ...(stillFile ? { stillFile } : {}),
      ...(input.size ? { size: input.size } : {}),
      variants: supported.map((item) => ({
        label: item.language,
        language: item.language,
        prompt,
        durationSec: item.durationSec,
        salt: item.salt,
        ...(item.estimatedCostCny !== undefined ? { estimatedCostCny: item.estimatedCostCny } : {}),
      })),
    }),
    skipped,
  };
}

export function submitDramaAbVariants(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  axes: DramaAbTestAxis[];
  contract?: DramaExternalRenderContract;
  prompt?: string;
  durationSec?: number;
  size?: string;
}): SubmitDramaVariantMatrixResult {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const recipe = selectedRecipe(project);
  const basePrompt = String(input.prompt || '').trim() || buildDramaShotPrompt(project, shot);
  const durationSec = Number(input.durationSec) > 0 ? Number(input.durationSec) : shot.duration;
  const groupId = `ab-${computeDramaContentFingerprint([shot.id, basePrompt, input.axes.map((axis) => axis.key).sort()])}`;
  const plan = buildDramaAbTestPlan({
    groupId,
    shotId: shot.id,
    basePrompt,
    axes: input.axes,
    durationSec,
    ...(input.contract?.modelKey ? { modelKey: input.contract.modelKey } : {}),
    references: shot.references || [],
    ...(input.contract?.pricing || recipe?.pricing
      ? { pricing: input.contract?.pricing || recipe?.pricing }
      : {}),
  });
  const stillFile = latestDramaStillReference(shot.renderReferences)?.file;
  return submitVariantTasks({
    userId: input.userId,
    project,
    shot,
    groupId,
    ...(input.contract ? { contract: input.contract } : {}),
    ...(stillFile ? { stillFile } : {}),
    ...(input.size ? { size: input.size } : {}),
    variants: plan.variants.map((variant) => ({
      label: variant.label,
      prompt: variant.prompt,
      durationSec: variant.durationSec,
      salt: variant.salt,
      ...(variant.estimatedCostCny !== undefined ? { estimatedCostCny: variant.estimatedCostCny } : {}),
    })),
  });
}

/** 采纳某个变体为主产物：把变体任务产物复制为镜头正式产物。 */
export function adoptDramaVariantOutput(input: {
  userId?: string | null;
  projectId: string;
  shotId: string;
  taskId: string;
}): { output: DramaOutput; project: DramaProject } {
  const project = requireProject(input.userId, input.projectId);
  const shot = requireShot(project, input.shotId);
  const task = (shot.externalTasks || []).find((item) => item.id === input.taskId);
  if (!task) throw new Error(`外部任务不存在: ${input.taskId}`);
  if (task.status !== 'completed' && task.status !== 'review') {
    throw new Error(`任务状态 ${task.status} 还没有可采纳的产物。`);
  }
  const source = (shot.outputs || []).find((item) => item.id === `out-${task.id}`);
  if (!source) throw new Error(`任务 ${task.id} 还没有回写产物，先走 external_render_complete。`);
  const output: DramaOutput = {
    ...source,
    id: `out-${task.id}-adopted-${Date.now().toString(36)}`,
    note: `采纳变体「${task.variantLabel || task.language || task.modelKey || task.id}」为主产物`,
    createdAt: Date.now(),
  };
  shot.outputs = [output, ...(shot.outputs || []).filter((item) => item.id !== output.id)];
  return { output, project: persist(input.userId, project) };
}

// ---------------------------------------------------------------------------
// P2：批量任务队列（持久化 + 部分失败重试）
// ---------------------------------------------------------------------------

export function createDramaExternalRenderQueue(input: {
  userId?: string | null;
  projectId: string;
  episodeId?: string;
  shotIds?: string[];
  approvedShotIds?: string[];
  budgetRemainingCny?: number;
  authorizationScope?: 'trial-shot' | 'batch';
  queueId?: string;
}): { queue: DramaExternalBatchQueue; project: DramaProject } {
  const project = requireProject(input.userId, input.projectId);
  const { items } = planDramaExternalRenderBatch({
    userId: input.userId,
    projectId: project.id,
    ...(input.episodeId ? { episodeId: input.episodeId } : {}),
    ...(input.shotIds?.length ? { shotIds: input.shotIds } : {}),
    ...(input.approvedShotIds?.length ? { approvedShotIds: input.approvedShotIds } : {}),
    ...(input.budgetRemainingCny !== undefined ? { budgetRemainingCny: input.budgetRemainingCny } : {}),
  });
  const queue = createDramaExternalBatchQueue({
    id: input.queueId || `queue-${randomBytes(4).toString('hex')}`,
    episodeId: input.episodeId || project.selectedEpisodeId || project.episodes[0]?.id || '',
    planItems: items,
    ...(input.authorizationScope ? { authorizationScope: input.authorizationScope } : {}),
    ...(input.budgetRemainingCny !== undefined ? { budgetRemainingCny: input.budgetRemainingCny } : {}),
  });
  project.externalQueues = [queue, ...(project.externalQueues || [])];
  return { queue, project: persist(input.userId, project) };
}

function requireQueue(project: DramaProject, queueId: string): DramaExternalBatchQueue {
  const queue = (project.externalQueues || []).find((item) => item.id === queueId);
  if (!queue) throw new Error(`批量队列不存在: ${queueId}`);
  return queue;
}

export function listDramaExternalRenderQueues(input: {
  userId?: string | null;
  projectId: string;
}): Array<DramaExternalBatchQueue & { progress: ReturnType<typeof dramaExternalBatchQueueProgress> }> {
  const project = requireProject(input.userId, input.projectId);
  return (project.externalQueues || []).map((queue) => ({ ...queue, progress: dramaExternalBatchQueueProgress(queue) }));
}

export function markDramaExternalRenderQueueItem(input: {
  userId?: string | null;
  projectId: string;
  queueId: string;
  shotId: string;
  patch: {
    status?: DramaExternalBatchQueue['items'][number]['status'];
    taskId?: string;
    idempotencyKey?: string;
    reason?: string;
    error?: string;
    attempts?: number;
  };
}): { queue: DramaExternalBatchQueue; progress: ReturnType<typeof dramaExternalBatchQueueProgress>; project: DramaProject } {
  const project = requireProject(input.userId, input.projectId);
  const queue = requireQueue(project, input.queueId);
  const next = markDramaExternalBatchQueueItem(queue, input.shotId, input.patch);
  project.externalQueues = (project.externalQueues || []).map((item) => (item.id === next.id ? next : item));
  return { queue: next, progress: dramaExternalBatchQueueProgress(next), project: persist(input.userId, project) };
}

/** 只重试失败项：重试后由调用方按原幂等键逐个恢复/提交。 */
export function retryDramaExternalRenderQueue(input: {
  userId?: string | null;
  projectId: string;
  queueId: string;
}): {
  queue: DramaExternalBatchQueue;
  progress: ReturnType<typeof dramaExternalBatchQueueProgress>;
  retriedShotIds: string[];
  project: DramaProject;
} {
  const project = requireProject(input.userId, input.projectId);
  const queue = requireQueue(project, input.queueId);
  const result = retryFailedDramaExternalBatchQueue(queue);
  project.externalQueues = (project.externalQueues || []).map((item) => (item.id === result.queue.id ? result.queue : item));
  return {
    queue: result.queue,
    progress: dramaExternalBatchQueueProgress(result.queue),
    retriedShotIds: result.retriedShotIds,
    project: persist(input.userId, project),
  };
}

export { resolveDramaEngine };

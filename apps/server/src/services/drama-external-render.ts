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
  buildDramaExternalCostReport,
  buildDramaProductionConfirmPlan,
  buildLibtvVideoGenerateRequest,
  buildDramaShotPrompt,
  computeDramaRenderIdempotencyKey,
  createDramaExternalRenderTask,
  createDramaShotEvidence,
  decideDramaShotRenderMode,
  estimateLibtvVideoCostCny,
  evaluateDramaShotEvidence,
  latestDramaStillReference,
  planDramaExternalBatch,
  resolveDramaEngine,
  resolveDramaShotProductionState,
  toDramaOutputFromExternalTask,
  transitionDramaExternalTask,
  validateDramaReferencesAgainstContract,
  type DramaEngineRecipe,
  type DramaEvidenceChecklistItem,
  type DramaEvidenceChecklistKey,
  type DramaExternalBatchPlanItem,
  type DramaExternalCostReport,
  type DramaExternalRenderTask,
  type DramaExternalTaskStatus,
  type DramaMediaReference,
  type DramaOutput,
  type DramaProductionConfirmPlan,
  type DramaProject,
  type DramaShot,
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
    referenceIds: references.map((reference) => reference.id),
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
    requestedDurationSec: request.durationSec,
    ...(Object.keys(referenceCounts).length ? { referenceCounts } : {}),
    ...(estimatedCostCny !== undefined ? { estimatedCostCny } : {}),
    ...(input.externalProjectId ? { projectId: input.externalProjectId } : {}),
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

export { resolveDramaEngine };

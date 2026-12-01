import type {
  DramaProposalTier,
  DramaProductionHandoffStatus,
  DramaProject,
} from '@yan-zhi/shared';
import {
  createOrUpdateBackgroundJob,
  finishBackgroundJob,
  getBackgroundJob,
  listBackgroundJobs,
  updateBackgroundJobProgress,
  type BackgroundJob,
  type BackgroundJobControlOperation,
  type BackgroundJobControlResult,
} from './background-jobs.js';
import { getDramaProject, upsertDramaProject } from './drama-store.js';
import {
  abortTask,
  createTask,
  findRunningTaskId,
  getLatestTaskRowForConversation,
  getTaskRow,
  pauseTask,
  resumeTask,
} from '../llm-task-manager.js';
import { getConversationUsage } from './usage-ledger.js';

export interface CreateDramaProductionJobInput {
  userId: string;
  projectId: string;
  episodeId: string;
  handoffId: string;
  conversationId: string;
  title: string;
  budgetCny: number;
  modelLabel?: string;
  retryShotId?: string;
  targetShotId?: string;
  channel?: 'agent' | 'web';
  tier?: DramaProposalTier;
}

export interface DramaProductionProgress {
  completedShots: number;
  totalShots: number;
  outputCount: number;
  percent: number;
  costCny: number;
  finalFile?: string;
  artifactPaths: string[];
}

function projectIdOf(job: BackgroundJob): string {
  return String(job.spec.dramaProjectId || '').trim();
}

function episodeIdOf(job: BackgroundJob): string {
  return String(job.spec.episodeId || '').trim();
}

function handoffIdOf(job: BackgroundJob): string {
  return String(job.spec.handoffId || '').trim();
}

function projectForJob(userId: string, job: BackgroundJob): DramaProject | null {
  const projectId = projectIdOf(job);
  return projectId ? getDramaProject(userId, projectId) : null;
}

function shotIsProduced(shot: DramaProject['episodes'][number]['shots'][number]): boolean {
  return shot.status === 'approved'
    || !!shot.outputs?.length;
}

export function dramaProductionProgress(project: DramaProject, episodeId: string): DramaProductionProgress {
  const episode = project.episodes.find((item) => item.id === episodeId)
    || project.episodes.find((item) => item.id === project.selectedEpisodeId)
    || project.episodes[0];
  if (!episode) {
    return {
      completedShots: 0,
      totalShots: 0,
      outputCount: 0,
      percent: 0,
      costCny: Math.max(0, Number(project.productionHandoff?.costCny) || 0),
      artifactPaths: [],
    };
  }
  const totalShots = episode.shots.length;
  const completedShots = episode.shots.filter(shotIsProduced).length;
  const shotOutputs = episode.shots.flatMap((shot) => shot.outputs || []);
  const episodeOutputs = episode.outputs || [];
  const finalOutput = [...episodeOutputs, ...shotOutputs].find((output) => output.kind === 'final');
  const artifactPaths = [...shotOutputs, ...episodeOutputs].map((output) => output.file).filter(Boolean);
  const costCny = Math.max(0, Number(project.productionHandoff?.costCny) || 0);
  return {
    completedShots,
    totalShots,
    outputCount: artifactPaths.length,
    percent: totalShots > 0 ? Math.round((completedShots / totalShots) * 1000) / 10 : 0,
    costCny,
    ...(finalOutput?.file ? { finalFile: finalOutput.file } : {}),
    artifactPaths: [...new Set(artifactPaths)],
  };
}

function syncHandoff(
  userId: string,
  job: BackgroundJob,
  patch: {
    status?: DramaProductionHandoffStatus;
    error?: string | null;
    costCny?: number;
    completedShots?: number;
    totalShots?: number;
  } = {},
): DramaProject | null {
  const project = projectForJob(userId, job);
  if (!project) return null;
  const handoffId = handoffIdOf(job);
  if (
    project.productionHandoff
    && handoffId
    && project.productionHandoff.id !== handoffId
    && project.productionHandoff.updatedAt > job.createdAt
  ) {
    return project;
  }
  const progress = dramaProductionProgress(project, episodeIdOf(job));
  const now = Date.now();
  const replacingHandoff = !!project.productionHandoff && project.productionHandoff.id !== handoffId;
  const channel: 'agent' | 'web' = job.spec.channel === 'web'
    ? 'web'
    : job.spec.channel === 'agent'
      ? 'agent'
      : project.productionHandoff?.channel || 'agent';
  const tier: DramaProposalTier = job.spec.tier === 'fast' || job.spec.tier === 'quality'
    ? job.spec.tier
    : job.spec.tier === 'balanced'
      ? 'balanced'
      : project.productionHandoff?.tier || 'balanced';
  project.productionHandoff = {
    id: handoffId || project.productionHandoff?.id || `handoff-${now}`,
    episodeId: episodeIdOf(job) || project.productionHandoff?.episodeId || project.selectedEpisodeId,
    channel,
    tier,
    estimatedCost: Math.max(0, Number(job.spec.budgetCny) || project.productionHandoff?.estimatedCost || 0),
    status: patch.status || project.productionHandoff?.status || 'dispatched',
    conversationId: replacingHandoff ? job.conversationId : project.productionHandoff?.conversationId || job.conversationId,
    jobId: job.id,
    ...(job.taskId ? { taskId: job.taskId } : {}),
    ...(job.spec.modelLabel ? { modelLabel: String(job.spec.modelLabel) } : {}),
    ...(patch.error !== undefined
      ? (patch.error ? { error: patch.error } : {})
      : project.productionHandoff?.error
        ? { error: project.productionHandoff.error }
        : {}),
    costCny: Math.max(0, Number(patch.costCny ?? progress.costCny ?? 0)),
    completedShots: Math.max(0, Number(patch.completedShots ?? progress.completedShots) || 0),
    totalShots: Math.max(0, Number(patch.totalShots ?? progress.totalShots) || 0),
    lastSyncedAt: now,
    createdAt: replacingHandoff ? job.createdAt : project.productionHandoff?.createdAt || job.createdAt,
    updatedAt: now,
  };
  project.updatedAt = now;
  return upsertDramaProject(userId, project);
}

export function createDramaProductionJob(input: CreateDramaProductionJobInput): BackgroundJob {
  const project = getDramaProject(input.userId, input.projectId);
  if (!project) throw new Error('剧集项目不存在');
  const episode = project.episodes.find((item) => item.id === input.episodeId);
  if (!episode) throw new Error('剧集不存在');
  const existingJobs = listDramaProductionJobs(input.userId, input.projectId);
  const sameHandoff = existingJobs.find((job) => handoffIdOf(job) === input.handoffId);
  if (sameHandoff) return sameHandoff;
  const active = existingJobs.find((job) => ['queued', 'starting', 'running', 'paused', 'finalizing', 'verifying'].includes(job.status));
  if (active) {
    throw new Error(`当前作品已有进行中的导演任务（${active.title}），请等待完成、暂停后继续，或先终止旧任务`);
  }
  const job = createOrUpdateBackgroundJob({
    kind: 'drama_production',
    userId: input.userId,
    conversationId: input.conversationId,
    title: input.title,
    status: 'queued',
    wakePolicy: 'silent',
    idempotencyKey: `drama-production:${input.handoffId}`,
    progress: { percent: 0 },
    spec: {
      dramaProjectId: input.projectId,
      episodeId: input.episodeId,
      handoffId: input.handoffId,
      budgetCny: Math.max(0, Number(input.budgetCny) || 0),
      shotIds: episode.shots.map((shot) => shot.id),
      ...(input.modelLabel ? { modelLabel: input.modelLabel } : {}),
      ...(input.retryShotId ? { retryShotId: input.retryShotId } : {}),
      ...(input.targetShotId ? { targetShotId: input.targetShotId } : {}),
      channel: input.channel || 'agent',
      tier: input.tier || 'balanced',
    },
    controlCapabilities: { pause: false, resume: false, cancel: true },
  });
  const handoffStatus: DramaProductionHandoffStatus = job.status === 'completed'
    ? 'completed'
    : job.status === 'cancelled'
      ? 'cancelled'
      : job.status === 'failed' || job.status === 'stalled'
        ? 'failed'
        : job.status === 'paused'
          ? 'paused'
          : 'dispatched';
  syncHandoff(input.userId, job, {
    status: handoffStatus,
    error: job.error || null,
  });
  return job;
}

export function listDramaProductionJobs(userId: string, projectId?: string): BackgroundJob[] {
  return listBackgroundJobs({
    userId,
    kind: 'drama_production',
    limit: 100,
  }).filter((job) => !projectId || projectIdOf(job) === projectId);
}

export function syncDramaProductionJobFromProject(
  jobId: string,
  project?: DramaProject,
): BackgroundJob | null {
  const job = getBackgroundJob(jobId);
  if (!job || job.kind !== 'drama_production') return null;
  const currentProject = project || projectForJob(job.userId, job);
  if (!currentProject) return job;
  const progress = dramaProductionProgress(currentProject, episodeIdOf(job));
  const costCny = Math.max(
    0,
    Number(currentProject.productionHandoff?.costCny)
      || Number(getConversationUsage(job.conversationId)?.costCny)
      || 0,
  );
  const updated = updateBackgroundJobProgress(job.id, {
    percent: progress.percent,
    artifactPaths: progress.artifactPaths,
    result: {
      projectId: projectIdOf(job),
      episodeId: episodeIdOf(job),
      handoffId: handoffIdOf(job),
      completedShots: progress.completedShots,
      totalShots: progress.totalShots,
      outputCount: progress.outputCount,
      costCny,
      ...(progress.finalFile ? { finalFile: progress.finalFile } : {}),
    },
  });
  syncHandoff(job.userId, updated, {
    costCny,
    completedShots: progress.completedShots,
    totalShots: progress.totalShots,
  });
  return updated;
}

function taskIdForJob(job: BackgroundJob): string {
  return String(job.taskId || job.spec.llmTaskId || '').trim()
    || findRunningTaskId(job.conversationId, job.userId)
    || '';
}

function parseTaskParams(row: any): Record<string, any> {
  try {
    const parsed = row?.params_json ? JSON.parse(String(row.params_json)) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function resumeDramaJobInNewTask(job: BackgroundJob): string | null {
  const row = getLatestTaskRowForConversation(job.conversationId, job.userId);
  const params = parseTaskParams(row);
  const platformId = String(params.platformId || '').trim();
  const modelId = String(params.modelId || '').trim();
  if (!platformId || !modelId) return null;
  const result = job.result && typeof job.result === 'object' ? job.result as Record<string, unknown> : {};
  const completed = Math.max(0, Number(result.completedShots) || 0);
  const total = Math.max(0, Number(result.totalShots) || 0);
  return createTask({
    conversationId: job.conversationId,
    userId: job.userId,
    platformId,
    modelId,
    agentId: params.agentId || null,
    origin: 'drama-production-resume',
    includeUiTools: true,
    workspaceDir: params.workspaceDir || undefined,
    pathGuard: params.pathGuard === 'strict' || params.pathGuard === 'off' || params.pathGuard === 'ask'
      ? params.pathGuard
      : undefined,
    modeFlags: params.modeFlags && typeof params.modeFlags === 'object' ? params.modeFlags : undefined,
    maxSteps: Number(params.maxSteps) > 0 ? Number(params.maxSteps) : undefined,
    ontologyIds: Array.isArray(params.ontologyIds) ? params.ontologyIds.map(String) : undefined,
    toolEnv: params.toolEnv && typeof params.toolEnv === 'object' ? params.toolEnv : undefined,
    userContent: [
      '【继续 AI 导演制片任务】',
      `作品项目 id：${projectIdOf(job)}`,
      `剧集 id：${episodeIdOf(job)}`,
      `派发记录 id：${handoffIdOf(job)}`,
      `当前进度：${completed}/${total} 镜。`,
      `jobId：${job.id}`,
      '',
      `先调用 drama_project { op: "get", projectId: "${projectIdOf(job)}" } 读取同一条作品与已有 outputs。`,
      '只继续尚未完成或失败的镜头，禁止重做已有产物的镜头；每完成一镜继续 record_output。',
      '沿用原任务的生产包、角色锚点、模型路由和预算，不重新询问已确认口径。',
    ].join('\n'),
  });
}

export async function controlDramaProductionJob(
  job: BackgroundJob,
  operation: BackgroundJobControlOperation,
): Promise<BackgroundJobControlResult> {
  if (job.kind !== 'drama_production') {
    return { ok: false, code: 'JOB_CONTROL_UNSUPPORTED', error: '不是 AI 导演制片任务' };
  }
  const taskId = taskIdForJob(job);
  if (operation === 'cancel') {
    if (taskId) abortTask(taskId);
    const finished = finishBackgroundJob(job.id, {
      status: 'cancelled',
      error: '用户取消了 AI 导演制片任务',
      result: job.result,
    });
    syncHandoff(job.userId, finished.job, {
      status: 'cancelled',
      error: '用户取消了 AI 导演制片任务',
    });
    return { ok: true, status: 'cancelled', job: finished.job };
  }
  if (!taskId) {
    if (operation === 'resume' && job.status === 'paused') {
      const resumedTaskId = resumeDramaJobInNewTask(job);
      if (!resumedTaskId) {
        return {
          ok: false,
          code: 'JOB_CONTROL_UNAVAILABLE',
          error: '缺少原任务模型配置，无法继续导演任务',
          job,
        };
      }
      const updated = updateBackgroundJobProgress(job.id, {
        status: 'running',
        controlCapabilities: { pause: true, resume: false, cancel: true },
        result: {
          ...(job.result && typeof job.result === 'object' ? job.result as Record<string, unknown> : {}),
          resumedTaskId,
        },
      });
      syncHandoff(job.userId, updated, { status: 'producing', error: null });
      return { ok: true, status: 'running', job: updated };
    }
    return {
      ok: false,
      code: 'JOB_CONTROL_UNAVAILABLE',
      error: '导演任务尚未开始或已经结束',
      job,
    };
  }
  if (operation === 'pause') {
    if (!pauseTask(taskId)) {
      return { ok: false, code: 'JOB_CONTROL_FAILED', error: '当前任务无法暂停', job };
    }
    const updated = updateBackgroundJobProgress(job.id, {
      status: 'paused',
      controlCapabilities: { pause: false, resume: true, cancel: true },
    });
    syncHandoff(job.userId, updated, { status: 'paused' });
    return { ok: true, status: 'paused', job: updated };
  }
  if (!resumeTask(taskId)) {
    return { ok: false, code: 'JOB_CONTROL_FAILED', error: '当前任务无法继续', job };
  }
  const updated = updateBackgroundJobProgress(job.id, {
    status: 'running',
    controlCapabilities: { pause: true, resume: false, cancel: true },
  });
  syncHandoff(job.userId, updated, { status: 'producing', error: null });
  return { ok: true, status: 'running', job: updated };
}

/**
 * 由轮询监控调用：把 LLM 任务状态、镜头产物和会话费用收口到同一条后台任务。
 */
export function refreshDramaProductionJob(job: BackgroundJob): BackgroundJob | null {
  const current = getBackgroundJob(job.id);
  if (!current || current.kind !== 'drama_production') return null;
  if (['completed', 'failed', 'cancelled', 'stalled'].includes(current.status)) return current;
  let taskId = taskIdForJob(current);
  if (!taskId) {
    const row = getTaskRowForConversation(current.conversationId, current.userId);
    taskId = row?.id ? String(row.id) : '';
  }
  const row = taskId ? getTaskRow(taskId) : undefined;
  if (row?.status === 'paused') {
    const paused = updateBackgroundJobProgress(current.id, {
      status: 'paused',
      controlCapabilities: { pause: false, resume: true, cancel: true },
    });
    syncHandoff(current.userId, paused, { status: 'paused' });
    return paused;
  }
  if (row?.status === 'running' || row?.status === 'waiting_tool') {
    const running = updateBackgroundJobProgress(current.id, {
      status: 'running',
      controlCapabilities: { pause: true, resume: false, cancel: true },
    });
    const synced = syncDramaProductionJobFromProject(running.id) || running;
    syncHandoff(current.userId, synced, { status: 'producing', error: null });
    return synced;
  }
  if (row?.status === 'completed') {
    const synced = syncDramaProductionJobFromProject(current.id) || current;
    const finished = finishBackgroundJob(synced.id, {
      status: 'completed',
      progress: { percent: 100 },
      artifactPaths: synced.artifactPaths,
      result: synced.result,
    });
    syncHandoff(current.userId, finished.job, { status: 'completed', error: null });
    return finished.job;
  }
  if (row?.status === 'failed' || row?.status === 'aborted') {
    const error = String(row.error || (row.status === 'aborted' ? '导演任务已中断' : '导演任务失败'));
    const finished = finishBackgroundJob(current.id, {
      status: row.status === 'aborted' ? 'cancelled' : 'failed',
      error,
      result: current.result,
    });
    syncHandoff(current.userId, finished.job, {
      status: row.status === 'aborted' ? 'cancelled' : 'failed',
      error,
    });
    return finished.job;
  }
  if (row?.status === 'resumable' || row?.status === 'interrupted') {
    const error = row.status === 'interrupted'
      ? '应用重启中断了导演任务，可继续并从已有产物接着做'
      : '任务已暂停，可继续执行';
    const paused = updateBackgroundJobProgress(current.id, {
      status: 'paused',
      error,
      controlCapabilities: { pause: false, resume: true, cancel: true },
    });
    syncHandoff(current.userId, paused, { status: 'paused', error });
    return paused;
  }
  if (Date.now() - current.createdAt > 90_000 && current.status === 'queued') {
    const finished = finishBackgroundJob(current.id, {
      status: 'failed',
      error: 'AI 导演任务在 90 秒内未启动',
    });
    syncHandoff(current.userId, finished.job, {
      status: 'failed',
      error: 'AI 导演任务在 90 秒内未启动',
    });
    return finished.job;
  }
  return current;
}

function getTaskRowForConversation(conversationId: string, userId: string): any | undefined {
  return getLatestTaskRowForConversation(conversationId, userId);
}

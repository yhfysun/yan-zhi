import {
  createOrUpdateBackgroundJob,
  finishBackgroundJob,
  getBackgroundJob,
  updateBackgroundJobProgress,
  type BackgroundJob,
} from '../services/background-jobs.js';
import { evaluateCareerJob, listCareerJobs } from './service.js';

export interface CareerBatchEvaluationResult {
  evaluated: number;
  failed: number;
  errors: Array<{ id: string; error: string }>;
}

export function startCareerEvaluationBatchJob(
  userId: string,
  ids: string[],
): BackgroundJob {
  const requested = [...new Set(ids.map(String).filter(Boolean))];
  const uniqueIds = (requested.length
    ? requested
    : listCareerJobs(userId, { page: 1, pageSize: 100 }).data.map((job) => job.id))
    .slice(0, 500);
  const job = createOrUpdateBackgroundJob({
    kind: 'career_evaluation',
    userId,
    conversationId: `career:${userId}`,
    wakePolicy: 'notify',
    title: `求职岗位批量评估（${uniqueIds.length || '全部'} 个）`,
    status: 'queued',
    idempotencyKey: `career-evaluation:${userId}:${Date.now()}`,
    progress: { percent: 0, bytesDone: 0, bytesTotal: Math.max(1, uniqueIds.length) },
    spec: { ids: uniqueIds },
  });

  setImmediate(() => {
    void runCareerEvaluationBatchJob(job.id, userId, uniqueIds);
  });
  return job;
}

export function resumeCareerEvaluationBatchJob(job: BackgroundJob): boolean {
  if (job.kind !== 'career_evaluation') return false;
  const ids = Array.isArray(job.spec.ids) ? job.spec.ids.map(String).filter(Boolean) : [];
  if (!ids.length) return false;
  setImmediate(() => {
    void runCareerEvaluationBatchJob(job.id, job.userId, ids);
  });
  return true;
}

async function runCareerEvaluationBatchJob(
  jobId: string,
  userId: string,
  requestedIds: string[],
): Promise<void> {
  const errors: Array<{ id: string; error: string }> = [];
  let evaluated = 0;
  try {
    const current = getBackgroundJob(jobId, userId);
    if (!current) return;
    const ids = requestedIds.length
      ? requestedIds
      : Array.isArray(current.spec.ids)
        ? current.spec.ids.map(String)
        : [];
    updateBackgroundJobProgress(jobId, {
      status: 'running',
      percent: 0,
      bytesDone: 0,
      bytesTotal: Math.max(1, ids.length),
    });
    for (let index = 0; index < ids.length; index += 1) {
      try {
        evaluateCareerJob(userId, ids[index]);
        evaluated += 1;
      } catch (error) {
        errors.push({
          id: ids[index],
          error: error instanceof Error ? error.message : String(error),
        });
      }
      updateBackgroundJobProgress(jobId, {
        percent: Math.round(((index + 1) / Math.max(1, ids.length)) * 100),
        bytesDone: index + 1,
        bytesTotal: Math.max(1, ids.length),
      });
    }
    const result: CareerBatchEvaluationResult = {
      evaluated,
      failed: errors.length,
      errors,
    };
    finishBackgroundJob(jobId, {
      status: errors.length && !evaluated ? 'failed' : 'completed',
      result,
      error: errors.length && !evaluated ? '所有岗位评估均失败' : null,
      progress: { percent: 100, bytesDone: ids.length, bytesTotal: Math.max(1, ids.length) },
    });
  } catch (error) {
    finishBackgroundJob(jobId, {
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      result: { evaluated, failed: errors.length, errors },
    });
  }
}

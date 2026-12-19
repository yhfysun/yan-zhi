import {
  sanitizeDesignExpressionJobs,
  type DesignExpressionJob,
} from '@yan-zhi/shared';

const STORAGE_PREFIX = 'yz.design-studio.expressions.v1.';
const MAX_JOBS = 30;

function storageKey(projectId: string): string {
  return STORAGE_PREFIX + projectId;
}

export function loadDesignExpressionJobs(projectId: string): DesignExpressionJob[] {
  if (typeof localStorage === 'undefined' || !projectId) return [];
  try {
    return sanitizeDesignExpressionJobs(JSON.parse(localStorage.getItem(storageKey(projectId)) || '[]'));
  } catch {
    return [];
  }
}

export function saveDesignExpressionJobs(projectId: string, jobs: DesignExpressionJob[]): DesignExpressionJob[] {
  const next = sanitizeDesignExpressionJobs(jobs).slice(0, MAX_JOBS);
  if (typeof localStorage !== 'undefined' && projectId) {
    try {
      localStorage.setItem(storageKey(projectId), JSON.stringify(next));
    } catch {
      // 存储不可用时本次会话仍保留内存历史，不阻断表达任务。
    }
  }
  return next;
}

export function upsertDesignExpressionJob(
  projectId: string,
  current: DesignExpressionJob[],
  job: DesignExpressionJob,
): DesignExpressionJob[] {
  const next = [job, ...current.filter((item) => item.id !== job.id)].slice(0, MAX_JOBS);
  return saveDesignExpressionJobs(projectId, next);
}

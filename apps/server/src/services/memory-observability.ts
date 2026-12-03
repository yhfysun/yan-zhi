import {
  getMemoryExtractQueueStats,
  retryMemoryExtractJob,
} from './memory-extract-jobs.js';
import {
  getMemoryRecallMetrics,
  getMemoryVectorHealth,
  getPromptCacheMetrics,
} from './memory-service.js';

export { retryMemoryExtractJob };

export function getMemoryObservability(userId: string, days = 7, now = Date.now()) {
  const windowDays = Math.max(1, Math.min(Number(days) || 7, 365));
  return {
    generatedAt: now,
    windowDays,
    queue: getMemoryExtractQueueStats(userId, now),
    vector: getMemoryVectorHealth(userId),
    recall: getMemoryRecallMetrics(userId, windowDays, now),
    promptCache: getPromptCacheMetrics(userId, windowDays, now),
  };
}

export type MemoryObservabilitySnapshot = ReturnType<typeof getMemoryObservability>;

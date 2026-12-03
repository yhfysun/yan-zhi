import { randomUUID } from 'node:crypto';
import { db } from '../db.js';

/** 会话结束后的静默窗口，避开同一会话紧接着的接力任务。 */
export const MEMORY_EXTRACT_IDLE_MS = 90_000;
/** 同一会话两次抽取的最小间隔，避免重复抽取与上游成本失控。 */
export const MEMORY_EXTRACT_MIN_INTERVAL_MS = 5 * 60_000;
/** 单次调度最多处理几个会话，避免后台任务挤占主链路。 */
export const MEMORY_EXTRACT_BATCH_LIMIT = 3;
/** 单次抽取最多送入模型的消息条数。 */
export const MEMORY_EXTRACT_MESSAGE_LIMIT = 30;
export const MEMORY_EXTRACT_MAX_ATTEMPTS = 5;

export interface MemoryExtractSnapshot {
  conversationId: string;
  agentId: string | null;
  messageIds: string[];
  lastMessageId: string;
  lastMessageAt: number;
}

export interface MemoryExtractJobInput {
  userId: string;
  conversationId: string;
  agentId?: string | null;
  platformId?: string | null;
  modelId?: string | null;
  preferredPlatformId?: string | null;
  preferredModelId?: string | null;
  snapshot: MemoryExtractSnapshot;
}

export interface MemoryExtractJobRow {
  id: string;
  user_id: string;
  conversation_id: string;
  agent_id: string | null;
  platform_id: string | null;
  model_id: string | null;
  preferred_platform_id: string | null;
  preferred_model_id: string | null;
  snapshot_json: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  revision: number;
  attempts: number;
  next_run_at: number;
  last_error: string | null;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

function initialNextRun(completedAt: number | null, now: number): number {
  const idleAt = now + MEMORY_EXTRACT_IDLE_MS;
  if (!completedAt) return idleAt;
  return Math.max(idleAt, completedAt + MEMORY_EXTRACT_MIN_INTERVAL_MS);
}

/**
 * 持久化抽取意图。任务结束时只写快照与下次执行时间，不直接调用 LLM。
 * 运行中的作业被更新时保留 running 状态并递增 revision；完成时发现 revision
 * 已变化会自动回 pending，因此活动任务期间的新快照不会丢。
 */
export function enqueueMemoryExtractJob(input: MemoryExtractJobInput, now = Date.now()): string {
  const existing = db.prepare(
    'SELECT * FROM memory_extract_job WHERE user_id = ? AND conversation_id = ?',
  ).get(input.userId, input.conversationId) as MemoryExtractJobRow | undefined;
  const snapshotJson = JSON.stringify(input.snapshot);
  const nextRunAt = initialNextRun(existing?.completed_at ?? null, now);

  if (existing) {
    db.prepare(
      `UPDATE memory_extract_job
       SET agent_id = ?, platform_id = ?, model_id = ?, preferred_platform_id = ?, preferred_model_id = ?,
           snapshot_json = ?, revision = revision + 1,
           status = CASE WHEN status = 'running' THEN 'running' ELSE 'pending' END,
           attempts = CASE WHEN status = 'running' THEN attempts ELSE 0 END,
           next_run_at = ?, last_error = NULL, updated_at = ?, completed_at = NULL
       WHERE id = ?`,
    ).run(
      input.agentId || null,
      input.platformId || null,
      input.modelId || null,
      input.preferredPlatformId || null,
      input.preferredModelId || null,
      snapshotJson,
      nextRunAt,
      now,
      existing.id,
    );
    return existing.id;
  }

  const id = `memjob_${randomUUID()}`;
  db.prepare(
    `INSERT INTO memory_extract_job
     (id, user_id, conversation_id, agent_id, platform_id, model_id,
      preferred_platform_id, preferred_model_id, snapshot_json, status, revision,
      attempts, next_run_at, last_error, created_at, updated_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1, 0, ?, NULL, ?, ?, NULL)`,
  ).run(
    id,
    input.userId,
    input.conversationId,
    input.agentId || null,
    input.platformId || null,
    input.modelId || null,
    input.preferredPlatformId || null,
    input.preferredModelId || null,
    snapshotJson,
    nextRunAt,
    now,
    now,
  );
  return id;
}

/** 进程启动时恢复上次遗留的 running；重启后作业仍可继续。 */
export function recoverInterruptedMemoryExtractJobs(now = Date.now()): number {
  const info = db.prepare(
    `UPDATE memory_extract_job
     SET status = 'pending', next_run_at = ?, updated_at = ?, last_error = ?
     WHERE status = 'running'`,
  ).run(now, now, '服务重启前抽取未完成，已恢复排队') as { changes?: number };
  return Number(info?.changes || 0);
}

export function listDueMemoryExtractJobs(now = Date.now(), limit = MEMORY_EXTRACT_BATCH_LIMIT): MemoryExtractJobRow[] {
  return db.prepare(
    `SELECT * FROM memory_extract_job
     WHERE status = 'pending' AND next_run_at <= ?
     ORDER BY next_run_at ASC, created_at ASC
     LIMIT ?`,
  ).all(now, Math.max(1, Math.min(limit, MEMORY_EXTRACT_BATCH_LIMIT))) as MemoryExtractJobRow[];
}

/** CAS 抢占：只有仍为 pending 的作业能被本轮 worker 执行。 */
export function claimMemoryExtractJob(id: string, now = Date.now()): MemoryExtractJobRow | null {
  const info = db.prepare(
    `UPDATE memory_extract_job
     SET status = 'running', attempts = attempts + 1, updated_at = ?
     WHERE id = ? AND status = 'pending'`,
  ).run(now, id) as { changes?: number };
  if (!info?.changes) return null;
  return db.prepare('SELECT * FROM memory_extract_job WHERE id = ?').get(id) as MemoryExtractJobRow | null;
}

export function completeMemoryExtractJob(
  job: Pick<MemoryExtractJobRow, 'id' | 'revision'>,
  now = Date.now(),
): void {
  const nextRunAt = now + MEMORY_EXTRACT_MIN_INTERVAL_MS;
  db.prepare(
    `UPDATE memory_extract_job
     SET status = CASE WHEN revision = ? THEN 'completed' ELSE 'pending' END,
         attempts = CASE WHEN revision = ? THEN 0 ELSE attempts END,
         next_run_at = CASE WHEN revision = ? THEN ? ELSE ? END,
         completed_at = CASE WHEN revision = ? THEN ? ELSE completed_at END,
         last_error = NULL, updated_at = ?
     WHERE id = ?`,
  ).run(
    job.revision,
    job.revision,
    job.revision,
    nextRunAt,
    now + MEMORY_EXTRACT_IDLE_MS,
    job.revision,
    now,
    now,
    job.id,
  );
}

export function failMemoryExtractJob(job: MemoryExtractJobRow, error: unknown, now = Date.now()): void {
  const message = error instanceof Error ? error.message : String(error || '未知错误');
  if (job.attempts >= MEMORY_EXTRACT_MAX_ATTEMPTS) {
    db.prepare(
      `UPDATE memory_extract_job
       SET status = 'failed', last_error = ?, updated_at = ?, next_run_at = ?
       WHERE id = ?`,
    ).run(message.slice(0, 500), now, now + MEMORY_EXTRACT_MIN_INTERVAL_MS, job.id);
    return;
  }
  const backoff = Math.min(30 * 60_000, 60_000 * 2 ** Math.max(0, job.attempts - 1));
  db.prepare(
    `UPDATE memory_extract_job
     SET status = 'pending', last_error = ?, updated_at = ?, next_run_at = ?
     WHERE id = ?`,
  ).run(message.slice(0, 500), now, now + backoff, job.id);
}

export function deferMemoryExtractJob(id: string, nextRunAt: number, now = Date.now()): void {
  db.prepare(
    `UPDATE memory_extract_job
     SET next_run_at = ?, updated_at = ?
     WHERE id = ? AND status = 'pending'`,
  ).run(nextRunAt, now, id);
}

export function listFailedMemoryExtractJobs(userId: string, limit = 10): MemoryExtractJobRow[] {
  return db.prepare(
    `SELECT * FROM memory_extract_job
     WHERE user_id = ? AND status = 'failed'
     ORDER BY updated_at DESC LIMIT ?`,
  ).all(userId, Math.max(1, Math.min(limit, 50))) as MemoryExtractJobRow[];
}

export function getMemoryExtractQueueStats(userId: string, now = Date.now()): {
  pending: number;
  running: number;
  completed: number;
  failed: number;
  due: number;
  oldestPendingAt: number | null;
  completed24h: number;
  failed24h: number;
  maxAttempts: number;
  failedJobs: Array<Pick<MemoryExtractJobRow, 'id' | 'conversation_id' | 'agent_id' | 'attempts' | 'last_error' | 'next_run_at' | 'updated_at'>>;
} {
  const counts = new Map<string, number>();
  const rows = db.prepare(
    'SELECT status, COUNT(*) AS c FROM memory_extract_job WHERE user_id = ? GROUP BY status',
  ).all(userId) as Array<{ status: string; c: number }>;
  for (const row of rows) counts.set(row.status, Number(row.c) || 0);
  const oldest = db.prepare(
    `SELECT MIN(created_at) AS at FROM memory_extract_job
     WHERE user_id = ? AND status = 'pending'`,
  ).get(userId) as { at?: number | null } | undefined;
  const completed24h = db.prepare(
    `SELECT COUNT(*) AS c FROM memory_extract_job
     WHERE user_id = ? AND completed_at IS NOT NULL AND completed_at >= ?`,
  ).get(userId, now - 86_400_000) as { c?: number } | undefined;
  const failed24h = db.prepare(
    `SELECT COUNT(*) AS c FROM memory_extract_job
     WHERE user_id = ? AND status = 'failed' AND updated_at >= ?`,
  ).get(userId, now - 86_400_000) as { c?: number } | undefined;
  return {
    pending: counts.get('pending') || 0,
    running: counts.get('running') || 0,
    completed: counts.get('completed') || 0,
    failed: counts.get('failed') || 0,
    due: (db.prepare(
      `SELECT COUNT(*) AS c FROM memory_extract_job
       WHERE user_id = ? AND status = 'pending' AND next_run_at <= ?`,
    ).get(userId, now) as { c?: number } | undefined)?.c || 0,
    oldestPendingAt: oldest?.at ? Number(oldest.at) : null,
    completed24h: Number(completed24h?.c || 0),
    failed24h: Number(failed24h?.c || 0),
    maxAttempts: MEMORY_EXTRACT_MAX_ATTEMPTS,
    failedJobs: listFailedMemoryExtractJobs(userId, 10).map((job) => ({
      id: job.id,
      conversation_id: job.conversation_id,
      agent_id: job.agent_id,
      attempts: job.attempts,
      last_error: job.last_error,
      next_run_at: job.next_run_at,
      updated_at: job.updated_at,
    })),
  };
}

export function retryMemoryExtractJob(userId: string, id: string, now = Date.now()): boolean {
  const info = db.prepare(
    `UPDATE memory_extract_job
     SET status = 'pending', attempts = 0, next_run_at = ?, last_error = NULL,
         completed_at = NULL, updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'failed'`,
  ).run(now, now, id, userId) as { changes?: number };
  return Boolean(info?.changes);
}

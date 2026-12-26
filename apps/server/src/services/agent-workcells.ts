import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import {
  acceptAgentJob,
  ensureAgentJobSchema,
  requestAgentJobChanges,
} from './agent-jobs.js';
import { listWorkcellReviews } from './code-review.js';
import { listWorkcellEvidence as listEvidenceRows, summarizeWorkcellEvidence } from './task-evidence.js';
import { mergeWorkcell } from './merge-queue.js';
import { createRuntimeTask, getRuntimeTask } from '../enterprise/runtime.js';
import { assertPreviewHost } from '../enterprise/runtime.js';
import {
  allocateWorkcellRuntimeEnv,
  cleanupWorkcell,
  createWorkcellCheckpoint,
  ensureWorkcellSchema,
  getWorkcell,
  getWorkcellCheckpoint,
  listWorkcellCheckpoints,
  listWorkcellServices,
  markWorkcellServiceState,
  readWorktreeDiff,
  readWorktreeLatestRunDiff,
  restoreWorkcellCheckpoint,
  runWorkcellVerification,
  startWorkcellService,
  stopWorkcellService,
  updateWorkcellStatus,
} from './workcell-manager.js';

export class AgentWorkcellError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'AgentWorkcellError';
    this.status = status;
  }
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed == null ? fallback : parsed as T;
  } catch {
    return fallback;
  }
}

function mapListRow(row: any) {
  const result = parseJson<Record<string, unknown>>(row.run_result_json, {});
  const worktree = result.worktree && typeof result.worktree === 'object'
    ? result.worktree as Record<string, unknown>
    : {};
  return {
    id: String(row.id),
    agentJobId: row.agent_job_id || row.task_id || null,
    title: String(row.title || '未命名任务'),
    repoRoot: String(row.repo_root || ''),
    worktreePath: String(row.worktree_path || ''),
    branch: row.branch || null,
    baseRevision: row.base_revision || null,
    headRevision: row.head_revision || null,
    executorAgentId: row.executor_agent_id || null,
    status: String(row.status || 'requested'),
    executionScope: row.execution_scope === 'remote' ? 'remote' : 'local',
    runtimeNodeId: row.runtime_node_id || null,
    lastError: row.last_error || null,
    runtimeEnv: parseJson<Record<string, unknown>>(row.runtime_env_json, {}),
    jobStatus: String(row.job_status || 'queued'),
    jobError: row.job_error || null,
    sourceKind: row.source_kind || null,
    sourceId: row.source_id || null,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    checkpointCount: Number(row.checkpoint_count) || 0,
    latestCheckpoint: row.latest_checkpoint_at ? {
      id: String(row.latest_checkpoint_id),
      commitSha: String(row.latest_checkpoint_sha),
      reason: String(row.latest_checkpoint_reason || 'run_start'),
      createdAt: Number(row.latest_checkpoint_at) || 0,
    } : null,
    latestRun: row.run_id ? {
      id: String(row.run_id),
      attempt: Number(row.run_attempt) || 1,
      status: String(row.run_status || 'queued'),
      executorKind: row.run_executor_kind === 'cli' ? 'cli' : 'native',
      provider: row.run_provider || null,
      model: row.run_model || null,
      conversationId: row.run_conversation_id || null,
      errorSummary: row.run_error || null,
      startedAt: row.run_started_at == null ? null : Number(row.run_started_at),
      endedAt: row.run_ended_at == null ? null : Number(row.run_ended_at),
      changedFiles: Array.isArray(worktree.changedFiles) ? worktree.changedFiles : [],
    } : null,
  };
}

function scopeSql(userId: string, workspaceId?: string | null): { sql: string; params: unknown[] } {
  const ws = String(workspaceId || '').trim();
  return ws
    ? { sql: '(j.user_id = ? OR j.workspace_id = ?)', params: [userId, ws] }
    : { sql: 'j.user_id = ?', params: [userId] };
}

function ensureDirAccess(userId: string, workcellId: string, workspaceId?: string | null) {
  const scope = scopeSql(userId, workspaceId);
  const row = db.prepare(
    `SELECT c.*, j.user_id AS job_user_id, j.workspace_id AS job_workspace_id
       FROM code_workcell c
       LEFT JOIN agent_job j ON j.id = COALESCE(c.agent_job_id, c.task_id)
      WHERE c.id = ? AND (
        c.user_id = ? OR (${scope.sql})
      )`,
  ).get(workcellId, userId, ...scope.params) as any;
  if (!row) throw new AgentWorkcellError('任务工作区不存在或无权访问', 404);
  return getWorkcell(workcellId)!;
}

function mapReviewComment(row: any) {
  return {
    id: String(row.id),
    workcellId: String(row.workcell_id),
    runId: row.run_id || null,
    batchId: row.batch_id || null,
    filePath: String(row.file_path),
    side: row.side === 'old' ? 'old' : 'new',
    startLine: Number(row.start_line) || 1,
    endLine: Number(row.end_line) || Number(row.start_line) || 1,
    hunkHeader: row.hunk_header || null,
    anchorContext: row.anchor_context || null,
    body: String(row.body || ''),
    status: row.status === 'resolved' ? 'resolved' : 'open',
    createdBy: String(row.created_by || ''),
    createdAt: Number(row.created_at) || 0,
    resolvedBy: row.resolved_by || null,
    resolvedAt: row.resolved_at == null ? null : Number(row.resolved_at),
  };
}

function listWorkcellReviewComments(workcellId: string) {
  return (db.prepare(
    `SELECT * FROM workcell_review_comment
      WHERE workcell_id = ?
      ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, created_at ASC`,
  ).all(workcellId) as any[]).map(mapReviewComment);
}

function listWorkcellReviewBatches(workcellId: string) {
  return (db.prepare(
    `SELECT * FROM workcell_review_batch
      WHERE workcell_id = ?
      ORDER BY created_at DESC
      LIMIT 100`,
  ).all(workcellId) as any[]).map((row) => ({
    id: String(row.id),
    workcellId: String(row.workcell_id),
    agentJobId: row.agent_job_id || null,
    agentRunId: row.agent_run_id || null,
    commentIds: parseJson<string[]>(row.comment_ids_json, []),
    feedback: String(row.feedback || ''),
    createdBy: String(row.created_by || ''),
    createdAt: Number(row.created_at) || 0,
  }));
}

function getWorkcellJobSummary(workcellId: string) {
  const row = db.prepare(
    `SELECT j.* FROM agent_job j
       JOIN code_workcell c ON j.id = COALESCE(c.agent_job_id, c.task_id)
      WHERE c.id = ?
      LIMIT 1`,
  ).get(workcellId) as any;
  if (!row) return null;
  return {
    id: String(row.id),
    title: String(row.title || ''),
    instruction: String(row.instruction || ''),
    acceptance: parseJson<string[]>(row.acceptance_json, []),
    status: String(row.status || 'queued'),
    errorSummary: row.error_summary || null,
    workcellId: row.workcell_id || null,
    acceptedBy: row.accepted_by || null,
    acceptedAt: row.accepted_at == null ? null : Number(row.accepted_at),
    updatedAt: Number(row.updated_at) || 0,
  };
}

function listWorkcellEvidence(workcellId: string) {
  return (db.prepare(
    `SELECT * FROM task_evidence
      WHERE workcell_id = ?
      ORDER BY created_at DESC
      LIMIT 100`,
  ).all(workcellId) as any[]).map((row) => ({
    id: String(row.id),
    kind: String(row.kind || ''),
    label: String(row.label || ''),
    status: String(row.status || 'unknown'),
    ref: row.ref || null,
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    createdAt: Number(row.created_at) || 0,
  }));
}

export function listAgentWorkcells(
  userId: string,
  opts: { dir?: string | null; workspaceId?: string | null } = {},
) {
  ensureAgentJobSchema();
  ensureWorkcellSchema();
  const rawDir = String(opts.dir || '').trim();
  let repoRoot = rawDir ? resolve(rawDir) : '';
  if (rawDir) {
    const direct = db.prepare(
      `SELECT repo_root FROM code_workcell
        WHERE worktree_path = ? AND execution_scope = 'local'
        ORDER BY updated_at DESC LIMIT 1`,
    ).get(resolve(rawDir)) as { repo_root?: string } | undefined;
    if (direct?.repo_root) repoRoot = direct.repo_root;
  }
  const scope = scopeSql(userId, opts.workspaceId);
  const where = [`j.id IS NOT NULL`, scope.sql];
  const params: unknown[] = [...scope.params];
  if (repoRoot) {
    where.push('c.repo_root = ?');
    params.push(repoRoot);
  }
  const rows = db.prepare(
    `SELECT c.*,
            j.title, j.status AS job_status, j.error_summary AS job_error,
            j.source_kind, j.source_id,
            r.id AS run_id, r.attempt AS run_attempt, r.status AS run_status,
            r.executor_kind AS run_executor_kind, r.provider AS run_provider,
            r.model AS run_model, r.conversation_id AS run_conversation_id,
            r.error_summary AS run_error, r.started_at AS run_started_at,
            r.ended_at AS run_ended_at, r.result_json AS run_result_json,
            cp.id AS latest_checkpoint_id, cp.commit_sha AS latest_checkpoint_sha,
            cp.reason AS latest_checkpoint_reason, cp.created_at AS latest_checkpoint_at,
            (SELECT COUNT(*) FROM workcell_checkpoint c2 WHERE c2.workcell_id = c.id) AS checkpoint_count
       FROM code_workcell c
       JOIN agent_job j ON j.id = COALESCE(c.agent_job_id, c.task_id)
       LEFT JOIN agent_run r ON r.id = (
         SELECT r2.id FROM agent_run r2
          WHERE r2.job_id = j.id
          ORDER BY r2.attempt DESC, r2.created_at DESC LIMIT 1
       )
       LEFT JOIN workcell_checkpoint cp ON cp.id = (
         SELECT cp2.id FROM workcell_checkpoint cp2
          WHERE cp2.workcell_id = c.id
          ORDER BY cp2.created_at DESC LIMIT 1
       )
      WHERE ${where.join(' AND ')}
      ORDER BY c.updated_at DESC
      LIMIT 200`,
  ).all(...params) as any[];
  return { repoRoot, workcells: rows.map(mapListRow) };
}

export function getAgentWorkcellDetail(
  userId: string,
  workcellId: string,
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  const cell = ensureDirAccess(userId, workcellId, workspaceId);
  const listed = listAgentWorkcells(userId, { dir: cell.repo_root, workspaceId }).workcells
    .find((item) => item.id === workcellId);
  return {
    workcell: listed || {
      id: cell.id,
      agentJobId: cell.agent_job_id || cell.task_id,
      repoRoot: cell.repo_root,
      worktreePath: cell.worktree_path,
      branch: cell.branch,
      status: cell.status,
    },
    job: getWorkcellJobSummary(workcellId),
    checkpoints: listWorkcellCheckpoints(workcellId, 100),
    comments: listWorkcellReviewComments(workcellId),
    batches: listWorkcellReviewBatches(workcellId),
    evidence: listWorkcellEvidence(workcellId),
    services: listWorkcellServices(workcellId),
    reviews: listWorkcellReviews(workcellId).map((review) => ({
      id: review.id,
      status: review.status,
      revision: review.revision,
      reviewerAgentId: review.reviewer_agent_id,
      findings: parseJson<Record<string, unknown>>(review.findings_json, {}),
      createdAt: review.created_at,
    })),
  };
}

export function createAgentWorkcellCheckpoint(
  userId: string,
  workcellId: string,
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  const cell = ensureDirAccess(userId, workcellId, workspaceId);
  return createWorkcellCheckpoint(cell.id, {
    reason: 'manual',
    userId,
  });
}

export async function restoreAgentWorkcellCheckpoint(
  userId: string,
  workcellId: string,
  checkpointId: string,
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  const cell = ensureDirAccess(userId, workcellId, workspaceId);
  const checkpoint = getWorkcellCheckpoint(checkpointId);
  if (!checkpoint || checkpoint.workcell_id !== workcellId) {
    throw new AgentWorkcellError('检查点不存在或不属于当前工作区', 404);
  }
  if (cell.execution_scope === 'remote') {
    if (!cell.runtime_node_id) throw new AgentWorkcellError('任务工作区缺少执行节点', 409);
    if (!cell.worktree_path) throw new AgentWorkcellError('远程工作区尚未就绪', 409);
    const task = createRuntimeTask(userId, {
      nodeId: cell.runtime_node_id,
      kind: 'workcell_restore',
      authorizedWorkspaceId: workspaceId || null,
      payload: {
        workdir: cell.worktree_path,
        commitSha: checkpoint.commit_sha,
      },
    });
    for (let i = 0; i < 40; i += 1) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
      const latest = getRuntimeTask(task.id, userId);
      if (latest?.state === 'completed') {
        const result = parseJson<Record<string, unknown>>(latest.result_json, {});
        const safety = result.safetyCheckpoint as Record<string, any> | undefined;
        if (safety?.commitSha) {
          db.prepare(
            `INSERT INTO workcell_checkpoint
              (id, user_id, workcell_id, run_id, reason, commit_sha, head_revision, created_at)
             VALUES (?,?,?,NULL,'before_restore:remote',?,?,?)`,
          ).run(
            `cp_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
            userId,
            workcellId,
            String(safety.commitSha),
            String(safety.headRevision || '').trim() || null,
            Date.now(),
          );
        }
        return {
          queued: false,
          remote: true,
          checkpoint,
          safetyCheckpoint: result.safetyCheckpoint || null,
        };
      }
      if (latest?.state === 'failed' || latest?.state === 'cancelled') {
        throw new AgentWorkcellError(
          `远程恢复失败：${latest.error || latest.failure_reason || latest.state}`,
          409,
        );
      }
    }
    return { queued: true, remote: true, runtimeTaskId: task.id, checkpoint };
  }
  return restoreWorkcellCheckpoint(workcellId, checkpointId);
}

export async function getAgentWorkcellDiff(
  userId: string,
  workcellId: string,
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  ensureDirAccess(userId, workcellId, workspaceId);
  const [cumulative, latest] = await Promise.all([
    readWorktreeDiff(workcellId),
    readWorktreeLatestRunDiff(workcellId),
  ]);
  const evidence = listEvidenceRows(workcellId);
  const reviews = listWorkcellReviews(workcellId);
  return {
    ...cumulative,
    latestRunDiff: latest.diff,
    latestRunChangedFiles: latest.changedFiles,
    latestRunDiffTruncated: latest.diffTruncated,
    latestRunCheckpointId: latest.checkpointId,
    metrics: summarizeWorkcellEvidence(
      cumulative.diff,
      cumulative.changedFiles,
      evidence,
      reviews,
    ),
    latestRunMetrics: summarizeWorkcellEvidence(
      latest.diff,
      latest.changedFiles,
      evidence,
      reviews,
    ),
  };
}

export function createAgentWorkcellReviewComment(
  userId: string,
  workcellId: string,
  input: Record<string, unknown>,
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  ensureDirAccess(userId, workcellId, workspaceId);
  const filePath = String(input.filePath || input.file_path || '').trim().replace(/\\/g, '/');
  if (!filePath || filePath.startsWith('/') || /^[A-Za-z]:/.test(filePath)
      || filePath.split('/').some((part) => !part || part === '..' || part === '.git')) {
    throw new AgentWorkcellError('批注文件路径无效', 400);
  }
  const startLine = Math.max(1, Math.floor(Number(input.startLine || input.start_line) || 0));
  const endLine = Math.max(startLine, Math.floor(Number(input.endLine || input.end_line) || startLine));
  if (!startLine || endLine - startLine > 200) {
    throw new AgentWorkcellError('批注行号无效或范围过大', 400);
  }
  const body = String(input.body || input.comment || '').trim();
  if (!body) throw new AgentWorkcellError('批注内容不能为空', 400);
  if (body.length > 4000) throw new AgentWorkcellError('单条批注不能超过 4000 字', 400);
  const side = String(input.side || 'new') === 'old' ? 'old' : 'new';
  const latestRun = db.prepare(
    `SELECT r.id FROM agent_run r
       JOIN code_workcell c ON c.id = ?
      WHERE r.job_id = COALESCE(c.agent_job_id, c.task_id)
      ORDER BY r.attempt DESC, r.created_at DESC LIMIT 1`,
  ).get(workcellId) as { id?: string } | undefined;
  const id = `rc_${randomUUID().replace(/-/g, '').slice(0, 18)}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO workcell_review_comment
      (id, user_id, workcell_id, run_id, file_path, side, start_line, end_line,
       hunk_header, anchor_context, body, status, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,'open',?,?)`,
  ).run(
    id, userId, workcellId, String(input.runId || input.run_id || latestRun?.id || '') || null,
    filePath, side, startLine, endLine,
    String(input.hunkHeader || input.hunk_header || '').slice(0, 500) || null,
    String(input.anchorContext || input.anchor_context || '').slice(0, 12_000) || null,
    body, userId, now,
  );
  return mapReviewComment(db.prepare('SELECT * FROM workcell_review_comment WHERE id = ?').get(id));
}

export function resolveAgentWorkcellReviewComment(
  userId: string,
  workcellId: string,
  commentId: string,
  resolved: boolean,
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  ensureDirAccess(userId, workcellId, workspaceId);
  const row = db.prepare(
    'SELECT * FROM workcell_review_comment WHERE id = ? AND workcell_id = ?',
  ).get(commentId, workcellId) as any;
  if (!row) throw new AgentWorkcellError('审查批注不存在', 404);
  const now = Date.now();
  db.prepare(
    `UPDATE workcell_review_comment
        SET status = ?, resolved_by = ?, resolved_at = ?
      WHERE id = ?`,
  ).run(resolved ? 'resolved' : 'open', resolved ? userId : null, resolved ? now : null, commentId);
  return mapReviewComment(db.prepare('SELECT * FROM workcell_review_comment WHERE id = ?').get(commentId));
}

function formatReviewBatchFeedback(
  comments: ReturnType<typeof listWorkcellReviewComments>,
  extraInstruction = '',
): string {
  const lines = [
    '请根据以下逐行审查批注继续修订当前任务工作区。',
    '这些批注来自同一轮审查，请一次性整体处理；保留前几轮已经确认的改动，不要另起无关实现。',
    '',
    '【逐行审查批注】',
  ];
  comments.forEach((comment, index) => {
    const range = comment.startLine === comment.endLine
      ? `L${comment.startLine}`
      : `L${comment.startLine}-L${comment.endLine}`;
    lines.push(
      `${index + 1}. \`${comment.filePath}\` ${comment.side === 'old' ? '旧版本' : '新版本'} ${range}`,
      `   批注：${comment.body}`,
    );
    if (comment.anchorContext) {
      lines.push(`   锚点上下文：${comment.anchorContext.slice(0, 800)}`);
    }
  });
  if (extraInstruction.trim()) {
    lines.push('', '【补充要求】', extraInstruction.trim());
  }
  lines.push(
    '',
    '完成修改后，请逐条说明每项批注的处理结果；不要自行把批注标为已解决，是否解决由人确认。',
    '不要 push、发布或执行不可逆外部操作。',
  );
  return lines.join('\n');
}

export function sendAgentWorkcellReviewBatch(
  userId: string,
  workcellId: string,
  input: { commentIds?: unknown; extraInstruction?: unknown } = {},
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  const cell = ensureDirAccess(userId, workcellId, workspaceId);
  const job = getWorkcellJobSummary(workcellId);
  if (!job) throw new AgentWorkcellError('任务工作区没有关联的 AI 工作单', 409);
  if (!['awaiting_review', 'failed'].includes(job.status)) {
    throw new AgentWorkcellError(`只有待审查或失败的任务可以发送批注（当前：${job.status}）`, 409);
  }
  const allOpen = listWorkcellReviewComments(workcellId).filter((item) => item.status === 'open');
  const requested = Array.isArray(input.commentIds)
    ? new Set(input.commentIds.map((id) => String(id || '').trim()).filter(Boolean))
    : null;
  const selected = requested ? allOpen.filter((item) => requested.has(item.id)) : allOpen;
  if (!selected.length) throw new AgentWorkcellError('没有可发送的未解决批注', 400);
  const feedback = formatReviewBatchFeedback(selected, String(input.extraInstruction || '').trim());
  let result: ReturnType<typeof requestAgentJobChanges>;
  try {
    result = requestAgentJobChanges(
      userId,
      job.id,
      feedback,
      workspaceId,
      undefined,
      { freshWorktree: false },
    );
  } catch (error: any) {
    throw new AgentWorkcellError(String(error?.message || error), Number(error?.status) || 400);
  }
  const batchId = `rb_${randomUUID().replace(/-/g, '').slice(0, 18)}`;
  const now = Date.now();
  const commentIds = selected.map((item) => item.id);
  db.prepare(
    `INSERT INTO workcell_review_batch
      (id, user_id, workcell_id, agent_job_id, agent_run_id, comment_ids_json,
       feedback, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(
    batchId, userId, workcellId, job.id, result.run.id,
    JSON.stringify(commentIds), feedback, userId, now,
  );
  const placeholders = commentIds.map(() => '?').join(',');
  db.prepare(
    `UPDATE workcell_review_comment SET batch_id = ? WHERE id IN (${placeholders})`,
  ).run(batchId, ...commentIds);
  return {
    batch: listWorkcellReviewBatches(workcellId)[0],
    job: result.job,
    run: result.run,
    comments: listWorkcellReviewComments(workcellId),
  };
}

export async function acceptAndMergeAgentWorkcell(
  userId: string,
  workcellId: string,
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  const cell = ensureDirAccess(userId, workcellId, workspaceId);
  const merge = await mergeWorkcell(cell.id, { userConfirmed: true });
  if (!merge.merged) {
    return { merged: false, merge, job: getWorkcellJobSummary(workcellId) };
  }
  let job = getWorkcellJobSummary(workcellId);
  if (job?.status === 'awaiting_review') {
    try { acceptAgentJob(userId, job.id, workspaceId); } catch { /* 工作区已合入，采纳状态单独保留错误 */ }
    job = getWorkcellJobSummary(workcellId);
  }
  return { merged: true, merge, job };
}

export function previewAgentWorkcellCleanup(
  userId: string,
  opts: { olderThanDays?: number; workspaceId?: string | null } = {},
) {
  ensureAgentJobSchema();
  const days = Math.max(1, Math.min(Number(opts.olderThanDays) || 14, 365));
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const candidates = listAgentWorkcells(userId, { workspaceId: opts.workspaceId }).workcells
    .filter((cell) => ['merged', 'rejected'].includes(cell.status) && cell.updatedAt <= cutoff)
    .map((cell) => {
      const keepBranch = cell.checkpointCount > 0;
      return {
        id: cell.id,
        title: cell.title,
        status: cell.status,
        branch: cell.branch,
        executionScope: cell.executionScope,
        updatedAt: cell.updatedAt,
        checkpointCount: cell.checkpointCount,
        keepBranch,
        reason: keepBranch
          ? '删除工作区目录，但保留任务分支与检查点'
          : cell.status === 'merged'
            ? '工作区已合入且无检查点，可删除目录与已合并分支'
            : '任务已放弃且无检查点，可归档清理',
      };
    });
  return { cutoff, olderThanDays: days, candidates };
}

export async function runAgentWorkcellCleanup(
  userId: string,
  opts: { olderThanDays?: number; workspaceId?: string | null } = {},
) {
  const preview = previewAgentWorkcellCleanup(userId, opts);
  const results: Array<{ id: string; removed: boolean; keepBranch: boolean; reason?: string }> = [];
  for (const candidate of preview.candidates) {
    if (candidate.executionScope === 'remote') {
      const cell = ensureDirAccess(userId, candidate.id, opts.workspaceId);
      try {
        const sent = await dispatchAndWaitRemoteWorkcellTask(userId, cell, 'workcell_cleanup', {
          repoRoot: cell.repo_root,
          branch: cell.branch,
          keepBranch: candidate.keepBranch,
        }, opts.workspaceId);
        if (!sent.queued) updateWorkcellStatus(candidate.id, 'cleaned');
        results.push({
          id: candidate.id,
          removed: !sent.queued,
          keepBranch: candidate.keepBranch,
          reason: sent.queued ? '清理任务已下发，等待节点执行' : undefined,
        });
      } catch (error: any) {
        results.push({
          id: candidate.id,
          removed: false,
          keepBranch: candidate.keepBranch,
          reason: String(error?.message || error),
        });
      }
      continue;
    }
    const result = await cleanupWorkcell(candidate.id, {
      force: false,
      keepBranch: candidate.keepBranch,
    });
    results.push({
      id: candidate.id,
      removed: result.removed,
      keepBranch: candidate.keepBranch,
      reason: result.reason,
    });
  }
  return { ...preview, results, removed: results.filter((item) => item.removed).length };
}

async function dispatchAndWaitRemoteWorkcellTask(
  userId: string,
  cell: ReturnType<typeof ensureDirAccess>,
  kind: string,
  payload: Record<string, unknown>,
  workspaceId?: string | null,
  attempts = 80,
) {
  if (!cell.runtime_node_id) throw new AgentWorkcellError('任务工作区缺少执行节点', 409);
  if (!cell.worktree_path) throw new AgentWorkcellError('远程工作区尚未就绪', 409);
  const task = createRuntimeTask(userId, {
    nodeId: cell.runtime_node_id,
    kind,
    authorizedWorkspaceId: workspaceId || null,
    payload: { ...payload, workdir: cell.worktree_path },
  });
  for (let i = 0; i < attempts; i += 1) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
    const latest = getRuntimeTask(task.id, userId);
    if (latest?.state === 'completed') {
      return {
        queued: false,
        runtimeTaskId: task.id,
        result: parseJson<Record<string, any>>(latest.result_json, {}),
      };
    }
    if (latest?.state === 'failed' || latest?.state === 'cancelled') {
      throw new AgentWorkcellError(
        `节点任务失败：${latest.error || latest.failure_reason || latest.state}`,
        409,
      );
    }
  }
  return { queued: true, runtimeTaskId: task.id, result: {} };
}

export function getAgentWorkcellServices(
  userId: string,
  workcellId: string,
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  ensureDirAccess(userId, workcellId, workspaceId);
  return listWorkcellServices(workcellId);
}

export async function controlAgentWorkcellService(
  userId: string,
  workcellId: string,
  name: string,
  action: 'start' | 'stop',
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  const cell = ensureDirAccess(userId, workcellId, workspaceId);
  const runtime = allocateWorkcellRuntimeEnv(workcellId);
  const port = runtime.ports[name];
  if (action === 'start' && !port) throw new AgentWorkcellError(`服务 ${name} 未分配端口`, 400);
  if (cell.execution_scope === 'remote') {
    const sent = await dispatchAndWaitRemoteWorkcellTask(userId, cell, 'workcell_service', {
      action,
      name,
      port: port || null,
      env: runtime.env,
    }, workspaceId);
    if (!sent.queued) {
      markWorkcellServiceState(
        workcellId,
        name,
        action === 'start' ? 'running' : 'stopped',
        sent.result?.pid ?? null,
      );
    }
    return { ...sent, name, port: port || null };
  }
  const result = action === 'start'
    ? await startWorkcellService(workcellId, name)
    : await stopWorkcellService(workcellId, name);
  return { queued: false, name, port: port || null, ...result };
}

export async function verifyAgentWorkcell(
  userId: string,
  workcellId: string,
  workspaceId?: string | null,
) {
  ensureAgentJobSchema();
  const cell = ensureDirAccess(userId, workcellId, workspaceId);
  if (cell.execution_scope === 'remote') {
    const runtime = allocateWorkcellRuntimeEnv(workcellId);
    const sent = await dispatchAndWaitRemoteWorkcellTask(userId, cell, 'workcell_verify', {
      env: runtime.env,
    }, workspaceId, 240);
    if (sent.queued) return sent;
    const result = sent.result || {};
    const results = Array.isArray(result.results) ? result.results : [];
    for (const item of results) {
      const argv = Array.isArray(item.command) ? item.command.map(String) : [];
      const label = argv.join(' ').slice(0, 200) || 'remote verify';
      const kind = /test|spec|vitest|jest|pytest/i.test(label)
        ? 'test'
        : /build|compile|tsc|typecheck|lint/i.test(label)
          ? 'build'
          : 'verify';
      db.prepare(
        `INSERT INTO task_evidence
          (id, task_id, workcell_id, kind, label, status, ref, payload_json, digest, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?)`,
      ).run(
        `ev_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
        cell.agent_job_id || cell.task_id || cell.id,
        cell.id,
        kind,
        label,
        item.passed ? 'passed' : 'failed',
        JSON.stringify({
          command: argv,
          exitCode: Number(item.exitCode) || 0,
          outputTail: String(item.output || '').slice(-12_000),
          remote: true,
        }),
        Date.now(),
      );
    }
    return { queued: false, runtimeTaskId: sent.runtimeTaskId, ...result };
  }
  return runWorkcellVerification(workcellId, userId);
}

export function resolveAgentWorkcellPreviewTarget(
  userId: string,
  workcellId: string,
  port: number,
  workspaceId?: string | null,
): { baseUrl: string } {
  ensureAgentJobSchema();
  const cell = ensureDirAccess(userId, workcellId, workspaceId);
  const allowedPorts = Object.values(allocateWorkcellRuntimeEnv(workcellId).ports);
  if (!allowedPorts.includes(port)) {
    throw new AgentWorkcellError('端口未登记到该任务工作区', 404);
  }
  let host = '127.0.0.1';
  if (cell.execution_scope === 'remote') {
    const row = db.prepare('SELECT preview_host FROM runtime_node WHERE id = ?')
      .get(cell.runtime_node_id) as { preview_host?: string | null } | undefined;
    host = assertPreviewHost(row?.preview_host || '127.0.0.1');
  }
  return { baseUrl: `http://${host}:${port}` };
}

/**
 * 交付证据中心（2026-12-05 · Selune-Agent工程机制接入方案 §5.2）
 *
 * ★ 这个模块回答一个问题：**这个任务凭什么算完成？**
 *   答案是"有结构化证据"，而不是"Agent 说自己完成了"。
 *   方案 §5.2 规则第 1 条：**没有证据的任务不得标记为完成。**
 *
 * ★ 与既有 `createExecutionReceipt` 的关系：
 *   回执（ExecutionReceipt）是**单次工具执行**的即时产物，随调用返回；
 *   证据（task_evidence）是**任务级**的持久化沉淀，跨工具、跨重启、可审计。
 *   两者是上下游：工具产出回执 → 证据服务把回执的关键部分落库并绑定 workcell/base revision。
 *
 * ★ 与知识库方案 §8.2「引用锚点」的关系：
 *   知识库的引用锚点是 `sourceVersion + chunkId + quoteHash`；
 *   这里的证据摘要用的是同一套思路 —— **可核对的内容哈希 + 版本锚点**，
 *   而不是只存一段自然语言描述。
 */

import { randomUUID, createHash } from 'node:crypto';
import { db } from '../db.js';
import { ensureWorkcellSchema, getWorkcell } from './workcell-manager.js';

export type EvidenceKind =
  | 'command' | 'test' | 'http' | 'browser' | 'file' | 'review' | 'approval';

export type EvidenceStatus = 'passed' | 'failed' | 'unknown';

export interface EvidenceInput {
  taskId: string;
  workcellId?: string | null;
  kind: EvidenceKind;
  label: string;
  status: EvidenceStatus;
  /** 命令、URL、文件路径或 commit */
  ref?: string | null;
  /** 结构化结果（会被 JSON 序列化后截断） */
  payload?: unknown;
  /** 原始输出摘要（完整输出落文件，不进库） */
  output?: string | null;
}

export interface EvidenceRow {
  id: string;
  task_id: string;
  workcell_id: string | null;
  kind: EvidenceKind;
  label: string;
  status: EvidenceStatus;
  ref: string | null;
  payload_json: string;
  digest: string | null;
  created_at: number;
}

/** payload 上限：防止大 stdout 把库撑爆（方案 §10「证据数据过大」风险） */
const MAX_PAYLOAD_CHARS = 16 * 1024;
const MAX_OUTPUT_CHARS = 2000;

function digestOf(text: string): string {
  return `sha256:${createHash('sha256').update(text).digest('hex').slice(0, 32)}`;
}

export function recordEvidence(input: EvidenceInput): EvidenceRow {
  ensureWorkcellSchema();
  const id = `ev_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = Date.now();

  const payloadText = input.payload === undefined
    ? '{}'
    : JSON.stringify(input.payload, null, 0).slice(0, MAX_PAYLOAD_CHARS);
  const output = (input.output || '').slice(0, MAX_OUTPUT_CHARS);
  const digest = input.output ? digestOf(input.output) : null;

  db.prepare(
    `INSERT INTO task_evidence
       (id, task_id, workcell_id, kind, label, status, ref, payload_json, digest, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, input.taskId, input.workcellId ?? null, input.kind,
    String(input.label || input.kind).slice(0, 200),
    input.status, input.ref ? String(input.ref).slice(0, 2000) : null,
    payloadText, digest, now,
  );

  return getEvidence(id)!;
}

export function getEvidence(id: string): EvidenceRow | null {
  ensureWorkcellSchema();
  const row = db.prepare('SELECT * FROM task_evidence WHERE id = ?').get(id) as any;
  return row || null;
}

export function listTaskEvidence(taskId: string): EvidenceRow[] {
  ensureWorkcellSchema();
  return db
    .prepare('SELECT * FROM task_evidence WHERE task_id = ? ORDER BY created_at ASC')
    .all(taskId) as EvidenceRow[];
}

export function listWorkcellEvidence(workcellId: string): EvidenceRow[] {
  ensureWorkcellSchema();
  return db
    .prepare('SELECT * FROM task_evidence WHERE workcell_id = ? ORDER BY created_at ASC')
    .all(workcellId) as EvidenceRow[];
}

/**
 * 任务是否可以判定为「完成」。
 *
 * ★ 这是整套方案的**关键收口**：状态不可自报，完成必须有证据。
 *   规则（方案 §5.2）：
 *     ① 没有证据 ⇒ 不算完成；
 *     ② 有 failed 证据 ⇒ 不算完成（验证失败时不允许改写为"应该可以通过"）；
 *     ③ 只有 unknown 证据 ⇒ 不算完成（unknown 说明没验证过）。
 *   ⇒ 完成的条件是：**至少一条 passed 证据，且没有任何 failed/unknown 证据**。
 *
 * @param requireKinds 若指定，则这些类型的证据必须至少各有一条 passed
 */
export function evaluateTaskCompletion(
  taskId: string,
  opts: { requireKinds?: EvidenceKind[] } = {},
): {
  completed: boolean;
  reason: string;
  passed: number;
  failed: number;
  unknown: number;
} {
  const rows = listTaskEvidence(taskId);
  const passed = rows.filter((r) => r.status === 'passed').length;
  const failed = rows.filter((r) => r.status === 'failed').length;
  const unknown = rows.filter((r) => r.status === 'unknown').length;

  if (rows.length === 0) {
    return { completed: false, reason: '没有任何证据，不能标记为完成', passed, failed, unknown };
  }
  if (failed > 0) {
    return { completed: false, reason: `存在 ${failed} 条失败证据，不能标记为完成`, passed, failed, unknown };
  }
  if (unknown > 0) {
    return { completed: false, reason: `存在 ${unknown} 条未验证证据，不能标记为完成`, passed, failed, unknown };
  }
  if (passed === 0) {
    return { completed: false, reason: '没有通过证据', passed, failed, unknown };
  }

  const requireKinds = opts.requireKinds || [];
  for (const kind of requireKinds) {
    const has = rows.some((r) => r.kind === kind && r.status === 'passed');
    if (!has) {
      return { completed: false, reason: `缺少 ${kind} 类型的通过证据`, passed, failed, unknown };
    }
  }

  return { completed: true, reason: `证据齐备（${passed} 条通过）`, passed, failed, unknown };
}

/**
 * 组装 Evidence Pack（方案 §5.2 的 JSON 结构）。
 * 供前端「交付证据」侧栏与审查 Agent 消费。
 */
export interface EvidencePack {
  taskId: string;
  workcellId: string | null;
  requirement: string;
  baseRevision: string | null;
  branch: string | null;
  commit: string | null;
  changedFiles: string[];
  diffSummary: Record<string, unknown>;
  artifacts: string[];
  checks: Array<{
    kind: string;
    label: string;
    ref?: string | null;
    status: string;
    digest?: string | null;
    durationMs?: number;
    outputDigest?: string | null;
  }>;
  browserChecks: unknown[];
  review: {
    status: string;
    blockingFindings: unknown[];
  };
  knownRisks: string[];
  manualApprovals: unknown[];
}

export interface WorkcellEvidenceMetrics {
  changedFiles: number;
  addedLines: number;
  removedLines: number;
  newFiles: number;
  existingFilesChanged: number;
  shortcutDebts: number;
  evidenceCount: number;
  passedEvidence: number;
  failedEvidence: number;
  unknownEvidence: number;
  staleEvidence: number;
  reviewCount: number;
  latestReviewStatus: string;
  latestReviewBlockers: number;
}

function evidenceLooksStale(row: EvidenceRow): boolean {
  if (/\bstale\b|已过期|过期/i.test(row.label)) return true;
  try {
    const payload = JSON.parse(row.payload_json || '{}') as Record<string, unknown>;
    return payload.stale === true || String(payload.status || '').toLowerCase() === 'stale';
  } catch {
    return false;
  }
}

/**
 * 汇总差异与证据指标。只统计可审计事实，不制造“复用率”百分比。
 */
export function summarizeWorkcellEvidence(
  diff: string,
  changedFiles: string[],
  evidence: EvidenceRow[],
  reviews: Array<{ status?: string; findings_json?: string }> = [],
): WorkcellEvidenceMetrics {
  let addedLines = 0;
  let removedLines = 0;
  let newFiles = 0;
  let shortcutDebts = 0;
  for (const line of String(diff || '').split(/\r?\n/)) {
    if (line.startsWith('+++ ') || line.startsWith('--- ')) {
      if (line === '--- /dev/null') newFiles += 1;
      continue;
    }
    if (line.startsWith('+')) {
      addedLines += 1;
      if (/shortcut:/i.test(line)) shortcutDebts += 1;
    } else if (line.startsWith('-')) {
      removedLines += 1;
    } else if (/shortcut:/i.test(line)) {
      shortcutDebts += 1;
    }
  }
  const latestReview = reviews.length ? reviews[reviews.length - 1] : null;
  let latestReviewBlockers = 0;
  if (latestReview?.findings_json) {
    try {
      const parsed = JSON.parse(latestReview.findings_json) as { blockingFindings?: unknown[] };
      latestReviewBlockers = Array.isArray(parsed.blockingFindings) ? parsed.blockingFindings.length : 0;
    } catch {
      latestReviewBlockers = 0;
    }
  }
  return {
    changedFiles: changedFiles.length,
    addedLines,
    removedLines,
    newFiles,
    existingFilesChanged: Math.max(0, changedFiles.length - newFiles),
    shortcutDebts,
    evidenceCount: evidence.length,
    passedEvidence: evidence.filter((item) => item.status === 'passed').length,
    failedEvidence: evidence.filter((item) => item.status === 'failed').length,
    unknownEvidence: evidence.filter((item) => item.status === 'unknown').length,
    staleEvidence: evidence.filter(evidenceLooksStale).length,
    reviewCount: reviews.length,
    latestReviewStatus: String(latestReview?.status || 'pending'),
    latestReviewBlockers,
  };
}

export function buildEvidencePack(taskId: string, requirement = ''): EvidencePack {
  ensureWorkcellSchema();
  const evidence = listTaskEvidence(taskId);
  const workcellId = evidence.find((e) => e.workcell_id)?.workcell_id || null;
  const cell = workcellId ? getWorkcell(workcellId) : null;

  const checks = evidence
    .filter((e) => e.kind !== 'browser' && e.kind !== 'review')
    .map((e) => ({
      kind: e.kind,
      label: e.label,
      ref: e.ref,
      status: e.status,
      digest: e.digest,
    }));

  const browserChecks = evidence
    .filter((e) => e.kind === 'browser')
    .map((e) => ({ label: e.label, status: e.status, ref: e.ref, digest: e.digest }));

  const reviewEvidence = evidence.find((e) => e.kind === 'review');

  return {
    taskId,
    workcellId,
    requirement,
    baseRevision: cell?.base_revision ?? null,
    branch: cell?.branch ?? null,
    commit: null,
    changedFiles: [],
    diffSummary: {},
    artifacts: [],
    checks,
    browserChecks,
    review: {
      status: reviewEvidence?.status || 'pending',
      blockingFindings: [],
    },
    knownRisks: [],
    manualApprovals: evidence.filter((e) => e.kind === 'approval').map((e) => ({
      label: e.label, at: e.created_at,
    })),
  };
}

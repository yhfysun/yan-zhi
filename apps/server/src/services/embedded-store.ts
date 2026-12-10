// 嵌入式 P1 证据与操作日志 DAO。
//
// 契约类型在 @yan-zhi/shared/embedded（EmbeddedLessonEvidence 唯一真相源）；
// 本模块是服务端持久化一侧。红线：
//   · experiment_id 必须过 isEmbeddedExperimentId 形态校验（挡脏数据入库）；
//   · 只存摘要（serial_summary / build_log_digest ≤400 字符），完整串口日志不进库；
//   · 同一实验以 recorded_at 最新一条为准（列表 DESC，课程侧取首条）。
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { isEmbeddedExperimentId, type EmbeddedLessonEvidence } from '@yan-zhi/shared';

export class EmbeddedStoreError extends Error {
  constructor(readonly code: 'INVALID_INPUT' | 'NOT_FOUND', message: string) {
    super(message);
    this.name = 'EmbeddedStoreError';
  }
}

type EvidenceRow = {
  id: string;
  user_id: string;
  course_package_id: string;
  lesson_id: string;
  experiment_id: string;
  status: string;
  toolchain: string;
  board: string;
  build_log_digest: string;
  flash_result: string;
  serial_summary: string;
  checks_json: string;
  recorded_at: number;
};

function clip(value: string | undefined, max = 400): string {
  return (value ?? '').slice(0, max);
}

/** 校验并落库一条实验证据；非法输入抛 EmbeddedStoreError(INVALID_INPUT)。 */
export function insertEmbeddedEvidence(userId: string, evidence: EmbeddedLessonEvidence): string {
  if (!isEmbeddedExperimentId(evidence?.experimentId)) {
    throw new EmbeddedStoreError('INVALID_INPUT', `非法实验 id：${String(evidence?.experimentId)}`);
  }
  if (!evidence.coursePackageId || !evidence.lessonId) {
    throw new EmbeddedStoreError('INVALID_INPUT', '证据缺少 coursePackageId/lessonId');
  }
  if (!['simulated-pass', 'real-pass', 'failed'].includes(evidence.status)) {
    throw new EmbeddedStoreError('INVALID_INPUT', `非法证据状态：${evidence.status}`);
  }
  if (!Array.isArray(evidence.checks) || evidence.checks.length === 0) {
    throw new EmbeddedStoreError('INVALID_INPUT', '证据必须携带检查项结果');
  }
  const id = randomUUID();
  db.prepare(
    `INSERT INTO embedded_lesson_evidence
      (id, user_id, course_package_id, lesson_id, experiment_id, status, toolchain, board,
       build_log_digest, flash_result, serial_summary, checks_json, recorded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId || 'guest',
    String(evidence.coursePackageId).slice(0, 120),
    String(evidence.lessonId).slice(0, 120),
    evidence.experimentId,
    evidence.status,
    clip(evidence.toolchain, 120),
    clip(evidence.board, 120),
    clip(evidence.buildLogDigest),
    ['passed', 'failed', 'skipped'].includes(String(evidence.flashResult)) ? evidence.flashResult : '',
    clip(evidence.serialSummary),
    JSON.stringify(evidence.checks.map((c) => ({ id: String(c.id).slice(0, 64), passed: Boolean(c.passed), ...(c.note ? { note: String(c.note).slice(0, 200) } : {}) }))),
    Number(evidence.recordedAt) || Date.now(),
  );
  return id;
}

export function listEmbeddedEvidence(
  userId: string,
  filter: { coursePackageId?: string; lessonId?: string; experimentId?: string; limit?: number } = {},
): EmbeddedLessonEvidence[] {
  const clauses: string[] = ['user_id = ?'];
  const params: (string | number)[] = [userId || 'guest'];
  if (filter.coursePackageId) { clauses.push('course_package_id = ?'); params.push(filter.coursePackageId); }
  if (filter.lessonId) { clauses.push('lesson_id = ?'); params.push(filter.lessonId); }
  if (filter.experimentId) { clauses.push('experiment_id = ?'); params.push(filter.experimentId); }
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  const rows = db.prepare(
    `SELECT * FROM embedded_lesson_evidence WHERE ${clauses.join(' AND ')} ORDER BY recorded_at DESC LIMIT ?`,
  ).all(...params, limit) as EvidenceRow[];
  return rows.map((r) => ({
    coursePackageId: r.course_package_id,
    lessonId: r.lesson_id,
    experimentId: r.experiment_id,
    status: r.status as EmbeddedLessonEvidence['status'],
    toolchain: r.toolchain || undefined,
    board: r.board || undefined,
    buildLogDigest: r.build_log_digest || undefined,
    flashResult: (r.flash_result || undefined) as EmbeddedLessonEvidence['flashResult'],
    serialSummary: r.serial_summary || undefined,
    checks: JSON.parse(r.checks_json || '[]') as EmbeddedLessonEvidence['checks'],
    recordedAt: r.recorded_at,
  }));
}

/** 最近一条（课程侧完成判定用）。 */
export function latestEmbeddedEvidence(userId: string, coursePackageId: string, lessonId: string, experimentId: string): EmbeddedLessonEvidence | null {
  const list = listEmbeddedEvidence(userId, { coursePackageId, lessonId, experimentId, limit: 1 });
  return list[0] ?? null;
}

export function insertEmbeddedOpLog(
  userId: string,
  entry: { boardId: string; action: string; ok: boolean; kind?: string; message?: string },
): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO embedded_op_log (id, user_id, board_id, action, ok, kind, message_digest, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId || 'guest',
    String(entry.boardId).slice(0, 64),
    entry.action,
    entry.ok ? 1 : 0,
    clip(entry.kind ?? '', 40),
    clip(entry.message ?? '', 400),
    Date.now(),
  );
  return id;
}

export function listEmbeddedOpLogs(userId: string, boardId?: string, limit = 50): Array<{
  id: string; boardId: string; action: string; ok: boolean; kind: string; message: string; createdAt: number;
}> {
  const sql = boardId
    ? 'SELECT * FROM embedded_op_log WHERE user_id = ? AND board_id = ? ORDER BY created_at DESC LIMIT ?'
    : 'SELECT * FROM embedded_op_log WHERE user_id = ? ORDER BY created_at DESC LIMIT ?';
  const params: (string | number)[] = boardId ? [userId || 'guest', boardId, limit] : [userId || 'guest', limit];
  const rows = db.prepare(sql).all(...params) as Array<{
    id: string; board_id: string; action: string; ok: number; kind: string; message_digest: string; created_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id, boardId: r.board_id, action: r.action, ok: Boolean(r.ok), kind: r.kind, message: r.message_digest, createdAt: r.created_at,
  }));
}

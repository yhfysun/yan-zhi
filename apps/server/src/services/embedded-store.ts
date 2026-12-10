// 嵌入式 P1 证据与操作日志 DAO。
//
// 契约类型在 @yan-zhi/shared/embedded（EmbeddedLessonEvidence 唯一真相源）；
// 本模块是服务端持久化一侧。红线：
//   · experiment_id 必须过 isEmbeddedExperimentId 形态校验（挡脏数据入库）；
//   · 只存摘要（serial_summary / build_log_digest ≤400 字符），完整串口日志不进库；
//   · 同一实验以 recorded_at 最新一条为准（列表 DESC，课程侧取首条）。
// §6.2（P0）：新增**烧录/擦除审计**（独立表 + 幂等迁移 + 用户隔离）与 i18n 标签，
//   改写闪存的危险动作全部留痕，可按 user 查询；证据/日志/审计三表都强制 user 维度。
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { isEmbeddedExperimentId, isValidLabDevice, type EmbeddedLessonEvidence, type LabDevice } from '@yan-zhi/shared';

/**
 * §6.2 烧录/擦除审计表 + §6.3 迁移幂等。
 * 用 IF NOT EXISTS，可重复执行（进程重启 / 测试调用两次都不报错），
 * 故本模块加载时调用一次；测试可直接再调一次验证幂等。
 */
export function ensureEmbeddedAuditSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS embedded_flash_audit (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'guest',
      board_id TEXT NOT NULL,
      chip TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL CHECK (action IN ('flash','erase')),
      ok INTEGER NOT NULL CHECK (ok IN (0,1)),
      kind TEXT NOT NULL DEFAULT '',
      port TEXT NOT NULL DEFAULT '',
      message_digest TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_embedded_audit_user
      ON embedded_flash_audit(user_id, board_id, created_at DESC);
  `);
}
ensureEmbeddedAuditSchema();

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

// ───────────────────────────── §6.2 烧录/擦除审计 ─────────────────────────────

export interface FlashAuditEntry {
  readonly boardId: string;
  readonly chip?: string;
  readonly action: 'flash' | 'erase';
  readonly ok: boolean;
  readonly kind?: string;
  readonly port?: string;
  readonly message?: string;
}

/** 记录一次改写板卡闪存的危险动作（flash/erase），按用户隔离。 */
export function insertEmbeddedFlashAudit(userId: string, entry: FlashAuditEntry): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO embedded_flash_audit
      (id, user_id, board_id, chip, action, ok, kind, port, message_digest, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId || 'guest',
    String(entry.boardId).slice(0, 64),
    String(entry.chip ?? '').slice(0, 64),
    entry.action,
    entry.ok ? 1 : 0,
    (entry.kind ?? '').slice(0, 40),
    String(entry.port ?? '').slice(0, 64),
    (entry.message ?? '').slice(0, 400),
    Date.now(),
  );
  return id;
}

export function listEmbeddedFlashAudit(userId: string, opts: { boardId?: string; action?: 'flash' | 'erase'; limit?: number } = {}): Array<{
  id: string; boardId: string; chip: string; action: string; ok: boolean; kind: string; port: string; message: string; createdAt: number;
}> {
  const clauses = ['user_id = ?'];
  const params: (string | number)[] = [userId || 'guest'];
  if (opts.boardId) { clauses.push('board_id = ?'); params.push(opts.boardId); }
  if (opts.action) { clauses.push('action = ?'); params.push(opts.action); }
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const rows = db.prepare(
    `SELECT * FROM embedded_flash_audit WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
  ).all(...params, limit) as Array<{
    id: string; board_id: string; chip: string; action: string; ok: number; kind: string; port: string; message_digest: string; created_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id, boardId: r.board_id, chip: r.chip, action: r.action, ok: Boolean(r.ok), kind: r.kind, port: r.port, message: r.message_digest, createdAt: r.created_at,
  }));
}

/** §6.2 本地化：审计/操作动作的 i18n 标签键（UI 侧用 t() 渲染，后端只回结构化 code）。 */
export const EMBEDDED_ACTION_LABEL_KEYS = {
  detect: 'embedded.action.detect',
  build: 'embedded.action.build',
  flash: 'embedded.action.flash',
  erase: 'embedded.action.erase',
  monitor: 'embedded.action.monitor',
  'serial-open': 'embedded.action.serialOpen',
  'serial-close': 'embedded.action.serialClose',
} as const;

export type EmbeddedActionLabelKey = (typeof EMBEDDED_ACTION_LABEL_KEYS)[keyof typeof EMBEDDED_ACTION_LABEL_KEYS];

/** 动作 → i18n 标签键；未知动作回落通用键。 */
export function embeddedActionLabelKey(action: string): string {
  return EMBEDDED_ACTION_LABEL_KEYS[action as keyof typeof EMBEDDED_ACTION_LABEL_KEYS] ?? 'embedded.action.other';
}

// ───────────────────────────── §5.1/§4.2 远程实验室（P3） ─────────────────────────────

/** 远程实验台表（§5.1，P3）：登记 + 占用/排队。计费/身份另行立项，这里只做调度状态。 */
export function ensureRemoteLabSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS embedded_lab_device (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL DEFAULT '',
      board_id TEXT NOT NULL,
      host TEXT NOT NULL,
      tcp_port INTEGER NOT NULL,
      serial_port TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle','occupied','maintenance','offline')),
      hold_user TEXT NOT NULL DEFAULT '',
      hold_start INTEGER NOT NULL DEFAULT 0,
      hold_release INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
  `);
}
ensureRemoteLabSchema();

type LabRow = {
  id: string; label: string; board_id: string; host: string; tcp_port: number;
  serial_port: string; status: string; hold_user: string; hold_start: number; hold_release: number;
};

function rowToLab(r: LabRow): LabDevice {
  return {
    id: r.id, label: r.label, boardId: r.board_id, host: r.host, tcpPort: r.tcp_port,
    serialPort: r.serial_port || undefined, status: r.status as LabDevice['status'],
    hold: r.hold_user ? { userId: r.hold_user, startedAt: r.hold_start, releaseAt: r.hold_release } : null,
  };
}

/** 登记/更新一台实验台（host/port 非法拒收）。 */
export function upsertLabDevice(device: LabDevice): void {
  if (!isValidLabDevice(device)) throw new EmbeddedStoreError('INVALID_INPUT', '实验台端点非法（host + 1-65535 端口）');
  db.prepare(
    `INSERT INTO embedded_lab_device (id, label, board_id, host, tcp_port, serial_port, status, hold_user, hold_start, hold_release, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET label=excluded.label, board_id=excluded.board_id, host=excluded.host,
       tcp_port=excluded.tcp_port, serial_port=excluded.serial_port, status=excluded.status,
       hold_user=excluded.hold_user, hold_start=excluded.hold_start, hold_release=excluded.hold_release, updated_at=excluded.updated_at`,
  ).run(
    device.id, String(device.label).slice(0, 120), String(device.boardId).slice(0, 64), device.host, device.tcpPort,
    String(device.serialPort ?? '').slice(0, 64), device.status, device.hold?.userId ?? '', device.hold?.startedAt ?? 0,
    device.hold?.releaseAt ?? 0, Date.now(),
  );
}

export function listLabDevices(): LabDevice[] {
  return (db.prepare('SELECT * FROM embedded_lab_device ORDER BY id').all() as LabRow[]).map(rowToLab);
}

export function getLabDevice(id: string): LabDevice | null {
  const row = db.prepare('SELECT * FROM embedded_lab_device WHERE id = ?').get(id) as LabRow | undefined;
  return row ? rowToLab(row) : null;
}

/** 占用实验台（写 hold + status=occupied）。 */
export function holdLabDevice(id: string, userId: string, releaseAt: number): void {
  db.prepare(
    `UPDATE embedded_lab_device SET status='occupied', hold_user=?, hold_start=?, hold_release=?, updated_at=? WHERE id=?`,
  ).run(userId || 'guest', Date.now(), releaseAt, Date.now(), id);
}

/** 释放实验台（回 idle，清 hold）。 */
export function releaseLabDevice(id: string): void {
  db.prepare(
    `UPDATE embedded_lab_device SET status='idle', hold_user='', hold_start=0, hold_release=0, updated_at=? WHERE id=?`,
  ).run(Date.now(), id);
}

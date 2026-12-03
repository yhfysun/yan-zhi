import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import type { ImFilePayload } from './im/types.js';

export const IM_OUTBOX_CHUNK_CHARS = 1800;
const IM_OUTBOX_FILE_LIMIT = 8;

db.exec(`
  CREATE TABLE IF NOT EXISTS im_outbox_file (
    outbox_id TEXT PRIMARY KEY,
    file_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

export interface ImOutboxRow {
  id: string;
  batchId: string;
  userId: string;
  connectorId: string;
  recipient: string;
  receiveIdType?: string | null;
  content: string;
  chunkIndex: number;
  chunkTotal: number;
  status: string;
  attempts: number;
  nextRetryAt?: number | null;
  lastError?: string | null;
  externalMessageId?: string | null;
  card?: Record<string, any> | null;
  file?: ImFilePayload | null;
  createdAt: number;
  updatedAt: number;
}

function rowToOutbox(row: any): ImOutboxRow {
  return {
    id: row.id,
    batchId: row.batch_id || row.id,
    userId: row.user_id,
    connectorId: row.connector_id,
    recipient: row.recipient,
    receiveIdType: row.receive_id_type || null,
    content: row.content,
    chunkIndex: row.chunk_index,
    chunkTotal: row.chunk_total,
    status: row.status,
    attempts: row.attempts,
    nextRetryAt: row.next_retry_at || null,
    lastError: row.last_error || null,
    externalMessageId: row.external_message_id || null,
    card: parseCard(row.card_json),
    file: parseFile(row.file_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseCard(value: unknown): Record<string, any> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseFile(value: unknown): ImFilePayload | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as ImFilePayload
      : null;
  } catch {
    return null;
  }
}

function splitText(text: string): string[] {
  const value = String(text || '');
  if (!value) return [''];
  const chunks: string[] = [];
  for (let index = 0; index < value.length; index += IM_OUTBOX_CHUNK_CHARS) {
    chunks.push(value.slice(index, index + IM_OUTBOX_CHUNK_CHARS));
  }
  return chunks;
}

export function enqueueImOutboxDelivery(input: {
  userId: string;
  connectorId: string;
  recipient: string;
  receiveIdType?: string | null;
  text?: string;
  files?: ImFilePayload[];
  card?: Record<string, any> | null;
}): string[] {
  const text = String(input.text || '');
  const chunks = text ? splitText(text) : [];
  const files = (input.files || []).slice(0, IM_OUTBOX_FILE_LIMIT);
  if (!chunks.length && !files.length) return [];
  const batchId = uuid();
  const now = Date.now();
  const chunkTotal = chunks.length + files.length;
  const insertRow = db.prepare(
    `INSERT INTO im_outbox (
       id, batch_id, user_id, connector_id, recipient, receive_id_type, content, chunk_index, chunk_total,
       status, attempts, next_retry_at, last_error, external_message_id, card_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL, NULL, NULL, ?, ?, ?)`,
  );
  const insertFile = db.prepare(
    'INSERT INTO im_outbox_file (outbox_id, file_json, created_at) VALUES (?, ?, ?)',
  );
  const ids: string[] = [];
  const tx = db.transaction(() => {
    chunks.forEach((content, index) => {
      const id = uuid();
      ids.push(id);
      insertRow.run(
        id,
        batchId,
        input.userId,
        input.connectorId,
        input.recipient,
        input.receiveIdType || null,
        content,
        index + 1,
        chunkTotal,
        input.card ? JSON.stringify(input.card) : null,
        now,
        now,
      );
    });
    files.forEach((file, index) => {
      const id = uuid();
      ids.push(id);
      insertRow.run(
        id,
        batchId,
        input.userId,
        input.connectorId,
        input.recipient,
        input.receiveIdType || null,
        '',
        chunks.length + index + 1,
        chunkTotal,
        null,
        now,
        now,
      );
      insertFile.run(id, JSON.stringify(file), now);
    });
  });
  tx();
  return ids;
}

export function enqueueImOutboxText(input: {
  userId: string;
  connectorId: string;
  recipient: string;
  receiveIdType?: string | null;
  text: string;
  card?: Record<string, any> | null;
}): string[] {
  return enqueueImOutboxDelivery(input);
}

export function listImOutbox(userId: string, connectorId: string, limit = 100): ImOutboxRow[] {
  return (db.prepare(
    `SELECT o.*, f.file_json
     FROM im_outbox o
     LEFT JOIN im_outbox_file f ON f.outbox_id = o.id
     WHERE o.user_id = ? AND o.connector_id = ?
     ORDER BY o.created_at DESC, o.rowid DESC
     LIMIT ?`,
  ).all(userId, connectorId, Math.min(Math.max(limit, 1), 500)) as any[]).map(rowToOutbox);
}

export function imOutboxCounts(
  userId: string,
  connectorId: string,
): { pending: number; failed: number; uncertain: number } {
  const rows = db.prepare(
    `SELECT status, COUNT(*) AS n
     FROM im_outbox
     WHERE user_id = ? AND connector_id = ?
     GROUP BY status`,
  ).all(userId, connectorId) as Array<{ status: string; n: number }>;
  const byStatus = new Map(rows.map((row) => [row.status, Number(row.n || 0)]));
  return {
    pending: (byStatus.get('pending') || 0) + (byStatus.get('retry') || 0) + (byStatus.get('sending') || 0),
    failed: byStatus.get('failed') || 0,
    uncertain: byStatus.get('uncertain') || 0,
  };
}

export function resetImOutboxSending(userId?: string): number {
  const params: any[] = [
    '发送中断：飞书可用幂等键安全续投，其他渠道不会自动重发。',
    Date.now(),
  ];
  if (userId) params.push(userId);
  const result = userId
    ? db.prepare(
      `UPDATE im_outbox
       SET status = CASE
             WHEN (SELECT provider FROM im_connector WHERE id = im_outbox.connector_id) = 'feishu'
               THEN 'pending'
             ELSE 'uncertain'
           END,
           last_error = CASE
             WHEN (SELECT provider FROM im_connector WHERE id = im_outbox.connector_id) = 'feishu'
               THEN NULL
             ELSE ?
           END,
           updated_at = ?
       WHERE user_id = ? AND status = 'sending'`,
    ).run(params[0], params[1], userId)
    : db.prepare(
      `UPDATE im_outbox
       SET status = CASE
             WHEN (SELECT provider FROM im_connector WHERE id = im_outbox.connector_id) = 'feishu'
               THEN 'pending'
             ELSE 'uncertain'
           END,
           last_error = CASE
             WHEN (SELECT provider FROM im_connector WHERE id = im_outbox.connector_id) = 'feishu'
               THEN NULL
             ELSE ?
           END,
           updated_at = ?
       WHERE status = 'sending'`,
    ).run(params[0], params[1]);
  return Number(result.changes || 0);
}

export function retryFailedImOutbox(userId: string, connectorId: string): number {
  const result = db.prepare(
    `UPDATE im_outbox
     SET status = 'pending', attempts = 0, next_retry_at = NULL, last_error = NULL, updated_at = ?
     WHERE user_id = ? AND connector_id = ? AND status = 'failed'`,
  ).run(Date.now(), userId, connectorId);
  return Number(result.changes || 0);
}

export function markImOutboxUncertainSent(
  userId: string,
  id: string,
  externalMessageId?: string | null,
): ImOutboxRow | null {
  const changed = db.prepare(
    `UPDATE im_outbox
     SET status = 'sent', external_message_id = ?, last_error = NULL, updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'uncertain'`,
  ).run(
    String(externalMessageId || '').trim().slice(0, 200) || null,
    Date.now(),
    id,
    userId,
  ).changes;
  if (!changed) return null;
  const row = db.prepare(
    'SELECT * FROM im_outbox WHERE id = ? AND user_id = ?',
  ).get(id, userId);
  return row ? rowToOutbox(row) : null;
}

export function retryUncertainImOutbox(
  userId: string,
  id: string,
  input: { confirmDuplicate: boolean },
): ImOutboxRow | null {
  if (!input.confirmDuplicate) {
    throw new Error('必须确认重复投递风险后才能重发');
  }
  const changed = db.prepare(
    `UPDATE im_outbox
     SET status = 'pending', attempts = 0, next_retry_at = NULL,
         last_error = '人工确认重发：可能重复投递', updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'uncertain'`,
  ).run(Date.now(), id, userId).changes;
  if (!changed) return null;
  const row = db.prepare(
    'SELECT * FROM im_outbox WHERE id = ? AND user_id = ?',
  ).get(id, userId);
  return row ? rowToOutbox(row) : null;
}

type ImOutboxSender = (
  userId: string,
  connectorId: string,
  input: {
    to: string;
    content?: string;
    receiveIdType?: string;
    card?: Record<string, any>;
    file?: ImFilePayload;
    idempotencyKey?: string;
  },
) => Promise<any>;

function nextEligibleOutboxRow(userId?: string): any[] {
  const userCond = userId ? 'AND user_id = ?' : '';
  const params: any[] = [Date.now()];
  if (userId) params.push(userId);
  return db.prepare(
    `SELECT o.*, f.file_json
     FROM im_outbox o
     LEFT JOIN im_outbox_file f ON f.outbox_id = o.id
     WHERE o.status IN ('pending', 'retry')
       AND (o.next_retry_at IS NULL OR o.next_retry_at <= ?)
       ${userCond}
       AND NOT EXISTS (
         SELECT 1
         FROM im_outbox prior
         WHERE COALESCE(prior.batch_id, prior.id) = COALESCE(o.batch_id, o.id)
           AND prior.chunk_index < o.chunk_index
           AND prior.status <> 'sent'
       )
     ORDER BY o.created_at ASC, o.rowid ASC
     LIMIT 1`,
  ).all(...params) as any[];
}

export async function flushImOutboxOnce(
  limit = 10,
  userId?: string,
  senderOverride?: ImOutboxSender,
): Promise<number> {
  const max = Math.min(Math.max(limit, 1), 50);
  const send: ImOutboxSender = senderOverride
    || (await import('./im.js')).sendImMessage as ImOutboxSender;
  let processed = 0;
  while (processed < max) {
    const rows = nextEligibleOutboxRow(userId);
    if (!rows.length) break;
    const raw = rows[0];
    const row = rowToOutbox(raw);
    const claimed = db.prepare(
      `UPDATE im_outbox
       SET status = 'sending', attempts = attempts + 1, updated_at = ?
       WHERE id = ? AND status IN ('pending', 'retry')`,
    ).run(Date.now(), row.id).changes;
    if (!claimed) continue;
    try {
      const result = await send(row.userId, row.connectorId, {
        to: row.recipient,
        content: row.content,
        receiveIdType: row.receiveIdType || undefined,
        card: row.card || undefined,
        file: row.file || undefined,
        idempotencyKey: row.id,
      });
      const messageId = result && typeof result === 'object'
        ? String((result as any).message_id || (result as any).messageId || '').slice(0, 200)
        : '';
      db.prepare(
        `UPDATE im_outbox
         SET status = 'sent', external_message_id = ?, last_error = NULL, updated_at = ?
         WHERE id = ?`,
      ).run(messageId || null, Date.now(), row.id);
    } catch (error) {
      const attempts = row.attempts + 1;
      const delayMs = Math.min(60_000, 1000 * (2 ** Math.min(attempts, 6)));
      db.prepare(
        `UPDATE im_outbox
         SET status = ?, attempts = ?, next_retry_at = ?, last_error = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        attempts >= 8 ? 'failed' : 'retry',
        attempts,
        Date.now() + delayMs,
        String((error as Error)?.message || error).slice(0, 1000),
        Date.now(),
        row.id,
      );
    }
    processed += 1;
  }
  return processed;
}

let outboxTimer: NodeJS.Timeout | null = null;

export function startImOutboxWorker(intervalMs = 1000): void {
  if (outboxTimer) return;
  resetImOutboxSending();
  void import('./im-storage.js').then((storage) => storage.startImStorageMaintenance());
  outboxTimer = setInterval(() => {
    void flushImOutboxOnce().catch(() => {});
  }, Math.max(intervalMs, 1000));
  outboxTimer.unref?.();
}

export function stopImOutboxWorker(): void {
  if (outboxTimer) clearInterval(outboxTimer);
  outboxTimer = null;
  void import('./im-storage.js').then((storage) => storage.stopImStorageMaintenance());
}

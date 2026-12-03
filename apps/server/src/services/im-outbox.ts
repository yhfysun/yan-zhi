import { v4 as uuid } from 'uuid';
import { db } from '../db.js';

export const IM_OUTBOX_CHUNK_CHARS = 1800;

export interface ImOutboxRow {
  id: string;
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
  createdAt: number;
  updatedAt: number;
}

function rowToOutbox(row: any): ImOutboxRow {
  return {
    id: row.id,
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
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

export function enqueueImOutboxText(input: {
  userId: string;
  connectorId: string;
  recipient: string;
  receiveIdType?: string | null;
  text: string;
}): string[] {
  const chunks = splitText(input.text);
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO im_outbox (
       id, user_id, connector_id, recipient, receive_id_type, content, chunk_index, chunk_total,
       status, attempts, next_retry_at, last_error, external_message_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL, NULL, NULL, ?, ?)`,
  );
  const ids: string[] = [];
  const tx = db.transaction(() => {
    chunks.forEach((content, index) => {
      const id = uuid();
      ids.push(id);
      insert.run(
        id,
        input.userId,
        input.connectorId,
        input.recipient,
        input.receiveIdType || null,
        content,
        index + 1,
        chunks.length,
        now,
        now,
      );
    });
  });
  tx();
  return ids;
}

export function listImOutbox(userId: string, connectorId: string, limit = 100): ImOutboxRow[] {
  return (db.prepare(
    `SELECT * FROM im_outbox
     WHERE user_id = ? AND connector_id = ?
     ORDER BY created_at DESC, rowid DESC
     LIMIT ?`,
  ).all(userId, connectorId, Math.min(Math.max(limit, 1), 500)) as any[]).map(rowToOutbox);
}

export function imOutboxCounts(userId: string, connectorId: string): { pending: number; failed: number } {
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
  };
}

export function resetImOutboxSending(userId?: string): number {
  const result = userId
    ? db.prepare(
      "UPDATE im_outbox SET status = 'pending', updated_at = ? WHERE user_id = ? AND status = 'sending'",
    ).run(Date.now(), userId)
    : db.prepare(
      "UPDATE im_outbox SET status = 'pending', updated_at = ? WHERE status = 'sending'",
    ).run(Date.now());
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

export async function flushImOutboxOnce(limit = 10, userId?: string): Promise<number> {
  const userCond = userId ? 'AND user_id = ?' : '';
  const params: any[] = [Date.now()];
  if (userId) params.push(userId);
  params.push(Math.min(Math.max(limit, 1), 50));
  const rows = db.prepare(
    `SELECT * FROM im_outbox
     WHERE status IN ('pending', 'retry')
       AND (next_retry_at IS NULL OR next_retry_at <= ?)
       ${userCond}
     ORDER BY created_at ASC, rowid ASC
     LIMIT ?`,
  ).all(...params) as any[];
  if (!rows.length) return 0;

  const { sendImMessage } = await import('./im.js');
  let processed = 0;
  for (const raw of rows) {
    const row = rowToOutbox(raw);
    const claimed = db.prepare(
      "UPDATE im_outbox SET status = 'sending', updated_at = ? WHERE id = ? AND status IN ('pending', 'retry')",
    ).run(Date.now(), row.id).changes;
    if (!claimed) continue;
    try {
      const result = await sendImMessage(row.userId, row.connectorId, {
        to: row.recipient,
        content: row.content,
        receiveIdType: row.receiveIdType || undefined,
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
  outboxTimer = setInterval(() => {
    void flushImOutboxOnce().catch(() => {});
  }, Math.max(intervalMs, 1000));
  outboxTimer.unref?.();
}

export function stopImOutboxWorker(): void {
  if (outboxTimer) clearInterval(outboxTimer);
  outboxTimer = null;
}

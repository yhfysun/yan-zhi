import { v4 as uuid } from 'uuid';
import { db } from '../db.js';

export type ImApprovalDecision = 'approve' | 'reject' | 'answer' | null;
export type ImApprovalKind = 'tool_auth' | 'path_auth' | 'ask_user' | 'confirm_user';
export const IM_APPROVAL_TTL_MS = 15 * 60_000;

const ACTIVE_TASK_STATUSES = new Set(['running', 'waiting_tool', 'paused']);

export interface ImConfirmState {
  title: string;
  pages: Array<{
    question: string;
    description?: string;
    options?: string[];
    multiSelect?: boolean;
    allowText?: boolean;
    allowSupplement?: boolean;
    required?: boolean;
  }>;
  index: number;
  answers: Array<{ question: string; answer: string }>;
  supplements?: string[];
}

export function parseImApprovalReply(text: string, allowFreeAnswer = false): ImApprovalDecision {
  const raw = String(text || '').trim();
  if (/^(同意|批准|允许|通过|yes|y|ok)$/i.test(raw)) return 'approve';
  if (/^(拒绝|不同意|不允许|取消|否|no|n|cancel)$/i.test(raw)) return 'reject';
  return allowFreeAnswer && raw ? 'answer' : null;
}

function chooseOption(
  raw: string,
  page: ImConfirmState['pages'][number],
): string {
  const text = raw.trim();
  if (!text) return '';
  const options = (page.options || []).map(String);
  if (!options.length) return text;
  const numeric = Number(text);
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= options.length) {
    return options[numeric - 1];
  }
  const direct = options.find((option) => option.toLowerCase() === text.toLowerCase());
  if (direct) return direct;
  if (page.multiSelect) {
    const picked = text.split(/[,，、\s]+/)
      .map((item) => {
        const n = Number(item);
        return Number.isInteger(n) && n >= 1 && n <= options.length
          ? options[n - 1]
          : options.find((option) => option.toLowerCase() === item.toLowerCase());
      })
      .filter(Boolean);
    if (picked.length) return [...new Set(picked)].join('、');
  }
  return page.allowText === false ? '' : text;
}

export function advanceImConfirm(
  state: ImConfirmState,
  rawAnswer: string,
): { done: boolean; nextPrompt?: string; state?: ImConfirmState; result?: string } {
  const page = state.pages[state.index];
  if (!page) {
    return {
      done: true,
      result: JSON.stringify({ cancelled: true, title: state.title, answers: state.answers }),
    };
  }
  if (/^(取消|结束|cancel)$/i.test(rawAnswer.trim())) {
    return {
      done: true,
      result: JSON.stringify({ cancelled: true, title: state.title, answers: state.answers }),
    };
  }
  const answer = chooseOption(rawAnswer, page);
  if (!answer && page.required) {
    return {
      done: false,
      nextPrompt: `请选择有效答案：\n${renderConfirmPage(state)}`,
    };
  }
  const answers = [...state.answers, { question: page.question, answer }];
  const nextIndex = state.index + 1;
  if (nextIndex >= state.pages.length) {
    return {
      done: true,
      result: JSON.stringify({
        cancelled: false,
        title: state.title,
        answers,
        summary: answers.map((item) => `Q: ${item.question}\nA: ${item.answer || '(未作答)'}`).join('\n\n'),
      }),
    };
  }
  const nextState = { ...state, index: nextIndex, answers };
  return { done: false, state: nextState, nextPrompt: renderConfirmPage(nextState) };
}

export function renderConfirmPage(state: ImConfirmState): string {
  const page = state.pages[state.index];
  if (!page) return '确认已完成。';
  const options = (page.options || []).map((option, index) => `${index + 1}. ${option}`).join('\n');
  return [
    `【${state.title} · ${state.index + 1}/${state.pages.length}】`,
    page.question,
    page.description || '',
    options,
    '回复数字、选项文字，或直接输入答案；发送“取消”结束。',
  ].filter(Boolean).join('\n');
}

export interface ImApprovalRecord {
  id: string;
  userId: string;
  connectorId: string;
  conversationId: string;
  taskId: string;
  callId: string;
  kind: ImApprovalKind;
  senderId: string;
  replyTo: string;
  receiveIdType?: string | null;
  payload: Record<string, any>;
  status: string;
  expiresAt?: number | null;
  createdAt?: number;
  updatedAt?: number;
}

function rowToApproval(row: any): ImApprovalRecord {
  let payload: Record<string, any> = {};
  try { payload = JSON.parse(row.payload_json || '{}'); } catch { payload = {}; }
  return {
    id: row.id,
    userId: row.user_id,
    connectorId: row.connector_id,
    conversationId: row.conversation_id,
    taskId: row.task_id,
    callId: row.call_id,
    kind: row.kind,
    senderId: row.sender_id || '',
    replyTo: row.reply_to || '',
    receiveIdType: row.receive_id_type || null,
    payload,
    status: row.status,
    expiresAt: row.expires_at ? Number(row.expires_at) : null,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

export function createImApproval(input: {
  userId: string;
  connectorId: string;
  conversationId: string;
  taskId: string;
  callId: string;
  kind: ImApprovalKind;
  senderId: string;
  replyTo: string;
  receiveIdType?: string | null;
  payload: Record<string, any>;
  expiresAt?: number | null;
}): ImApprovalRecord {
  const id = uuid();
  const now = Date.now();
  const expiresAt = input.expiresAt === undefined
    ? now + IM_APPROVAL_TTL_MS
    : input.expiresAt;
  db.prepare(
    `INSERT OR IGNORE INTO im_approval (
       id, user_id, connector_id, conversation_id, task_id, call_id, kind,
       sender_id, reply_to, receive_id_type, payload_json, status, created_at, updated_at, expires_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
  ).run(
    id,
    input.userId,
    input.connectorId,
    input.conversationId,
    input.taskId,
    input.callId,
    input.kind,
    input.senderId,
    input.replyTo,
    input.receiveIdType || null,
    JSON.stringify(input.payload),
    now,
    now,
    expiresAt,
  );
  return rowToApproval(db.prepare(
    'SELECT * FROM im_approval WHERE task_id = ? AND call_id = ? ORDER BY created_at DESC LIMIT 1',
  ).get(input.taskId, input.callId));
}

export function findImApproval(
  userId: string,
  connectorId: string,
  conversationId: string,
  senderId: string,
  replyTo: string,
): ImApprovalRecord | null {
  const row = db.prepare(
    `SELECT * FROM im_approval
     WHERE user_id = ? AND connector_id = ? AND conversation_id = ?
       AND sender_id = ? AND reply_to = ? AND status = 'pending'
     ORDER BY created_at DESC LIMIT 1`,
  ).get(userId, connectorId, conversationId, senderId, replyTo) as any;
  return row ? rowToApproval(row) : null;
}

export function updateImApproval(
  id: string,
  patch: { status?: string; payload?: Record<string, any> },
): void {
  const sets = ['updated_at = ?'];
  const values: any[] = [Date.now()];
  if (patch.status !== undefined) {
    sets.push('status = ?');
    values.push(patch.status);
  }
  if (patch.payload !== undefined) {
    sets.push('payload_json = ?');
    values.push(JSON.stringify(patch.payload));
  }
  values.push(id);
  db.prepare(`UPDATE im_approval SET ${sets.join(', ')} WHERE id = ?`).run(...values);
}

export function cancelImApprovalsForTask(taskId: string, status = 'cancelled'): number {
  return Number(db.prepare(
    "UPDATE im_approval SET status = ?, updated_at = ? WHERE task_id = ? AND status = 'pending'",
  ).run(status, Date.now(), taskId).changes || 0);
}

export function countPendingImApprovals(userId: string, connectorId: string): number {
  const row = db.prepare(
    "SELECT COUNT(*) AS n FROM im_approval WHERE user_id = ? AND connector_id = ? AND status = 'pending'",
  ).get(userId, connectorId) as { n?: number } | undefined;
  return Number(row?.n || 0);
}

export function cancelImApprovalsForConnector(
  userId: string,
  connectorId: string,
  status = 'cancelled',
): ImApprovalRecord[] {
  const rows = db.prepare(
    `SELECT * FROM im_approval
     WHERE user_id = ? AND connector_id = ? AND status = 'pending'`,
  ).all(userId, connectorId) as any[];
  if (!rows.length) return [];
  const now = Date.now();
  db.prepare(
    `UPDATE im_approval
     SET status = ?, updated_at = ?
     WHERE user_id = ? AND connector_id = ? AND status = 'pending'`,
  ).run(status, now, userId, connectorId);
  return rows.map(rowToApproval);
}

export interface ImApprovalCleanupResult {
  expired: number;
  cancelled: number;
  orphaned: number;
  total: number;
}

export function cleanupImApprovals(options: {
  now?: number;
  resolve?: (approval: ImApprovalRecord, result: string) => void;
  connectorId?: string;
  userId?: string;
} = {}): ImApprovalCleanupResult {
  const now = options.now ?? Date.now();
  const where = ["a.status = 'pending'"];
  const params: any[] = [];
  if (options.connectorId) {
    where.push('a.connector_id = ?');
    params.push(options.connectorId);
  }
  if (options.userId) {
    where.push('a.user_id = ?');
    params.push(options.userId);
  }
  const rows = db.prepare(
    `SELECT a.*, t.status AS task_status, c.enabled AS connector_enabled
     FROM im_approval a
     LEFT JOIN llm_task t ON t.id = a.task_id
     LEFT JOIN im_connector c ON c.id = a.connector_id AND c.user_id = a.user_id
     WHERE ${where.join(' AND ')}`,
  ).all(...params) as any[];
  const result: ImApprovalCleanupResult = {
    expired: 0,
    cancelled: 0,
    orphaned: 0,
    total: 0,
  };
  const update = db.prepare(
    "UPDATE im_approval SET status = ?, updated_at = ? WHERE id = ? AND status = 'pending'",
  );
  for (const row of rows) {
    let status = '';
    let bucket: keyof Pick<ImApprovalCleanupResult, 'expired' | 'cancelled' | 'orphaned'> | null = null;
    if (row.expires_at && Number(row.expires_at) <= now) {
      status = 'expired';
      bucket = 'expired';
    } else if (row.connector_enabled !== 1) {
      status = 'cancelled';
      bucket = 'cancelled';
    } else if (!row.task_status || !ACTIVE_TASK_STATUSES.has(String(row.task_status))) {
      status = 'cancelled';
      bucket = row.task_status ? 'cancelled' : 'orphaned';
    }
    if (!status || !bucket) continue;
    if (!Number(update.run(status, now, row.id).changes || 0)) continue;
    result[bucket] += 1;
    result.total += 1;
    options.resolve?.(rowToApproval(row), approvalTerminalResult(rowToApproval(row), status));
  }
  return result;
}

export function approvalTerminalResult(approval: ImApprovalRecord, status: string): string {
  const denied = status === 'expired' || status === 'cancelled' || status === 'rejected';
  if (approval.kind === 'tool_auth') {
    return JSON.stringify({ decision: denied ? 'deny' : 'allow' });
  }
  if (approval.kind === 'path_auth') {
    return JSON.stringify({ decision: denied ? 'deny' : 'once' });
  }
  if (approval.kind === 'ask_user') {
    return denied ? '审批已过期或任务已终止，未提交回答。' : '';
  }
  return JSON.stringify({
    cancelled: denied,
    title: String(approval.payload?.title || '用户确认'),
    answers: [],
    summary: denied ? `审批状态：${status}` : '',
  });
}

export function listImApprovals(
  userId: string,
  opts: { connectorId?: string; status?: string; limit?: number } = {},
): Array<ImApprovalRecord & { createdAt: number; updatedAt: number }> {
  const where = ['user_id = ?'];
  const params: any[] = [userId];
  if (opts.connectorId) {
    where.push('connector_id = ?');
    params.push(opts.connectorId);
  }
  if (opts.status) {
    where.push('status = ?');
    params.push(opts.status);
  }
  params.push(Math.min(Math.max(opts.limit || 100, 1), 500));
  return (db.prepare(
    `SELECT * FROM im_approval
     WHERE ${where.join(' AND ')}
     ORDER BY created_at DESC
     LIMIT ?`,
  ).all(...params) as any[]).map((row) => ({
    ...rowToApproval(row),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
    expiresAt: row.expires_at ? Number(row.expires_at) : null,
  }));
}

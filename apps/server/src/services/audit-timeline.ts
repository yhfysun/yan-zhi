/**
 * 全量审计时间线（2026-12-27，Muse 融入 P1-6）。
 *
 * 把工具调用、出网动作、审查、路径授权、凭证使用、目标监控统一写入 audit_event，
 * 用户侧一页时间线回答「它替我做了什么」。
 *
 * 设计约束：
 * - fail-open：审计写入失败绝不影响主流程（与 auditPathAccess 同取向）；
 * - 不落敏感值：只记工具名/动作/目标/决策/原因，不记参数原文与密钥。
 */
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';

export type AuditCategory = 'tool' | 'outbound' | 'review' | 'path' | 'credential' | 'goal';

export interface AuditEventInput {
  userId?: string | null;
  conversationId?: string | null;
  taskId?: string | null;
  category: AuditCategory | string;
  action: string;
  target?: string | null;
  decision?: string | null;
  reason?: string | null;
  detail?: unknown;
}

export interface AuditEventRow {
  id: string;
  userId: string;
  conversationId: string | null;
  taskId: string | null;
  category: string;
  action: string;
  target: string | null;
  decision: string | null;
  reason: string | null;
  detail: unknown;
  createdAt: number;
}

export function recordAuditEvent(input: AuditEventInput): void {
  try {
    if (!input?.userId) return;
    const action = String(input.action || '').trim();
    if (!action) return;
    db.prepare(
      `INSERT INTO audit_event
         (id, user_id, conversation_id, task_id, category, action, target, decision, reason, detail_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `ae_${randomUUID()}`,
      input.userId,
      input.conversationId || null,
      input.taskId || null,
      String(input.category || 'tool'),
      action,
      input.target || null,
      input.decision || null,
      input.reason || null,
      JSON.stringify(input.detail ?? {}),
      Date.now(),
    );
  } catch { /* fail-open：审计失败不影响主流程 */ }
}

function mapRow(row: any): AuditEventRow {
  let detail: unknown = {};
  try { detail = row.detail_json ? JSON.parse(String(row.detail_json)) : {}; } catch { detail = {}; }
  return {
    id: String(row.id),
    userId: String(row.user_id),
    conversationId: row.conversation_id ? String(row.conversation_id) : null,
    taskId: row.task_id ? String(row.task_id) : null,
    category: String(row.category || 'tool'),
    action: String(row.action || ''),
    target: row.target ? String(row.target) : null,
    decision: row.decision ? String(row.decision) : null,
    reason: row.reason ? String(row.reason) : null,
    detail,
    createdAt: Number(row.created_at) || 0,
  };
}

/** 按时间倒序列出用户审计事件；支持 category 过滤与 before 游标分页。 */
export function listAuditTimeline(
  userId: string,
  opts: { category?: string; limit?: number; before?: number } = {},
): AuditEventRow[] {
  try {
    const limit = Math.max(1, Math.min(Number(opts.limit) || 50, 200));
    const where: string[] = ['user_id = ?'];
    const params: unknown[] = [userId];
    if (opts.category) { where.push('category = ?'); params.push(String(opts.category)); }
    if (Number.isFinite(Number(opts.before))) { where.push('created_at < ?'); params.push(Number(opts.before)); }
    const rows = db.prepare(
      `SELECT * FROM audit_event WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`,
    ).all(...params, limit) as any[];
    return rows.map(mapRow);
  } catch {
    return [];
  }
}

/** 各类别计数（时间线页头概览）。 */
export function countAuditByCategory(userId: string): Record<string, number> {
  const out: Record<string, number> = {};
  try {
    const rows = db.prepare(
      'SELECT category, COUNT(*) AS c FROM audit_event WHERE user_id = ? GROUP BY category',
    ).all(userId) as any[];
    for (const row of rows) out[String(row.category)] = Number(row.c) || 0;
  } catch { /* ignore */ }
  return out;
}

/**
 * 目标网页变化监控（2026-12-27，Muse 融入 P1-5 Goals 目标追踪）。
 *
 * 定时抓取目标 URL（走 SSRF 固定 IP 防护），抽取正文文本算哈希；
 * 与上次哈希不同 → 记录 last_changed_at 并写入审计时间线（goal/web_watch.changed）。
 * 调度由 scheduled-tasks 的 60s 轮询调度器统一驱动（数据库租约选主）。
 */
import { createHash, randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { fetchOutboundPinned } from './ssrf-guard.js';
import { recordAuditEvent } from './audit-timeline.js';

export interface WebWatch {
  id: string;
  userId: string;
  goalId: string | null;
  name: string;
  url: string;
  intervalMinutes: number;
  enabled: boolean;
  lastHash: string | null;
  lastExcerpt: string | null;
  lastCheckedAt: number | null;
  lastChangedAt: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

function mapRow(row: any): WebWatch {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    goalId: row.goal_id ? String(row.goal_id) : null,
    name: String(row.name || ''),
    url: String(row.url || ''),
    intervalMinutes: Math.max(1, Number(row.interval_minutes) || 60),
    enabled: Number(row.enabled) !== 0,
    lastHash: row.last_hash ? String(row.last_hash) : null,
    lastExcerpt: row.last_excerpt ? String(row.last_excerpt) : null,
    lastCheckedAt: row.last_checked_at ? Number(row.last_checked_at) : null,
    lastChangedAt: row.last_changed_at ? Number(row.last_changed_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

/** 从 HTML 抽取可读正文（去脚本/样式/标签、折叠空白），用于稳定哈希。 */
export function extractReadableText(html: string): string {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 8000);
}

export function hashContent(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function createWebWatch(
  userId: string,
  input: { name?: string; url: string; goalId?: string | null; intervalMinutes?: number },
): WebWatch {
  const rawUrl = String(input?.url || '').trim();
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL 不合法');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('只支持 http/https 链接');
  }
  const name = String(input?.name || '').trim() || parsed.hostname;
  const id = `ww_${randomUUID()}`;
  const now = Date.now();
  const intervalMinutes = Math.max(5, Math.min(Math.floor(Number(input?.intervalMinutes) || 60), 24 * 60));
  db.prepare(
    `INSERT INTO web_watch (id, user_id, goal_id, name, url, interval_minutes, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  ).run(id, userId, input?.goalId || null, name, parsed.toString(), intervalMinutes, now, now);
  return getWebWatch(userId, id)!;
}

export function getWebWatch(userId: string, id: string): WebWatch | null {
  try {
    const row = db.prepare('SELECT * FROM web_watch WHERE id = ? AND user_id = ?').get(id, userId) as any;
    return row ? mapRow(row) : null;
  } catch {
    return null;
  }
}

export function listWebWatches(userId: string): WebWatch[] {
  try {
    const rows = db.prepare('SELECT * FROM web_watch WHERE user_id = ? ORDER BY updated_at DESC').all(userId) as any[];
    return rows.map(mapRow);
  } catch {
    return [];
  }
}

export function setWebWatchEnabled(userId: string, id: string, enabled: boolean): WebWatch | null {
  const info = db.prepare('UPDATE web_watch SET enabled = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(enabled ? 1 : 0, Date.now(), id, userId) as { changes?: number };
  if (!Number(info?.changes || 0)) return null;
  return getWebWatch(userId, id);
}

export function deleteWebWatch(userId: string, id: string): boolean {
  const info = db.prepare('DELETE FROM web_watch WHERE id = ? AND user_id = ?').run(id, userId) as { changes?: number };
  return Number(info?.changes || 0) > 0;
}

export interface WebWatchCheckResult {
  ok: boolean;
  changed: boolean;
  firstRun: boolean;
  error?: string;
}

/** 检查一次网页变化；抓取走固定 IP 的 SSRF 防护。 */
export async function checkWebWatch(
  watch: WebWatch,
  opts: { fetchImpl?: typeof fetchOutboundPinned } = {},
): Promise<WebWatchCheckResult> {
  const now = Date.now();
  try {
    const fetcher = opts.fetchImpl || fetchOutboundPinned;
    const res = await fetcher(watch.url, {
      method: 'GET',
      headers: { 'user-agent': 'yan-zhi-web-watch/1.0', accept: 'text/html,application/xhtml+xml,text/plain,*/*' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const text = extractReadableText(html);
    const hash = hashContent(text);
    const firstRun = !watch.lastHash;
    const changed = !firstRun && hash !== watch.lastHash;
    db.prepare(
      `UPDATE web_watch
          SET last_hash = ?, last_excerpt = ?, last_checked_at = ?, last_changed_at = ?, last_error = NULL, updated_at = ?
        WHERE id = ?`,
    ).run(hash, text.slice(0, 500), now, changed ? now : watch.lastChangedAt, now, watch.id);
    if (changed) {
      recordAuditEvent({
        userId: watch.userId,
        category: 'goal',
        action: 'web_watch.changed',
        target: watch.url,
        decision: 'changed',
        reason: `「${watch.name}」页面内容发生变化`,
        detail: { watchId: watch.id, goalId: watch.goalId },
      });
    }
    return { ok: true, changed, firstRun };
  } catch (e: any) {
    const msg = String(e?.message || e);
    try {
      db.prepare('UPDATE web_watch SET last_checked_at = ?, last_error = ?, updated_at = ? WHERE id = ?')
        .run(now, msg, now, watch.id);
    } catch { /* ignore */ }
    recordAuditEvent({
      userId: watch.userId,
      category: 'goal',
      action: 'web_watch.error',
      target: watch.url,
      decision: 'error',
      reason: msg,
      detail: { watchId: watch.id, goalId: watch.goalId },
    });
    return { ok: false, changed: false, firstRun: false, error: msg };
  }
}

/** 调度 tick：挑出到期的启用监控逐个检查（单轮有上限，避免阻塞调度器）。 */
export async function tickWebWatches(
  now = Date.now(),
  opts: { fetchImpl?: typeof fetchOutboundPinned; limit?: number } = {},
): Promise<number> {
  const limit = Math.max(1, Math.min(Number(opts.limit) || 5, 20));
  let rows: any[] = [];
  try {
    rows = db.prepare('SELECT * FROM web_watch WHERE enabled = 1').all() as any[];
  } catch {
    return 0;
  }
  const due = rows
    .map(mapRow)
    .filter((w) => !w.lastCheckedAt || w.lastCheckedAt + w.intervalMinutes * 60_000 <= now)
    .slice(0, limit);
  let n = 0;
  for (const watch of due) {
    await checkWebWatch(watch, { fetchImpl: opts.fetchImpl });
    n += 1;
  }
  return n;
}

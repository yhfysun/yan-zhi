/**
 * 记忆同步调度器（2026-12-19，融入 OpenHuman Memory Tree 概念）。
 *
 * 定时从外部数据源（GitHub/Notion/…）拉取增量数据 → 转 Markdown → 切块 → 写入记忆。
 * 调度模式对齐 memory-dreaming.ts：固定间隔轮询 + ticking 防重叠 + 启动延迟补跑。
 *
 * 默认 20 分钟一次（对齐 OpenHuman）。每个同步源可独立配置间隔和开关。
 */
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { writeMemoryItems } from './memory-service.js';
import { createLogger } from './logger.js';
import { hasActiveUserTasks } from '../llm-task-manager.js';

const logger = createLogger('memory-sync');

const TICK_MS = 20 * 60_000; // 20 分钟
const MAX_ITEMS_PER_SYNC = 50; // 单次同步上限（避免一次灌太多）

// ── 表结构 ──

export function ensureMemorySyncSchema(): void {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS memory_sync_source (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        type TEXT NOT NULL,
        connector_id TEXT,
        label TEXT NOT NULL,
        config_json TEXT NOT NULL DEFAULT '{}',
        enabled INTEGER NOT NULL DEFAULT 1,
        interval_ms INTEGER NOT NULL DEFAULT 1200000,
        last_sync_at INTEGER,
        last_item_count INTEGER DEFAULT 0,
        watermark TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_mss_owner ON memory_sync_source(owner_user_id, enabled);
    `);
  } catch { /* 表已存在 */ }
}

// ── 类型 ──

export interface SyncSource {
  id: string;
  ownerUserId: string;
  type: 'github' | 'notion' | 'calendar' | 'gmail' | 'custom';
  connectorId?: string;
  label: string;
  config: Record<string, string>;
  enabled: boolean;
  intervalMs: number;
  lastSyncAt?: number;
  lastItemCount?: number;
  watermark?: string;
}

export interface SyncResult {
  sourceId: string;
  newItems: number;
  watermark?: string;
  error?: string;
  durationMs: number;
}

// ── 同步处理器接口 ──

export interface SyncHandler {
  type: string;
  /** 从外部拉增量 → 产出记忆条目 */
  fetchDelta(source: SyncSource, accessToken: string): Promise<Array<{
    title: string;
    content: string;
    tags?: string[];
    idempotencyKey: string;
    externalUrl?: string;
  }>>;
}

const handlers = new Map<string, SyncHandler>();

export function registerSyncHandler(handler: SyncHandler): void {
  handlers.set(handler.type, handler);
}

// ── CRUD ──

export function listSyncSources(userId: string): SyncSource[] {
  ensureMemorySyncSchema();
  return (db.prepare('SELECT * FROM memory_sync_source WHERE owner_user_id = ? ORDER BY created_at DESC').all(userId) as any[])
    .map(rowToSource);
}

export function getSyncSource(id: string): SyncSource | null {
  ensureMemorySyncSchema();
  const row = db.prepare('SELECT * FROM memory_sync_source WHERE id = ?').get(id) as any;
  return row ? rowToSource(row) : null;
}

export function createSyncSource(userId: string, input: Partial<SyncSource> & { type: string; label: string }): SyncSource {
  ensureMemorySyncSchema();
  const id = randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO memory_sync_source (id, owner_user_id, type, connector_id, label, config_json, enabled, interval_ms, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    input.type,
    input.connectorId || null,
    input.label,
    JSON.stringify(input.config || {}),
    input.enabled === false ? 0 : 1,
    input.intervalMs || TICK_MS,
    now,
    now,
  );
  return getSyncSource(id)!;
}

export function updateSyncSource(id: string, patch: Partial<SyncSource>): SyncSource {
  ensureMemorySyncSchema();
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (patch.enabled !== undefined) { sets.push('enabled = ?'); vals.push(patch.enabled ? 1 : 0); }
  if (patch.intervalMs !== undefined) { sets.push('interval_ms = ?'); vals.push(patch.intervalMs); }
  if (patch.connectorId !== undefined) { sets.push('connector_id = ?'); vals.push(patch.connectorId); }
  if (patch.config !== undefined) { sets.push('config_json = ?'); vals.push(JSON.stringify(patch.config)); }
  if (patch.label !== undefined) { sets.push('label = ?'); vals.push(patch.label); }
  if (patch.watermark !== undefined) { sets.push('watermark = ?'); vals.push(patch.watermark); }
  if (sets.length) {
    sets.push('updated_at = ?'); vals.push(Date.now());
    vals.push(id);
    db.prepare(`UPDATE memory_sync_source SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  }
  return getSyncSource(id)!;
}

export function deleteSyncSource(id: string, userId: string): void {
  ensureMemorySyncSchema();
  db.prepare('DELETE FROM memory_sync_source WHERE id = ? AND owner_user_id = ?').run(id, userId);
}

function rowToSource(row: any): SyncSource {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    type: row.type,
    connectorId: row.connector_id || undefined,
    label: row.label,
    config: safeParseJson(row.config_json),
    enabled: !!row.enabled,
    intervalMs: row.interval_ms || TICK_MS,
    lastSyncAt: row.last_sync_at || undefined,
    lastItemCount: row.last_item_count || 0,
    watermark: row.watermark || undefined,
  };
}

function safeParseJson(raw: string | null): Record<string, string> {
  try { return JSON.parse(raw || '{}'); } catch { return {}; }
}

// ── 调度器 ──

let timer: ReturnType<typeof setInterval> | null = null;
let startupTimer: ReturnType<typeof setTimeout> | null = null;
let ticking = false;

async function runSyncForSource(source: SyncSource): Promise<SyncResult> {
  const start = Date.now();
  const handler = handlers.get(source.type);
  if (!handler) {
    return { sourceId: source.id, newItems: 0, error: `未注册的同步类型: ${source.type}`, durationMs: 0 };
  }

  // 解析 OAuth access token
  let accessToken = '';
  if (source.connectorId) {
    try {
      const { resolveMcpOAuthAccessToken } = await import('../enterprise/mcp-oauth.js');
      const connector = db.prepare('SELECT * FROM mcp_connector WHERE id = ?').get(source.connectorId) as any;
      if (!connector) {
        return { sourceId: source.id, newItems: 0, error: `连接器不存在: ${source.connectorId}`, durationMs: Date.now() - start };
      }
      accessToken = await resolveMcpOAuthAccessToken(connector);
    } catch (e) {
      return { sourceId: source.id, newItems: 0, error: `获取 token 失败: ${e instanceof Error ? e.message : e}`, durationMs: Date.now() - start };
    }
  } else {
    return { sourceId: source.id, newItems: 0, error: '未关联 OAuth 连接器', durationMs: Date.now() - start };
  }

  try {
    const items = await handler.fetchDelta(source, accessToken);
    if (items.length === 0) {
      updateSyncSource(source.id, { watermark: new Date().toISOString() });
      db.prepare('UPDATE memory_sync_source SET last_sync_at = ?, last_item_count = 0 WHERE id = ?').run(Date.now(), source.id);
      return { sourceId: source.id, newItems: 0, durationMs: Date.now() - start };
    }

    // 写入记忆
    const truncated = items.slice(0, MAX_ITEMS_PER_SYNC);
    const memItems = truncated.map((it) => ({
      type: 'daily' as const,
      content: `## ${it.title}\n\n${it.content}`,
      tags: it.tags || [],
      metadata: {
        source: `memory-sync/${source.type}`,
        syncSourceId: source.id,
        externalUrl: it.externalUrl,
        idempotencyKey: it.idempotencyKey,
      },
    }));

    await writeMemoryItems(source.ownerUserId, null, memItems, 'memory-sync');

    // 更新水位线
    const newWatermark = new Date().toISOString();
    updateSyncSource(source.id, { watermark: newWatermark });
    db.prepare('UPDATE memory_sync_source SET last_sync_at = ?, last_item_count = ? WHERE id = ?')
      .run(Date.now(), truncated.length, source.id);

    logger.info(`[memory-sync] ${source.label}: 新增 ${truncated.length} 条记忆 (${Date.now() - start}ms)`);
    return { sourceId: source.id, newItems: truncated.length, watermark: newWatermark, durationMs: Date.now() - start };
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    logger.error(`[memory-sync] ${source.label} 同步失败:`, err);
    return { sourceId: source.id, newItems: 0, error: err, durationMs: Date.now() - start };
  }
}

async function tick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    ensureMemorySyncSchema();
    const now = Date.now();
    const due = db.prepare(
      `SELECT * FROM memory_sync_source
       WHERE enabled = 1
         AND (last_sync_at IS NULL OR last_sync_at + interval_ms <= ?)
       ORDER BY last_sync_at ASC`,
    ).all(now) as any[];

    for (const row of due) {
      const source = rowToSource(row);
      const result = await runSyncForSource(source);
      if (result.error) {
        logger.warn(`[memory-sync] ${source.label}: ${result.error}`);
      }
    }
  } finally {
    ticking = false;
  }
}

function startTimer() {
  if (timer) return;
  timer = setInterval(() => {
    if (hasActiveUserTasks()) {
      // 有任务运行时不占额度，跳过同步（记忆同步调 API）
      return;
    }
    tick().catch(() => {});
  }, TICK_MS);
  // 启动后 60s 补跑一次
  startupTimer = setTimeout(() => { tick().catch(() => {}); }, 60_000);
  logger.info('[memory-sync] 记忆同步调度器已启动（每 20 分钟轮询）');
}

function stopTimer() {
  if (timer) { clearInterval(timer); timer = null; }
  if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
}

export function startMemorySyncScheduler(): void {
  ensureMemorySyncSchema();
  // 有任意 enabled 的源就启动调度
  try {
    const count = (db.prepare('SELECT COUNT(*) AS n FROM memory_sync_source WHERE enabled = 1').get() as any)?.n || 0;
    if (count > 0) startTimer();
  } catch { /* 表不存在时安全跳过 */ }
}

export function refreshMemorySyncScheduler(): void {
  try {
    ensureMemorySyncSchema();
    const count = (db.prepare('SELECT COUNT(*) AS n FROM memory_sync_source WHERE enabled = 1').get() as any)?.n || 0;
    if (count > 0) startTimer();
    else stopTimer();
  } catch { stopTimer(); }
}

/** 手动触发指定源的同步 */
export async function triggerSyncNow(sourceId: string): Promise<SyncResult> {
  const source = getSyncSource(sourceId);
  if (!source) return { sourceId, newItems: 0, error: '源不存在', durationMs: 0 };
  return runSyncForSource(source);
}

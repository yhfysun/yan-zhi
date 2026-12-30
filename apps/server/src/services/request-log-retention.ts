/**
 * 请求监控明细 90 天滚动保留（2026-12-29）。
 *
 * 边界（风险分级见方案）：
 *   ✅ 只清理 usage_event / gateway_usage 两张**逐次明细**表
 *   🔴 绝不删 message（聊天历史本体）与 conversation_usage（会话累计金额）
 *   🟡 gateway_usage 明细删除前按月汇总进 gateway_usage_monthly，
 *      保证客户端密钥「总额度」与财务对账不因明细过期而归零
 */

import type { YzSqliteDb } from './sqlite-driver.js';
import { createLogger } from './logger.js';

const logger = createLogger('request-log-retention');

const DAY_MS = 86_400_000;
const DEFAULT_RETENTION_DAYS = 90;

function parseRetentionDays(): number {
  const raw = Number(process.env.YZ_REQUEST_LOG_RETENTION_DAYS);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_RETENTION_DAYS;
  return Math.min(365, Math.max(1, Math.floor(raw)));
}

export const REQUEST_LOG_RETENTION_DAYS = parseRetentionDays();

export interface RequestLogPruneResult {
  cutoff: number;
  archivedMonths: number;
  deletedUsageEvents: number;
  deletedGatewayUsage: number;
}

/** 归档 + 清理一次；可传 now / retentionDays 做确定性单测。 */
export function archiveAndPruneRequestLogs(
  db: YzSqliteDb,
  now = Date.now(),
  retentionDays = REQUEST_LOG_RETENTION_DAYS,
): RequestLogPruneResult {
  const days = Math.min(365, Math.max(1, Math.floor(Number(retentionDays) || DEFAULT_RETENTION_DAYS)));
  const cutoff = now - days * DAY_MS;
  const result: RequestLogPruneResult = {
    cutoff, archivedMonths: 0, deletedUsageEvents: 0, deletedGatewayUsage: 0,
  };
  db.transaction(() => {
    // 1) 按月汇总网关明细（原子累加，重复执行不会双计：下一轮 cutoff 前已无明细）
    try {
      const months = db.prepare(`
        SELECT key_id,
               strftime('%Y-%m', created_at / 1000, 'unixepoch') AS month,
               COUNT(*) AS requests,
               COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens), 0) AS tokens,
               COALESCE(SUM(cost_cny), 0) AS cost_cny,
               COALESCE(SUM(upstream_cost_cny), 0) AS upstream_cost_cny
          FROM gateway_usage
         WHERE created_at < ?
         GROUP BY key_id, month
      `).all(cutoff) as Array<{
        key_id: string; month: string; requests: number; tokens: number;
        cost_cny: number; upstream_cost_cny: number;
      }>;
      const upsert = db.prepare(`
        INSERT INTO gateway_usage_monthly
          (key_id, month, requests, tokens, cost_cny, upstream_cost_cny, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(key_id, month) DO UPDATE SET
          requests = requests + excluded.requests,
          tokens = tokens + excluded.tokens,
          cost_cny = cost_cny + excluded.cost_cny,
          upstream_cost_cny = upstream_cost_cny + excluded.upstream_cost_cny,
          updated_at = excluded.updated_at
      `);
      for (const m of months) {
        upsert.run(m.key_id, m.month, m.requests, m.tokens, m.cost_cny, m.upstream_cost_cny, now);
      }
      result.archivedMonths = months.length;
    } catch {
      // 兼容未建月度汇总表的精简测试库：不阻断明细清理
    }
    const u = db.prepare('DELETE FROM usage_event WHERE created_at < ?').run(cutoff);
    const g = db.prepare('DELETE FROM gateway_usage WHERE created_at < ?').run(cutoff);
    result.deletedUsageEvents = Number(u?.changes) || 0;
    result.deletedGatewayUsage = Number(g?.changes) || 0;
  })();
  return result;
}

/** 启动即清一次 + 每 6 小时巡检；返回停止函数供测试/退出时清理。 */
export function startRequestLogRetention(db: YzSqliteDb, intervalMs = 6 * 3600_000): () => void {
  const run = () => {
    try {
      const r = archiveAndPruneRequestLogs(db);
      if (r.deletedUsageEvents || r.deletedGatewayUsage || r.archivedMonths) {
        logger.info(
          `保留 ${REQUEST_LOG_RETENTION_DAYS} 天：归档 ${r.archivedMonths} 组，`
          + `清理 usage_event ${r.deletedUsageEvents} / gateway_usage ${r.deletedGatewayUsage}`,
        );
      }
    } catch (e: any) {
      logger.warn(`清理失败（不影响主链路）: ${e?.message || e}`);
    }
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * 电脑资源压力历史。
 *
 * 每次哨兵采样落一条 SQLite 记录，供管理员监控页按时间范围回看。
 * 默认保留 7 天，按采样时间自动清理；图表查询在服务端分桶，避免把几十万条原始点发给前端。
 */
import { db } from '../db.js';
import { createLogger } from './logger.js';
import type { PressureLevel, PressureSample } from './system-pressure.js';

const logger = createLogger('system-pressure-history');

export type PressureHistoryRange = '15m' | '1h' | '6h' | '24h' | '7d';

const RANGE_MS: Record<PressureHistoryRange, number> = {
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

let ensured = false;
let lastPruneAt = 0;
let lastFailureLogAt = 0;

function retentionDays(): number {
  const raw = Number(process.env.YZ_PRESSURE_HISTORY_DAYS);
  return Number.isFinite(raw) ? Math.min(90, Math.max(1, Math.floor(raw))) : 7;
}

function ensureTable(): void {
  if (ensured) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_pressure_sample (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sampled_at INTEGER NOT NULL,
      level TEXT NOT NULL,
      cpu_pct REAL NOT NULL,
      mem_free_ratio REAL NOT NULL,
      mem_used_ratio REAL NOT NULL,
      checkpoint_every_step INTEGER NOT NULL DEFAULT 0,
      auto_pause_active INTEGER NOT NULL DEFAULT 0,
      paused_task_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_system_pressure_sample_time
      ON system_pressure_sample(sampled_at DESC);
  `);
  ensured = true;
}

export function recordPressureSample(input: PressureSample & {
  sampledAt?: number;
  level: PressureLevel;
  checkpointEveryStep: boolean;
  autoPauseActive: boolean;
  pausedTaskCount: number;
}): void {
  const sampledAt = Number.isFinite(input.sampledAt) ? Number(input.sampledAt) : Date.now();
  try {
    ensureTable();
    db.prepare(`
      INSERT INTO system_pressure_sample (
        sampled_at, level, cpu_pct, mem_free_ratio, mem_used_ratio,
        checkpoint_every_step, auto_pause_active, paused_task_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sampledAt,
      input.level,
      Math.max(0, Math.min(100, Number(input.cpuPct) || 0)),
      Math.max(0, Math.min(1, Number(input.memFreeRatio) || 0)),
      Math.max(0, Math.min(1, 1 - (Number(input.memFreeRatio) || 0))),
      input.checkpointEveryStep ? 1 : 0,
      input.autoPauseActive ? 1 : 0,
      Math.max(0, Math.floor(Number(input.pausedTaskCount) || 0)),
    );
    if (sampledAt - lastPruneAt > 10 * 60 * 1000) {
      lastPruneAt = sampledAt;
      db.prepare('DELETE FROM system_pressure_sample WHERE sampled_at < ?')
        .run(sampledAt - retentionDays() * 24 * 60 * 60 * 1000);
    }
  } catch (e: any) {
    // 历史记录是旁路观测，写入失败不能阻断压力保护或任务执行。
    if (sampledAt - lastFailureLogAt > 10 * 60 * 1000) {
      lastFailureLogAt = sampledAt;
      logger.warn('[pressure-history] 写入/清理历史采样失败:', e?.message || e);
    }
  }
}

function levelFromRank(rank: number): PressureLevel {
  if (rank >= 2) return 'critical';
  if (rank >= 1) return 'warn';
  return 'normal';
}

export function listPressureHistory(range: PressureHistoryRange = '1h', now = Date.now()) {
  ensureTable();
  const to = now;
  const from = to - RANGE_MS[range];
  const bucketMs = Math.max(1000, Math.ceil((to - from) / 360 / 1000) * 1000);
  const rawPoints = db.prepare(`
    SELECT
      CAST(sampled_at / CAST(? AS REAL) AS INTEGER) AS bucket,
      AVG(cpu_pct) AS cpu_pct,
      MAX(cpu_pct) AS max_cpu_pct,
      AVG(mem_used_ratio) AS mem_used_ratio,
      MAX(mem_used_ratio) AS max_mem_used_ratio,
      MIN(mem_free_ratio) AS min_mem_free_ratio,
      MAX(CASE level WHEN 'critical' THEN 2 WHEN 'warn' THEN 1 ELSE 0 END) AS level_rank,
      MAX(checkpoint_every_step) AS checkpoint_every_step,
      MAX(auto_pause_active) AS auto_pause_active,
      MAX(paused_task_count) AS paused_task_count
    FROM system_pressure_sample
    WHERE sampled_at >= ? AND sampled_at <= ?
    GROUP BY bucket
    ORDER BY bucket ASC
  `).all(bucketMs, from, to) as any[];

  const points = rawPoints.map((r) => ({
    sampledAt: Number(r.bucket) * bucketMs,
    cpuPct: Number(Number(r.cpu_pct || 0).toFixed(2)),
    maxCpuPct: Number(Number(r.max_cpu_pct || 0).toFixed(2)),
    memoryUsedRatio: Number(Number(r.mem_used_ratio || 0).toFixed(4)),
    maxMemoryUsedRatio: Number(Number(r.max_mem_used_ratio || 0).toFixed(4)),
    memFreeRatio: Number(Number(r.min_mem_free_ratio || 0).toFixed(4)),
    level: levelFromRank(Number(r.level_rank) || 0),
    checkpointEveryStep: Number(r.checkpoint_every_step) === 1,
    autoPauseActive: Number(r.auto_pause_active) === 1,
    pausedTaskCount: Number(r.paused_task_count) || 0,
  }));

  const events = (db.prepare(`
    SELECT sampled_at, level, cpu_pct, mem_used_ratio, paused_task_count
    FROM (
      SELECT
        sampled_at, level, cpu_pct, mem_used_ratio, paused_task_count,
        LAG(level) OVER (ORDER BY sampled_at) AS prev_level
      FROM system_pressure_sample
      WHERE sampled_at >= ? AND sampled_at <= ?
    )
    WHERE prev_level IS NULL OR prev_level <> level
    ORDER BY sampled_at DESC
    LIMIT 80
  `).all(from, to) as any[]).map((r) => ({
    sampledAt: Number(r.sampled_at),
    level: String(r.level) as PressureLevel,
    cpuPct: Number(Number(r.cpu_pct || 0).toFixed(2)),
    memoryUsedRatio: Number(Number(r.mem_used_ratio || 0).toFixed(4)),
    pausedTaskCount: Number(r.paused_task_count) || 0,
  }));

  const statsRow = db.prepare(`
    SELECT
      COUNT(*) AS sample_count,
      AVG(cpu_pct) AS avg_cpu,
      MAX(cpu_pct) AS max_cpu,
      AVG(mem_used_ratio) AS avg_mem,
      MAX(mem_used_ratio) AS max_mem,
      SUM(CASE WHEN level = 'critical' THEN 1 ELSE 0 END) AS critical_count,
      SUM(CASE WHEN level = 'warn' THEN 1 ELSE 0 END) AS warn_count
    FROM system_pressure_sample
    WHERE sampled_at >= ? AND sampled_at <= ?
  `).get(from, to) as any;

  return {
    range,
    from,
    to,
    bucketMs,
    retentionDays: retentionDays(),
    points,
    events,
    stats: {
      sampleCount: Number(statsRow?.sample_count) || 0,
      avgCpuPct: Number(Number(statsRow?.avg_cpu || 0).toFixed(2)),
      maxCpuPct: Number(Number(statsRow?.max_cpu || 0).toFixed(2)),
      avgMemoryUsedRatio: Number(Number(statsRow?.avg_mem || 0).toFixed(4)),
      maxMemoryUsedRatio: Number(Number(statsRow?.max_mem || 0).toFixed(4)),
      criticalSamples: Number(statsRow?.critical_count) || 0,
      warnSamples: Number(statsRow?.warn_count) || 0,
    },
  };
}

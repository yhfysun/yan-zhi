/**
 * 进程级资源归因。
 *
 * 系统压力曲线只能说明“当时卡了”，不能回答“谁造成的”。这里按低频基线 +
 * 压力时段加密采样，记录 CPU / 内存占用最高的少量进程。采样完全旁路，
 * 失败只记日志，不影响压力保护与任务执行。
 */
import { execFile } from 'node:child_process';
import { cpus } from 'node:os';
import { db } from '../db.js';
import { createLogger } from './logger.js';
import type { PressureLevel } from './system-pressure.js';

const logger = createLogger('system-process-attribution');

export interface RawProcessUsage {
  pid: number;
  name: string;
  cpuSeconds: number;
  memoryBytes: number;
}

export interface ProcessAttribution {
  pid: number;
  name: string;
  cpuPct: number;
  memoryBytes: number;
  self: boolean;
}

export interface ProcessAttributionSnapshot {
  sampledAt: number;
  level: PressureLevel;
  systemCpuPct: number;
  memoryUsedRatio: number;
  processes: ProcessAttribution[];
}

interface ProcessAttributionRow {
  sampled_at: number;
  level: string;
  system_cpu_pct: number;
  memory_used_ratio: number;
  processes_json: string;
}

const MAX_PROCESSES = 8;
const NORMAL_CAPTURE_MS = 60_000;
const PRESSURE_CAPTURE_MS = 10_000;
const MIN_NEAREST_WINDOW_MS = 10_000;
const MAX_NEAREST_WINDOW_MS = 10 * 60_000;

let ensured = false;
let lastPruneAt = 0;
let lastCaptureAt = 0;
let previousCapturedAt = 0;
let previous = new Map<number, number>();
let inFlight: Promise<void> | null = null;
let lastFailureLogAt = 0;

function finiteNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 解析 `ps` 的累计 CPU 时间：`mm:ss`、`hh:mm:ss` 或 `d-hh:mm:ss`。 */
export function parseProcessClockSeconds(raw: string): number {
  const value = String(raw || '').trim();
  if (!value) return 0;
  const [dayPart, timePart] = value.includes('-') ? value.split('-', 2) : ['0', value];
  const days = Math.max(0, Number(dayPart) || 0);
  const parts = timePart.split(':').map((part) => Math.max(0, Number(part) || 0));
  let seconds = 0;
  if (parts.length >= 3) {
    seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
  } else if (parts.length === 2) {
    seconds = parts[0] * 60 + parts[1];
  } else {
    seconds = parts[0] || 0;
  }
  return days * 86_400 + seconds;
}

export function parseWindowsProcesses(stdout: string): RawProcessUsage[] {
  const text = String(stdout || '').trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text) as unknown;
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows.flatMap((row) => {
      if (!row || typeof row !== 'object') return [];
      const item = row as Record<string, unknown>;
      const pid = finiteNumber(item.pid);
      const name = String(item.name || '').trim();
      if (pid === null || pid <= 0 || !name) return [];
      return [{
        pid: Math.floor(pid),
        name,
        cpuSeconds: Math.max(0, finiteNumber(item.cpu) || 0),
        memoryBytes: Math.max(0, finiteNumber(item.memory) || 0),
      }];
    });
  } catch {
    return [];
  }
}

/** 解析 `ps -eo pid=,time=,rss=,comm=`。rss 单位是 KiB。 */
export function parseUnixProcesses(stdout: string): RawProcessUsage[] {
  const rows: RawProcessUsage[] = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\S+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const name = match[4].trim();
    if (!Number.isFinite(pid) || pid <= 0 || !name) continue;
    rows.push({
      pid,
      name,
      cpuSeconds: parseProcessClockSeconds(match[2]),
      memoryBytes: Math.max(0, Number(match[3]) || 0) * 1024,
    });
  }
  return rows;
}

/**
 * 用两次累计 CPU 时间差估算区间占用。结果归一化到整机 0~100%，与系统压力曲线同口径。
 */
export function rankProcessUsage(
  current: RawProcessUsage[],
  previousCpuSeconds: Map<number, number>,
  elapsedMs: number,
  cpuCount: number,
  selfPid: number = process.pid,
  limit = MAX_PROCESSES,
): ProcessAttribution[] {
  const safeElapsed = Math.max(1, elapsedMs);
  const safeCpuCount = Math.max(1, cpuCount);
  const safeLimit = Math.min(32, Math.max(1, Math.floor(limit)));
  return current.map((item) => {
    const prev = previousCpuSeconds.get(item.pid);
    const deltaSeconds = prev === undefined ? 0 : Math.max(0, item.cpuSeconds - prev);
    const cpuPct = prev === undefined
      ? 0
      : Math.min(100, (deltaSeconds * 1000 / safeElapsed / safeCpuCount) * 100);
    return {
      pid: item.pid,
      name: item.name,
      cpuPct: Number(cpuPct.toFixed(2)),
      memoryBytes: Math.max(0, Math.round(item.memoryBytes)),
      self: item.pid === selfPid,
    };
  }).sort((a, b) => b.cpuPct - a.cpuPct || b.memoryBytes - a.memoryBytes)
    .slice(0, safeLimit);
}

function runCapture(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      timeout: 5_000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout || ''));
    });
  });
}

async function captureRawProcesses(): Promise<RawProcessUsage[]> {
  if (process.platform === 'win32') {
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      'Get-Process | ForEach-Object {',
      '[pscustomobject]@{',
      'pid=[int]$_.Id',
      'name=[string]$_.ProcessName',
      'cpu=[double]$(if($null -ne $_.CPU){$_.CPU}else{0})',
      'memory=[int64]$(if($null -ne $_.WorkingSet64){$_.WorkingSet64}else{0})',
      '}',
      '} | ConvertTo-Json -Compress',
    ].join('\n');
    const stdout = await runCapture('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command', script,
    ]);
    return parseWindowsProcesses(stdout);
  }
  const stdout = await runCapture('ps', ['-eo', 'pid=,time=,rss=,comm=']);
  return parseUnixProcesses(stdout);
}

function attributionRetentionDays(): number {
  const raw = Number(process.env.YZ_PROCESS_HISTORY_DAYS);
  return Number.isFinite(raw) ? Math.min(90, Math.max(1, Math.floor(raw))) : 7;
}

function ensureTable(): void {
  if (ensured) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_process_sample (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sampled_at INTEGER NOT NULL,
      level TEXT NOT NULL,
      system_cpu_pct REAL NOT NULL,
      memory_used_ratio REAL NOT NULL,
      processes_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_system_process_sample_time
      ON system_process_sample(sampled_at DESC);
  `);
  ensured = true;
}

export function recordProcessAttribution(snapshot: ProcessAttributionSnapshot): void {
  const sampledAt = Number.isFinite(snapshot.sampledAt) ? snapshot.sampledAt : Date.now();
  try {
    ensureTable();
    db.prepare(`
      INSERT INTO system_process_sample (
        sampled_at, level, system_cpu_pct, memory_used_ratio, processes_json
      ) VALUES (?, ?, ?, ?, ?)
    `).run(
      sampledAt,
      snapshot.level,
      Math.max(0, Math.min(100, Number(snapshot.systemCpuPct) || 0)),
      Math.max(0, Math.min(1, Number(snapshot.memoryUsedRatio) || 0)),
      JSON.stringify((snapshot.processes || []).slice(0, MAX_PROCESSES)),
    );
    if (sampledAt - lastPruneAt > 10 * 60_000) {
      lastPruneAt = sampledAt;
      db.prepare('DELETE FROM system_process_sample WHERE sampled_at < ?')
        .run(sampledAt - attributionRetentionDays() * 24 * 60 * 60_000);
    }
  } catch (e: any) {
    if (sampledAt - lastFailureLogAt > 10 * 60_000) {
      lastFailureLogAt = sampledAt;
      logger.warn('[process-attribution] 写入快照失败:', e?.message || e);
    }
  }
}

function parseSnapshotRow(row: ProcessAttributionRow): ProcessAttributionSnapshot {
  let processes: ProcessAttribution[] = [];
  try {
    const parsed = JSON.parse(row.processes_json) as unknown;
    if (Array.isArray(parsed)) processes = parsed as ProcessAttribution[];
  } catch { /* 单条损坏不应拖垮整次查询 */ }
  const level: PressureLevel = row.level === 'critical'
    ? 'critical'
    : row.level === 'warn' ? 'warn' : 'normal';
  return {
    sampledAt: Number(row.sampled_at),
    level,
    systemCpuPct: Number(Number(row.system_cpu_pct || 0).toFixed(2)),
    memoryUsedRatio: Number(Number(row.memory_used_ratio || 0).toFixed(4)),
    processes,
  };
}

export function listNearestProcessSnapshot(
  at: number,
  windowMs: number = 90_000,
): { snapshot: ProcessAttributionSnapshot; distanceMs: number } | null {
  if (!Number.isFinite(at)) return null;
  ensureTable();
  const safeWindow = Math.min(
    MAX_NEAREST_WINDOW_MS,
    Math.max(MIN_NEAREST_WINDOW_MS, Number.isFinite(windowMs) ? Math.floor(windowMs) : 90_000),
  );
  const row = db.prepare(`
    SELECT sampled_at, level, system_cpu_pct, memory_used_ratio, processes_json
    FROM system_process_sample
    WHERE sampled_at BETWEEN ? AND ?
    ORDER BY ABS(sampled_at - ?) ASC
    LIMIT 1
  `).get(at - safeWindow, at + safeWindow, at) as ProcessAttributionRow | undefined;
  if (!row) return null;
  const snapshot = parseSnapshotRow(row);
  return { snapshot, distanceMs: Math.abs(snapshot.sampledAt - at) };
}

/**
 * 压力哨兵每轮调用。正常时每分钟记一次基线，warn/critical 时最多每 10 秒记一次；
 * 初次调用立即建基线，后续才能用累计 CPU 时间差计算进程占用。
 */
export async function maybeRecordProcessAttribution(input: {
  sampledAt: number;
  level: PressureLevel;
  cpuPct: number;
  memFreeRatio: number;
}): Promise<void> {
  const disabled = /^(0|false|off)$/i.test(String(process.env.YZ_PROCESS_ATTRIBUTION || '').trim());
  if (disabled || inFlight) return;
  const interval = input.level === 'normal' ? NORMAL_CAPTURE_MS : PRESSURE_CAPTURE_MS;
  if (input.sampledAt - lastCaptureAt < interval) return;

  lastCaptureAt = input.sampledAt;
  inFlight = (async () => {
    try {
      const raw = await captureRawProcesses();
      if (!raw.length) return;
      const capturedAt = Date.now();
      const elapsedMs = previousCapturedAt > 0 ? capturedAt - previousCapturedAt : 0;
      const processes = rankProcessUsage(
        raw,
        previous,
        elapsedMs,
        cpus().length,
        process.pid,
        MAX_PROCESSES,
      );
      recordProcessAttribution({
        sampledAt: capturedAt,
        level: input.level,
        systemCpuPct: input.cpuPct,
        memoryUsedRatio: 1 - input.memFreeRatio,
        processes,
      });
      previous = new Map(raw.map((item) => [item.pid, item.cpuSeconds]));
      previousCapturedAt = capturedAt;
    } catch (e: any) {
      if (Date.now() - lastFailureLogAt > 10 * 60_000) {
        lastFailureLogAt = Date.now();
        logger.warn('[process-attribution] 采样失败(忽略):', e?.message || e);
      }
    } finally {
      inFlight = null;
    }
  })();
  await inFlight;
}

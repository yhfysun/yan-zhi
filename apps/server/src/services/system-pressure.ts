/**
 * 系统资源压力采样 + 分级（2026-12-15「卡死预判」）。
 *
 * 目的：在内存/CPU 逐渐吃满、机器"越拖越卡"的**预警窗口**里，提前触发把在跑任务落盘 +
 * 停扩负载。★ 对**瞬间蓝屏/断电**无效（任何进程内代码都来不及跑）——那靠 §4.4 续跑兜底。
 *
 * 分层：`readSystemPressure` 读 os（有副作用），`classifyPressure` 纯函数判定（可单测、带迟滞防抖）。
 */
import { cpus, freemem, totalmem } from 'node:os';

export type PressureLevel = 'normal' | 'warn' | 'critical';
export type PressurePausePolicy = 'off' | 'warn' | 'critical';

export interface PressureSample {
  /** 可用物理内存比例 0~1 */
  memFreeRatio: number;
  /** CPU 占用百分比 0~100（上一次采样以来的均值） */
  cpuPct: number;
}

export interface PressureThresholds {
  /** 低于此可用内存比例 → 至少 warn */
  warnMemFreeRatio: number;
  /** 低于此可用内存比例 → critical */
  criticalMemFreeRatio: number;
  /** CPU 高于此 → 计入 warn/critical（可选，设 101 表示不按 CPU 判） */
  warnCpuPct: number;
  criticalCpuPct: number;
  /** 迟滞：需连续 N 次采样达到该档才升级（防阈值附近抖动反复触发）。>=1 */
  confirmCount: number;
}

export const DEFAULT_PRESSURE_THRESHOLDS: PressureThresholds = {
  warnMemFreeRatio: 0.15,
  criticalMemFreeRatio: 0.08,
  warnCpuPct: 90,
  criticalCpuPct: 96,
  confirmCount: 2,
};

function envNumber(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** 从环境变量读取阈值；未配置或非法时回退默认值。内存阈值为“可用比例”。 */
export function pressureThresholdsFromEnv(env: NodeJS.ProcessEnv = process.env): PressureThresholds {
  return {
    warnMemFreeRatio: clamp(envNumber(env, 'YZ_PRESSURE_WARN_MEM_FREE', DEFAULT_PRESSURE_THRESHOLDS.warnMemFreeRatio), 0, 1),
    criticalMemFreeRatio: clamp(envNumber(env, 'YZ_PRESSURE_CRITICAL_MEM_FREE', DEFAULT_PRESSURE_THRESHOLDS.criticalMemFreeRatio), 0, 1),
    warnCpuPct: clamp(envNumber(env, 'YZ_PRESSURE_WARN_CPU', DEFAULT_PRESSURE_THRESHOLDS.warnCpuPct), 0, 100),
    criticalCpuPct: clamp(envNumber(env, 'YZ_PRESSURE_CRITICAL_CPU', DEFAULT_PRESSURE_THRESHOLDS.criticalCpuPct), 0, 100),
    confirmCount: Math.floor(clamp(envNumber(env, 'YZ_PRESSURE_CONFIRM', DEFAULT_PRESSURE_THRESHOLDS.confirmCount), 1, 20)),
  };
}

/** 自动暂停策略：默认 critical；可设 off 关闭，或设 warn 更早暂停。 */
export function pressurePausePolicyFromEnv(env: NodeJS.ProcessEnv = process.env): PressurePausePolicy {
  const raw = String(env.YZ_PRESSURE_AUTO_PAUSE ?? 'critical').trim().toLowerCase();
  if (raw === '0' || raw === 'off' || raw === 'false') return 'off';
  if (raw === 'warn') return 'warn';
  return 'critical';
}

function pauseLevelReached(level: PressureLevel, policy: PressurePausePolicy): boolean {
  if (policy === 'off') return false;
  if (policy === 'warn') return level === 'warn' || level === 'critical';
  return level === 'critical';
}

/** 读一次系统压力（副作用：查 os）。CPU 用 cpus() 累计 tick 差值算占用。 */
export function readSystemPressure(prev?: { idle: number; total: number }): PressureSample {
  const t = totalmem();
  const memFreeRatio = t > 0 ? Math.min(1, Math.max(0, freemem() / t)) : 1;
  let cpuPct = 0;
  const list = cpus();
  let idle = 0;
  let total = 0;
  for (const c of list) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  if (prev && total > prev.total) {
    const dIdle = idle - prev.idle;
    const dTotal = total - prev.total;
    cpuPct = dTotal > 0 ? (1 - dIdle / dTotal) * 100 : 0;
  }
  return { memFreeRatio, cpuPct };
}

export interface PressureState {
  level: PressureLevel;
  /** 当前已达到的候选档位计数（迟滞用） */
  pendingLevel: PressureLevel;
  pendingCount: number;
}

export const initialPressureState = (): PressureState => ({ level: 'normal', pendingLevel: 'normal', pendingCount: 0 });

/** 单档判定（不含迟滞）：内存/任一维度到 critical 即 critical，否则到 warn 即 warn，否则 normal。 */
function rawLevel(sample: PressureSample, cfg: PressureThresholds): PressureLevel {
  const memCritical = sample.memFreeRatio < cfg.criticalMemFreeRatio;
  const cpuCritical = sample.cpuPct >= cfg.criticalCpuPct;
  if (memCritical || cpuCritical) return 'critical';
  const memWarn = sample.memFreeRatio < cfg.warnMemFreeRatio;
  const cpuWarn = sample.cpuPct >= cfg.warnCpuPct;
  if (memWarn || cpuWarn) return 'warn';
  return 'normal';
}

const RANK: Record<PressureLevel, number> = { normal: 0, warn: 1, critical: 2 };

/**
 * 带迟滞的分级：升档（更严重）需连续 confirmCount 次命中同一档才生效；
 * 降档（恢复）立即生效（机器变空闲时要马上解除"保存模式"）。返回新状态。纯函数。
 */
export function classifyPressure(
  sample: PressureSample, state: PressureState, cfg: PressureThresholds = DEFAULT_PRESSURE_THRESHOLDS,
): { level: PressureLevel; state: PressureState } {
  const raw = rawLevel(sample, cfg);
  // 恢复正常：立即降级
  if (RANK[raw] < RANK[state.level]) {
    return { level: raw, state: { level: raw, pendingLevel: raw, pendingCount: 0 } };
  }
  if (raw === state.level) {
    return { level: state.level, state: { ...state, pendingLevel: raw, pendingCount: 0 } };
  }
  // raw 更严重 → 累计候选
  const pendingCount = (state.pendingLevel === raw ? state.pendingCount : 0) + 1;
  if (pendingCount >= Math.max(1, cfg.confirmCount)) {
    return { level: raw, state: { level: raw, pendingLevel: raw, pendingCount: 0 } };
  }
  return { level: state.level, state: { ...state, pendingLevel: raw, pendingCount } };
}

export interface PressureRuntimeSnapshot extends PressureSample {
  level: PressureLevel;
  /** 当前是否要求每个任务在每个执行边界落盘。warn/critical 均为 true。 */
  checkpointEveryStep: boolean;
  /** 当前档位是否要求自动暂停任务。 */
  autoPauseActive: boolean;
  pauseAt: PressurePausePolicy;
  updatedAt: number;
}

let runtimeState: PressureRuntimeSnapshot = {
  level: 'normal',
  checkpointEveryStep: false,
  autoPauseActive: false,
  pauseAt: 'critical',
  memFreeRatio: 1,
  cpuPct: 0,
  updatedAt: 0,
};

/** 后台哨兵每轮更新；任务循环只读这份轻量状态，不再自行采样。 */
export function updatePressureRuntime(
  level: PressureLevel,
  sample: PressureSample,
  now: number = Date.now(),
  pauseAt: PressurePausePolicy = runtimeState.pauseAt,
): PressureRuntimeSnapshot {
  // 自动暂停带恢复滞回：默认 critical 暂停后，降到 warn 仍不立刻放行，必须回到 normal。
  // 这样机器刚缓过来时不会因为一个 warn 采样又立刻把任务按回去。
  const reached = pauseLevelReached(level, pauseAt);
  const latched = runtimeState.autoPauseActive && level !== 'normal';
  runtimeState = {
    level,
    checkpointEveryStep: level !== 'normal',
    autoPauseActive: reached || latched,
    pauseAt,
    memFreeRatio: sample.memFreeRatio,
    cpuPct: sample.cpuPct,
    updatedAt: now,
  };
  return getPressureRuntime();
}

export function getPressureRuntime(): PressureRuntimeSnapshot {
  return { ...runtimeState };
}

export function shouldCheckpointEveryStep(): boolean {
  return runtimeState.checkpointEveryStep;
}

export function shouldPauseTasksForPressure(): boolean {
  return runtimeState.autoPauseActive;
}

export function resetPressureRuntime(): void {
  runtimeState = {
    level: 'normal',
    checkpointEveryStep: false,
    autoPauseActive: false,
    pauseAt: 'critical',
    memFreeRatio: 1,
    cpuPct: 0,
    updatedAt: 0,
  };
}

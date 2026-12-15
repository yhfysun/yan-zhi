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

// Game Pilot · 动作协议校验与延迟统计（纯函数，便于单测）
import {
  ACTION_SLICES,
  ACTION_SLICE_MS,
  type GameAction,
  type GameStep,
  type LatencyStats,
} from './types.js';

const MAX_ACTIONS_PER_STEP = 8;
const MAX_SLICES = 12;
const MAX_MOVE_DELTA = 400;
const MAX_WAIT_MS = 1_000;
const MAX_KEYS = 4;

/** 组合键黑名单：与 computer-use 保持一致的最小集，Game Pilot 不允许系统级组合。 */
const BLOCKED_KEYS = new Set(['win', 'meta', 'super', 'lwin', 'cmd']);

export interface ValidationResult {
  ok: boolean;
  reason?: string;
  step?: GameStep;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * 整步校验：任何一项不合法都整步丢弃，绝不部分执行（方案第六节硬约束）。
 * 返回值里的 step 是已归一化的副本，调用方只执行它。
 */
export function validateStep(raw: unknown): ValidationResult {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'step 不是对象' };
  const input = raw as Record<string, unknown>;
  const actions = input.actions;
  if (!Array.isArray(actions) || actions.length === 0) return { ok: false, reason: 'actions 为空' };
  if (actions.length > MAX_ACTIONS_PER_STEP) return { ok: false, reason: `actions 超过 ${MAX_ACTIONS_PER_STEP} 个` };

  const normalized: GameAction[] = [];
  for (const item of actions) {
    if (!item || typeof item !== 'object') return { ok: false, reason: 'action 不是对象' };
    const action = item as Record<string, unknown>;
    const type = String(action.type || '');
    if (type === 'mouse_move') {
      const dx = Number(action.dx);
      const dy = Number(action.dy);
      if (!isFiniteNumber(dx) || !isFiniteNumber(dy)) return { ok: false, reason: 'mouse_move 缺少 dx/dy' };
      if (Math.abs(dx) > MAX_MOVE_DELTA || Math.abs(dy) > MAX_MOVE_DELTA) {
        return { ok: false, reason: `mouse_move 位移超过 ${MAX_MOVE_DELTA}` };
      }
      const slices = action.slices === undefined ? ACTION_SLICES : Number(action.slices);
      const sliceMs = action.sliceMs === undefined ? ACTION_SLICE_MS : Number(action.sliceMs);
      if (!Number.isInteger(slices) || slices < 1 || slices > MAX_SLICES) return { ok: false, reason: 'slices 非法' };
      if (!isFiniteNumber(sliceMs) || sliceMs < 8 || sliceMs > 100) return { ok: false, reason: 'sliceMs 非法' };
      normalized.push({ type: 'mouse_move', dx, dy, slices, sliceMs });
      continue;
    }
    if (type === 'mouse_button') {
      const button = String(action.button || 'left');
      if (button !== 'left' && button !== 'right' && button !== 'middle') return { ok: false, reason: 'button 非法' };
      if (typeof action.down !== 'boolean') return { ok: false, reason: 'down 必须是布尔值' };
      normalized.push({ type: 'mouse_button', button, down: action.down });
      continue;
    }
    if (type === 'key') {
      if (!Array.isArray(action.keys) || action.keys.length === 0) return { ok: false, reason: 'keys 为空' };
      if (action.keys.length > MAX_KEYS) return { ok: false, reason: `keys 超过 ${MAX_KEYS} 个` };
      const keys = action.keys.map((k) => String(k).trim().toLowerCase()).filter(Boolean);
      if (!keys.length) return { ok: false, reason: 'keys 为空' };
      if (keys.some((k) => BLOCKED_KEYS.has(k))) return { ok: false, reason: '系统级组合键被拒绝' };
      if (typeof action.down !== 'boolean') return { ok: false, reason: 'down 必须是布尔值' };
      normalized.push({ type: 'key', keys, down: action.down });
      continue;
    }
    if (type === 'wait') {
      const ms = Number(action.ms);
      if (!isFiniteNumber(ms) || ms < 0 || ms > MAX_WAIT_MS) return { ok: false, reason: 'wait 时长非法' };
      normalized.push({ type: 'wait', ms });
      continue;
    }
    return { ok: false, reason: `未知动作类型: ${type}` };
  }

  const step: GameStep = {
    actions: normalized,
    ...(typeof input.thought === 'string' ? { thought: input.thought.slice(0, 500) } : {}),
    ...(typeof input.done === 'boolean' ? { done: input.done } : {}),
    ...(typeof input.stuck === 'boolean' ? { stuck: input.stuck } : {}),
  };
  return { ok: true, step };
}

export function createLatencyStats(): LatencyStats {
  return { n: 0, p50: 0, p95: 0, max: 0, mean: 0 };
}

/** 增量统计：保留样本上限，避免长时间运行把内存吃满（10 分钟 5Hz ≈ 3000 步）。 */
export class LatencyTracker {
  private samples: number[] = [];
  private sum = 0;

  constructor(private readonly capacity = 4_000) {}

  add(value: number): void {
    if (!Number.isFinite(value)) return;
    this.samples.push(value);
    this.sum += value;
    if (this.samples.length > this.capacity) {
      this.sum -= this.samples.shift() ?? 0;
    }
  }

  get count(): number {
    return this.samples.length;
  }

  stats(): LatencyStats | null {
    const n = this.samples.length;
    if (!n) return null;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const pick = (p: number): number => sorted[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))];
    return {
      n,
      p50: round(pick(0.5)),
      p95: round(pick(0.95)),
      max: round(sorted[n - 1]),
      mean: round(this.sum / n),
    };
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

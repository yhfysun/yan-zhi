// Game Pilot · 契约类型（对齐 docs/AI游戏Agent融合方案-2026-12-08.md 第六节会话契约）
//
// 纪律：
//   - 动作协议是唯一执行入口；非法动作整步丢弃，绝不部分执行。
//   - 延迟口径统一用毫秒，预算常量集中在 BUDGET，避免各模块各写一份 200。

/** 端到端单步硬预算：超过即视为体验退化 */
export const STEP_BUDGET_MS = 200;
/** 观察频率：5Hz */
export const OBSERVE_INTERVAL_MS = 200;
/** 动作切片：30Hz = 6 × 33ms */
export const ACTION_SLICES = 6;
export const ACTION_SLICE_MS = 33;
/** 急停后必须停止发动作并释放按键的上限 */
export const PANIC_RELEASE_MS = 500;
/** 采集目标分辨率（Lumine 2 训练口径） */
export const CAPTURE_WIDTH = 1280;
export const CAPTURE_HEIGHT = 720;

export type GamePilotPhase =
  | 'created'
  | 'preflight'
  | 'ready'
  | 'arming'
  | 'running'
  | 'paused'
  | 'user_takeover'
  | 'stopping'
  | 'ended'
  | 'failed';

export type GamePilotMode = 'adaptive' | 'instant';

export type InferenceKind = 'mock' | 'scripted' | 'lumine-http';

export interface GameWindow {
  hwnd: number;
  pid: number;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  minimized: boolean;
}

/** 模型输出的单步动作。字段刻意保持扁平，便于做整体合法性校验。 */
export type GameAction =
  | { type: 'mouse_move'; dx: number; dy: number; slices?: number; sliceMs?: number }
  | { type: 'mouse_button'; button: 'left' | 'right' | 'middle'; down: boolean }
  | { type: 'key'; keys: string[]; down: boolean }
  | { type: 'wait'; ms: number };

export interface GameStep {
  /** 模型思考摘要（只留摘要，不留原始帧） */
  thought?: string;
  actions: GameAction[];
  /** 模型自评是否已完成目标 */
  done?: boolean;
  /** 模型自评卡住 */
  stuck?: boolean;
}

export interface CaptureResult {
  jpeg: Buffer;
  srcWidth: number;
  srcHeight: number;
  grabMs: number;
  scaleMs: number;
  encodeMs: number;
  totalMs: number;
  foregroundHwnd: number;
}

export interface InputResult {
  sent: number;
  totalMs: number;
  stepMs: number[];
}

export interface LatencyStats {
  n: number;
  p50: number;
  p95: number;
  max: number;
  mean: number;
}

export interface StepRecord {
  index: number;
  at: number;
  captureMs: number;
  inferMs: number;
  inputMs: number;
  totalMs: number;
  overBudget: boolean;
  thought?: string;
  actions: number;
  droppedReason?: string;
}

export type StopReason =
  | 'user_stop'
  | 'panic'
  | 'focus_lost'
  | 'window_lost'
  | 'infer_timeout'
  | 'infer_error'
  | 'budget_exceeded'
  | 'goal_done'
  | 'stuck'
  | 'channel_lost'
  | 'error';

export interface RunRecord {
  sessionId: string;
  goal: string;
  mode: GamePilotMode;
  inference: InferenceKind;
  startedAt: number;
  endedAt: number | null;
  stopReason: StopReason | null;
  steps: number;
  droppedSteps: number;
  overBudgetSteps: number;
  focusLossCount: number;
  capture: LatencyStats | null;
  infer: LatencyStats | null;
  input: LatencyStats | null;
  endToEnd: LatencyStats | null;
  lastThought: string;
  /** 工作室场景写回 game_evidence 的证据 ID */
  evidenceId: string | null;
}

export interface GamePilotSessionView {
  id: string;
  phase: GamePilotPhase;
  goal: string;
  mode: GamePilotMode;
  inference: InferenceKind;
  window: GameWindow | null;
  projectId: string | null;
  revision: number | null;
  createdAt: number;
  updatedAt: number;
  error: string | null;
  record: RunRecord;
}

export interface PreflightReport {
  ok: boolean;
  blockers: string[];
  warnings: string[];
  window: GameWindow | null;
  inference: { kind: InferenceKind; healthy: boolean; detail?: string };
  /** 本机采集开销实测：决定 200ms 预算里还剩多少给推理 */
  captureProbeMs: number | null;
  remainingForInferenceMs: number | null;
}

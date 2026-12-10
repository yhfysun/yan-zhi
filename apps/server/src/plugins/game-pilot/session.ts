// Game Pilot · 会话状态机与单写者租约（方案第六节）
//
//   created -> preflight -> ready -> arming -> running
//   running -> paused -> running
//   running -> user_takeover -> paused -> running
//   any -> stopping -> ended | failed
//
// 硬约束落点：
//   - 一个窗口同一时间只能有一个 AI 输入写者  -> acquireLease / releaseLease
//   - 离开 running 必须释放全部按键            -> onLeaveRunning 钩子（由协调器执行真实释放）
//   - 旧截图/旧坐标/旧焦点不跨状态复用          -> 进入 running 时清空 observation
import { randomUUID } from 'node:crypto';
import type {
  GamePilotMode,
  GamePilotPhase,
  GamePilotSessionView,
  GameWindow,
  InferenceKind,
  RunRecord,
  StopReason,
} from './types.js';

export class GamePilotError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'GamePilotError';
  }
}

/** 允许的状态迁移表：不在表里的迁移一律拒绝。 */
const TRANSITIONS: Record<GamePilotPhase, GamePilotPhase[]> = {
  created: ['preflight', 'stopping', 'failed'],
  preflight: ['ready', 'stopping', 'failed'],
  ready: ['arming', 'stopping', 'failed'],
  arming: ['running', 'paused', 'stopping', 'failed'],
  running: ['paused', 'user_takeover', 'stopping', 'failed'],
  paused: ['arming', 'running', 'stopping', 'failed'],
  user_takeover: ['paused', 'stopping', 'failed'],
  stopping: ['ended', 'failed'],
  ended: [],
  failed: [],
};

/** 离开这些状态时必须先释放全部按键与鼠标按钮。 */
const LEAVE_RUNNING: GamePilotPhase[] = ['paused', 'user_takeover', 'stopping', 'failed'];

export interface GamePilotSession {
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
  /** 当前观察版本：每次采集递增，跨状态复用会被判为陈旧 */
  observationVersion: number;
  record: RunRecord;
}

export interface SessionCreateInput {
  goal: string;
  mode?: GamePilotMode;
  inference?: InferenceKind;
  projectId?: string;
  revision?: number;
  now?: number;
}

export class GamePilotSessionStore {
  private readonly sessions = new Map<string, GamePilotSession>();
  private readonly leases = new Map<number, string>();

  create(input: SessionCreateInput): GamePilotSession {
    const goal = String(input.goal || '').trim();
    if (!goal) throw new GamePilotError('invalid-goal', '本次目标不能为空');
    const at = Number.isFinite(input.now) ? Number(input.now) : Date.now();
    const id = `gpilot_${randomUUID().replace(/-/g, '')}`;
    const session: GamePilotSession = {
      id,
      phase: 'created',
      goal,
      mode: input.mode === 'instant' ? 'instant' : 'adaptive',
      inference: input.inference ?? 'mock',
      window: null,
      projectId: input.projectId ?? null,
      revision: input.revision ?? null,
      createdAt: at,
      updatedAt: at,
      error: null,
      observationVersion: 0,
      record: {
        sessionId: id,
        goal,
        mode: input.mode === 'instant' ? 'instant' : 'adaptive',
        inference: input.inference ?? 'mock',
        startedAt: 0,
        endedAt: null,
        stopReason: null,
        steps: 0,
        droppedSteps: 0,
        overBudgetSteps: 0,
        focusLossCount: 0,
        capture: null,
        infer: null,
        input: null,
        endToEnd: null,
        lastThought: '',
        evidenceId: null,
      },
    };
    this.sessions.set(id, session);
    return this.copy(session);
  }

  get(sessionId: string): GamePilotSession | null {
    const session = this.sessions.get(String(sessionId));
    return session ? this.copy(session) : null;
  }

  require(sessionId: string): GamePilotSession {
    const session = this.sessions.get(String(sessionId));
    if (!session) throw new GamePilotError('session-not-found', `会话不存在：${sessionId}`);
    return session;
  }

  list(): GamePilotSession[] {
    return [...this.sessions.values()].map((s) => this.copy(s));
  }

  /** 绑定目标窗口并申请单写者租约；已有别的会话占用同一窗口时直接拒绝。 */
  bindWindow(sessionId: string, window: GameWindow, now = Date.now()): GamePilotSession {
    const session = this.require(sessionId);
    if (session.phase !== 'preflight' && session.phase !== 'ready') {
      throw new GamePilotError('invalid-transition', `当前状态 ${session.phase} 不能绑定窗口`);
    }
    if (window.minimized) throw new GamePilotError('window-minimized', '目标窗口已最小化');
    const holder = this.leases.get(window.hwnd);
    if (holder && holder !== session.id) {
      throw new GamePilotError('window-busy', '该窗口已有另一个 AI 控制会话', { activeSessionId: holder });
    }
    this.leases.set(window.hwnd, session.id);
    session.window = { ...window };
    session.observationVersion = 0;
    session.updatedAt = now;
    return this.copy(session);
  }

  /** 状态迁移。离开 running 时返回 needRelease=true，由协调器负责真实释放按键。 */
  transition(
    sessionId: string,
    next: GamePilotPhase,
    options: { now?: number; reason?: StopReason; error?: string } = {},
  ): { session: GamePilotSession; needRelease: boolean } {
    const session = this.require(sessionId);
    const at = Number.isFinite(options.now) ? Number(options.now) : Date.now();
    if (session.phase === next) return { session: this.copy(session), needRelease: false };
    const allowed = TRANSITIONS[session.phase] ?? [];
    if (!allowed.includes(next)) {
      throw new GamePilotError(
        'invalid-transition',
        `不能从 ${session.phase} 进入 ${next}`,
        { from: session.phase, to: next },
      );
    }
    const needRelease = LEAVE_RUNNING.includes(next) && (session.phase === 'running' || session.phase === 'arming');
    session.phase = next;
    session.updatedAt = at;
    if (next === 'running') {
      // 旧截图/旧坐标/旧焦点一律作废
      session.observationVersion = 0;
      if (!session.record.startedAt) session.record.startedAt = at;
    }
    if (next === 'ended' || next === 'failed') {
      session.record.endedAt = at;
      session.record.stopReason = options.reason ?? session.record.stopReason ?? 'error';
      if (options.error) session.error = options.error;
      this.releaseLease(session);
    }
    return { session: this.copy(session), needRelease };
  }

  /** 停止：any -> stopping -> ended|failed 的统一入口。 */
  stop(sessionId: string, reason: StopReason, error?: string, now = Date.now()): GamePilotSession {
    const session = this.require(sessionId);
    if (session.phase === 'ended' || session.phase === 'failed') return this.copy(session);
    if (session.phase !== 'stopping') this.transition(sessionId, 'stopping', { now, reason });
    const terminal = error ? 'failed' : 'ended';
    return this.transition(sessionId, terminal, { now, reason, error }).session;
  }

  bumpObservation(sessionId: string): number {
    const session = this.require(sessionId);
    session.observationVersion += 1;
    return session.observationVersion;
  }

  releaseLease(session: GamePilotSession): void {
    if (!session.window) return;
    if (this.leases.get(session.window.hwnd) === session.id) this.leases.delete(session.window.hwnd);
  }

  /** 应用退出/插件关闭时统一清理：全部会话落到 ended 并归还租约。 */
  endAll(reason: StopReason = 'channel_lost', now = Date.now()): number {
    let ended = 0;
    for (const session of this.sessions.values()) {
      if (session.phase === 'ended' || session.phase === 'failed') continue;
      session.phase = 'ended';
      session.updatedAt = now;
      session.record.endedAt = now;
      session.record.stopReason = reason;
      this.releaseLease(session);
      ended += 1;
    }
    return ended;
  }

  view(session: GamePilotSession): GamePilotSessionView {
    return {
      id: session.id,
      phase: session.phase,
      goal: session.goal,
      mode: session.mode,
      inference: session.inference,
      window: session.window ? { ...session.window } : null,
      projectId: session.projectId,
      revision: session.revision,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      error: session.error,
      record: { ...session.record },
    };
  }

  private copy(session: GamePilotSession): GamePilotSession {
    return {
      ...session,
      window: session.window ? { ...session.window } : null,
      record: { ...session.record },
    };
  }
}

// Game Pilot · 协调器（方案第四节 Coordinator）
//
// 负责产品级生命周期，不跑模型：
//   预检 / 倒计时 / 运行循环 / 暂停 / 用户接管 / 停止 / 统一清理 / 运行记录 / 证据写回
//
// 硬约束（方案第六节）在循环里的落点：
//   - 单写者租约由 SessionStore.bindWindow 保证
//   - 任何离开 running 的路径先 releaseAll()
//   - 每次采集都重新取窗口矩形与前台焦点，不复用上一轮
//   - 非法动作整步丢弃
//   - 推理超时 / 焦点变化 / 断线立即停止发后续动作
import {
  CAPTURE_HEIGHT,
  CAPTURE_WIDTH,
  OBSERVE_INTERVAL_MS,
  STEP_BUDGET_MS,
  type GamePilotSessionView,
  type InferenceKind,
  type PreflightReport,
  type StopReason,
} from './types.js';
import { GamePilotError, GamePilotSessionStore } from './session.js';
import { LatencyTracker, validateStep } from './protocol.js';
import {
  GameCaptureAdapter,
  GameInputAdapter,
  GameWindowAdapter,
  ScriptedInferenceAdapter,
  LumineHttpInferenceAdapter,
  createResidentChannel,
  type GameInferenceAdapter,
  type ResidentChannel,
  type ScriptedStep,
} from './adapters.js';
import { insertGameEvidence, getGameProject } from '../../services/game-project-store.js';

/** 采集吃掉预算上限：超过即无法满足 200ms 红线，直接阻止启动。 */
const CAPTURE_BLOCKER_MS = 120;
/** 官方参考推理均值：剩余预算低于它时给出警告而非阻止。 */
const REFERENCE_INFER_MS = 136;
/** 连续超预算步数达到该阈值即自动暂停（方案第九节：超预算自动降级为暂停）。 */
const OVER_BUDGET_STREAK = 5;

export interface CoordinatorOptions {
  channel?: ResidentChannel;
  inference?: GameInferenceAdapter;
  /** 启动倒计时（方案第五节：5 秒） */
  armingMs?: number;
  /** 单次运行最长时长，防止无人值守跑飞 */
  maxRunMs?: number;
}

export interface CreateSessionInput {
  goal: string;
  mode?: 'adaptive' | 'instant';
  inference?: InferenceKind;
  projectId?: string;
  revision?: number;
  lumine?: { baseUrl: string; model?: string; token?: string };
  script?: ScriptedStep[];
}

interface Runtime {
  inference: GameInferenceAdapter;
  capture: LatencyTracker;
  infer: LatencyTracker;
  input: LatencyTracker;
  endToEnd: LatencyTracker;
  overBudgetStreak: number;
  lastFeedback: string;
  abort: boolean;
  loop: Promise<void> | null;
  lastFrame: Buffer | null;
}

export class GamePilotCoordinator {
  readonly sessions = new GamePilotSessionStore();
  private readonly channel: ResidentChannel;
  private readonly windows: GameWindowAdapter;
  private readonly capture: GameCaptureAdapter;
  private readonly input: GameInputAdapter;
  private readonly runtimes = new Map<string, Runtime>();
  private readonly armingMs: number;
  private readonly maxRunMs: number;
  private channelLost = false;

  constructor(private readonly options: CoordinatorOptions = {}) {
    this.channel = options.channel ?? createResidentChannel();
    this.windows = new GameWindowAdapter(this.channel);
    this.capture = new GameCaptureAdapter(this.channel, { width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT });
    this.input = new GameInputAdapter(this.channel);
    this.armingMs = Math.max(0, Number(options.armingMs ?? 5_000));
    this.maxRunMs = Math.max(10_000, Number(options.maxRunMs ?? 10 * 60_000));
    this.channel.onExit = () => {
      // 通道断了：所有会话必须落到终态并归还租约，绝不残留按键
      this.channelLost = true;
      this.sessions.endAll('channel_lost');
      this.runtimes.clear();
    };
  }

  // -------------------------------------------------------------------------
  // 创建与预检
  // -------------------------------------------------------------------------
  createSession(input: CreateSessionInput): GamePilotSessionView {
    const inference = input.inference ?? (input.lumine ? 'lumine-http' : 'scripted');
    const session = this.sessions.create({
      goal: input.goal,
      mode: input.mode,
      inference,
      projectId: input.projectId,
      revision: input.revision,
    });
    this.runtimes.set(session.id, {
      inference: this.options.inference ?? this.buildInference(inference, input),
      capture: new LatencyTracker(),
      infer: new LatencyTracker(),
      input: new LatencyTracker(),
      endToEnd: new LatencyTracker(),
      overBudgetStreak: 0,
      lastFeedback: '',
      abort: false,
      loop: null,
      lastFrame: null,
    });
    return this.sessions.view(session);
  }

  private buildInference(kind: InferenceKind, input: CreateSessionInput): GameInferenceAdapter {
    if (kind === 'lumine-http') {
      if (!input.lumine?.baseUrl) throw new GamePilotError('invalid-inference', 'lumine-http 需要 baseUrl');
      return new LumineHttpInferenceAdapter(input.lumine);
    }
    return new ScriptedInferenceAdapter(input.script, kind === 'mock' ? 'mock' : 'scripted');
  }

  /** 预检：窗口 / 焦点 / 推理健康 / 本机采集开销。无法满足预算时直接阻止启动。 */
  async preflight(sessionId: string, query: { hwnd?: number; title?: string }): Promise<PreflightReport> {
    const session = this.sessions.require(sessionId);
    const runtime = this.requireRuntime(sessionId);
    const blockers: string[] = [];
    const warnings: string[] = [];
    if (this.channelLost) blockers.push('常驻输入通道已断开，请重启应用后再试');

    this.sessions.transition(sessionId, 'preflight');

    let window = null;
    try {
      window = await this.windows.pick(query);
      if (window.minimized) blockers.push('目标窗口已最小化');
      this.sessions.bindWindow(sessionId, window);
    } catch (err) {
      blockers.push(String((err as Error)?.message || err));
    }

    const health = await runtime.inference.health();
    if (!health.healthy) blockers.push(`推理服务不可用：${health.detail ?? '未知原因'}`);

    let captureProbeMs: number | null = null;
    if (window) {
      try {
        const probe = await this.capture.capture(window.hwnd);
        captureProbeMs = probe.totalMs;
        runtime.capture.add(probe.totalMs);
        if (probe.foregroundHwnd !== window.hwnd) warnings.push('目标窗口不在前台，启动时会自动聚焦');
      } catch (err) {
        blockers.push(`采集探测失败：${String((err as Error)?.message || err)}`);
      }
    }

    const remaining = captureProbeMs == null ? null : Math.round((STEP_BUDGET_MS - captureProbeMs) * 100) / 100;
    if (captureProbeMs != null && captureProbeMs >= CAPTURE_BLOCKER_MS) {
      blockers.push(`本机采集耗时 ${captureProbeMs}ms，200ms 预算内已无推理余量，需先优化采集通道`);
    } else if (remaining != null && remaining < REFERENCE_INFER_MS) {
      warnings.push(`留给推理的预算仅 ${remaining}ms，低于参考环境均值 ${REFERENCE_INFER_MS}ms，实时体验可能不达标`);
    }

    const report: PreflightReport = {
      ok: blockers.length === 0,
      blockers,
      warnings,
      window,
      inference: { kind: runtime.inference.kind, healthy: health.healthy, detail: health.detail },
      captureProbeMs,
      remainingForInferenceMs: remaining,
    };
    if (report.ok) this.sessions.transition(sessionId, 'ready');
    else this.sessions.transition(sessionId, 'failed', { reason: 'error', error: blockers.join('；') });
    return report;
  }

  // -------------------------------------------------------------------------
  // 运行
  // -------------------------------------------------------------------------
  /** 进入 arming 并在倒计时结束后自动进入 running。倒计时期间用户可取消。 */
  async start(sessionId: string): Promise<GamePilotSessionView> {
    const session = this.sessions.require(sessionId);
    const runtime = this.requireRuntime(sessionId);
    if (session.phase !== 'ready' && session.phase !== 'paused') {
      throw new GamePilotError('invalid-transition', `当前状态 ${session.phase} 不能启动`);
    }
    if (!session.window) throw new GamePilotError('window-required', '请先完成预检并绑定窗口');
    if (this.channelLost) throw new GamePilotError('channel-lost', '常驻输入通道已断开');

    this.sessions.transition(sessionId, 'arming');
    if (this.armingMs > 0) await new Promise((resolve) => setTimeout(resolve, this.armingMs));
    // 倒计时期间可能已被暂停/停止
    const afterArming = this.sessions.require(sessionId);
    if (afterArming.phase !== 'arming') return this.sessions.view(afterArming);

    await this.windows.focus(session.window.hwnd);
    await runtime.inference.reset().catch(() => undefined);
    runtime.abort = false;
    runtime.overBudgetStreak = 0;
    this.sessions.transition(sessionId, 'running');
    runtime.loop = this.runLoop(sessionId).catch(() => undefined);
    return this.sessions.view(this.sessions.require(sessionId));
  }

  private async runLoop(sessionId: string): Promise<void> {
    const runtime = this.requireRuntime(sessionId);
    const startedAt = Date.now();
    let stepIndex = 0;

    while (!runtime.abort) {
      const session = this.sessions.get(sessionId);
      if (!session || session.phase !== 'running' || !session.window) break;
      if (Date.now() - startedAt > this.maxRunMs) {
        await this.stop(sessionId, 'error', '超过单次运行最长时长');
        return;
      }

      const tickStart = Date.now();
      const stop = await this.runStep(sessionId, runtime, stepIndex);
      stepIndex += 1;
      if (stop) return;

      // 5Hz 节拍：不足 200ms 就补齐，超了就立刻进入下一步（延迟已经超预算，不雪上加霜）
      const elapsed = Date.now() - tickStart;
      if (elapsed < OBSERVE_INTERVAL_MS) {
        await new Promise((resolve) => setTimeout(resolve, OBSERVE_INTERVAL_MS - elapsed));
      }
    }
  }

  /** 执行一步。返回 true 表示循环应当结束。 */
  private async runStep(sessionId: string, runtime: Runtime, stepIndex: number): Promise<boolean> {
    const session = this.sessions.require(sessionId);
    const window = session.window;
    if (!window) return true;
    const record = session.record;

    // 1) 采集（每轮重新取窗口矩形与前台焦点，不复用上一轮）
    let frame;
    try {
      frame = await this.capture.capture(window.hwnd);
    } catch (err) {
      await this.stop(sessionId, 'window_lost', String((err as Error)?.message || err));
      return true;
    }
    runtime.capture.add(frame.totalMs);
    runtime.lastFrame = frame.jpeg;

    if (frame.foregroundHwnd !== window.hwnd) {
      record.focusLossCount += 1;
      // 焦点丢失：立刻释放按键并暂停，AI 绝不能操作其他应用
      await this.pause(sessionId, 'focus_lost');
      return true;
    }

    // 2) 推理
    const inferStart = Date.now();
    let raw: unknown;
    try {
      raw = await runtime.inference.infer({
        goal: session.goal,
        mode: session.mode,
        frame: frame.jpeg,
        stepIndex,
        lastFeedback: runtime.lastFeedback || undefined,
      });
    } catch (err) {
      const reason: StopReason = /timeout|超时/i.test(String((err as Error)?.message)) ? 'infer_timeout' : 'infer_error';
      await this.stop(sessionId, reason, String((err as Error)?.message || err));
      return true;
    }
    const inferMs = Date.now() - inferStart;
    runtime.infer.add(inferMs);

    // 3) 校验：非法动作整步丢弃，不部分执行
    const validated = validateStep(raw);
    if (!validated.ok || !validated.step) {
      record.droppedSteps += 1;
      runtime.lastFeedback = `上一步被丢弃：${validated.reason ?? '非法动作'}`;
      record.lastThought = runtime.lastFeedback;
      return false;
    }
    const step = validated.step;
    record.steps += 1;
    if (step.thought) record.lastThought = step.thought;

    // 4) 输入
    const inputStart = Date.now();
    for (const action of step.actions) {
      if (runtime.abort || this.sessions.require(sessionId).phase !== 'running') break;
      try {
        const result = await this.input.execute(action);
        runtime.input.add(result.totalMs);
      } catch (err) {
        await this.stop(sessionId, 'channel_lost', String((err as Error)?.message || err));
        return true;
      }
    }
    const inputMs = Date.now() - inputStart;

    // 5) 预算与降级
    const totalMs = frame.totalMs + inferMs + inputMs;
    runtime.endToEnd.add(totalMs);
    const overBudget = totalMs > STEP_BUDGET_MS;
    if (overBudget) {
      record.overBudgetSteps += 1;
      runtime.overBudgetStreak += 1;
    } else {
      runtime.overBudgetStreak = 0;
    }
    if (runtime.overBudgetStreak >= OVER_BUDGET_STREAK) {
      await this.pause(sessionId, 'budget_exceeded');
      return true;
    }

    if (step.done) {
      await this.stop(sessionId, 'goal_done');
      return true;
    }
    if (step.stuck) {
      await this.stop(sessionId, 'stuck');
      return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // 暂停 / 接管 / 停止
  // -------------------------------------------------------------------------
  async pause(sessionId: string, reason: StopReason = 'user_stop'): Promise<GamePilotSessionView> {
    const session = this.sessions.require(sessionId);
    if (session.phase !== 'running' && session.phase !== 'arming') return this.sessions.view(session);
    const runtime = this.requireRuntime(sessionId);
    runtime.abort = true;
    const { needRelease } = this.sessions.transition(sessionId, 'paused', { reason });
    if (needRelease) await this.safeRelease();
    this.flushStats(sessionId, runtime, reason);
    return this.sessions.view(this.sessions.require(sessionId));
  }

  /** 用户接管：冻结 AI 输入并释放全部按键；归还后回到 paused，由用户决定是否继续。 */
  async takeover(sessionId: string): Promise<GamePilotSessionView> {
    const session = this.sessions.require(sessionId);
    if (session.phase !== 'running') throw new GamePilotError('invalid-transition', `当前状态 ${session.phase} 不能接管`);
    const runtime = this.requireRuntime(sessionId);
    runtime.abort = true;
    const { needRelease } = this.sessions.transition(sessionId, 'user_takeover');
    if (needRelease) await this.safeRelease();
    return this.sessions.view(this.sessions.require(sessionId));
  }

  async returnControl(sessionId: string): Promise<GamePilotSessionView> {
    const session = this.sessions.require(sessionId);
    if (session.phase !== 'user_takeover') {
      throw new GamePilotError('invalid-transition', `当前状态 ${session.phase} 没有接管中的会话`);
    }
    this.sessions.transition(sessionId, 'paused');
    return this.sessions.view(this.sessions.require(sessionId));
  }

  /** 停止：any -> stopping -> ended|failed，并写回运行记录与工作室证据。 */
  async stop(sessionId: string, reason: StopReason = 'user_stop', error?: string): Promise<GamePilotSessionView> {
    const session = this.sessions.require(sessionId);
    const runtime = this.runtimes.get(sessionId);
    if (runtime) runtime.abort = true;
    const wasActive = session.phase === 'running' || session.phase === 'arming';
    if (wasActive) await this.safeRelease();
    this.sessions.stop(sessionId, reason, error);
    if (runtime) {
      this.flushStats(sessionId, runtime, reason);
      await this.writeEvidence(sessionId, reason, error);
    }
    return this.sessions.view(this.sessions.require(sessionId));
  }

  /** 全局急停：不问原因，立刻释放按键并结束所有会话。 */
  async panic(): Promise<number> {
    let stopped = 0;
    for (const session of this.sessions.list()) {
      if (session.phase === 'ended' || session.phase === 'failed') continue;
      await this.stop(session.id, 'panic').catch(() => undefined);
      stopped += 1;
    }
    await this.safeRelease();
    return stopped;
  }

  /** 应用退出 / 插件关闭：统一清理，不留覆盖层、输入租约与临时帧。 */
  async shutdown(): Promise<void> {
    await this.panic().catch(() => undefined);
    this.runtimes.clear();
    try { this.channel.stop(); } catch { /* 已停止 */ }
  }

  getSession(sessionId: string): GamePilotSessionView | null {
    const session = this.sessions.get(sessionId);
    return session ? this.sessions.view(session) : null;
  }

  listSessions(): GamePilotSessionView[] {
    return this.sessions.list().map((s) => this.sessions.view(s));
  }

  async listWindows(): Promise<{ windows: Array<{ hwnd: number; title: string; pid: number }>; foregroundHwnd: number }> {
    const { windows, foregroundHwnd } = await this.windows.list();
    return { windows: windows.map((w) => ({ hwnd: w.hwnd, title: w.title, pid: w.pid })), foregroundHwnd };
  }

  // -------------------------------------------------------------------------
  // 内部
  // -------------------------------------------------------------------------
  private requireRuntime(sessionId: string): Runtime {
    const runtime = this.runtimes.get(String(sessionId));
    if (!runtime) throw new GamePilotError('session-not-found', `会话不存在：${sessionId}`);
    return runtime;
  }

  private async safeRelease(): Promise<void> {
    try {
      await this.input.releaseAll();
    } catch {
      // 释放失败不能吞掉：通道已不可用时靠 onExit 兜底结束会话
    }
  }

  private flushStats(sessionId: string, runtime: Runtime, reason: StopReason): void {
    const session = this.sessions.require(sessionId);
    session.record.capture = runtime.capture.stats();
    session.record.infer = runtime.infer.stats();
    session.record.input = runtime.input.stats();
    session.record.endToEnd = runtime.endToEnd.stats();
    if (!session.record.stopReason) session.record.stopReason = reason;
  }

  /** 工作室场景：把运行结果写回 game_evidence（kind=playtest），不改工程源码。 */
  private async writeEvidence(sessionId: string, reason: StopReason, error?: string): Promise<void> {
    const session = this.sessions.require(sessionId);
    if (!session.projectId) return;
    try {
      const project = getGameProject(session.projectId);
      if (!project) return;
      const revision = session.revision ?? project.currentRevision;
      const endToEnd = session.record.endToEnd;
      const diagnostics = [
        ...(error ? [{ code: 'game-pilot-error', message: error }] : []),
        ...(endToEnd && endToEnd.p95 > STEP_BUDGET_MS
          ? [{ code: 'latency-over-budget', message: `端到端 P95 ${endToEnd.p95}ms 超过 ${STEP_BUDGET_MS}ms` }]
          : []),
        ...(session.record.focusLossCount > 0
          ? [{ code: 'focus-lost', message: `焦点丢失 ${session.record.focusLossCount} 次` }]
          : []),
        ...(session.record.droppedSteps > 0
          ? [{ code: 'dropped-steps', message: `丢弃非法动作 ${session.record.droppedSteps} 步` }]
          : []),
      ];
      const evidence = insertGameEvidence({
        projectId: session.projectId,
        revision,
        kind: 'playtest',
        status: error ? 'failed' : reason === 'goal_done' ? 'passed' : 'cancelled',
        inputHash: `game-pilot:${session.id}`,
        artifacts: [],
        diagnostics,
      });
      session.record.evidenceId = evidence.id;
    } catch {
      // 证据写回失败不影响会话收尾
    }
  }
}

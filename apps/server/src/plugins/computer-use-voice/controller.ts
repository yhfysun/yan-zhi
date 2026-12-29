import { randomUUID } from 'node:crypto';
import { pickUniqueControlWindow, type ControlWindow } from '../computer-control-session.js';
import {
  normalizeVoiceMode,
  parseInstantVoiceCommand,
  parseVoiceActionDecision,
  parseVoicePlan,
  requiresUiConfirmation,
  validateVoiceTaskId,
  VoiceControlError,
  type VoiceControlMode,
  type VoiceGuideHighlight,
  type VoicePlanAction,
  type VoiceTargetWindow,
  type VoiceTask,
  type VoiceUiNode,
} from './policy.js';

export interface VoiceObservation {
  nodes: VoiceUiNode[];
  screenshot?: { file: string; width?: number; height?: number };
  /** Pixel-content hash used to upload only a changed target-window frame. */
  frameHash?: string;
}

export interface VoiceControlDeps {
  now?: () => number;
  newId?: () => string;
  listWindows: () => Promise<ControlWindow[]>;
  openSession: (input: {
    taskId: string;
    deviceId: string;
    window: VoiceTargetWindow;
    readOnly: boolean;
  }) => Promise<string>;
  observe: (sessionId: string) => Promise<VoiceObservation>;
  plan: (input: {
    task: VoiceTask;
    window: VoiceTargetWindow;
    nodes: VoiceUiNode[];
    screenshot?: { file: string; width?: number; height?: number };
    signal: AbortSignal;
  }) => Promise<unknown>;
  planAction?: (input: {
    task: VoiceTask;
    window: VoiceTargetWindow;
    nodes: VoiceUiNode[];
    screenshot?: { file: string; width?: number; height?: number };
    signal: AbortSignal;
  }) => Promise<unknown>;
  act?: (input: {
    sessionId: string;
    action: VoicePlanAction;
    preapproved: boolean;
    delivery: 'background' | 'foreground';
  }) => Promise<{ status: 'ok' | 'failed' | 'unknown'; error?: string; delivery?: string }>;
  verify?: (input: {
    sessionId: string;
    expect: unknown[];
  }) => Promise<'satisfied' | 'unsatisfied' | 'unknown'>;
  annotate: (input: {
    sessionId: string;
    mode: VoiceControlMode;
    highlight: VoiceGuideHighlight;
  }) => Promise<void>;
  stopOverlay: (sessionId: string) => Promise<void>;
  closeSession: (sessionId: string) => Promise<void>;
  saveDraft?: (input: {
    task: VoiceTask;
    sessionId: string;
    name: string;
    description?: string;
  }) => Promise<unknown>;
  audit?: (task: VoiceTask, event: 'started' | 'completed' | 'stopped' | 'failed') => Promise<void>;
}

export interface VoiceStartInput {
  taskId?: string;
  userId?: string;
  transcript: string;
  mode?: string;
  deviceId?: string;
  target?: { pid?: number; title?: string };
}

export interface PublicVoiceTask {
  id: string;
  epoch: number;
  mode: VoiceControlMode;
  status: VoiceTask['status'];
  transcript: string;
  target?: VoiceTask['target'];
  summary?: string;
  steps: Array<{ title: string; detail?: string; ref?: string }>;
  highlightLabel?: string;
  currentStep?: string;
  history?: Array<{ title: string; status: 'ok' | 'failed' | 'unknown' }>;
  confirmation?: { id: string; title: string; detail: string; effect: VoicePlanAction['effect'] };
  verification?: 'satisfied' | 'unsatisfied' | 'unknown';
  errorCode?: string;
  approvalRequired?: VoiceTask['approvalRequired'];
  error?: string;
  createdAt: number;
  updatedAt: number;
}

class VoiceTaskCancelled extends Error {
  constructor() {
    super('voice task cancelled');
    this.name = 'VoiceTaskCancelled';
  }
}

function errorText(err: unknown): string {
  return String((err as Error)?.message || err || '未知错误').slice(0, 600);
}

function activeStatus(status: VoiceTask['status']): boolean {
  return status === 'observing' || status === 'planning' || status === 'acting' || status === 'awaiting-confirm';
}

function observationFingerprint(observation: VoiceObservation): string {
  if (observation.frameHash) return `frame:${observation.frameHash}`;
  return `nodes:${JSON.stringify((observation.nodes || []).map((node) => [
    node.ref,
    node.name || '',
    node.controlType || '',
    node.x,
    node.y,
    node.width,
    node.height,
  ]))}`;
}

/**
 * Thin orchestration for voice Guide/Dry-run. It never calls input tools; it opens
 * read-only control sessions, captures one observation, asks the planner, and keeps
 * a monotonic epoch so Stop/replace invalidates in-flight work.
 */
export class VoiceControlController {
  private current: VoiceTask | null = null;
  private abort: AbortController | null = null;
  private epochCounter = 0;
  private pendingConfirmation: {
    id: string;
    resolve: (approved: boolean) => void;
  } | null = null;
  private readonly now: () => number;
  private readonly newId: () => string;

  constructor(private readonly deps: VoiceControlDeps) {
    this.now = deps.now || Date.now;
    this.newId = deps.newId || randomUUID;
  }

  status(userId?: string): PublicVoiceTask | null {
    const task = this.current;
    if (!task) return null;
    if (userId && task.userId !== String(userId)) return null;
    return this.publicTask(task);
  }

  async start(input: VoiceStartInput): Promise<PublicVoiceTask> {
    const transcript = String(input.transcript || '').replace(/\s+/g, ' ').trim().slice(0, 1000);
    if (!transcript) throw new Error('语音指令为空');
    const mode = normalizeVoiceMode(input.mode || 'guide');
    if (!mode) throw new Error('不支持的语音模式');

    if (this.current && activeStatus(this.current.status)) {
      await this.stop(this.current.id, true);
    } else if (this.current?.controlSessionId) {
      await this.deps.stopOverlay(this.current.controlSessionId).catch(() => undefined);
    }

    const at = this.now();
    const taskId = validateVoiceTaskId(input.taskId)
      || validateVoiceTaskId(`voice-${this.newId()}`)
      || `voice-${randomUUID()}`;
    const epoch = ++this.epochCounter;
    const task: VoiceTask = {
      id: taskId,
      epoch,
      userId: String(input.userId || 'guest').slice(0, 120),
      deviceId: String(input.deviceId || 'local').slice(0, 80),
      mode,
      status: 'observing',
      transcript,
      steps: [],
      history: [],
      createdAt: at,
      updatedAt: at,
    };
    this.current = task;
    const abort = new AbortController();
    this.abort = abort;
    let controlSessionId = '';
    await this.deps.audit?.(task, 'started').catch(() => undefined);

    try {
      const windows = await this.deps.listWindows();
      this.assertCurrent(task, abort);
      const target = pickUniqueControlWindow(windows, {
        pid: input.target?.pid == null ? undefined : Number(input.target.pid),
        title: input.target?.title ? String(input.target.title).slice(0, 300) : undefined,
      }) as VoiceTargetWindow;
      task.target = {
        app: target.app,
        title: target.title,
        ...(target.pid != null ? { pid: target.pid } : {}),
      };
      task.updatedAt = this.now();

      controlSessionId = await this.deps.openSession({
        taskId,
        deviceId: task.deviceId,
        window: target,
        readOnly: mode === 'guide' || mode === 'dry-run',
      });
      task.controlSessionId = controlSessionId;
      this.assertCurrent(task, abort);

      if (mode === 'background' || mode === 'drive') {
        if (!this.deps.planAction || !this.deps.act) {
          throw new Error('执行模式尚未就绪');
        }
        task.status = 'observing';
        task.updatedAt = this.now();
        void this.runExecutable(task, target, controlSessionId, abort);
        return this.publicTask(task);
      }

      const observation = await this.deps.observe(controlSessionId);
      this.assertCurrent(task, abort);
      task.status = 'planning';
      task.updatedAt = this.now();

      const rawPlan = await this.deps.plan({
        task,
        window: target,
        nodes: observation.nodes,
        screenshot: observation.screenshot,
        signal: abort.signal,
      });
      this.assertCurrent(task, abort);

      const parsed = parseVoicePlan(rawPlan, observation.nodes, target);
      if (!parsed) throw new Error('模型没有返回可用的只读步骤');
      task.summary = parsed.summary;
      task.steps = parsed.steps;
      task.highlight = parsed.steps.find((step) => step.highlight)?.highlight;

      if (task.highlight) {
        await this.deps.annotate({
          sessionId: controlSessionId,
          mode,
          highlight: task.highlight,
        });
        this.assertCurrent(task, abort);
      }

      task.status = 'completed';
      task.updatedAt = this.now();
      await this.deps.audit?.(task, 'completed').catch(() => undefined);
      return this.publicTask(task);
    } catch (err) {
      if (err instanceof VoiceTaskCancelled || task.status === 'stopped' || abort.signal.aborted) {
        task.status = 'stopped';
      } else {
        this.markTaskFailed(task, err);
      }
      task.updatedAt = this.now();
      await this.deps.audit?.(task, task.status === 'failed' ? 'failed' : 'stopped').catch(() => undefined);
      return this.publicTask(task);
    } finally {
      if (task.status !== 'observing' || !controlSessionId) {
        if (controlSessionId) await this.deps.closeSession(controlSessionId).catch(() => undefined);
        if (this.current === task && this.abort === abort) this.abort = null;
      }
    }
  }

  private async runExecutable(
    task: VoiceTask,
    target: VoiceTargetWindow,
    controlSessionId: string,
    abort: AbortController,
  ): Promise<void> {
    try {
      let lastFrameHash = '';
      for (let step = 0; step < 8; step += 1) {
        this.assertCurrent(task, abort);
        task.status = 'observing';
        task.currentStep = step === 0 ? '正在观察目标窗口' : '正在检查执行结果';
        task.updatedAt = this.now();
        const observation = await this.deps.observe(controlSessionId);
        this.assertCurrent(task, abort);
        const instant = step === 0 ? parseInstantVoiceCommand(task.transcript) : null;
        if (instant) {
          task.currentStep = instant.description;
          task.status = 'acting';
          task.updatedAt = this.now();
          const result = await this.deps.act!({
            sessionId: controlSessionId,
            action: instant,
            preapproved: true,
            delivery: task.mode === 'drive' ? 'foreground' : 'background',
          });
          this.assertCurrent(task, abort);
          task.history.push({
            title: instant.description,
            status: result.status === 'ok' ? 'ok' : result.status,
          });
          if (result.status === 'failed') throw new Error(result.error || '即时命令执行失败');
          task.summary = instant.description;
          task.status = 'completed';
          task.updatedAt = this.now();
          await this.deps.audit?.(task, 'completed').catch(() => undefined);
          return;
        }
        task.status = 'planning';
        task.currentStep = '正在判断下一步';
        task.updatedAt = this.now();
        const raw = await this.deps.planAction!({
          task,
          window: target,
          nodes: observation.nodes,
          // A planning turn always gets fresh UIA state, but reuses no pixels
          // when the target window image has not changed since the previous turn.
          screenshot: step === 0 || !observation.frameHash || observation.frameHash !== lastFrameHash
            ? observation.screenshot
            : undefined,
          signal: abort.signal,
        });
        if (observation.frameHash) lastFrameHash = observation.frameHash;
        this.assertCurrent(task, abort);
        const decision = parseVoiceActionDecision(raw, observation.nodes);
        if (!decision) throw new Error('模型没有返回可执行的一步计划');

        if (decision.state === 'done') {
          task.summary = decision.summary || '任务已由模型判定完成';
          task.currentStep = '正在验收';
          if (decision.verify?.length && this.deps.verify) {
            task.verification = await this.deps.verify({ sessionId: controlSessionId, expect: decision.verify });
          } else {
            task.verification = 'unknown';
          }
          this.assertCurrent(task, abort);
          task.status = task.verification === 'satisfied' ? 'completed' : 'completed-unknown';
          task.updatedAt = this.now();
          await this.deps.audit?.(task, 'completed').catch(() => undefined);
          return;
        }
        if (decision.state === 'blocked') throw new Error(decision.summary || '模型判断当前无法继续');

        const action = decision.action!;
        task.currentStep = action.description;
        task.pendingAction = action;
        task.updatedAt = this.now();
        if (requiresUiConfirmation(action.effect)) {
          const approved = await this.waitForUiConfirmation(task, action, abort);
          if (!approved) throw new VoiceTaskCancelled();
        }

        // The planner/confirmation may have taken seconds. Never dispatch an
        // action against a screen that changed while we were waiting.
        const refreshed = await this.deps.observe(controlSessionId);
        this.assertCurrent(task, abort);
        if (observationFingerprint(refreshed) !== observationFingerprint(observation)) {
          task.currentStep = '界面已变化，正在重新观察';
          task.pendingConfirmation = undefined;
          task.pendingAction = undefined;
          task.status = 'observing';
          task.updatedAt = this.now();
          continue;
        }

        task.status = 'acting';
        task.pendingConfirmation = undefined;
        task.updatedAt = this.now();
        const result = await this.deps.act!({
          sessionId: controlSessionId,
          action,
          preapproved: true,
          delivery: task.mode === 'drive' ? 'foreground' : 'background',
        });
        this.assertCurrent(task, abort);
        task.history.push({
          title: action.description,
          status: result.status === 'ok' ? 'ok' : result.status,
        });
        task.pendingAction = undefined;
        if (result.status === 'failed') throw new Error(result.error || '语音动作执行失败');
      }
      throw new Error('达到 8 步上限，任务仍未确认完成');
    } catch (err) {
      if (err instanceof VoiceTaskCancelled || task.status === 'stopped' || abort.signal.aborted) {
        task.status = 'stopped';
      } else {
        this.markTaskFailed(task, err);
      }
      task.pendingConfirmation = undefined;
      task.pendingAction = undefined;
      task.updatedAt = this.now();
      await this.deps.audit?.(task, task.status === 'failed' ? 'failed' : 'stopped').catch(() => undefined);
    } finally {
      this.pendingConfirmation = null;
      await this.deps.closeSession(controlSessionId).catch(() => undefined);
      if (this.current === task && this.abort === abort) this.abort = null;
    }
  }

  private waitForUiConfirmation(
    task: VoiceTask,
    action: VoicePlanAction,
    abort: AbortController,
  ): Promise<boolean> {
    const id = `confirm-${this.newId()}`.slice(0, 96);
    task.pendingConfirmation = {
      id,
      title: action.description,
      detail: `该动作被判定为 ${action.effect}，必须由你点击确认后才会执行。`,
      effect: action.effect,
    };
    task.status = 'awaiting-confirm';
    task.updatedAt = this.now();
    return new Promise((resolve) => {
      let settled = false;
      const finish = (approved: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        abort.signal.removeEventListener('abort', onAbort);
        if (this.pendingConfirmation?.id === id) this.pendingConfirmation = null;
        resolve(approved);
      };
      const onAbort = () => finish(false);
      const timer = setTimeout(() => finish(false), 30_000);
      abort.signal.addEventListener('abort', onAbort, { once: true });
      this.pendingConfirmation = { id, resolve: finish };
    });
  }

  confirm(
    taskId: string,
    confirmationId: string,
    approved: boolean,
    userId?: string,
  ): { ok: boolean; handled: boolean; task?: PublicVoiceTask } {
    const task = this.current;
    if (!task) return { ok: true, handled: false };
    if (userId && task.userId !== String(userId)) return { ok: true, handled: false };
    const pending = this.pendingConfirmation;
    if (task.id !== taskId || !pending || pending.id !== confirmationId || task.status !== 'awaiting-confirm') {
      return { ok: true, handled: false, task: this.publicTask(task) };
    }
    pending.resolve(approved === true);
    return { ok: true, handled: true, task: this.publicTask(task) };
  }

  async saveDraft(
    taskId: string,
    userId: string | undefined,
    name?: string,
    description?: string,
  ): Promise<Record<string, unknown>> {
    const task = this.current;
    if (!task || task.id !== String(taskId || '') || (userId && task.userId !== String(userId))) {
      throw new Error('语音任务不存在或无权保存草稿');
    }
    if (task.status !== 'completed' && task.status !== 'completed-unknown') {
      throw new Error('只有已结束的语音任务可以保存为自动化草稿');
    }
    if (!task.controlSessionId) throw new Error('当前任务没有可保存的控制会话');
    if (!task.history.length) throw new Error('当前任务没有已执行动作，无法保存为自动化草稿');
    if (!this.deps.saveDraft) throw new Error('自动化草稿服务尚未就绪');
    const draftName = String(name || task.summary || task.transcript || '语音操作')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || '语音操作';
    const result = await this.deps.saveDraft({
      task,
      sessionId: task.controlSessionId,
      name: draftName,
      ...(description ? { description: String(description).replace(/\s+/g, ' ').trim().slice(0, 500) } : {}),
    });
    return {
      ok: true,
      taskId: task.id,
      sessionId: task.controlSessionId,
      name: draftName,
      result,
    };
  }

  async stop(
    taskId?: string,
    forReplacement = false,
    userId?: string,
  ): Promise<{ ok: boolean; stopped: boolean; task?: PublicVoiceTask }> {
    const task = this.current;
    if (!task) return { ok: true, stopped: false };
    if (userId && task.userId !== String(userId)) return { ok: true, stopped: false };
    const wanted = String(taskId || '').trim();
    if (wanted && wanted !== task.id) return { ok: true, stopped: false, task: this.publicTask(task) };
    const wasActive = activeStatus(task.status);
    if (wasActive || task.status === 'completed') {
      task.status = 'stopped';
      task.updatedAt = this.now();
      await this.deps.audit?.(task, 'stopped').catch(() => undefined);
      ++this.epochCounter;
      this.abort?.abort();
      task.pendingConfirmation = undefined;
      task.pendingAction = undefined;
      if (task.controlSessionId) {
        await this.deps.stopOverlay(task.controlSessionId).catch(() => undefined);
        await this.deps.closeSession(task.controlSessionId).catch(() => undefined);
      }
    }
    void forReplacement;
    return { ok: true, stopped: wasActive || task.status === 'stopped', task: this.publicTask(task) };
  }

  async dispose(): Promise<void> {
    if (this.current) await this.stop(this.current.id);
    this.current = null;
    this.abort = null;
  }

  private assertCurrent(task: VoiceTask, abort: AbortController): void {
    if (this.current !== task || task.status === 'stopped' || abort.signal.aborted) {
      throw new VoiceTaskCancelled();
    }
  }

  private publicTask(task: VoiceTask): PublicVoiceTask {
    return {
      id: task.id,
      epoch: task.epoch,
      mode: task.mode,
      status: task.status,
      transcript: task.transcript,
      ...(task.target ? { target: { ...task.target } } : {}),
      ...(task.summary ? { summary: task.summary } : {}),
      steps: task.steps.map((step) => ({
        title: step.title,
        ...(step.detail ? { detail: step.detail } : {}),
        ...(step.ref ? { ref: step.ref } : {}),
      })),
      ...(task.highlight ? { highlightLabel: task.highlight.label } : {}),
      ...(task.currentStep ? { currentStep: task.currentStep } : {}),
      ...(task.history.length ? { history: task.history.map((item) => ({ ...item })) } : {}),
      ...(task.pendingConfirmation ? { confirmation: { ...task.pendingConfirmation } } : {}),
      ...(task.verification ? { verification: task.verification } : {}),
      ...(task.errorCode ? { errorCode: task.errorCode } : {}),
      ...(task.approvalRequired ? { approvalRequired: { ...task.approvalRequired } } : {}),
      ...(task.error ? { error: task.error } : {}),
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    };
  }

  private markTaskFailed(task: VoiceTask, err: unknown): void {
    task.status = 'failed';
    task.error = errorText(err);
    if (!(err instanceof VoiceControlError)) return;
    task.errorCode = err.code;
    if (err.code !== 'APP_APPROVAL_REQUIRED') return;
    const appId = String(err.details.appId || '').trim();
    if (!appId) return;
    task.approvalRequired = {
      appId,
      displayName: String(err.details.displayName || appId).slice(0, 200),
      ...(err.details.title ? { title: String(err.details.title).slice(0, 300) } : {}),
    };
  }
}

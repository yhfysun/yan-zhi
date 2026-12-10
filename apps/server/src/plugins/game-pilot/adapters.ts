// Game Pilot · 四个可替换适配器（方案第四节）
//
//   GameWindowAdapter   枚举进程与窗口、绑定 HWND、窗口相对坐标
//   GameCaptureAdapter  目标窗口裁剪、720p 缩放、JPEG 编码、遮挡/最小化检查
//   GameInputAdapter    相对鼠标、六切片、按键保持与统一释放
//   GameInferenceAdapter  Lumine HTTP / Mock / 确定性脚本
//
// 采集与输入都复用 remote-control-agent 的常驻 C# 通道（新增 gp_* 指令），
// 不再起第二个 PowerShell 进程；推理走 HTTP，与应用解耦。
import { RemoteControlAgent, selfProcNames } from '../remote-control-agent.js';
import type { AgentEvent } from '../remote-control-agent.js';
import {
  CAPTURE_HEIGHT,
  CAPTURE_WIDTH,
  type CaptureResult,
  type GameAction,
  type GameStep,
  type GameWindow,
  type InferenceKind,
  type InputResult,
} from './types.js';

export class GamePilotAdapterError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'GamePilotAdapterError';
  }
}

/** 常驻通道的最小面：便于在单测里替换成假实现。 */
export interface ResidentChannel {
  readonly running: boolean;
  start(config: { selfNames: string[]; selfPid?: number; allowSelf: boolean }): Promise<void>;
  call(op: Record<string, unknown>, timeout?: number): Promise<AgentEvent>;
  stop(): void;
  onFrame: ((buf: Buffer) => void) | null;
  onExit: ((code: number) => void) | null;
}

// ---------------------------------------------------------------------------
// 窗口
// ---------------------------------------------------------------------------
export class GameWindowAdapter {
  constructor(private readonly channel: ResidentChannel) {}

  async ensureStarted(): Promise<void> {
    if (this.channel.running) return;
    await this.channel.start({ selfNames: selfProcNames(), selfPid: process.pid, allowSelf: false });
  }

  async list(): Promise<{ windows: GameWindow[]; foregroundHwnd: number }> {
    await this.ensureStarted();
    const event = await this.channel.call({ op: 'gp_windows' }, 8_000);
    if (!event.ok) throw new GamePilotAdapterError('window-list-failed', String(event.error || '窗口枚举失败'));
    const raw = (event.windows as Array<Record<string, unknown>>) || [];
    const windows: GameWindow[] = raw.map((w) => ({
      hwnd: Number(w.hwnd),
      pid: Number(w.pid),
      title: String(w.title || ''),
      x: Number(w.x),
      y: Number(w.y),
      width: Number(w.w),
      height: Number(w.h),
      minimized: !!w.minimized,
    }));
    return { windows, foregroundHwnd: Number(event.foreground) };
  }

  /** 按 hwnd 精确命中，或按标题子串唯一命中；歧义直接报错，不猜。 */
  async pick(query: { hwnd?: number; title?: string }): Promise<GameWindow> {
    const { windows } = await this.list();
    const matches = windows.filter((w) => {
      if (query.hwnd != null) return w.hwnd === Number(query.hwnd);
      if (query.title) return w.title.toLowerCase().includes(query.title.toLowerCase());
      return false;
    });
    if (!matches.length) throw new GamePilotAdapterError('window-not-found', '没有匹配的目标窗口');
    if (matches.length > 1) {
      throw new GamePilotAdapterError('window-ambiguous', `${matches.length} 个窗口匹配，请改用 hwnd 精确指定`);
    }
    return matches[0];
  }

  async foreground(): Promise<{ hwnd: number; title: string }> {
    await this.ensureStarted();
    const event = await this.channel.call({ op: 'gp_foreground' }, 4_000);
    if (!event.ok) throw new GamePilotAdapterError('foreground-failed', String(event.error || '读取前台窗口失败'));
    return { hwnd: Number(event.hwnd), title: String(event.title || '') };
  }

  async focus(hwnd: number): Promise<boolean> {
    await this.ensureStarted();
    const event = await this.channel.call({ op: 'gp_focus', hwnd }, 4_000);
    if (!event.ok) throw new GamePilotAdapterError('focus-failed', String(event.error || '聚焦失败'));
    return !!event.focused;
  }
}

// ---------------------------------------------------------------------------
// 采集
// ---------------------------------------------------------------------------
export class GameCaptureAdapter {
  private lastFrame: Buffer | null = null;

  constructor(
    private readonly channel: ResidentChannel,
    private readonly options: { width?: number; height?: number; quality?: number } = {},
  ) {
    // gp_capture 先推帧再推事件：await 到事件时 lastFrame 必然已是本次帧
    this.channel.onFrame = (buf: Buffer) => { this.lastFrame = buf; };
  }

  async capture(hwnd: number): Promise<CaptureResult> {
    const event = await this.channel.call(
      {
        op: 'gp_capture',
        hwnd,
        width: this.options.width ?? CAPTURE_WIDTH,
        height: this.options.height ?? CAPTURE_HEIGHT,
        quality: this.options.quality ?? 80,
      },
      4_000,
    );
    if (!event.ok) throw new GamePilotAdapterError('capture-failed', String(event.error || '采集失败'));
    const jpeg = this.lastFrame;
    this.lastFrame = null;
    if (!jpeg || !jpeg.length) throw new GamePilotAdapterError('capture-empty', '采集通道未返回画面帧');
    return {
      jpeg,
      srcWidth: Number(event.srcW),
      srcHeight: Number(event.srcH),
      grabMs: Number(event.grabMs),
      scaleMs: Number(event.scaleMs),
      encodeMs: Number(event.encodeMs),
      totalMs: Number(event.totalMs),
      foregroundHwnd: Number(event.foreground),
    };
  }
}

// ---------------------------------------------------------------------------
// 输入
// ---------------------------------------------------------------------------
export class GameInputAdapter {
  constructor(private readonly channel: ResidentChannel) {}

  /** 执行一个已通过校验的归一化动作。 */
  async execute(action: GameAction): Promise<InputResult> {
    if (action.type === 'mouse_move') {
      const event = await this.channel.call(
        { op: 'gp_move_slices', dx: action.dx, dy: action.dy, slices: action.slices, sliceMs: action.sliceMs },
        4_000,
      );
      if (!event.ok) throw new GamePilotAdapterError('input-failed', String(event.error || '鼠标移动失败'));
      return {
        sent: Number(event.sent),
        totalMs: Number(event.totalMs),
        stepMs: ((event.stepMs as unknown[]) || []).map(Number),
      };
    }
    if (action.type === 'mouse_button') {
      const event = await this.channel.call({ op: 'gp_button', button: action.button, down: action.down }, 4_000);
      if (!event.ok) throw new GamePilotAdapterError('input-failed', String(event.error || '鼠标按键失败'));
      return { sent: 1, totalMs: 0, stepMs: [] };
    }
    if (action.type === 'key') {
      const event = await this.channel.call(
        { op: action.down ? 'gp_keydown' : 'gp_keyup', keys: action.keys },
        4_000,
      );
      if (!event.ok) throw new GamePilotAdapterError('input-failed', String(event.error || '按键失败'));
      return { sent: action.keys.length, totalMs: 0, stepMs: [] };
    }
    if (action.type === 'wait') {
      await new Promise((resolve) => setTimeout(resolve, action.ms));
      return { sent: 0, totalMs: action.ms, stepMs: [] };
    }
    throw new GamePilotAdapterError('input-unknown-action', '未知动作类型');
  }

  /** 统一释放：离开 running 的任何路径都必须调用。 */
  async releaseAll(): Promise<number> {
    if (!this.channel.running) return 0;
    const event = await this.channel.call({ op: 'gp_release_all' }, 2_000);
    if (!event.ok) throw new GamePilotAdapterError('release-failed', String(event.error || '释放按键失败'));
    return Number(event.released || 0);
  }
}

// ---------------------------------------------------------------------------
// 推理
// ---------------------------------------------------------------------------
export interface InferenceRequest {
  goal: string;
  mode: 'adaptive' | 'instant';
  frame: Buffer;
  stepIndex: number;
  /** 上一轮被丢弃/失败的原因，供模型自我修正 */
  lastFeedback?: string;
}

export interface GameInferenceAdapter {
  readonly kind: InferenceKind;
  health(): Promise<{ healthy: boolean; detail?: string }>;
  reset(): Promise<void>;
  infer(request: InferenceRequest): Promise<unknown>;
}

export interface LumineHttpOptions {
  baseUrl: string;
  model?: string;
  token?: string;
  timeoutMs?: number;
}

/** Lumine 兼容推理服务（OpenAI 风格 /health /reset /chat）。 */
export class LumineHttpInferenceAdapter implements GameInferenceAdapter {
  readonly kind: InferenceKind = 'lumine-http';

  constructor(private readonly options: LumineHttpOptions) {}

  private url(path: string): string {
    return `${this.options.baseUrl.replace(/\/+$/, '')}${path}`;
  }

  private headers(): Record<string, string> {
    return {
      'content-type': 'application/json',
      ...(this.options.token ? { authorization: `Bearer ${this.options.token}` } : {}),
    };
  }

  async health(): Promise<{ healthy: boolean; detail?: string }> {
    try {
      const res = await fetch(this.url('/health'), { headers: this.headers(), signal: AbortSignal.timeout(3_000) });
      if (!res.ok) return { healthy: false, detail: `HTTP ${res.status}` };
      return { healthy: true };
    } catch (err) {
      return { healthy: false, detail: String((err as Error)?.message || err) };
    }
  }

  async reset(): Promise<void> {
    await fetch(this.url('/reset'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ model: this.options.model }),
      signal: AbortSignal.timeout(3_000),
    });
  }

  async infer(request: InferenceRequest): Promise<unknown> {
    const res = await fetch(this.url('/chat'), {
      method: 'POST',
      headers: this.headers(),
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 180),
      body: JSON.stringify({
        model: this.options.model,
        mode: request.mode,
        goal: request.goal,
        step: request.stepIndex,
        feedback: request.lastFeedback,
        image: `data:image/jpeg;base64,${request.frame.toString('base64')}`,
      }),
    });
    if (!res.ok) throw new GamePilotAdapterError('infer-http', `推理服务返回 HTTP ${res.status}`);
    const payload = (await res.json()) as unknown;
    return extractStep(payload);
  }
}

/** 从 OpenAI 风格响应里取出动作 JSON；兼容 content 直接是 JSON 或包在 ```json 里。 */
export function extractStep(payload: unknown): unknown {
  const tryParse = (text: string): unknown => {
    const trimmed = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try { return JSON.parse(trimmed); } catch { return null; }
  };
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.actions)) return record;
    const choices = record.choices;
    if (Array.isArray(choices) && choices.length) {
      const message = (choices[0] as Record<string, unknown>)?.message as Record<string, unknown> | undefined;
      const content = message?.content;
      if (typeof content === 'string') {
        const parsed = tryParse(content);
        if (parsed) return parsed;
      }
    }
    if (typeof record.content === 'string') {
      const parsed = tryParse(record.content);
      if (parsed) return parsed;
    }
  }
  if (typeof payload === 'string') {
    const parsed = tryParse(payload);
    if (parsed) return parsed;
  }
  return null;
}

export interface ScriptedStep {
  /** 命中条件：步数区间 [from, to]；缺省表示任意步 */
  from?: number;
  to?: number;
  step: GameStep;
}

/**
 * 确定性脚本推理：无 GPU 也能验收会话生命周期与 UI（方案第四节 mock/scripted 必须支持）。
 * 默认脚本是一个「向右平移 → 停住」的循环，用于验证采集/输入/急停链路，而不是玩任何游戏。
 */
export class ScriptedInferenceAdapter implements GameInferenceAdapter {
  readonly kind: InferenceKind;

  constructor(
    private readonly script: ScriptedStep[] = defaultScript(),
    kind: InferenceKind = 'scripted',
  ) {
    this.kind = kind;
  }

  async health(): Promise<{ healthy: boolean; detail?: string }> {
    return { healthy: true, detail: 'scripted' };
  }

  async reset(): Promise<void> { /* 无状态 */ }

  async infer(request: InferenceRequest): Promise<unknown> {
    const hit = this.script.find((s) => {
      const from = s.from ?? 0;
      const to = s.to ?? Number.MAX_SAFE_INTEGER;
      return request.stepIndex >= from && request.stepIndex <= to;
    });
    return hit ? hit.step : { thought: '脚本未命中，停留等待', actions: [{ type: 'wait', ms: 100 }] };
  }
}

export function defaultScript(): ScriptedStep[] {
  return [
    { from: 0, to: 2, step: { thought: '验证链路：向右平移', actions: [{ type: 'mouse_move', dx: 8, dy: 0 }] } },
    { from: 3, to: 5, step: { thought: '验证链路：向下平移', actions: [{ type: 'mouse_move', dx: 0, dy: 8 }] } },
    { from: 6, to: 999_999, step: { thought: '链路已验证，停止推进', actions: [{ type: 'wait', ms: 100 }], done: true } },
  ];
}

export function createResidentChannel(): ResidentChannel {
  return new RemoteControlAgent() as unknown as ResidentChannel;
}

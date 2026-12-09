/**
 * 后端路由器：决定「这一次观察/动作走哪个后端」，并强制前台升级策略。
 *
 * 规则（方案 §6.1 / §6.2）：
 * - 默认 native，行为与接入前一致；只有配置显式选择 auto / cua-driver 才会启用 Cua。
 * - auto：Cua 可用且目标动作支持时走 Cua，否则回退原生；两者都不满足必须报错。
 * - 所有动作先后台投递；只有拿到「后台不可用」这类结构化拒绝，才按动作风险决定是否前台重试。
 * - 回退与升级都要如实记录，供面板与审计展示，绝不静默改变执行方式。
 */
import {
  BackendError,
  normalizeBackendChoice,
  type BackendActionRequest,
  type BackendActionResult,
  type BackendDeliveryMode,
  type BackendObservation,
  type BackendStatus,
  type BackendWindowHandle,
  type ComputerBackend,
  type ComputerBackendChoice,
  type NativeDelegate,
  type RecordingOptions,
  type RecordingResult,
  type SnapshotOptions,
  type VerifyOptions,
  type VerifyPredicate,
  type VerifyResult,
} from './types.js';
import type { ControlActionEffect } from '../computer-control-session.js';
import { NativeWindowsBackend } from './native.js';
import { CuaDriverBackend } from './cua-driver.js';

/** 低风险动作：用户已授权应用后可自动前台重试，但界面必须显示状态。 */
const AUTO_ESCALABLE_EFFECTS = new Set<ControlActionEffect>(['read', 'local_write']);

export interface RouterOptions {
  choice: ComputerBackendChoice;
  delegate: NativeDelegate;
  sessionLabel?: string;
  /** 探活缓存时间；失败结果同样缓存，避免每个动作都重新拉起驱动。 */
  probeTtlMs?: number;
  log?: (message: string) => void;
}

export interface RouterSnapshot {
  choice: ComputerBackendChoice;
  selected: ComputerBackendChoice | 'none';
  fallbackReason: string;
  backends: BackendStatus[];
  escalationPolicy: { effects: string[]; mode: 'auto' | 'never' };
}

export class ComputerBackendRouter {
  private readonly native: ComputerBackend;
  private readonly cua: ComputerBackend;
  private readonly probeTtlMs: number;
  private readonly log: (message: string) => void;
  private probes = new Map<string, BackendStatus>();
  private probedAt = 0;
  private selected: ComputerBackend | null = null;
  private fallbackReason = '';

  constructor(private readonly options: RouterOptions) {
    this.native = new NativeWindowsBackend(options.delegate);
    this.cua = new CuaDriverBackend({
      sessionLabel: String(options.sessionLabel || 'yanzhi'),
      delegate: options.delegate,
    });
    this.probeTtlMs = Math.max(1000, Number(options.probeTtlMs) || 30_000);
    this.log = options.log || (() => undefined);
  }

  get choice(): ComputerBackendChoice {
    return this.options.choice;
  }

  /** 是否已选中非原生后端；控制面据此决定走不走新路径。 */
  usesCua(): boolean {
    return this.selected?.id === 'cua-driver';
  }

  activeBackendId(): string {
    return this.selected?.id || 'none';
  }

  private async probe(): Promise<Map<string, BackendStatus>> {
    if (Date.now() - this.probedAt < this.probeTtlMs && this.probes.size) return this.probes;
    const [nativeStatus, cuaStatus] = await Promise.all([
      this.safeProbe(this.native),
      this.options.choice === 'native' ? this.skipProbe(this.native.id) : this.safeProbe(this.cua),
    ]);
    this.probes = new Map([[nativeStatus.backend, nativeStatus], [cuaStatus.backend, cuaStatus]]);
    this.probedAt = Date.now();
    return this.probes;
  }

  private async safeProbe(backend: ComputerBackend): Promise<BackendStatus> {
    try {
      return await backend.probe();
    } catch (e) {
      return {
        backend: backend.id,
        available: false,
        platform: process.platform,
        capabilities: [],
        limitations: [],
        reason: String((e as Error)?.message || e).slice(0, 200),
        checkedAt: Date.now(),
      };
    }
  }

  private async skipProbe(id: string): Promise<BackendStatus> {
    return {
      backend: id as BackendStatus['backend'],
      available: false,
      platform: process.platform,
      capabilities: [],
      limitations: [],
      reason: '配置未启用该后端',
      checkedAt: Date.now(),
    };
  }

  /**
   * 选择后端。forceNative 用于「这台设备/这个动作只有原生实现」的场景。
   * 明确失败而不是假装可用。
   */
  async select(intent: { forceNative?: boolean } = {}): Promise<ComputerBackend> {
    if (intent.forceNative) {
      this.selected = this.native;
      this.fallbackReason = 'forced_native';
      return this.native;
    }
    const probes = await this.probe();
    if (this.options.choice === 'native') {
      this.selected = this.native;
      this.fallbackReason = '';
      return this.native;
    }
    const cuaStatus = probes.get('cua-driver');
    if (cuaStatus?.available) {
      if (this.selected?.id !== 'cua-driver') this.log('[computer-backend] 选用 cua-driver 后端');
      this.selected = this.cua;
      this.fallbackReason = '';
      return this.cua;
    }
    if (this.options.choice === 'cua-driver') {
      throw new BackendError('backend_unavailable', `已指定 Cua 后端但不可用：${cuaStatus?.reason || '未知原因'}`);
    }
    const nativeStatus = probes.get('native');
    if (nativeStatus?.available) {
      const reason = cuaStatus?.reason || 'unavailable';
      if (this.fallbackReason !== reason) this.log(`[computer-backend] Cua 不可用，回退原生后端：${reason}`);
      this.selected = this.native;
      this.fallbackReason = reason;
      return this.native;
    }
    throw new BackendError('backend_unavailable', '没有可用的电脑操作后端（Cua 与原生均不可用）', {
      probes: [...probes.values()],
    });
  }

  async resolveWindow(query: { pid?: number; title?: string; processName?: string }): Promise<BackendWindowHandle> {
    const backend = await this.select();
    try {
      return await backend.resolveWindow(query);
    } catch (e) {
      // auto 模式下 Cua 定位不到窗口时回退原生，保持与旧行为兼容。
      if (backend.id !== 'native' && this.options.choice === 'auto' && e instanceof BackendError
        && (e.code === 'window_not_found' || e.code === 'backend_unavailable')) {
        this.selected = this.native;
        this.fallbackReason = `cua:${e.code}`;
        return this.native.resolveWindow(query);
      }
      throw e;
    }
  }

  async snapshot(handle: BackendWindowHandle, options: SnapshotOptions): Promise<BackendObservation> {
    const backend = await this.select();
    try {
      return await backend.snapshot(handle, options);
    } catch (e) {
      if (backend.id !== 'native' && this.options.choice === 'auto' && e instanceof BackendError
        && (e.code === 'backend_unavailable' || e.code === 'unsupported_action' || e.code === 'driver_error')) {
        this.selected = this.native;
        this.fallbackReason = `cua:${e.code}`;
        this.log(`[computer-backend] Cua 快照失败，本次回退原生：${e.message}`);
        return this.native.snapshot(handle, options);
      }
      throw e;
    }
  }

  /** 单个动作：后台优先，按风险等级决定是否允许前台重试。 */
  async act(request: BackendActionRequest): Promise<BackendActionResult> {
    const backend = await this.select();
    const delivery: BackendDeliveryMode = request.delivery || 'background';
    try {
      return await backend.act({ ...request, delivery });
    } catch (e) {
      if (backend.id === 'native') throw e;
      if (!(e instanceof BackendError)) throw e;

      // 结构化拒绝里只有「后台不可用」且风险允许时，才升级前台重试一次。
      const escalable = e.escalableToForeground
        && delivery === 'background'
        && AUTO_ESCALABLE_EFFECTS.has(request.effect);
      if (escalable) {
        this.log(`[computer-backend] 后台投递被拒（${e.code}），按低风险策略升级前台重试`);
        try {
          const retry = await backend.act({ ...request, delivery: 'foreground' });
          return { ...retry, delivery: 'foreground', escalated: true };
        } catch (retryError) {
          throw new BackendError(
            retryError instanceof BackendError ? retryError.code : 'driver_error',
            `后台与前台投递均失败：${e.message} / ${String((retryError as Error)?.message || retryError)}`,
          );
        }
      }

      // auto 模式下原生后端仍可能完成该动作；回退而不是直接失败。
      if (this.options.choice === 'auto' && e.code !== 'permission_denied' && e.code !== 'window_ambiguous') {
        this.selected = this.native;
        this.fallbackReason = `cua:${e.code}`;
        this.log(`[computer-backend] Cua 动作失败（${e.code}），回退原生执行`);
        return this.native.act({ ...request, delivery });
      }
      throw e;
    }
  }

  async verify(
    handle: BackendWindowHandle,
    predicates: VerifyPredicate[],
    observation: BackendObservation | null,
    options: VerifyOptions = {},
  ): Promise<VerifyResult> {
    const backend = await this.select();
    try {
      return await backend.verify(handle, predicates, observation, options);
    } catch (e) {
      if (backend.id !== 'native' && this.options.choice === 'auto' && e instanceof BackendError) {
        this.selected = this.native;
        this.fallbackReason = `cua:${e.code}`;
        return this.native.verify(handle, predicates, observation, options);
      }
      throw e;
    }
  }

  async startRecording(options: RecordingOptions): Promise<void> {
    const backend = await this.select();
    if (!backend.startRecording) {
      throw new BackendError('unsupported_action', `${backend.id} 后端不支持操作录制`);
    }
    return backend.startRecording(options);
  }

  async stopRecording(): Promise<RecordingResult> {
    const backend = this.selected ?? (await this.select());
    if (!backend.stopRecording) throw new BackendError('unsupported_action', `${backend.id} 后端不支持操作录制`);
    return backend.stopRecording();
  }

  async status(): Promise<RouterSnapshot> {
    const probes = await this.probe();
    return {
      choice: this.options.choice,
      selected: this.selected?.id || 'none',
      fallbackReason: this.fallbackReason,
      backends: [...probes.values()],
      escalationPolicy: { effects: [...AUTO_ESCALABLE_EFFECTS], mode: 'auto' },
    };
  }

  async dispose(): Promise<void> {
    await Promise.all([
      this.native.dispose().catch(() => undefined),
      this.cua.dispose().catch(() => undefined),
    ]);
    this.selected = null;
    this.probes = new Map();
  }
}

export function createRouterFromConfig(
  config: Record<string, unknown>,
  delegate: NativeDelegate,
  log: (message: string) => void,
): ComputerBackendRouter {
  return new ComputerBackendRouter({
    choice: normalizeBackendChoice(config.backend),
    delegate,
    sessionLabel: String(config.backendSession || 'yanzhi'),
    log,
  });
}

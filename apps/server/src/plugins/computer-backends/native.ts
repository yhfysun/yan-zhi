/**
 * 原生 Windows 后端：现有 PowerShell + UIA 执行路径的包装。
 *
 * 它不复制任何执行逻辑，只把注入的原生执行体适配成 ComputerBackend 接口，
 * 因此路由器在选择 native 时行为与接入 Cua 之前完全一致。
 */
import { BackendError, type BackendActionRequest, type BackendActionResult, type BackendObservation, type BackendStatus, type BackendWindowHandle, type ComputerBackend, type NativeDelegate, type RecordingOptions, type RecordingResult, type SnapshotOptions, type VerifyOptions, type VerifyPredicate, type VerifyResult, type VerifyStatus } from './types.js';
import { verifyLocalPredicates } from './verify.js';

const PLATFORM = process.platform;

export class NativeWindowsBackend implements ComputerBackend {
  readonly id = 'native' as const;

  constructor(private readonly delegate: NativeDelegate) {}

  async probe(): Promise<BackendStatus> {
    // macOS 由同一套执行体走 osascript，能力更弱但确实可用；
    // 若在这里报不可用，auto 路由会在本可以工作的平台上误报「没有可用后端」。
    if (PLATFORM !== 'win32' && PLATFORM !== 'darwin') {
      return {
        backend: this.id,
        available: false,
        platform: PLATFORM,
        capabilities: [],
        limitations: ['原生后端只在 Windows 与 macOS 提供'],
        reason: 'unsupported_platform',
        checkedAt: Date.now(),
      };
    }
    const mac = PLATFORM === 'darwin';
    return {
      backend: this.id,
      available: true,
      platform: PLATFORM,
      capabilities: mac
        ? ['window.list', 'input.coordinate', 'screenshot']
        : ['windows.list', 'window.screenshot', 'uia.tree', 'input.coordinate', 'input.element', 'verify'],
      limitations: mac
        ? ['macOS 基础支持：需要辅助功能权限，控件级定位能力有限']
        : ['输入前通常需要激活窗口并移动真实光标（会抢焦点）', '动作是否达成目标需由后续观察判断'],
      checkedAt: Date.now(),
    };
  }

  async resolveWindow(query: { pid?: number; title?: string; processName?: string }): Promise<BackendWindowHandle> {
    const windows = await this.delegate.listWindows({
      processName: query.processName || '',
      page: 1,
      pageSize: 100,
    });
    const title = String(query.title || '').toLowerCase();
    const matches = windows.filter((window) => {
      if (query.pid != null && Number(window.pid) !== Number(query.pid)) return false;
      if (title && !String(window.title || '').toLowerCase().includes(title)) return false;
      if (query.processName && !String(window.app || '').toLowerCase().includes(query.processName.toLowerCase())) return false;
      return true;
    });
    if (!matches.length) throw new BackendError('window_not_found', 'no window matched the requested target');
    if (matches.length > 1) {
      throw new BackendError('window_ambiguous', `${matches.length} windows matched the requested target`, {
        candidates: matches.slice(0, 8),
      });
    }
    const window = matches[0];
    return { window, pid: window.pid };
  }

  async snapshot(handle: BackendWindowHandle, options: SnapshotOptions): Promise<BackendObservation> {
    const rect = handle.window.rect;
    let screenshot = null;
    if (options.includeScreenshot) {
      screenshot = await this.delegate.screenshot(handle);
    }
    let nodes: BackendObservation['nodes'] = [];
    let revision = '';
    if (options.includeUi) {
      const tree = await this.delegate.uiTree(handle, { maxDepth: options.maxDepth, maxNodes: options.maxNodes });
      nodes = tree.nodes;
      revision = tree.revision;
    }
    return {
      nodes,
      screenshot,
      uiTreeRevision: revision || undefined,
      snapshotId: revision ? `${revision}:${Date.now()}` : undefined,
      elementsComplete: options.includeUi ? nodes.length > 0 : true,
      containsUntrustedRegion: false,
      truncated: false,
      coordinateFrame: 'screen',
      ...(rect ? { windowBounds: rect } : {}),
      createdAt: Date.now(),
      source: this.id,
    };
  }

  async act(request: BackendActionRequest): Promise<BackendActionResult> {
    // 原生路径本来就是前台注入，投递方式对上层如实标记为 foreground。
    return this.delegate.act({ ...request, delivery: 'foreground' });
  }

  async verify(
    handle: BackendWindowHandle,
    predicates: VerifyPredicate[],
    observation: BackendObservation | null,
    options: VerifyOptions = {},
  ): Promise<VerifyResult> {
    const startedAt = Date.now();
    const results = await verifyLocalPredicates(this.delegate, handle, predicates, observation, options.allowedRoots || []);
    const status: VerifyStatus = results.some((item) => item.status === 'unknown')
      ? 'unknown'
      : results.every((item) => item.status === 'satisfied')
        ? 'satisfied'
        : 'unsatisfied';
    return {
      status,
      predicates: results,
      elapsedMs: Date.now() - startedAt,
      evidence: observation?.screenshot ? [observation.screenshot.file] : [],
      backend: this.id,
    };
  }

  async startRecording(_options: RecordingOptions): Promise<void> {
    throw new BackendError('unsupported_action', '原生后端不提供操作录制，请启用 Cua 后端或改用会话审计');
  }

  async stopRecording(): Promise<RecordingResult> {
    throw new BackendError('unsupported_action', '原生后端没有进行中的录制');
  }

  async dispose(): Promise<void> {
    /* 原生执行体由控制面管理，这里没有独立资源 */
  }
}

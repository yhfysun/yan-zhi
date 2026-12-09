/**
 * Cua Driver 后端：以进程内嵌 SDK 方式调用 @trycua/cua-driver。
 *
 * 与方案文档的偏差（P0 实测结论，已在文档中同步）：
 * npm 包不含 `cua-driver` 可执行文件，但内嵌 SDK 在 Windows x64 可直接工作
 * （metadata: { embedded: true }），因此不需要额外的 stdio MCP Sidecar 进程。
 *
 * 该模块对依赖缺失必须安全：包没装时 probe() 返回不可用，路由器自动回退原生后端。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  BackendError,
  type BackendActionRequest,
  type BackendActionResult,
  type BackendDeliveryMode,
  type BackendObservation,
  type BackendStatus,
  type BackendWindowHandle,
  type NativeDelegate,
  type RecordingOptions,
  type RecordingResult,
  type SnapshotOptions,
  type VerifyPredicate,
  type VerifyOptions,
  type VerifyResult,
} from './types.js';
import { combineVerifyStatuses, verifyLocalPredicates } from './verify.js';
import type { UiNode } from '../computer-ui.js';

/** 计算型 specifier：避免打包器静态解析出对可选原生依赖的硬引用。 */
const DRIVER_PACKAGE = '@trycua/' + 'cua-driver';

interface DriverToolResult {
  text?: string;
  images?: Array<{ mimeType?: string; dataBase64?: string }>;
  structuredJson?: string;
  isError?: boolean;
  degraded?: boolean;
}

interface DriverLike {
  isAvailable(): boolean;
  executionMode?(): number;
  metadata(): Promise<Record<string, unknown>>;
  callTool(name: string, argumentsJson: string, asyncOpts?: { timeoutSeconds?: number }): Promise<DriverToolResult>;
  shutdown(): Promise<void>;
}

/** 快照里元素 frame 为绝对虚拟屏幕坐标；coordinate_frame 只描述动作准入坐标系。 */
type CuaElement = {
  element_token?: string;
  element_index?: number;
  role?: string;
  label?: string;
  value?: string;
  enabled?: boolean;
  actions?: string[];
  depth?: number;
  frame?: { x: number; y: number; w: number; h: number };
};

type CuaObservationRow = { role?: string; label?: string; depth?: number };

const ESCALATION_REASON_BY_NAME: Record<string, string> = {
  route_unavailable: 'RouteUnavailable',
  delivery_failed: 'DeliveryFailed',
  effect_unconfirmed: 'EffectUnconfirmed',
  suspected_noop: 'SuspectedNoop',
  permission_required: 'PermissionRequired',
};

export class CuaDriverBackend {
  readonly id = 'cua-driver' as const;

  private driver: DriverLike | null = null;
  private loadError = '';
  private status: BackendStatus | null = null;
  private recordingDir = '';

  /** window_id 在原生侧是 HWND，这里保留十进制字符串，调用工具时再转 number。 */
  private readonly nativeWindowIds = new Map<string, string>();

  constructor(private readonly options: { sessionLabel: string; delegate: NativeDelegate }) {}

  private async ensureDriver(): Promise<DriverLike> {
    if (this.driver) return this.driver;
    if (this.loadError) throw new BackendError('backend_unavailable', this.loadError);
    try {
      const mod = (await import(/* @vite-ignore */ DRIVER_PACKAGE)) as {
        CuaDriver: { create(options?: unknown): DriverLike };
      };
      const driver = mod.CuaDriver.create(undefined);
      if (typeof driver.isAvailable === 'function' && !driver.isAvailable()) {
        throw new Error('Cua Driver 原生库不可用（平台或架构不匹配）');
      }
      this.driver = driver;
      return driver;
    } catch (e) {
      const message = String((e as Error)?.message || e);
      this.loadError = /Cannot find package|Cannot find module|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND/i.test(message)
        ? `未安装 ${DRIVER_PACKAGE}，无法使用 Cua 后端`
        : message;
      throw new BackendError('backend_unavailable', this.loadError);
    }
  }

  async callTool<T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T> {
    const driver = await this.ensureDriver();
    let result: DriverToolResult;
    try {
      result = await driver.callTool(name, JSON.stringify(args));
    } catch (e) {
      throw this.toBackendError(String((e as Error)?.message || e), e);
    }
    const structured = result?.structuredJson ? safeParse(result.structuredJson) : null;
    if (result?.isError) {
      throw this.toBackendError(String(result.text || `${name} 执行失败`), structured);
    }
    // degraded 只说明画面降级，不构成失败；保留给上层作为证据说明。
    return (structured ?? { text: result?.text ?? '' }) as T;
  }

  /** 把 Cua 的文本与结构化错误归入言智固定错误码，不靠模型猜。 */
  private toBackendError(text: string, structured: unknown): BackendError {
    const flat = `${text} ${JSON.stringify(structured ?? '')}`.toLowerCase();
    const code = (structured as { code?: string } | null)?.code?.toLowerCase() || '';
    if (code.includes('background_unavailable') || flat.includes('background_unavailable')) {
      return new BackendError('background_unavailable', text, { structured });
    }
    if (code.includes('stale_revision') || flat.includes('stale_revision') || flat.includes('stale token')) {
      return new BackendError('observation_stale', text, { structured });
    }
    if (flat.includes('no window with window_id') || flat.includes('window not found') || flat.includes('no matching window')) {
      return new BackendError('window_not_found', text, { structured });
    }
    if (flat.includes('ambiguous') || flat.includes('multiple windows')) {
      return new BackendError('window_ambiguous', text, { structured });
    }
    if (
      code.includes('permission')
      || flat.includes('permission required')
      || flat.includes('ui pi')
      || flat.includes('uac')
      || flat.includes('elevated')
      || flat.includes('administrator')
      || flat.includes('this session\'s permission')
    ) {
      return new BackendError('permission_denied', text, { structured });
    }
    if (flat.includes('invalid arguments') || flat.includes('not supported') || flat.includes('unsupported')) {
      return new BackendError('unsupported_action', text, { structured });
    }
    if (flat.includes('timed out') || flat.includes('timeout')) {
      return new BackendError('timeout', text, { structured });
    }
    return new BackendError('driver_error', text, { structured });
  }

  async probe(): Promise<BackendStatus> {
    const checkedAt = Date.now();
    if (process.platform !== 'win32' && process.platform !== 'darwin' && process.platform !== 'linux') {
      return { backend: this.id, available: false, platform: process.platform, capabilities: [], limitations: [], reason: 'unsupported_platform', checkedAt };
    }
    try {
      const driver = await this.ensureDriver();
      const metadata = await driver.metadata();
      this.status = {
        backend: this.id,
        available: true,
        platform: process.platform,
        driverVersion: String(metadata?.driverVersion || ''),
        contractVersion: String(metadata?.contractVersion || ''),
        capabilities: ['background_delivery', 'uia_snapshot', 'element_token_actions', 'verify_state', 'recording', 'window_list'],
        limitations: [
          'Electron 与部分 Chromium 内容可能拒绝后台投递，需要显式前台降级',
          '管理员权限窗口受 Windows UIPI 限制，无法输入（重试无效）',
          'verify_state 在遍历不完整或含不可信区域时返回 unknown，不当作成功',
        ],
        checkedAt,
      };
      return this.status;
    } catch (e) {
      return {
        backend: this.id,
        available: false,
        platform: process.platform,
        capabilities: [],
        limitations: [],
        reason: String((e as Error)?.message || e).slice(0, 200),
        checkedAt,
      };
    }
  }

  private idKey(window: BackendWindowHandle['window']): string {
    return `${Number(window.pid) || 0}:${String(window.title || '')}`;
  }

  /**
   * 取原生窗口句柄。会话可能绑定的是「由原生窗口枚举发现的窗口」，此时本地缓存里没有句柄，
   * 必须按 pid + 标题重新解析一次，而不是直接判定快照过期。
   */
  private async nativeIdOf(handle: BackendWindowHandle): Promise<string> {
    const key = this.idKey(handle.window);
    const remembered = this.nativeWindowIds.get(key);
    if (remembered) return remembered;
    const fromWindow = String((handle.window as { nativeWindowId?: unknown }).nativeWindowId || '');
    if (fromWindow) {
      this.nativeWindowIds.set(key, fromWindow);
      return fromWindow;
    }
    const pid = Number(handle.pid ?? handle.window.pid) || undefined;
    if (pid == null) {
      throw new BackendError('window_not_found', '无法解析目标窗口的原生句柄，请重新观察窗口');
    }
    const raw = await this.callTool<{ windows?: Array<Record<string, unknown>> }>('list_windows', {
      pid,
      session: this.options.sessionLabel,
    });
    const title = String(handle.window.title || '').toLowerCase();
    const candidates = (Array.isArray(raw?.windows) ? raw.windows : []).filter((item) => {
      if (!title) return true;
      return String(item?.title || '').toLowerCase() === title;
    });
    const fallback = candidates.length ? candidates[0]
      : (Array.isArray(raw?.windows) ? raw.windows : []).find((item) => String(item?.title || '').toLowerCase().includes(title));
    if (!fallback) throw new BackendError('window_not_found', `Cua 侧找不到窗口 pid=${pid} title=${handle.window.title}`);
    const nativeWindowId = String(fallback?.window_id ?? '');
    this.nativeWindowIds.set(key, nativeWindowId);
    return nativeWindowId;
  }

  async resolveWindow(query: { pid?: number; title?: string; processName?: string }): Promise<BackendWindowHandle> {
    const raw = await this.callTool<{ windows?: Array<Record<string, unknown>> }>('list_windows', {
      ...(query.pid != null ? { pid: Number(query.pid) } : {}),
      ...(query.processName ? { app: String(query.processName) } : {}),
      session: this.options.sessionLabel,
    });
    const title = String(query.title || '').toLowerCase();
    const list = Array.isArray(raw?.windows) ? raw.windows : [];
    const matches = list.filter((item) => {
      if (title && !String(item?.title || '').toLowerCase().includes(title)) return false;
      if (query.processName && !String(item?.app_name || '').toLowerCase().includes(query.processName.toLowerCase())) return false;
      return true;
    });
    if (!matches.length) throw new BackendError('window_not_found', `no Cua window matched ${JSON.stringify(query)}`);
    if (matches.length > 1) {
      throw new BackendError('window_ambiguous', `${matches.length} windows matched the requested target`, {
        candidates: matches.slice(0, 8).map((item) => ({ pid: item?.pid, title: item?.title })),
      });
    }
    const item = matches[0];
    const bounds = (item?.bounds || {}) as { x?: number; y?: number; width?: number; height?: number };
    const pid = Number(item?.pid) || undefined;
    const windowTitle = String(item?.title || '');
    const nativeWindowId = String(item?.window_id ?? '');
    const window = {
      id: this.idKey({ pid, title: windowTitle } as BackendWindowHandle['window']),
      app: String(item?.app_name || item?.exe_path || 'unknown'),
      pid,
      title: windowTitle,
      rect: {
        x: Number(bounds.x) || 0,
        y: Number(bounds.y) || 0,
        width: Math.max(1, Number(bounds.width) || 1),
        height: Math.max(1, Number(bounds.height) || 1),
      },
    };
    this.nativeWindowIds.set(window.id, nativeWindowId);
    return { window, pid, nativeWindowId };
  }

  async snapshot(handle: BackendWindowHandle, options: SnapshotOptions): Promise<BackendObservation> {
    const windowId = await this.nativeIdOf(handle);
    const pid = Number(handle.pid ?? handle.window.pid) || 0;
    const args: Record<string, unknown> = {
      pid,
      window_id: Number(windowId),
      session: this.options.sessionLabel,
      include_screenshot: options.includeScreenshot,
      tree_format: 'both',
      timeout_ms: 4000,
    };
    if (options.includeUi) {
      if (options.maxNodes) args.max_elements = Math.min(5000, Math.max(1, Math.floor(options.maxNodes)));
      if (options.maxDepth) args.max_depth = Math.max(1, Math.floor(options.maxDepth));
      if (options.query) args.query = String(options.query);
    } else {
      args.include_accessibility_tree = false;
    }
    const screenshotFile = options.includeScreenshot ? options.screenshotFile || '' : '';
    if (screenshotFile) args.screenshot_out_file = screenshotFile;

    const state = await this.callTool<Record<string, unknown>>('get_window_state', args);
    const elements = Array.isArray(state?.elements) ? (state.elements as CuaElement[]) : [];
    const rows = Array.isArray(state?.observations) ? (state.observations as CuaObservationRow[]) : [];
    const bounds = (state?.window_bounds || {}) as { x?: number; y?: number; width?: number; height?: number };
    const originX = Number(bounds.x) || handle.window.rect?.x || 0;
    const originY = Number(bounds.y) || handle.window.rect?.y || 0;
    const nodes: UiNode[] = elements.map((element, index) => {
      const frame = element.frame || { x: 0, y: 0, w: 0, h: 0 };
      return {
        ref: String(element.element_token || ''),
        runtimeId: String(element.element_token || `cua:${index}`),
        name: String(element.label || ''),
        automationId: '',
        controlType: String(element.role || ''),
        className: '',
        value: String(element.value ?? ''),
        depth: Number(element.depth) || 0,
        enabled: element.enabled !== false,
        offscreen: false,
        keyboardFocusable: (element.actions || []).length > 0,
        focused: false,
        // 统一成窗口相对坐标，与言智现有 act 语义一致。
        x: Number(frame.x) - originX,
        y: Number(frame.y) - originY,
        width: Number(frame.w) || 0,
        height: Number(frame.h) || 0,
      };
    });
    for (const [index, row] of rows.slice(0, 120).entries()) {
      if (nodes.some((node) => node.name && node.name === String(row.label || ''))) continue;
      nodes.push({
        ref: '',
        runtimeId: `cua-obs-${index}`,
        name: String(row.label || ''),
        automationId: '',
        controlType: String(row.role || ''),
        className: '',
        value: '',
        depth: Number(row.depth) || 0,
        enabled: true,
        offscreen: false,
        keyboardFocusable: false,
        focused: false,
        x: 0,
        y: 0,
        width: 0,
        height: 0,
      });
    }

    let screenshot = null;
    if (options.includeScreenshot) {
      const written = screenshotFile && fs.existsSync(screenshotFile) ? screenshotFile : '';
      if (written) {
        const embeddedBase64 = String((state?.screenshot_base64 || state?.image_base64) || '');
        if (!embeddedBase64 && !isPngFile(written)) {
          throw new BackendError('driver_error', `截图未写入预期文件: ${written}`);
        }
        screenshot = {
          file: written,
          width: Number(state?.screenshot_width) || 0,
          height: Number(state?.screenshot_height) || 0,
        };
      } else if (state?.images && Array.isArray(state.images)) {
        throw new BackendError('driver_error', 'Cua 返回了内嵌截图但控制面未指定落盘路径');
      }
    }

    const treeMarkdown = String(state?.tree_markdown || '');
    return {
      snapshotId: String(state?.snapshot_id || '') || undefined,
      captureId: String(state?.capture_id || '') || undefined,
      uiTreeRevision: String(state?.ui_tree_revision || '') || undefined,
      nodes,
      screenshot,
      elementsComplete: state?.elements_complete !== false,
      containsUntrustedRegion: treeMarkdown.includes('untrusted') || state?.contains_untrusted_region === true,
      truncated: state?.truncated === true,
      coordinateFrame: state?.coordinate_frame === 'screen' ? 'screen' : 'window',
      windowBounds: {
        x: originX,
        y: originY,
        width: Math.max(1, Number(bounds.width) || handle.window.rect?.width || 1),
        height: Math.max(1, Number(bounds.height) || handle.window.rect?.height || 1),
      },
      createdAt: Date.now(),
      source: this.id,
    };
  }

  private async targetArgs(handle: BackendWindowHandle): Promise<Record<string, unknown>> {
    const windowId = await this.nativeIdOf(handle);
    return { pid: Number(handle.pid ?? handle.window.pid) || 0, window_id: Number(windowId), session: this.options.sessionLabel };
  }

  async act(request: BackendActionRequest): Promise<BackendActionResult> {
    const target = await this.targetArgs(request.handle);
    const delivery = request.delivery;
    const revision = request.observation?.uiTreeRevision;
    const captureId = request.observation?.captureId;
    const args: Record<string, unknown> = { ...target, delivery_mode: delivery };
    if (revision) args.ui_tree_revision = revision;
    let toolName = 'click';

    switch (request.kind) {
      case 'click':
      case 'double_click':
      case 'right_click': {
        if (request.ref) {
          args.element_token = request.ref;
          delete args.capture_id;
        } else {
          if (!captureId) throw new BackendError('observation_stale', '坐标动作必须由本次快照准入');
          args.capture_id = captureId;
          args.x = Number(request.x) || 0;
          args.y = Number(request.y) || 0;
        }
        if (request.kind === 'right_click') args.button = 'right';
        else if (request.button) args.button = request.button;
        args.count = request.kind === 'double_click' || request.double ? 2 : 1;
        break;
      }
      case 'click_element': {
        if (!request.ref) throw new BackendError('unsupported_action', 'click_element 需要 ref（元素 token）');
        args.element_token = request.ref;
        break;
      }
      case 'move': {
        toolName = 'move_cursor';
        args.x = Number(request.x) || 0;
        args.y = Number(request.y) || 0;
        break;
      }
      case 'scroll': {
        toolName = 'scroll';
        args.direction = request.direction || (Number(request.deltaY || 0) < 0 ? 'up' : 'down');
        args.amount = Math.max(1, Math.min(30, Math.abs(Math.round(Number(request.deltaY) || 3)) || 3));
        if (request.ref) args.element_token = request.ref;
        break;
      }
      case 'drag': {
        toolName = 'drag';
        args.from_x = Number(request.fromX) || 0;
        args.from_y = Number(request.fromY) || 0;
        args.to_x = Number(request.toX) || 0;
        args.to_y = Number(request.toY) || 0;
        if (request.button) args.button = request.button;
        break;
      }
      case 'type': {
        toolName = 'type_text';
        args.text = String(request.text || '');
        if (request.ref) args.element_token = request.ref;
        break;
      }
      case 'press_key': {
        toolName = 'press_key';
        const keys = (request.keys || []).map((key) => String(key).trim()).filter(Boolean);
        if (!keys.length) throw new BackendError('unsupported_action', 'keys 不能为空');
        if (keys.length > 1) {
          toolName = 'hotkey';
          args.keys = keys;
        } else {
          args.key = keys[0];
        }
        break;
      }
      case 'hotkey': {
        toolName = 'hotkey';
        const hotkeys = (request.keys || []).map((key) => String(key).trim()).filter(Boolean);
        if (hotkeys.length < 2) throw new BackendError('unsupported_action', 'hotkey 至少需要两个键');
        args.keys = hotkeys;
        break;
      }
      case 'set_value': {
        toolName = 'set_value';
        args.value = String(request.value ?? '');
        if (request.ref) args.element_token = request.ref;
        break;
      }
      default:
        throw new BackendError('unsupported_action', `Cua 后端不支持动作 ${String(request.kind)}`);
    }

    const result = await this.callTool<Record<string, unknown>>(toolName, args);
    return this.mapActionResult(result, delivery);
  }

  private mapActionResult(result: Record<string, unknown>, delivery: BackendDeliveryMode): BackendActionResult {
    const escalation = (result?.escalation || null) as { target?: string; reason?: string } | null;
    const effect = String(result?.effect || '');
    const deliveredMode = String((result?.delivery as { mode?: string } | null)?.mode || delivery);
    const reasonName = String(escalation?.reason || '');
    const base = {
      delivery: (deliveredMode === 'foreground' ? 'foreground' : 'background') as BackendDeliveryMode,
      route: String(result?.route || ''),
      evidence: Array.isArray(result?.evidence) ? (result.evidence as unknown[]).map(String) : [],
    };
    if (escalation?.target === 'Foreground' || reasonName === 'Foreground') {
      const reason = ESCALATION_REASON_BY_NAME[reasonName.toLowerCase()] || reasonName;
      if (reason === 'PermissionRequired') {
        throw new BackendError('permission_denied', 'Cua 拒绝该投递：权限不足', { escalation });
      }
      // 后台路由不可用/未落地：这是结构化拒绝，交由路由器按策略决定是否升级前台。
      throw new BackendError('background_unavailable', `后台投递未完成（${reason || 'delivery_failed'}）`, { escalation });
    }
    if (effect === 'verified' || effect === 'ok') return { status: 'ok', ...base };
    if (effect === 'unverifiable') {
      // 已投递但读不回：不能声称成功，必须重新观察或走 verify。
      return { status: 'unknown', ...base, message: String(result?.hint || '动作已投递但效果不可回读，需重新观察确认'), requiresReobserve: true };
    }
    if (effect === 'no_effect' || effect === 'failed') {
      return { status: 'failed', ...base, message: String(result?.summary || '动作未生效') };
    }
    return { status: 'unknown', ...base, message: `未知回执效果：${effect || 'empty'}`, requiresReobserve: true };
  }

  async verify(
    handle: BackendWindowHandle,
    predicates: VerifyPredicate[],
    observation: BackendObservation | null,
    options: VerifyOptions = {},
  ): Promise<VerifyResult> {
    const startedAt = Date.now();
    const local = predicates.filter((predicate) => predicate.kind !== 'window' && predicate.kind !== 'element');
    const expect = predicates
      .filter((predicate) => predicate.kind === 'window' || predicate.kind === 'element')
      .map(toCuaExpectation)
      .filter(Boolean) as Record<string, unknown>[];

    let cuaResults: Awaited<ReturnType<CuaDriverBackend['callVerify']>> = [];
    if (expect.length) cuaResults = await this.callVerify(await this.targetArgs(handle), expect);
    const localResults = local.length ? await verifyLocalPredicates(this.options.delegate, handle, local, observation, options.allowedRoots || []) : [];

    const merged = [...cuaResults, ...localResults].map((item, index) => ({ ...item, index }));
    const evidence = observation?.screenshot ? [observation.screenshot.file] : [];
    return {
      status: combineVerifyStatuses(merged),
      predicates: merged,
      elapsedMs: Date.now() - startedAt,
      evidence,
      backend: this.id,
    };
  }

  private async callVerify(
    target: Record<string, unknown>,
    expect: Record<string, unknown>[],
  ): Promise<Array<{ index: number; status: 'satisfied' | 'unsatisfied' | 'unknown'; observed: Record<string, unknown>; unknownReason?: string }>> {
    const result = await this.callTool<Record<string, unknown>>('verify_state', {
      ...target,
      expect: expect.slice(0, 8),
      stable_samples: 2,
      timeout_ms: 8000,
    });
    const predicates = Array.isArray(result?.predicates) ? (result.predicates as Array<Record<string, unknown>>) : [];
    return predicates.map((item, index) => ({
      index,
      status: (String(item?.status || 'unknown') === 'satisfied'
        ? 'satisfied'
        : String(item?.status || '') === 'unsatisfied'
          ? 'unsatisfied'
          : 'unknown') as 'satisfied' | 'unsatisfied' | 'unknown',
      observed: safeParseObject(String(item?.observed_json || '{}')),
      unknownReason: item?.unknown_reason ? String(item.unknown_reason) : undefined,
    }));
  }

  async startRecording(options: RecordingOptions): Promise<void> {
    fs.mkdirSync(options.outputDir, { recursive: true });
    this.recordingDir = options.outputDir;
    await this.callTool('start_recording', {
      output_dir: options.outputDir,
      record_video: options.recordVideo === true,
      redact_values: options.redactValues || [],
      session: this.options.sessionLabel,
    });
  }

  async stopRecording(): Promise<RecordingResult> {
    const result = await this.callTool<Record<string, unknown>>('stop_recording', { session: this.options.sessionLabel });
    const dir = String(result?.output_dir || result?.dir || this.recordingDir || '');
    const files = Array.isArray(result?.files) ? (result.files as unknown[]).map(String) : [];
    const actionsFile = files.find((file) => /actions?\.(json|jsonl)$/i.test(file) || /json$/i.test(path.extname(file)))
      || (dir && fs.existsSync(path.join(dir, 'actions.jsonl')) ? path.join(dir, 'actions.jsonl') : undefined);
    const videoFile = files.find((file) => /\.(mp4|webm|mov)$/i.test(file));
    return {
      dir,
      actionsFile,
      videoFile,
      actionCount: Number(result?.action_count ?? result?.steps ?? 0) || 0,
      redacted: true,
      warning: '录制脱敏只清理动作 JSON；截图与视频不会自动脱敏，敏感输入期间必须暂停录制。',
    };
  }

  async dispose(): Promise<void> {
    const driver = this.driver;
    this.driver = null;
    this.status = null;
    this.nativeWindowIds.clear();
    if (!driver) return;
    try {
      await driver.shutdown();
    } catch {
      /* 关停失败不影响控制面 */
    }
  }
}

function toCuaExpectation(predicate: VerifyPredicate): Record<string, unknown> | null {
  if (predicate.kind === 'window') {
    const window: Record<string, unknown> = {};
    if (predicate.exists != null) window.exists = !!predicate.exists;
    if (predicate.boundsAtLeast) window.bounds = { at_least: predicate.boundsAtLeast };
    // 标题与进程匹配由控制面在窗口谓词里本地判定，Cua 只断言窗口存在性。
    return Object.keys(window).length ? { window } : { window: { exists: true } };
  }
  if (predicate.kind === 'element') {
    const selector: Record<string, unknown> = {};
    if (predicate.role) selector.role = predicate.role;
    if (predicate.nameContains) selector.label_contains = predicate.nameContains;
    const element: Record<string, unknown> = { selector };
    if (predicate.exists != null) element.exists = !!predicate.exists;
    if (predicate.enabled != null) element.enabled = !!predicate.enabled;
    if (predicate.valueEquals != null) element.value_equals = String(predicate.valueEquals);
    return { element };
  }
  return null;
}

function safeParse(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function safeParseObject(raw: string): Record<string, unknown> {
  return safeParse(raw) || {};
}

function isPngFile(file: string): boolean {
  try {
    const handle = fs.openSync(file, 'r');
    try {
      const head = Buffer.alloc(4);
      const read = fs.readSync(handle, head, 0, 4, 0);
      return read === 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    } finally {
      fs.closeSync(handle);
    }
  } catch {
    return false;
  }
}

/**
 * 电脑操作执行后端抽象。
 *
 * 控制面（会话、授权、动作分级、急停、审计）始终在 computer-use.ts；
 * 本目录只负责「一次观察/一个动作/一次验收怎样落到本机 UI 上」，
 * 因此两个实现必须返回同一套语义：窗口句柄、观察快照、动作结果、验收结论。
 *
 * 关键约定（与 Cua Driver 融合方案 §5.2 / §6.4 一致）：
 * - 验收结论只有 satisfied / unsatisfied / unknown，unknown 绝不能当成成功。
 * - 后台投递失败必须是结构化错误码，路由器才允许按策略升级前台。
 * - 快照代次（observation generation）由后端给出，过期引用要在动作前被拒绝，
 *   不允许拿着旧坐标或旧元素 token 继续输入。
 */
import type { UiNode } from '../computer-ui.js';
import type { ControlActionEffect, ControlWindow } from '../computer-control-session.js';

/** 可选后端。'auto' 只出现在配置里，不会作为已选后端返回。 */
export type ComputerBackendId = 'native' | 'cua-driver';
export type ComputerBackendChoice = 'auto' | ComputerBackendId;

/** 输入投递方式：background 不抢焦点，foreground 是显式升级。 */
export type BackendDeliveryMode = 'background' | 'foreground';

export type VerifyStatus = 'satisfied' | 'unsatisfied' | 'unknown';

/** 结构化错误码：路由器据此决定回退、升级前台还是直接终止。 */
export type BackendErrorCode =
  | 'backend_unavailable'
  | 'unsupported_platform'
  | 'unsupported_action'
  | 'background_unavailable'
  | 'window_not_found'
  | 'window_ambiguous'
  | 'observation_stale'
  | 'permission_denied'
  | 'target_protected'
  | 'verify_unknown'
  | 'timeout'
  | 'driver_error';

/** 允许自动升级前台的结构化后台拒绝码。其他错误码不得升级。 */
const ESCALABLE_CODES = new Set<BackendErrorCode>(['background_unavailable']);

export class BackendError extends Error {
  constructor(
    public readonly code: BackendErrorCode,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'BackendError';
  }

  /** 只有明确的后台不可用才允许升级为前台重试（方案 §6.2）。 */
  get escalableToForeground(): boolean {
    return ESCALABLE_CODES.has(this.code);
  }
}

export interface BackendStatus {
  backend: ComputerBackendId;
  available: boolean;
  platform: NodeJS.Platform;
  driverVersion?: string;
  contractVersion?: string;
  /** 该后端确定支持的能力名，供 computer_control_backend_status 展示。 */
  capabilities: string[];
  /** 已知限制，必须如实写出，不能只报「可用」。 */
  limitations: string[];
  reason?: string;
  checkedAt: number;
}

/** 后端内部持有的窗口定位信息：言智窗口 + 原生句柄。 */
export interface BackendWindowHandle {
  window: ControlWindow;
  pid?: number;
  /** 原生窗口句柄（Windows 为 HWND 字符串）。Cua 侧为 bigint 的十进制字符串。 */
  nativeWindowId?: string;
}

export interface BackendScreenshot {
  /** 已落到插件截图目录的文件绝对路径，沿用现有 /screenshots/:name 通道展示。 */
  file: string;
  width: number;
  height: number;
}

export interface BackendObservation {
  /** 快照代次，映射到 ControlObservation.version 的生成依据。 */
  snapshotId?: string;
  /** 坐标动作的准入凭据（只对同一次快照有效）。 */
  captureId?: string;
  /** UIA 树代次；动作时可要求一致性。 */
  uiTreeRevision?: string;
  nodes: UiNode[];
  screenshot: BackendScreenshot | null;
  /** 元素遍历是否完整。false 时「找不到元素」不能判为满足或不满足。 */
  elementsComplete: boolean;
  /** 树中是否含不可信区域（如受保护内容）。 */
  containsUntrustedRegion: boolean;
  truncated: boolean;
  coordinateFrame: 'window' | 'screen';
  windowBounds?: { x: number; y: number; width: number; height: number };
  createdAt: number;
  source: ComputerBackendId;
}

export type BackendActionKind =
  | 'click'
  | 'double_click'
  | 'right_click'
  | 'move'
  | 'scroll'
  | 'drag'
  | 'type'
  | 'press_key'
  | 'hotkey'
  | 'set_value'
  | 'click_element';

export interface BackendActionRequest {
  kind: BackendActionKind;
  handle: BackendWindowHandle;
  effect: ControlActionEffect;
  delivery: BackendDeliveryMode;
  /** 动作所依据的观察；坐标与 ref 必须由它准入。 */
  observation: BackendObservation | null;
  /** 元素引用（言智 ref = 后端 element_token）。 */
  ref?: string;
  /** 窗口相对坐标。 */
  x?: number;
  y?: number;
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
  /** 窗口相对坐标到物理像素的缩放（原生路径使用；Cua 由快照坐标系决定）。 */
  scale?: number;
  button?: 'left' | 'right' | 'middle';
  double?: boolean;
  deltaY?: number;
  direction?: 'up' | 'down' | 'left' | 'right';
  text?: string;
  keys?: string[];
  value?: string;
  /** 语义元素定位（UIA），坐标动作升级为目标。 */
  selector?: { name?: string; nameContains?: string; automationId?: string; controlType?: string };
}

export interface BackendActionResult {
  status: 'ok' | 'failed' | 'unknown';
  delivery: BackendDeliveryMode;
  code?: BackendErrorCode;
  message?: string;
  /** 后端实际使用的投递路径（如 UIA Invoke / PostMessage / SendInput）。 */
  route?: string;
  /** 动作后是否需要（且已经）重新观察才能继续判定成功。 */
  requiresReobserve?: boolean;
  escalated?: boolean;
  evidence?: string[];
}

export type VerifyPredicate =
  | {
      kind: 'window';
      exists?: boolean;
      titleContains?: string;
      processName?: string;
      boundsAtLeast?: { width: number; height: number };
    }
  | {
       kind: 'element';
       /** 优先用最近快照里的 ref（= 后端 element_token）。 */
       ref?: string;
       role?: string;
       /** 元素名称精确匹配。 */
       name?: string;
       nameContains?: string;
      automationId?: string;
      valueEquals?: string;
      exists?: boolean;
      enabled?: boolean;
    }
  | {
      kind: 'file';
      path: string;
      exists?: boolean;
      nonEmpty?: boolean;
      sha256?: string;
      modifiedAfter?: number;
    }
  | {
      kind: 'process';
      name?: string;
      pid?: number;
      running: boolean;
    };

export interface VerifyPredicateResult {
  index: number;
  status: VerifyStatus;
  observed: Record<string, unknown>;
  unknownReason?: string;
}

export interface VerifyResult {
  status: VerifyStatus;
  predicates: VerifyPredicateResult[];
  elapsedMs: number;
  /** 证据文件（截图/记录）绝对路径，供面板时间线引用。 */
  evidence: string[];
  backend: ComputerBackendId;
}

export interface RecordingOptions {
  /** 记录目录，必须在任务工作区内。 */
  outputDir: string;
  recordVideo: boolean;
  /** 动作 JSON 中的敏感值替换；注意截图与视频不会自动脱敏。 */
  redactValues: string[];
}

export interface RecordingResult {
  dir: string;
  actionsFile?: string;
  videoFile?: string;
  actionCount: number;
  redacted: boolean;
  /** 未脱敏画面风险提示，必须回传给用户。 */
  warning: string;
}

export interface SnapshotOptions {
  includeScreenshot: boolean;
  includeUi: boolean;
  /** 截图落盘路径（由控制面按现有命名规则生成）。 */
  screenshotFile?: string;
  maxDepth?: number;
  maxNodes?: number;
  /** 元素子串过滤，格式为 Cua 的 `a|b` 或字面量。 */
  query?: string;
}

export interface VerifyOptions {
  /** 文件类谓词允许访问的目录；超出范围的结论一律 unknown。 */
  allowedRoots?: string[];
}

export interface ComputerBackend {
  readonly id: ComputerBackendId;
  probe(): Promise<BackendStatus>;
  /** 唯一确定目标窗口；歧义与缺失必须抛结构化 BackendError。 */
  resolveWindow(query: { pid?: number; title?: string; processName?: string }): Promise<BackendWindowHandle>;
  snapshot(handle: BackendWindowHandle, options: SnapshotOptions): Promise<BackendObservation>;
  act(request: BackendActionRequest): Promise<BackendActionResult>;
  verify(handle: BackendWindowHandle, predicates: VerifyPredicate[], observation: BackendObservation | null, options?: VerifyOptions): Promise<VerifyResult>;
  startRecording?(options: RecordingOptions): Promise<void>;
  stopRecording?(): Promise<RecordingResult>;
  dispose(): Promise<void>;
}

/** 原生后端复用现有执行体：由 computer-use.ts 注入，避免复制一份 PowerShell 实现。 */
export interface NativeDelegate {
  listWindows(query: { processName?: string; page?: number; pageSize?: number }): Promise<ControlWindow[]>;
  /** 原生截图沿用插件自己的临时目录与命名规则，因此不接受外部路径。 */
  screenshot(handle: BackendWindowHandle): Promise<BackendScreenshot | null>;
  uiTree(handle: BackendWindowHandle, options: { maxDepth?: number; maxNodes?: number }): Promise<{ revision: string; nodes: UiNode[] }>;
  act(request: BackendActionRequest): Promise<BackendActionResult>;
  /** 进程是否存在（验收用）。 */
  processRunning(query: { pid?: number; name?: string }): Promise<boolean>;
}

export function normalizeBackendChoice(value: unknown): ComputerBackendChoice {
  const raw = String(value || 'native').trim().toLowerCase();
  if (raw === 'auto' || raw === 'cua' || raw === 'cua-driver') return raw === 'cua' ? 'cua-driver' : (raw as ComputerBackendChoice);
  if (raw === 'native') return 'native';
  return 'native';
}

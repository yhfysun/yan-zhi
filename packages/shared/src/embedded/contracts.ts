/**
 * 嵌入式开发模式与课程实验之间的契约（唯一真相源）。
 *
 * 三条边界：
 *   1) 课程只声明「这个实验要验证什么」（EmbeddedLessonExperiment），
 *      不直接持有串口会话；真实执行在嵌入式模式的工作台里。
 *   2) 跳转只带标识（EmbeddedLessonExperimentLaunch），不带任何设备数据。
 *   3) 回写只带摘要（EmbeddedLessonEvidence），完整串口日志留在本机，
 *      不进课程进度、不进模型上下文。
 *
 * 课程侧与工作台侧都从这里 import，避免两处各写一份结构。
 */

/** 传输形态：应用内模拟 / 应用内回环 / 真实串口（P1 起）。 */
export type EmbeddedTransportKind = 'simulated-device' | 'virtual-loopback' | 'real-serial';

/** 板卡如何连主机（P1 真实串口枚举/打开的语义）。 */
export type EmbeddedConnectKind = 'usb-cdc' | 'uart-bridge' | 'isp-serial';

/** 工具链种类：命令白名单据此放行可执行文件。 */
export type EmbeddedToolchainKind = 'arduino-cli' | 'esp-idf' | 'keil-c51' | 'none';

/** 某课程模块在该板上的支持度。 */
export type EmbeddedModuleSupport = 'native' | 'bit-bang' | 'external' | 'none';

/** 板卡 profile：数据化描述，页面不散落板卡信息。 */
export interface EmbeddedBoardProfile {
  readonly id: string;
  readonly vendor: string;
  readonly chip: string;
  readonly frameworks: readonly string[];
  readonly defaultBaud: number;
  readonly uploadCommandTemplate: string;
  readonly monitorCommandTemplate: string;
  readonly requirements: readonly string[];
  readonly docsUrl: string;
  /** —— 以下 P1 新增，均可选，缺省不影响 P0 —— */
  /** 编译/下载走哪套工具链（决定命令白名单）。 */
  readonly toolchain?: EmbeddedToolchainKind;
  /** 编译命令模板（白名单内、占位符替换后执行）。 */
  readonly buildCommandTemplate?: string;
  /** 工具链探测命令模板。 */
  readonly detectCommandTemplate?: string;
  /** 连接形态。 */
  readonly connect?: EmbeddedConnectKind;
  /** 课程模块（1–9）支持度矩阵，UI 据此给"这块板能做哪几课"。 */
  readonly moduleSupport?: Readonly<Record<number, EmbeddedModuleSupport>>;
}

/** 实验检查项：全部通过才算实验完成（不允许「点击完成」代替证据）。 */
export interface EmbeddedExperimentCheck {
  readonly id: string;
  readonly title: string;
  /**
   * 判定方式：
   *  - frame-received：监视器里出现过含 expect 片段的接收帧
   *  - frame-sent：用户确实发出过含 expect 片段的帧
   *  - field-equals：解析出的字段名等于期望值
   *  - manual：只能由学习者自己确认（必须写明理由）
   */
  readonly kind: 'frame-received' | 'frame-sent' | 'field-equals' | 'manual';
  /** HEX 片段（如 "AA 03"）或 ASCII 关键片段；field-equals 时为 "字段名=值"。 */
  readonly expect?: string;
  readonly note?: string;
}

/** 模拟设备的应答规则：收到含 match 片段的帧后回 reply。 */
export interface EmbeddedDeviceReply {
  readonly match: string;
  readonly reply: string;
}

/** 学习者在本实验里需要主动发出的帧。 */
export interface EmbeddedSendFrame {
  readonly label: string;
  /** HEX（空格分隔）或 ASCII 文本。 */
  readonly payload: string;
}

/** 课程实验定义：课程内容侧声明，工作台侧执行。 */
export interface EmbeddedLessonExperiment {
  readonly experimentId: string;
  readonly title: string;
  readonly brief: string;
  readonly transport: EmbeddedTransportKind;
  readonly boardProfileId?: string;
  /** 模拟设备打开后主动上报的帧（按顺序发送一次）。 */
  readonly deviceFrames?: readonly string[];
  /** 模拟设备的应答规则。 */
  readonly deviceReplies?: readonly EmbeddedDeviceReply[];
  /** 学习者需要发出的帧。 */
  readonly sendFrames: readonly EmbeddedSendFrame[];
  readonly checks: readonly EmbeddedExperimentCheck[];
}

/** 课程步骤「在嵌入式模式打开实验」携带的跳转参数。 */
export interface EmbeddedLessonExperimentLaunch {
  readonly coursePackageId: string;
  readonly lessonId: string;
  readonly experimentId: string;
  readonly boardProfileId?: string;
  readonly transport: EmbeddedTransportKind;
  readonly returnRoute: string;
}

/** 实验证据回写：只存摘要与校验结果。 */
export interface EmbeddedLessonEvidence {
  readonly coursePackageId: string;
  readonly lessonId: string;
  readonly experimentId: string;
  readonly status: 'simulated-pass' | 'real-pass' | 'failed';
  readonly toolchain?: string;
  readonly board?: string;
  readonly buildLogDigest?: string;
  readonly flashResult?: 'passed' | 'failed' | 'skipped';
  /** 串口摘要（帧计数 + 前后若干帧的 HEX 摘要），不是完整日志。 */
  readonly serialSummary?: string;
  readonly checks: ReadonlyArray<{ id: string; passed: boolean; note?: string }>;
  readonly recordedAt: number;
}

/** 课程完成判定：实验全部检查通过才允许标记课时完成。 */
export function isEmbeddedEvidencePassing(evidence: EmbeddedLessonEvidence | null | undefined): boolean {
  if (!evidence) return false;
  if (evidence.status === 'failed') return false;
  return evidence.checks.length > 0 && evidence.checks.every((check) => check.passed);
}

/** 实验 id 的形态校验（防止脏数据进路由参数）。 */
export function isEmbeddedExperimentId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{2,63}$/.test(value);
}

/**
 * 手机被控端 · 原生采集/注入桥抽象（2026-12-26 手机控手机）。
 * ------------------------------------------------------------------
 * 桌面被控端的采集走 Electron getDisplayMedia + WebRTC，注入走 C# 代理；手机端
 * 这两面都没有，只有原生插件：MediaProjection（ScreenHost）出 JPEG 帧、无障碍
 * （PhoneUse）注入触控。useRcHostSignaling 通过本接口与它们对话，从而同一套信令
 * 协议既服务桌面被控端、也服务手机被控端，且**桌面不注册桥 = 行为字节级不变**。
 *
 * 实现见 apps/mobile/src/rc-host-native.ts（Capacitor 侧）；包层只定义契约。
 */

export interface RcHostScreen {
  /** 物理像素，x/y 恒 0（手机单屏） */
  w: number;
  h: number;
}

export interface RcHostStreamConfig {
  fps: number;
  /** 相对全分辨率的缩放（与桌面 JPEG 档同口径 0.3~1，桥接层换算成 maxWidth） */
  scale: number;
  /** JPEG 压缩质量 30~90 */
  quality: number;
}

/** 一帧：JPEG 原始字节（直接进 host WS 二进制，与 C# 代理 onFrame 同格式） */
export type RcHostFrame = ArrayBuffer | Uint8Array;

/**
 * 触控动作（服务端 toMobileInputOp 归一化后的 op.op 口径）。
 * 桥接层负责落到 PhoneUse 原生方法；未知 op 返回 ok:false，绝不静默成功。
 */
export interface RcHostInputOp {
  op: string;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  dir?: string;
  text?: string;
  /** op='unlock' 时可选的锁屏密码（缺省用被控端本机保存的锁屏解锁密码） */
  pin?: string;
  /** op='unlock' 时可选的图案锁（1-9 顺序，如 12369；缺省用被控端本机保存的图案） */
  pattern?: string;
  /** op='mobileKey' 时的手机按键：back / home / recents / volume_up / volume_down */
  key?: string;
}

export interface RcHostFileEntry {
  name: string;
  size: number;
  mtime: number;
}

/**
 * 被控端文件收发（云端中继模式）：落在被控端自己的应用私有目录（手机为 Directory.Data/rc-files）。
 * 服务端只做 WS 中转、不落盘（服务器与手机不是同一台机器）；协议见 remote-control.ts 的 file.* 消息。
 */
export interface RcHostFiles {
  list(): Promise<RcHostFileEntry[]>;
  putBegin(name: string, size: number): Promise<{ ok: boolean; message?: string }>;
  putChunk(name: string, base64: string): Promise<{ ok: boolean; message?: string }>;
  putEnd(name: string): Promise<{ ok: boolean; size?: number; message?: string }>;
  putAbort(name: string): Promise<void>;
  read(name: string): Promise<{ ok: boolean; data?: string; size?: number; message?: string }>;
}

export interface RcNativeHostBridge {
  /** 仅 Android 原生环境为 true（桌面/Web 恒 false → 主流程走原有桌面采集） */
  isSupported(): boolean;
  /** 被控屏几何（物理像素）；未就绪返回 w/h<=0 */
  screen(): RcHostScreen;
  /** 开始推流：帧经 onFrame 回调交给信令层（走 host WS 二进制） */
  startStream(cfg: RcHostStreamConfig, onFrame: (frame: RcHostFrame) => void): Promise<void>;
  /** 会话中调档（不重弹系统授权） */
  configStream(cfg: RcHostStreamConfig): Promise<void>;
  /** 停止采集（会话结束必调，MediaProjection 是耗电+高敏感权限） */
  stopStream(): Promise<void>;
  /** 注入一条触控动作；失败带 message（信令层据此回 input.result） */
  applyInput(op: RcHostInputOp): Promise<{ ok: boolean; message?: string }>;
  /** 后台保活引导（Android 打开电池优化设置；其他平台不提供） */
  requestKeepAlive?(): Promise<{ ok: boolean; message?: string }>;
  /** 被控端常驻后台待命（Android 前台服务 + wakelock）：息屏/切后台后 host WS 不掉线 */
  startKeepAlive?(): Promise<{ ok: boolean; message?: string }>;
  /** 停止常驻待命（退出登录/离开页面壳时释放通知与 wakelock） */
  stopKeepAlive?(): Promise<void>;
  /** 自动修复无障碍服务开关（有 WRITE_SECURE_SETTINGS 时静默生效，否则返回 false 走手动） */
  ensureAccessibility?(): Promise<boolean>;
  /** 常驻待命状态：一步授权页据此显示 待命 / 电池优化 / 无障碍 状态 */
  keepAliveStatus?(): Promise<{ running: boolean; batteryExempt: boolean; accessibility: boolean }>;
  /** 把字节流保存到用户可见目录（base64；Android Documents 优先，失败回退应用外部目录） */
  saveFile?(name: string, base64: string): Promise<{ ok: boolean; path?: string; message?: string }>;
  /** 被控端采集/锁屏尺寸变化（旋转、分辨率变化）时通知信令层补报 host.kind */
  onScreenChange?(cb: (screen: RcHostScreen) => void): () => void;
  /** 原生采集被系统/用户停止，或系统投屏授权仍在等待 */
  onStreamStopped?(cb: (reason: string) => void): () => void;
  onConsentPending?(cb: (message: string) => void): () => void;
  /** 手机剪贴板互通（云端中继由 host WS 请求） */
  clipboardSet?(text: string): Promise<{ ok: boolean; message?: string }>;
  clipboardGet?(): Promise<{ ok: boolean; text?: string; message?: string }>;
  /** 文件收发（云端中继）：提供则 host.kind 上报 files:true，服务端才放行 /file/* 走 host WS */
  files?: RcHostFiles;
}

let bridge: RcNativeHostBridge | null = null;

export function registerRcMobileHostBridge(next: RcNativeHostBridge): void {
  bridge = next;
}

export function getRcMobileHostBridge(): RcNativeHostBridge | null {
  return bridge;
}

export function clearRcNativeHostBridgeForTests(): void {
  bridge = null;
}

/** 便捷判定：当前是否有可用的手机被控端原生桥（桌面恒 false）。 */
export function isRcMobileHostSupported(): boolean {
  try {
    return !!bridge && bridge.isSupported();
  } catch {
    return false;
  }
}

/**
 * 桌面 JPEG scale 档（0.3~1）→ 手机最长边像素上限（2026-12-28 修正）。
 * 先按高清屏基准 1280 封顶，再乘档位比例：流畅/均衡/清晰三档真正拉开像素量，
 * 避免 1080×2400 竖屏在 0.6~1 档全部钳成 1280、调档等于没调。
 */
export function mobileMaxWidthFor(screenW: number, screenH: number, scale: number): number {
  const longEdge = Math.max(screenW, screenH) || 1280;
  const normalized = Math.max(0.3, Math.min(1, scale || 1));
  const capped = Math.min(longEdge, 1280);
  return Math.max(320, Math.round(capped * normalized));
}

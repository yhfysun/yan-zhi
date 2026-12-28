// 手机被控端 · 原生桥注册（2026-12-26 手机控手机）。
// ------------------------------------------------------------------
// 把 ScreenHost（MediaProjection 投屏采集）与 PhoneUse（无障碍触控注入）缝成
// packages/ui 的 RcNativeHostBridge，供 useRcHostSignaling 的手机分支调用。
// 只有 Android 原生壳注册；桌面 / Web 不注册 → 被控端信令层保持原 Electron 路径。
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Clipboard } from '@capacitor/clipboard';
import { registerRcMobileHostBridge, mobileMaxWidthFor, getPhoneUseDriver } from '@yan-zhi/ui';
import type { RcHostInputOp, RcHostStreamConfig, RcHostFiles } from '@yan-zhi/ui';
import { isPhoneUseSupported } from './phone-use';

interface ScreenHostFrameEvent {
  b64: string;
  w: number;
  h: number;
  /** 缩放前的整屏物理尺寸（旋转时变化，控制端坐标以它为准） */
  screenW?: number;
  screenH?: number;
  ts: number;
}

interface ScreenHostPluginApi {
  status(): Promise<{ api: number; capturing: boolean; authorized: boolean }>;
  start(opts: { fps: number; quality: number; maxWidth: number; pin?: string; pattern?: string; autoApprove?: boolean }): Promise<{ ok: boolean }>;
  config(opts: { fps: number; quality: number }): Promise<{ ok: boolean }>;
  stop(): Promise<{ ok: boolean }>;
  addListener(ev: 'frame', cb: (data: ScreenHostFrameEvent) => void): Promise<{ remove: () => void }>;
  addListener(ev: 'stopped', cb: (data: { reason: string }) => void): Promise<{ remove: () => void }>;
  addListener(ev: 'consent-pending', cb: (data: { message?: string }) => void): Promise<{ remove: () => void }>;
  openBatterySettings(): Promise<{ ok: boolean; fallback?: boolean }>;
}

const ScreenHost = registerPlugin<ScreenHostPluginApi>('ScreenHost');

interface RcKeepAlivePluginApi {
  start(): Promise<{ ok: boolean; running?: boolean }>;
  stop(): Promise<{ ok: boolean }>;
  status(): Promise<{ running: boolean; batteryExempt: boolean; accessibility: boolean }>;
  requestBatteryExempt(): Promise<{ ok: boolean; already?: boolean; opened?: boolean; fallback?: boolean }>;
  ensureAccessibility(): Promise<{ ok: boolean; enabled?: boolean; message?: string }>;
}

const RcKeepAlive = registerPlugin<RcKeepAlivePluginApi>('RcKeepAlive');

/** 自动修复无障碍服务开关：有系统写权限（adb 授予 WRITE_SECURE_SETTINGS）时静默开启 */
async function ensureAccessibilityQuiet(): Promise<boolean> {
  try {
    const r = await RcKeepAlive.ensureAccessibility();
    return !!r?.enabled;
  } catch {
    return false;
  }
}

/** 被控端常驻后台待命：前台服务 + 唤醒锁，息屏/切后台保持 host WS 在线 */
async function startKeepAliveNative(): Promise<{ ok: boolean; message?: string }> {
  try {
    const r = await RcKeepAlive.start();
    return { ok: !!r?.ok };
  } catch (e) {
    return { ok: false, message: (e as Error)?.message || '后台待命服务启动失败' };
  }
}

async function stopKeepAliveNative(): Promise<void> {
  try {
    await RcKeepAlive.stop();
  } catch {
    /* 未打包该插件时忽略 */
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** 采集屏几何：WebView 的 screen 尺寸 × dpr ≈ 物理像素（与 MediaProjection 输出一致） */
function physicalScreen(): { w: number; h: number } {
  const dpr = window.devicePixelRatio || 1;
  return {
    w: Math.round(window.screen.width * dpr),
    h: Math.round(window.screen.height * dpr),
  };
}

/** 拖拽轨迹聚合：dragStart 记起点，dragEnd 发一条 swipe（无障碍手势不认中间轨迹） */
interface DragState {
  x: number;
  y: number;
  t: number;
}

let frameHandle: { remove: () => void } | null = null;
let drag: DragState | null = null;
const screenListeners = new Set<(screen: { w: number; h: number }) => void>();
const stoppedListeners = new Set<(reason: string) => void>();
const consentListeners = new Set<(message: string) => void>();
let lastFrameScreen = { w: 0, h: 0 };
let streamListenersPromise: Promise<void> | null = null;

function attachStreamListeners(): Promise<void> {
  if (streamListenersPromise) return streamListenersPromise;
  streamListenersPromise = (async () => {
    await ScreenHost.addListener('stopped', (ev) => {
      const reason = String(ev?.reason === 'projection-stopped'
        ? '系统投屏已停止'
        : (ev?.reason || '屏幕采集已停止'));
      for (const cb of stoppedListeners) {
        try { cb(reason); } catch { /* ignore */ }
      }
    });
    await ScreenHost.addListener('consent-pending', (ev) => {
      const message = String(ev?.message || '请在被控手机上确认投屏授权');
      for (const cb of consentListeners) {
        try { cb(message); } catch { /* ignore */ }
      }
    });
  })().catch(() => undefined);
  return streamListenersPromise;
}

function needDriver() {
  const driver = getPhoneUseDriver();
  if (!driver || !driver.isSupported()) {
    return { driver: null, err: '无障碍服务未连接：请在「设置→手机操作」开启「言智手机操作」' };
  }
  return { driver, err: '' };
}

/** 被控端本机保存的锁屏解锁密码（设置页填写，只存本机，不上传服务器） */
function storedUnlockPin(): string {
  try {
    return localStorage.getItem('rc_unlock_pin') || '';
  } catch {
    return '';
  }
}

/** 被控端本机保存的图案锁手势（1-9 顺序，只存本机，不上传服务器） */
function storedUnlockPattern(): string {
  try {
    return (localStorage.getItem('rc_unlock_pattern') || '').replace(/[^1-9]/g, '');
  } catch {
    return '';
  }
}

/** 是否自动通过系统投屏授权弹窗（被连·本机页可关；默认开，同账号直控免操作） */
function autoApproveProjection(): boolean {
  try {
    return localStorage.getItem('rc_auto_approve') !== '0';
  } catch {
    return true;
  }
}

async function applyOp(op: RcHostInputOp): Promise<{ ok: boolean; message?: string }> {
  const { driver, err } = needDriver();
  if (!driver) return { ok: false, message: err };
  try {
    // 锁屏解锁：自动上滑手势 + 输入锁屏密码（控制端传入优先，否则用本机保存的密码）
    if (op.op === 'unlock') {
      if (!driver.unlock) return { ok: false, message: '当前安装包不支持锁屏解锁，请升级言智版本' };
      const r = await driver.unlock({
        pin: String(op.pin || storedUnlockPin()),
        pattern: String(op.pattern || storedUnlockPattern()),
      });
      return { ok: r.ok, message: r.message };
    }
    // 任意远程输入前若设备已锁屏：先自动上滑/输入密码解锁，解锁失败则明确回执（不静默点不动）
    if (op.op !== 'dragMove' && driver.lockState && driver.unlock) {
      const st = await driver.lockState();
      if (st.locked || st.interactive === false) {
        const u = await driver.unlock({
          pin: String(op.pin || storedUnlockPin()),
          pattern: String(op.pattern || storedUnlockPattern()),
        });
        if (!u.ok) return { ok: false, message: `设备已锁屏：${u.message}` };
      }
    }
    // 远控专用输入：优先走 remoteInput —— 不套用 PhoneUse 的 AI 自动操作护栏（黑名单包/敏感控件），
    // 账号本人手动远控要能操作整机（言智自身页面、系统设置、桌面、输入框）；旧包无此方法时回落原驱动。
    const remote = driver.remoteInput ? driver.remoteInput.bind(driver) : null;
    switch (op.op) {
      case 'tap': {
        const r = remote
          ? await remote({ op: 'tap', x: op.x || 0, y: op.y || 0 })
          : await driver.tap({ x: op.x, y: op.y });
        return { ok: r.ok, message: r.message };
      }
      case 'doubleTap': {
        if (!remote && !driver.doubleTap) return { ok: false, message: '当前安装包不支持双击，请升级言智版本' };
        const r = remote
          ? await remote({ op: 'doubleTap', x: op.x || 0, y: op.y || 0 })
          : await driver.doubleTap!({ x: op.x || 0, y: op.y || 0 });
        return { ok: r.ok, message: r.message };
      }
      case 'longPress': {
        if (!remote && !driver.longPress) return { ok: false, message: '当前安装包不支持长按，请升级言智版本' };
        const r = remote
          ? await remote({ op: 'longPress', x: op.x || 0, y: op.y || 0 })
          : await driver.longPress!({ x: op.x || 0, y: op.y || 0 });
        return { ok: r.ok, message: r.message };
      }
      case 'dragStart':
        drag = { x: op.x || 0, y: op.y || 0, t: Date.now() };
        return { ok: true };
      case 'dragMove':
        // 轨迹只留最新点做终点参考；起点不动（无障碍手势按起止直线执行，曲线轨迹是已知简化）
        if (drag && Number.isFinite(op.x) && Number.isFinite(op.y)) {
          // 终点由 dragEnd 的坐标决定，这里只保活会话（超时清理）
          drag.t = Math.max(drag.t, Date.now() - 4000);
        }
        return { ok: true };
      case 'dragEnd': {
        if (!drag) return { ok: false, message: '拖拽起点丢失，请重新按下' };
        if (!remote && !driver.swipe) {
          drag = null;
          return { ok: false, message: '当前安装包不支持滑动，请升级言智版本' };
        }
        const from = drag;
        drag = null;
        const duration = Math.max(120, Math.min(1500, Date.now() - from.t));
        const r = remote
          ? await remote({ op: 'swipe', x1: from.x, y1: from.y, x2: op.x || from.x, y2: op.y || from.y, duration })
          : await driver.swipe!({ x1: from.x, y1: from.y, x2: op.x || from.x, y2: op.y || from.y, duration });
        return { ok: r.ok, message: r.message };
      }
      case 'fling': {
        if (!remote && !driver.swipe) return { ok: false, message: '当前安装包不支持滑动，请升级言智版本' };
        const { h } = physicalScreen();
        const dy = Math.round(h * 0.35);
        const y2 = op.dir === 'up' ? (op.y || 0) - dy : (op.y || 0) + dy;
        const r = remote
          ? await remote({ op: 'swipe', x1: op.x || 0, y1: op.y || 0, x2: op.x || 0, y2, duration: 260 })
          : await driver.swipe!({ x1: op.x || 0, y1: op.y || 0, x2: op.x || 0, y2, duration: 260 });
        return { ok: r.ok, message: r.message };
      }
      case 'text': {
        const r = remote
          ? await remote({ op: 'text', text: op.text || '' })
          : await driver.typeText({ text: op.text || '' });
        return { ok: r.ok, message: r.message };
      }
      case 'back': {
        const r = remote ? await remote({ op: 'key', key: 'back' }) : await driver.back();
        return { ok: r.ok, message: r.message };
      }
      case 'home': {
        const r = remote ? await remote({ op: 'key', key: 'home' }) : await driver.home();
        return { ok: r.ok, message: r.message };
      }
      case 'mobileKey': {
        if (!remote) return { ok: false, message: '当前安装包不支持手机按键，请升级言智版本' };
        const r = await remote({ op: 'key', key: String(op.key || '') });
        return { ok: r.ok, message: r.message };
      }
      default:
        return { ok: false, message: `手机端不支持的输入动作：${op.op}` };
    }
  } catch (e) {
    return { ok: false, message: (e as Error)?.message || '手机侧执行异常' };
  }
}

function streamCfg(cfg: RcHostStreamConfig) {
  const { w, h } = physicalScreen();
  return {
    fps: Math.max(1, Math.min(30, Math.round(cfg.fps || 10))),
    quality: Math.max(20, Math.min(95, Math.round(cfg.quality || 60))),
    maxWidth: mobileMaxWidthFor(w, h, cfg.scale || 1),
  };
}

/** 云端中继文件收发（被控端侧）：落手机应用私有目录 Directory.Data/rc-files，不碰共享存储 */
const RC_FILES_DIR = 'rc-files';
/** 与 server RC_RELAY_FILE_MAX_BYTES 同口径（手机整读整写的安全上限） */
const RC_FILES_MAX_BYTES = 30 * 1024 * 1024;
/** 上传中每个文件的累计字节（按 base64 长度估算，End 时清掉） */
const rcPutSizes = new Map<string, number>();

/** 文件名收口：取 basename、去控制字符/路径分隔符、去掉前导点、截长（与 server sanitizeRemoteFileName 对齐） */
function rcSafeFileName(name: string): string {
  const base = String(name || '').split(/[\\/]/).pop() || '';
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '').trim();
  if (!cleaned) return '';
  return cleaned.slice(0, 120);
}

async function rcEnsureDir(): Promise<void> {
  try {
    await Filesystem.mkdir({ path: RC_FILES_DIR, directory: Directory.Data, recursive: true });
  } catch {
    /* 目录已存在 */
  }
}

const rcFiles: RcHostFiles = {
  async list() {
    await rcEnsureDir();
    let entries: Array<{ name: string; type?: string }> = [];
    try {
      const r = await Filesystem.readdir({ path: RC_FILES_DIR, directory: Directory.Data });
      entries = (r.files || []) as unknown as Array<{ name: string; type?: string }>;
    } catch {
      entries = [];
    }
    const out: Array<{ name: string; size: number; mtime: number }> = [];
    for (const e of entries) {
      if (!e?.name || e.type === 'directory') continue;
      try {
        const st = await Filesystem.stat({ path: `${RC_FILES_DIR}/${e.name}`, directory: Directory.Data });
        if (st.type === 'directory') continue;
        out.push({ name: e.name, size: Number(st.size) || 0, mtime: Number(st.mtime) || 0 });
      } catch {
        /* 单个文件 stat 失败不影响整体清单 */
      }
    }
    out.sort((a, b) => b.mtime - a.mtime);
    return out.slice(0, 200);
  },
  async putBegin(name: string, size: number) {
    const safe = rcSafeFileName(name);
    if (!safe) return { ok: false, message: '文件名不合法' };
    if (size > RC_FILES_MAX_BYTES) return { ok: false, message: `文件超过上限（${Math.round(RC_FILES_MAX_BYTES / 1024 / 1024)}MB）` };
    try {
      await rcEnsureDir();
      // 同名直接截断覆盖（空文件建立落点，后续 appendFile 追加分块）
      await Filesystem.writeFile({ path: `${RC_FILES_DIR}/${safe}`, data: '', directory: Directory.Data, recursive: true });
      rcPutSizes.set(safe, 0);
      return { ok: true };
    } catch (e) {
      return { ok: false, message: (e as Error)?.message || '无法创建文件' };
    }
  },
  async putChunk(name: string, base64: string) {
    const safe = rcSafeFileName(name);
    if (!safe) return { ok: false, message: '文件名不合法' };
    const next = (rcPutSizes.get(safe) || 0) + Math.floor((String(base64 || '').length * 3) / 4);
    if (next > RC_FILES_MAX_BYTES) return { ok: false, message: `文件超过上限（${Math.round(RC_FILES_MAX_BYTES / 1024 / 1024)}MB）` };
    try {
      await Filesystem.appendFile({ path: `${RC_FILES_DIR}/${safe}`, data: String(base64 || ''), directory: Directory.Data });
      rcPutSizes.set(safe, next);
      return { ok: true };
    } catch (e) {
      return { ok: false, message: (e as Error)?.message || '写入失败' };
    }
  },
  async putEnd(name: string) {
    const safe = rcSafeFileName(name);
    if (!safe) return { ok: false, message: '文件名不合法' };
    rcPutSizes.delete(safe);
    try {
      const st = await Filesystem.stat({ path: `${RC_FILES_DIR}/${safe}`, directory: Directory.Data });
      return { ok: true, size: Number(st.size) || 0 };
    } catch (e) {
      return { ok: false, message: (e as Error)?.message || '保存失败' };
    }
  },
  async putAbort(name: string) {
    const safe = rcSafeFileName(name);
    if (!safe) return;
    rcPutSizes.delete(safe);
    try {
      await Filesystem.deleteFile({ path: `${RC_FILES_DIR}/${safe}`, directory: Directory.Data });
    } catch {
      /* 本来就不存在 */
    }
  },
  async read(name: string) {
    const safe = rcSafeFileName(name);
    if (!safe) return { ok: false, message: '文件名不合法' };
    try {
      const st = await Filesystem.stat({ path: `${RC_FILES_DIR}/${safe}`, directory: Directory.Data });
      if (st.type !== 'file') return { ok: false, message: '文件不存在' };
      if (Number(st.size) > RC_FILES_MAX_BYTES) return { ok: false, message: `文件超过上限（${Math.round(RC_FILES_MAX_BYTES / 1024 / 1024)}MB）` };
      const r = await Filesystem.readFile({ path: `${RC_FILES_DIR}/${safe}`, directory: Directory.Data });
      const data = typeof r.data === 'string' ? r.data : '';
      if (!data) return { ok: false, message: '文件内容为空或读取失败' };
      return { ok: true, data, size: Number(st.size) || 0 };
    } catch (e) {
      return { ok: false, message: (e as Error)?.message || '读取失败' };
    }
  },
};

async function saveUserFile(name: string, base64: string): Promise<{ ok: boolean; path?: string; message?: string }> {
  const safe = rcSafeFileName(name);
  if (!safe) return { ok: false, message: '文件名不合法' };
  if (!base64) return { ok: false, message: '文件内容为空' };
  const target = `言智远控/${safe}`;
  try {
    await Filesystem.writeFile({ path: target, data: base64, directory: Directory.Documents, recursive: true });
    return { ok: true, path: `文档/${target}` };
  } catch (first) {
    try {
      await Filesystem.writeFile({ path: target, data: base64, directory: Directory.External, recursive: true });
      return { ok: true, path: `Android/data/${getPackageLabel()}/files/${target}`, message: '已保存到应用外部目录' };
    } catch (second) {
      return { ok: false, message: (second as Error)?.message || (first as Error)?.message || '保存文件失败' };
    }
  }
}

function getPackageLabel(): string {
  try {
    return String((Capacitor as unknown as { getConfig?: () => { appId?: string } }).getConfig?.().appId || 'com.yanzhi.mobile');
  } catch {
    return 'com.yanzhi.mobile';
  }
}

export function registerRcMobileHost(): void {
  if (!isPhoneUseSupported() || !Capacitor.isNativePlatform()) return;
  void attachStreamListeners();
  registerRcMobileHostBridge({
    isSupported: () => true,
    screen: () => physicalScreen(),
    async startStream(cfg, onFrame) {
      // 重复 start（调档重开）：先摘旧监听，帧出口只留最新会话
      if (frameHandle) {
        try {
          frameHandle.remove();
        } catch { /* ignore */ }
        frameHandle = null;
      }
      const handle = await ScreenHost.addListener('frame', (ev) => {
        const sw = Number(ev?.screenW) || 0;
        const sh = Number(ev?.screenH) || 0;
        if (sw > 0 && sh > 0 && (sw !== lastFrameScreen.w || sh !== lastFrameScreen.h)) {
          lastFrameScreen = { w: sw, h: sh };
          for (const cb of screenListeners) {
            try { cb({ ...lastFrameScreen }); } catch { /* ignore */ }
          }
        }
        if (ev?.b64) onFrame(base64ToBytes(ev.b64));
      });
      frameHandle = handle;
      // pin / pattern：被控端熄屏/锁屏时，原生层弹系统投屏授权前先自动唤醒/解锁（否则授权弹窗在黑屏里看不见）
      // autoApprove：同账号直控免操作——无障碍自动点击系统投屏授权弹窗（被连·本机页可关）
      await ScreenHost.start({
        ...streamCfg(cfg),
        pin: storedUnlockPin(),
        pattern: storedUnlockPattern(),
        autoApprove: autoApproveProjection(),
      });
    },
    async configStream(cfg) {
      const c = streamCfg(cfg);
      // scale 变了要重下发 maxWidth（服务内不重弹系统授权）
      await ScreenHost.start({ fps: c.fps, quality: c.quality, maxWidth: c.maxWidth });
    },
    async stopStream() {
      drag = null;
      try {
        await ScreenHost.stop();
      } finally {
        if (frameHandle) {
          try {
            frameHandle.remove();
          } catch { /* ignore */ }
          frameHandle = null;
        }
      }
    },
    applyInput: (op) => applyOp(op),
    async requestKeepAlive() {
      try {
        const r = await ScreenHost.openBatterySettings();
        return {
          ok: !!r?.ok,
          message: r?.fallback
            ? '已打开应用详情，请在电池/后台管理里允许后台运行'
            : '请在电池优化设置中选择「不优化 / 允许后台运行」',
        };
      } catch (e) {
        return { ok: false, message: (e as Error)?.message || '无法打开电池优化设置' };
      }
    },
    startKeepAlive: () => startKeepAliveNative(),
    stopKeepAlive: () => stopKeepAliveNative(),
    ensureAccessibility: () => ensureAccessibilityQuiet(),
    keepAliveStatus: async () => {
      try {
        const r = await RcKeepAlive.status();
        return {
          running: !!r?.running,
          batteryExempt: !!r?.batteryExempt,
          accessibility: !!r?.accessibility,
        };
      } catch {
        return { running: false, batteryExempt: false, accessibility: false };
      }
    },
    saveFile: saveUserFile,
    onScreenChange(cb) {
      screenListeners.add(cb);
      if (lastFrameScreen.w > 0 && lastFrameScreen.h > 0) {
        try { cb({ ...lastFrameScreen }); } catch { /* ignore */ }
      }
      return () => screenListeners.delete(cb);
    },
    onStreamStopped(cb) {
      stoppedListeners.add(cb);
      return () => stoppedListeners.delete(cb);
    },
    onConsentPending(cb) {
      consentListeners.add(cb);
      return () => consentListeners.delete(cb);
    },
    clipboardSet: async (text) => {
      try {
        await Clipboard.write({ string: String(text || '') });
        return { ok: true };
      } catch (e) {
        return { ok: false, message: (e as Error)?.message || '写入剪贴板失败' };
      }
    },
    clipboardGet: async () => {
      try {
        const r = await Clipboard.read();
        const text = String(r?.value || '');
        if (!text) return { ok: false, message: '剪贴板为空或系统限制后台读取' };
        return { ok: true, text };
      } catch (e) {
        return { ok: false, message: (e as Error)?.message || '读取剪贴板失败' };
      }
    },
    files: rcFiles,
  });
}

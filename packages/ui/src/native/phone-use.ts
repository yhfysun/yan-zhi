import type {
  BackgroundDisplayActionResult,
  PhoneUseNode,
  PhoneUseSnapshot,
  PhoneUseStatus,
  WirelessDebugActionResult,
  WirelessDebugConnectInput,
  WirelessDebugDiscoveryResult,
  WirelessDebugPairInput,
  WirelessDebugStatus,
} from '@yan-zhi/shared';
import { isPhoneUseToolName, type PhoneUseModelToolName } from '@yan-zhi/shared';

export interface PhoneUseAppInfo {
  name: string;
  packageName: string;
}

export interface PhoneUseDriver {
  isSupported(): boolean;
  status(): Promise<PhoneUseStatus>;
  openSettings(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  observe(options?: { maxNodes?: number }): Promise<PhoneUseSnapshot>;
  tap(input: { ref?: string; x?: number; y?: number }): Promise<{ ok: boolean; message: string }>;
  /** 手机被控端远程触控扩展（2026-12-26）：仅原生桥注入用，可选实现 */
  doubleTap?(input: { x: number; y: number }): Promise<{ ok: boolean; message: string }>;
  longPress?(input: { x: number; y: number }): Promise<{ ok: boolean; message: string }>;
  swipe?(input: { x1: number; y1: number; x2: number; y2: number; duration?: number }): Promise<{ ok: boolean; message: string }>;
  /** 锁屏解锁（2026-12-27）：自动上滑 + 可选图案锁（1-9 顺序）/ 锁屏密码；仅原生桥注入用 */
  unlock?(input?: { pin?: string; pattern?: string }): Promise<{ ok: boolean; message: string }>;
  lockState?(): Promise<{ locked: boolean; secure: boolean; interactive: boolean }>;
  /**
   * 远控专用输入（2026-12-27）：账号本人手动远控整机，不套用 AI 自动操作的黑名单包/敏感控件护栏
   * （言智自身页面、系统设置、桌面、输入框都要能操作）；仅原生桥注入用
   */
  remoteInput?(input: {
    op: 'tap' | 'doubleTap' | 'longPress' | 'swipe' | 'text' | 'key';
    x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number;
    duration?: number; text?: string; key?: string;
  }): Promise<{ ok: boolean; message: string }>;
  typeText(input: { ref?: string; text: string }): Promise<{ ok: boolean; message: string }>;
  scroll(input: { ref?: string; direction: 'up' | 'down' | 'left' | 'right' }): Promise<{ ok: boolean; message: string }>;
  back(): Promise<{ ok: boolean; message: string }>;
  home(): Promise<{ ok: boolean; message: string }>;
  openApp(packageName: string): Promise<{ ok: boolean; message: string }>;
  listApps(): Promise<PhoneUseAppInfo[]>;
  wirelessDebugStatus?(): Promise<WirelessDebugStatus>;
  openDeveloperOptions?(): Promise<void>;
  openWirelessDebugging?(): Promise<void>;
  startWirelessDebugDiscovery?(): Promise<WirelessDebugDiscoveryResult>;
  stopWirelessDebugDiscovery?(): Promise<WirelessDebugDiscoveryResult>;
  pairWirelessDebug?(input: WirelessDebugPairInput): Promise<WirelessDebugActionResult>;
  connectWirelessDebug?(input?: WirelessDebugConnectInput): Promise<WirelessDebugActionResult>;
  forgetWirelessDebugPairing?(): Promise<void>;
  startBackgroundDisplay?(input?: WirelessDebugConnectInput): Promise<BackgroundDisplayActionResult>;
  openBackgroundApp?(packageName: string): Promise<BackgroundDisplayActionResult>;
  observeBackgroundDisplay?(options?: { maxNodes?: number }): Promise<PhoneUseSnapshot>;
  tapBackgroundDisplay?(input: { ref?: string; x?: number; y?: number }): Promise<BackgroundDisplayActionResult>;
  typeBackgroundDisplay?(input: { ref?: string; text: string }): Promise<BackgroundDisplayActionResult>;
  scrollBackgroundDisplay?(input: { ref?: string; direction: 'up' | 'down' | 'left' | 'right' }): Promise<BackgroundDisplayActionResult>;
  backBackgroundDisplay?(): Promise<BackgroundDisplayActionResult>;
  stopBackgroundDisplay?(): Promise<void>;
}

let driver: PhoneUseDriver | null = null;

export function registerPhoneUseDriver(next: PhoneUseDriver): void {
  driver = next;
}

export function getPhoneUseDriver(): PhoneUseDriver | null {
  return driver;
}

export function clearPhoneUseDriverForTests(): void {
  driver = null;
}

export function formatPhoneSnapshot(snapshot: PhoneUseSnapshot): string {
  if (snapshot.blocked) {
    return `当前页面禁止自动操作：${snapshot.blockedReason || '敏感页面'}。请把手机交还给用户处理。`;
  }
  const lines = snapshot.nodes.map((node: PhoneUseNode) => {
    const label = node.text || node.description || node.viewId || node.className || '(无文字)';
    const flags = [
      node.clickable ? '可点' : '',
      node.editable ? '可输入' : '',
      node.scrollable ? '可滚动' : '',
      node.focused ? '已聚焦' : '',
      node.password ? '密码框' : '',
      node.sensitive ? '敏感' : '',
    ].filter(Boolean).join('/');
    return `[${node.ref}] ${label}${flags ? ` (${flags})` : ''} @${node.centerX},${node.centerY}`;
  });
  return [
    `应用：${snapshot.packageName || '-'} · ${snapshot.windowTitle || '-'}`,
    `Revision：${snapshot.revision}`,
    `可见控件：${snapshot.nodes.length}${snapshot.truncated ? '（已截断）' : ''}`,
    ...lines,
    '下一步优先用 ref 调 phone_tap / phone_type；页面变化后重新 phone_observe。',
  ].join('\n');
}

export interface PhoneUseToolResult {
  ok: boolean;
  result?: string;
  msg?: string;
}

function failed(message: string): PhoneUseToolResult {
  return { ok: false, msg: message };
}

export async function executePhoneUseTool(
  toolName: string,
  rawArgs: unknown,
): Promise<PhoneUseToolResult> {
  if (!isPhoneUseToolName(toolName)) return failed(`未知手机操作工具：${toolName}`);
  const driver = getPhoneUseDriver();
  if (!driver || !driver.isSupported()) {
    return failed('手机操作仅 Android 可用；请先安装移动端并在设置中连接无障碍服务');
  }
  const args = rawArgs && typeof rawArgs === 'object'
    ? rawArgs as Record<string, unknown>
    : {};

  try {
    switch (toolName as PhoneUseModelToolName) {
      case 'phone_status': {
        const status = await driver.status();
        return {
          ok: true,
          result: [
            `支持：${status.supported ? '是' : '否'}`,
            `无障碍服务：${status.connected ? '已连接' : '未连接'}`,
            `执行状态：${status.paused ? '已急停（仅用户可在设置页恢复）' : '可执行'}`,
            `前台应用：${status.packageName || '-'}`,
            `页面：${status.windowTitle || '-'}`,
            status.reason ? `说明：${status.reason}` : '',
          ].filter(Boolean).join('\n'),
        };
      }
      case 'phone_observe': {
        const maxNodes = Math.max(20, Math.min(400, Number(args.maxNodes) || 220));
        const snapshot = await driver.observe({ maxNodes });
        return { ok: !snapshot.blocked, result: formatPhoneSnapshot(snapshot), msg: snapshot.blocked ? snapshot.blockedReason : undefined };
      }
      case 'phone_tap': {
        const ref = String(args.ref || '').trim();
        if (ref) {
          const out = await driver.tap({ ref });
          return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
        }
        const x = Number(args.x);
        const y = Number(args.y);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 20_000 || y > 20_000) {
          return failed('phone_tap 需要有效 ref，或非负且合理的 x/y 坐标');
        }
        const out = await driver.tap({ x, y });
        return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
      }
      case 'phone_type': {
        const text = String(args.text ?? '');
        if (!text || text.length > 20_000) return failed('phone_type 文本不能为空且不能超过 20000 字');
        const out = await driver.typeText({
          ref: String(args.ref || '').trim() || undefined,
          text,
        });
        return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
      }
      case 'phone_scroll': {
        const direction = String(args.direction || '');
        if (!['up', 'down', 'left', 'right'].includes(direction)) {
          return failed('phone_scroll.direction 必须是 up/down/left/right');
        }
        const out = await driver.scroll({
          ref: String(args.ref || '').trim() || undefined,
          direction: direction as 'up' | 'down' | 'left' | 'right',
        });
        return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
      }
      case 'phone_back': {
        const out = await driver.back();
        return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
      }
      case 'phone_home': {
        const out = await driver.home();
        return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
      }
      case 'phone_open_app': {
        const packageName = String(args.packageName || '').trim();
        if (!/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/.test(packageName)) {
          return failed('phone_open_app.packageName 不是合法 Android 包名');
        }
        const out = await driver.openApp(packageName);
        return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
      }
      case 'phone_list_apps': {
        const apps = await driver.listApps();
        return {
          ok: true,
          result: apps.length
            ? apps.map((app) => `${app.name}\t${app.packageName}`).join('\n')
            : '没有找到可启动的 App',
        };
      }
      case 'phone_background_observe': {
        if (!driver.observeBackgroundDisplay) return failed('当前原生版本不支持后台虚拟屏观察');
        const maxNodes = Math.max(20, Math.min(400, Number(args.maxNodes) || 220));
        const snapshot = await driver.observeBackgroundDisplay({ maxNodes });
        return {
          ok: !snapshot.blocked,
          result: formatPhoneSnapshot(snapshot),
          msg: snapshot.blocked ? snapshot.blockedReason : undefined,
        };
      }
      case 'phone_background_tap': {
        if (!driver.tapBackgroundDisplay) return failed('当前原生版本不支持后台虚拟屏点击');
        const ref = String(args.ref || '').trim();
        if (!ref) return failed('phone_background_tap 必须先观察并使用有效 ref，禁止坐标盲点');
        const out = await driver.tapBackgroundDisplay({ ref });
        return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
      }
      case 'phone_background_type': {
        if (!driver.typeBackgroundDisplay) return failed('当前原生版本不支持后台虚拟屏输入');
        const ref = String(args.ref || '').trim();
        if (!ref) return failed('phone_background_type 必须先观察并使用输入框 ref');
        const text = String(args.text ?? '');
        if (!text || text.length > 20_000) return failed('后台输入文本不能为空且不能超过 20000 字');
        const out = await driver.typeBackgroundDisplay({
          ref,
          text,
        });
        return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
      }
      case 'phone_background_scroll': {
        if (!driver.scrollBackgroundDisplay) return failed('当前原生版本不支持后台虚拟屏滚动');
        const direction = String(args.direction || '');
        if (!['up', 'down', 'left', 'right'].includes(direction)) {
          return failed('phone_background_scroll.direction 必须是 up/down/left/right');
        }
        const out = await driver.scrollBackgroundDisplay({
          ref: String(args.ref || '').trim() || undefined,
          direction: direction as 'up' | 'down' | 'left' | 'right',
        });
        return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
      }
      case 'phone_background_back': {
        if (!driver.backBackgroundDisplay) return failed('当前原生版本不支持后台虚拟屏返回');
        const out = await driver.backBackgroundDisplay();
        return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
      }
      case 'phone_background_open_app': {
        if (!driver.openBackgroundApp) return failed('当前原生版本不支持后台虚拟屏打开 App');
        const packageName = String(args.packageName || '').trim();
        if (!/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/.test(packageName)) {
          return failed('phone_background_open_app.packageName 不是合法 Android 包名');
        }
        const out = await driver.openBackgroundApp(packageName);
        return { ok: out.ok, result: out.message, msg: out.ok ? undefined : out.message };
      }
      case 'phone_background_stop': {
        if (!driver.stopBackgroundDisplay) return failed('当前原生版本不支持后台虚拟屏停止');
        await driver.stopBackgroundDisplay();
        return { ok: true, result: '后台虚拟屏已停止。' };
      }
      case 'phone_stop': {
        await driver.stop();
        return { ok: true, result: '手机自动操作已急停。恢复必须由用户在设置页手动点击。' };
      }
    }
  } catch (error) {
    return failed((error as Error)?.message || String(error));
  }
}

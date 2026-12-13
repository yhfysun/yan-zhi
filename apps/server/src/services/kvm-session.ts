// 键鼠边缘穿越 · 会话集成（2026-12-11，P2）。
// ------------------------------------------------------------------
// 把三段接起来：
//   捕获端（本机 C# 代理 edge-watch / capture-start）
//     → routeKvmInput（服务端判边缘、定向转发、换算目标设备本地坐标）
//     → 统一设备通道 kvm 通道
//     → 目标端注入（本机 C# 代理 move / down / up / vk）。
//
// ★ 不改 remote-control 现有会话：本模块独立起一个代理进程，KVM 与远控会话互不干扰
//   （方案要求「远控不改造」，把回归面压到最小）。
// ★ 明确边界（方案口径）：首期 Windows ↔ Windows；UAC 弹窗 / 锁屏 / Ctrl+Alt+Del /
//   管理员窗口下注入会被系统拦掉 —— 这里不静默失败（记日志，UI 侧给出提示）。
import { RemoteControlAgent, selfProcNames } from '../plugins/remote-control-agent.js';
import { onDeviceMessage } from './device-channel.js';
import { routeKvmInput, releaseKvm } from './kvm.js';

interface KvmSession {
  userId: string;
  deviceId: string;
  deviceName: string;
}

let agent: RemoteControlAgent | null = null;
let session: KvmSession | null = null;
let capturing = false;
let subscribed = false;

/** 捕获端发的 code 形如 VK_41 → 0x41（也接受纯数字） */
export function parseVk(code: unknown): number {
  const s = String(code || '');
  const m = /^VK_([0-9A-Fa-f]{1,2})$/.exec(s);
  if (m) return parseInt(m[1], 16);
  const n = Number(s);
  return Number.isInteger(n) && n > 0 && n < 256 ? n : 0;
}

function ensureAgent(): RemoteControlAgent {
  if (!agent) {
    agent = new RemoteControlAgent();
    agent.onEvent = (e) => {
      const kvm = (e as { kvm?: string }).kvm;
      if (!kvm || !session) return;
      forwardCapture(kvm, e as Record<string, unknown>);
    };
  }
  return agent;
}

/** 捕获端事件 → 服务端路由（判边缘 / 定向 / 换算坐标） */
function forwardCapture(t: string, e: Record<string, unknown>): void {
  if (!session) return;
  const ev: Record<string, unknown> = { t, x: e.x, y: e.y, seq: e.seq, fence: e.fence };
  if (t === 'click') {
    ev.button = e.button;
    ev.down = e.down;
  }
  if (t === 'key') {
    ev.code = e.code;
    ev.down = e.down;
  }
  const r = routeKvmInput(session.userId, { deviceId: session.deviceId, deviceName: session.deviceName }, ev);
  // 首次穿越成功 → 开启全量捕获（后续点击 / 按键也要转发）
  if (r.target && r.delivered > 0 && !capturing) {
    capturing = true;
    try { agent?.fire({ op: 'capture-start' }); } catch { /* 代理已退出，由 onExit 兜底 */ }
  }
}

/** 目标端注入：按 lx/ly（本地坐标）与 vk（虚拟键码）执行 */
function injectRemote(p: Record<string, unknown> | null | undefined): void {
  if (!p || !agent || !agent.running) return;
  const t = String(p.t || '');
  const lx = Number(p.lx);
  const ly = Number(p.ly);
  try {
    if (t === 'move') {
      if (Number.isFinite(lx) && Number.isFinite(ly)) agent.fire({ op: 'move', x: Math.round(lx), y: Math.round(ly) });
    } else if (t === 'click') {
      if (!Number.isFinite(lx) || !Number.isFinite(ly)) return;
      agent.fire({ op: p.down ? 'down' : 'up', x: Math.round(lx), y: Math.round(ly), button: String(p.button || 'left') });
    } else if (t === 'key') {
      const vk = parseVk(p.code);
      if (vk > 0) agent.fire({ op: 'vk', vk, down: !!p.down });
    }
  } catch (e) {
    // UAC / 锁屏 / 管理员窗口下注入会被系统拦掉 —— 属已知限制，不静默吞掉
    console.warn('[kvm] 注入失败（UAC/锁屏/管理员窗口属已知限制）:', (e as Error)?.message || e);
  }
}

function ensureSubscribe(): void {
  if (subscribed) return;
  subscribed = true;
  onDeviceMessage((msg) => {
    if (msg.ch !== 'kvm') return;
    injectRemote(msg.payload as Record<string, unknown>);
  });
}

export interface KvmStartResult {
  ok: boolean;
  reason?: string;
}

/** 启动本机 KVM 会话：装低层钩子做边缘检测，并开始接收远端输入注入。 */
export async function startKvmSession(userId: string, deviceId: string, deviceName: string): Promise<KvmStartResult> {
  if (process.platform !== 'win32') {
    return { ok: false, reason: '首期仅支持 Windows ↔ Windows（macOS 需 CGEventTap，后置）' };
  }
  ensureSubscribe();
  const a = ensureAgent();
  try {
    if (!a.running) {
      await a.start({ selfNames: selfProcNames(), allowSelf: true, selfPid: process.pid } as never);
    }
    await a.call({ op: 'edge-watch', on: true });
  } catch (e) {
    return { ok: false, reason: `KVM 代理启动失败：${(e as Error)?.message || e}` };
  }
  session = { userId, deviceId, deviceName };
  capturing = false;
  return { ok: true };
}

/** 停止会话：停捕获、停边缘检测、收回键鼠。 */
export async function stopKvmSession(): Promise<void> {
  if (session) releaseKvm(session.userId, session.deviceId);
  session = null;
  capturing = false;
  try {
    if (agent?.running) {
      agent.fire({ op: 'capture-stop' });
      agent.fire({ op: 'edge-watch', on: false });
    }
  } catch { /* 代理已退出 */ }
}

export function kvmSessionState(): { active: boolean; capturing: boolean; deviceId: string } {
  return { active: !!session, capturing, deviceId: session?.deviceId || '' };
}

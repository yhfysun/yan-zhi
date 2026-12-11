// 键鼠边缘穿越（KVM）· 服务层（2026-12-11，P2）。
// ------------------------------------------------------------------
// 借鉴 tdv2 的协议口径（**不做 UDP**，首期接受 Wi-Fi 拥塞下指针仍会卡，作为已知限制）：
//   1) 鼠标移动携带**绝对坐标累计值**而非增量 —— 丢包不丢位置，下一个包直接收敛；
//   2) 点击与按键**编号并 fence 到其之前的移动序号** —— 接收端按序 exactly-once 应用；
//   3) 输入消息走统一设备通道的 realtime 队列，与文件/剪贴板**分队列**（device-channel 已实现）。
//
// 明确边界（方案口径，UI 必须显性提示而非静默失效）：
//   · 首期 Windows ↔ Windows（macOS 需 CGEventTap，后置）；
//   · 不支持 UAC 弹窗 / 锁屏 / Ctrl+Alt+Del / 管理员窗口 —— 这些场景下注入会被系统拦掉；
//   · 手机作为被控端不做（Android 注入语义与 PhoneUse 无障碍路径不同，另立项）。
//
// 布局：每台设备的屏幕矩形与相对位置（设置页「多设备」画布拖拽排布），
// 指针**只在相邻设备接触处**穿越（借鉴 TwinDesk desk map 的口径）。
import { db } from '../db.js';
import { publishToChannel } from './device-channel.js';
import { registerLocalCapability } from './devices.js';

// 能力登记：本节点支持键鼠边缘穿越
registerLocalCapability('kvm');

export type KvmEdge = 'left' | 'right' | 'top' | 'bottom';

export interface KvmDeviceRect {
  deviceId: string;
  deviceName?: string;
  /** 画布上的矩形（像素；相对位置由 x/y 决定） */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface KvmLayout {
  devices: KvmDeviceRect[];
  updatedAt: number;
}

const LAYOUT_KEY_PREFIX = 'kvm_layout:';
const MAX_DEVICES = 8;
/** 接触判定容差：画布拖拽不可能像素级对齐，2px 内视为「接触」 */
const TOUCH_TOLERANCE = 2;

export function getKvmLayout(userId: string): KvmLayout {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(LAYOUT_KEY_PREFIX + userId) as { value?: string } | undefined;
    if (row?.value) {
      const v = JSON.parse(row.value);
      const devices = Array.isArray(v?.devices) ? normalizeRects(v.devices) : [];
      return { devices, updatedAt: Number(v?.updatedAt) || 0 };
    }
  } catch { /* 配置损坏 → 空布局（用户重新排布即可） */ }
  return { devices: [], updatedAt: 0 };
}

function normalizeRects(list: any[]): KvmDeviceRect[] {
  const out: KvmDeviceRect[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (out.length >= MAX_DEVICES) break;
    const deviceId = String(raw?.deviceId || '').trim();
    if (!deviceId || deviceId.length > 64 || !/^[A-Za-z0-9_.-]+$/.test(deviceId)) continue;
    if (seen.has(deviceId)) continue;
    const x = Number(raw?.x);
    const y = Number(raw?.y);
    const width = Number(raw?.width);
    const height = Number(raw?.height);
    if (![x, y, width, height].every((n) => Number.isFinite(n))) continue;
    if (width <= 0 || height <= 0 || width > 16384 || height > 16384) continue;
    seen.add(deviceId);
    out.push({
      deviceId,
      deviceName: String(raw?.deviceName || '').slice(0, 64) || undefined,
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
    });
  }
  return out;
}

export function setKvmLayout(userId: string, devices: any[]): KvmLayout {
  const rects = normalizeRects(Array.isArray(devices) ? devices : []);
  const layout: KvmLayout = { devices: rects, updatedAt: Date.now() };
  try {
    db.prepare('INSERT OR REPLACE INTO app_config (key, value, updated_at) VALUES (?, ?, ?)').run(
      LAYOUT_KEY_PREFIX + userId,
      JSON.stringify(layout),
      Date.now(),
    );
  } catch { /* 写失败时本次调用仍按新布局生效（内存态） */ }
  return layout;
}

/** 指针是否落在目标矩形内（用于「接触处」判定：只有指针确实在对方那一侧才穿越） */
function withinY(d: KvmDeviceRect, y: number): boolean {
  return y >= d.y - TOUCH_TOLERANCE && y <= d.y + d.height + TOUCH_TOLERANCE;
}
function withinX(d: KvmDeviceRect, x: number): boolean {
  return x >= d.x - TOUCH_TOLERANCE && x <= d.x + d.width + TOUCH_TOLERANCE;
}

/**
 * 边缘穿越判定：指针越出 from 设备的某条边，且该边上**紧邻**着另一台设备
 * （接触边对齐 + 指针坐标落在对方矩形范围内）→ 返回目标设备与越界方向。
 * 不相邻 / 没有重叠 → null（指针只在相邻设备接触处穿越）。
 */
export function findEdgeTarget(
  layout: KvmLayout,
  fromDeviceId: string,
  x: number,
  y: number,
): { target: KvmDeviceRect; edge: KvmEdge } | null {
  const from = layout.devices.find((d) => d.deviceId === fromDeviceId);
  if (!from) return null;

  const checks: Array<{ edge: KvmEdge; hit: boolean }> = [
    { edge: 'right', hit: x >= from.x + from.width },
    { edge: 'left', hit: x <= from.x },
    { edge: 'bottom', hit: y >= from.y + from.height },
    { edge: 'top', hit: y <= from.y },
  ];

  for (const { edge, hit } of checks) {
    if (!hit) continue;
    const target = layout.devices.find((d) => {
      if (d.deviceId === fromDeviceId) return false;
      if (edge === 'right') return Math.abs(d.x - (from.x + from.width)) <= TOUCH_TOLERANCE && withinY(d, y);
      if (edge === 'left') return Math.abs(d.x + d.width - from.x) <= TOUCH_TOLERANCE && withinY(d, y);
      if (edge === 'bottom') return Math.abs(d.y - (from.y + from.height)) <= TOUCH_TOLERANCE && withinX(d, x);
      return Math.abs(d.y + d.height - from.y) <= TOUCH_TOLERANCE && withinX(d, x);
    });
    if (target) return { target, edge };
  }
  return null;
}

/** 输入事件（协议见文件头）：move 带绝对坐标；click/key 带 fence（其之前的移动序号） */
export type KvmEvent =
  | { t: 'move'; x: number; y: number; seq: number }
  | { t: 'click'; button: 'left' | 'right' | 'middle'; down: boolean; seq: number; fence: number; x: number; y: number }
  | { t: 'key'; code: string; down: boolean; seq: number; fence: number };

const BUTTONS = new Set(['left', 'right', 'middle']);

/** 归一化 + 校验；非法返回 null（服务端是唯一不被绕过的输入面）。 */
export function normalizeKvmEvent(raw: any): KvmEvent | null {
  const t = String(raw?.t || '');
  const seq = Number(raw?.seq);
  if (!Number.isInteger(seq) || seq <= 0) return null;
  if (t === 'move') {
    const x = Number(raw.x);
    const y = Number(raw.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (Math.abs(x) > 100000 || Math.abs(y) > 100000) return null;
    return { t: 'move', x: Math.round(x), y: Math.round(y), seq };
  }
  if (t === 'click') {
    const button = String(raw.button || '');
    if (!BUTTONS.has(button)) return null;
    const fence = Number(raw.fence);
    if (!Number.isInteger(fence) || fence < 0 || fence > seq) return null;
    // 点击也带绝对坐标（与 move 同一坐标系，接收端按 lx/ly 注入）
    const x = Number(raw.x);
    const y = Number(raw.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { t: 'click', button: button as 'left' | 'right' | 'middle', down: !!raw.down, seq, fence, x: Math.round(x), y: Math.round(y) };
  }
  if (t === 'key') {
    const code = String(raw.code || '').slice(0, 64);
    if (!code) return null;
    const fence = Number(raw.fence);
    if (!Number.isInteger(fence) || fence < 0 || fence > seq) return null;
    return { t: 'key', code, down: !!raw.down, seq, fence };
  }
  return null;
}

/** 每个来源设备的事件序号水位（exactly-once：重复 / 乱序到达的旧事件直接丢弃） */
const lastSeq = new Map<string, number>();
/** 每个来源设备当前「穿越到」的目标设备（穿越后所有输入都发给它，直到反向穿越） */
const activeTarget = new Map<string, string>();

export interface RouteResult {
  delivered: number;
  target?: string;
  reason?: string;
}

/**
 * 路由一条输入事件：
 *   · move：越出相邻设备接触处 → 记录 activeTarget 并定向转发（携带 edge，接收端据此换算坐标）；
 *           未越界 → 不转发（指针仍在本机）。
 *   · click / key：发给当前 activeTarget（没有则拒绝，不广播）。
 * 转发一律定向（onlyDeviceId），绝不广播 —— 输入事件发给错设备等于乱点用户的桌面。
 */
export function routeKvmInput(
  userId: string,
  from: { deviceId: string; deviceName?: string },
  raw: unknown,
): RouteResult {
  const ev = normalizeKvmEvent(raw);
  if (!ev) return { delivered: 0, reason: '事件格式非法' };
  const key = `${userId}:${from.deviceId}`;
  const last = lastSeq.get(key) || 0;
  if (ev.seq <= last) return { delivered: 0, reason: '过期或重复事件（按序 exactly-once）' };
  lastSeq.set(key, ev.seq);

  const layout = getKvmLayout(userId);
  const fromName = from.deviceName || from.deviceId;

  if (ev.t === 'move') {
    const hit = findEdgeTarget(layout, from.deviceId, ev.x, ev.y);
    if (!hit) return { delivered: 0, reason: '未越过相邻设备接触处' };
    activeTarget.set(key, hit.target.deviceId);
    const n = publishToChannel(
      userId,
      'kvm',
      {
        ...ev,
        edge: hit.edge,
        // 目标设备**本地坐标**（接收端直接注入，无需再知道布局）
        lx: ev.x - hit.target.x,
        ly: ev.y - hit.target.y,
        from: from.deviceId,
        fromName,
        target: hit.target.deviceId,
      },
      { onlyDeviceId: hit.target.deviceId },
    );
    return { delivered: n, target: hit.target.deviceId };
  }

  const active = activeTarget.get(key);
  if (!active) return { delivered: 0, reason: '当前没有穿越到任何设备' };
  const rect = layout.devices.find((d) => d.deviceId === active);
  const payload: Record<string, unknown> = { ...ev, from: from.deviceId, fromName, target: active };
  if (ev.t === 'click' && rect) {
    // 点击坐标同样换算到目标设备本地坐标系
    payload.lx = ev.x - rect.x;
    payload.ly = ev.y - rect.y;
  }
  const n = publishToChannel(userId, 'kvm', payload, { onlyDeviceId: active });
  return { delivered: n, target: active };
}

/** 当前穿越状态（设置页展示 / 排查用）。 */
export function kvmStatus(userId: string): { active: Array<{ from: string; target: string }> } {
  const active: Array<{ from: string; target: string }> = [];
  for (const [k, v] of activeTarget) {
    if (k.startsWith(`${userId}:`)) active.push({ from: k.slice(userId.length + 1), target: v });
  }
  return { active };
}

/** 断开 / 取消穿越（用户手动「收回键鼠」）。 */
export function releaseKvm(userId: string, deviceId: string): void {
  const key = `${userId}:${deviceId}`;
  activeTarget.delete(key);
  lastSeq.delete(key);
}

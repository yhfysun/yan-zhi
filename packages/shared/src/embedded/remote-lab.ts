/**
 * 远程实验室调度（§5.1 / §4.2，P3）。
 *
 * 纯数据调度内核：实验台（板 + TCP 串口桥端点）+ 排队/租用（hold）+ 贪心最早可用分配 +
 * 利用率。传输通道（TCP 桥）已在 P1 落地，这里只做"谁在什么时候能连哪台"。
 * 真实机房硬件、计费、跨用户身份在方案里属另行立项，本模块不碰钱、不碰权限系统。
 */

export type LabDeviceStatus = 'idle' | 'occupied' | 'maintenance' | 'offline';

export interface LabDevice {
  readonly id: string;
  readonly label: string;
  readonly boardId: string;
  readonly host: string;
  readonly tcpPort: number;
  readonly serialPort?: string;
  readonly status: LabDeviceStatus;
  readonly hold?: LabHold | null;
}

export interface LabHold {
  readonly userId: string;
  readonly startedAt: number;
  readonly releaseAt: number;
}

export function isValidLabDevice(d: Pick<LabDevice, 'host' | 'tcpPort'>): boolean {
  return /^[A-Za-z0-9._-]{1,253}$/.test(d.host) && Number.isInteger(d.tcpPort) && d.tcpPort > 0 && d.tcpPort <= 65535;
}

/** hold 在时刻 at 是否仍有效。 */
export function isHoldActive(d: LabDevice, at: number): boolean {
  return d.status === 'occupied' && !!d.hold && d.hold.releaseAt > at;
}

/** 设备在 from 之后最早可分配时刻；维护/离线返回 Infinity。 */
export function earliestAvailable(d: LabDevice, from: number): number {
  if (d.status === 'maintenance' || d.status === 'offline') return Number.POSITIVE_INFINITY;
  if (isHoldActive(d, from) && d.hold) return d.hold.releaseAt;
  return from;
}

export interface ScheduleOutcome {
  readonly ok: boolean;
  readonly deviceId?: string;
  readonly startAt?: number;
  readonly releaseAt?: number;
  readonly waitMs?: number;
  readonly reason?: string;
}

/** 贪心排程：候选（可按 boardId 过滤）里选最早可用那台，从 max(now,可用) 起占 durationMs。 */
export function scheduleLab(devices: readonly LabDevice[], req: { userId: string; boardId?: string; durationMs: number; now: number }): ScheduleOutcome {
  if (req.durationMs <= 0) return { ok: false, reason: '占用时长须为正' };
  const pool = devices.filter((d) => (req.boardId ? d.boardId === req.boardId : true) && d.status !== 'maintenance' && d.status !== 'offline');
  if (!pool.length) return { ok: false, reason: devices.length ? '暂无可用实验台（都占用/维护/离线或不匹配板卡）' : '尚未登记任何实验台' };
  let best: LabDevice | null = null;
  let bestAt = Number.POSITIVE_INFINITY;
  for (const d of pool) {
    const at = earliestAvailable(d, req.now);
    if (at < bestAt) { bestAt = at; best = d; }
  }
  if (!best || !Number.isFinite(bestAt)) return { ok: false, reason: '当前无可分配实验台' };
  const startAt = Math.max(req.now, bestAt);
  return { ok: true, deviceId: best.id, startAt, releaseAt: startAt + req.durationMs, waitMs: startAt - req.now };
}

export interface LabUtilization {
  readonly total: number;
  readonly occupied: number;
  readonly idle: number;
  readonly maintenance: number;
  readonly offline: number;
  readonly utilization: number;
}

/** 机房当前利用率快照。 */
export function labUtilization(devices: readonly LabDevice[], now: number): LabUtilization {
  let occupied = 0, idle = 0, maintenance = 0, offline = 0;
  for (const d of devices) {
    if (d.status === 'maintenance') maintenance += 1;
    else if (d.status === 'offline') offline += 1;
    else if (isHoldActive(d, now)) occupied += 1;
    else idle += 1;
  }
  const allocatable = devices.length - maintenance - offline;
  return { total: devices.length, occupied, idle, maintenance, offline, utilization: allocatable > 0 ? occupied / allocatable : 0 };
}
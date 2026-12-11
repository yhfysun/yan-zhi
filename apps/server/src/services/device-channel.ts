// 跨设备协同 · 统一设备通道（WS /api/device/ws，2026-12-11）。
// ------------------------------------------------------------------
// 方案依据：「统一设备通道」—— 一条长连承载 clipboard / notification / transfer / kvm
// 四类消息，避免每项能力各拉一条 HTTP 轮询；输入类消息与文件类消息**分队列**，
// 缓解队头阻塞（借鉴 tdv2 的动机，但首期不做 UDP，见方案 P2 已知限制）。
//
// ★ 定位是**传输层**，不是业务层：落库 / 校验 / 去重仍由各能力自己的服务负责
//   （如剪贴板仍走 services/clipboard-sync.ts 的 push 校验与 newest-wins 去重）。
//   WS 只做「在线设备间的实时转发」，这样新增能力不必各自实现连接管理，
//   也不会出现「同一条内容在 WS 与 HTTP 两条路上各落一份」的重复。
//
// 协议（JSON 文本帧）：
//   上行 client → server
//     { t:'hello', deviceId, deviceName?, platform?, capabilities?, subscribe?:string[] }
//     { t:'ping', ts }                 应用层心跳（WebView 里 ws 协议帧 ping 不可靠）
//     { t:'pub', ch, payload }         向通道发布（服务端转给同 user 的**其他**设备）
//   下行 server → client
//     { t:'welcome', deviceId, serverTime, channels, peers }
//     { t:'pong', ts } / { t:'ping', ts }
//     { t:'msg', ch, from, fromName, payload, seq, ts }
//     { t:'error', message }
//
// 鉴权：与 HTTP 面同构 —— 配对令牌（?pairToken=，浏览器/移动端 WS 带不了自定义请求头）
//       或本机回环。令牌给了但不匹配 → 直接拒绝（不静默回落，避免填错令牌被误判成网络问题）。
//       令牌命中时身份恒 guest（本地单用户，与全库 user_id 口径一致）。
import { WebSocketServer, type WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { verifyPairToken } from './verification-codes.js';
import { upsertDevice, registerLocalCapability } from './devices.js';

// 能力登记：本节点支持统一设备通道（GET /api/devices/hello 的 capabilities 由此推导）
registerLocalCapability('device-ws');

/** 四类通道（与方案「统一设备通道」的四项能力一一对应） */
export const DEVICE_CHANNELS = ['clip', 'notif', 'transfer', 'kvm'] as const;
export type DeviceChannelName = (typeof DEVICE_CHANNELS)[number];

/** 实时队列：立即写 socket，不排队 —— 输入类消息延迟敏感（KVM 指针、剪贴板、通知） */
const REALTIME_CHANNELS = new Set<string>(['clip', 'notif', 'kvm']);
/** 背压高水位：socket 缓冲超过它就暂停 bulk 发送，等 drain 再续（文件分片走这里） */
export const BULK_HIGH_WATER = 4 * 1024 * 1024;
/** 服务端心跳周期；超过 DEAD_AFTER_MS 没有任何上行帧即判定掉线并断开 */
const HEARTBEAT_MS = 30_000;
const DEAD_AFTER_MS = 75_000;
/** 单条上行消息上限（transfer 走 HTTP 分片，WS 只带控制消息；留 16MB 足够） */
const MAX_PAYLOAD = 16 * 1024 * 1024;

export interface DeviceConn {
  /** 连接内唯一标识（同一设备可能重连后旧连接未死） */
  connId: string;
  userId: string;
  deviceId: string;
  deviceName: string;
  platform: string;
  capabilities: string[];
  subscribe: Set<string>;
  /** 下行帧序号：接收端可据此发现丢帧（输入类消息按序应用的前提） */
  seq: number;
  lastSeenAt: number;
  ws: WebSocket;
  /** bulk 队列（transfer）与是否正在泵送 */
  bulkQueue: string[];
  bulkDraining: boolean;
}

/** 上行 pub 的订阅者：各能力服务据此把消息接到自己的业务逻辑上 */
export type DeviceMessageHandler = (msg: {
  userId: string;
  deviceId: string;
  deviceName: string;
  ch: string;
  payload: unknown;
  ts: number;
}) => void;

const conns = new Set<DeviceConn>();
const handlers = new Set<DeviceMessageHandler>();
let connSeq = 0;

export interface AttachContext {
  userId: string;
  deviceId?: string;
  deviceName?: string;
  platform?: string;
  capabilities?: string[];
}

function isOpen(ws: WebSocket): boolean {
  // 1 === OPEN（避免 import WebSocket 运行时常量，保持与 ws 版本无关）
  return (ws as any).readyState === 1;
}

function sendRaw(conn: DeviceConn, frame: unknown, ch: string): void {
  const text = JSON.stringify(frame);
  if (REALTIME_CHANNELS.has(ch)) {
    if (!isOpen(conn.ws)) return;
    try { conn.ws.send(text); } catch { /* 连接已断，close 事件会清理 */ }
    return;
  }
  // bulk：独立 FIFO + 背压，排队不会挡住 realtime 消息
  conn.bulkQueue.push(text);
  pumpBulk(conn);
}

/** 泵送 bulk 队列：缓冲超水位就暂停，等 drain（或 200ms 兜底）再续 */
function pumpBulk(conn: DeviceConn): void {
  if (conn.bulkDraining) return;
  conn.bulkDraining = true;
  const step = () => {
    while (conn.bulkQueue.length) {
      if (!isOpen(conn.ws)) {
        conn.bulkQueue.length = 0;
        conn.bulkDraining = false;
        return;
      }
      if ((conn.ws as any).bufferedAmount > BULK_HIGH_WATER) {
        let resumed = false;
        const resume = () => { if (resumed) return; resumed = true; step(); };
        try { (conn.ws as any).once?.('drain', resume); } catch { /* 假 socket 无事件 */ }
        const t = setTimeout(resume, 200);
        if (typeof (t as any)?.unref === 'function') (t as any).unref();
        return;
      }
      const text = conn.bulkQueue.shift() as string;
      try { conn.ws.send(text); } catch { conn.bulkQueue.length = 0; break; }
    }
    conn.bulkDraining = false;
  };
  step();
}

function peersOf(userId: string, exceptConn?: DeviceConn): Array<{ deviceId: string; deviceName: string; platform: string; capabilities: string[] }> {
  const out: Array<{ deviceId: string; deviceName: string; platform: string; capabilities: string[] }> = [];
  const seen = new Set<string>();
  for (const c of conns) {
    if (c.userId !== userId || c === exceptConn) continue;
    if (seen.has(c.deviceId)) continue;
    seen.add(c.deviceId);
    out.push({ deviceId: c.deviceId, deviceName: c.deviceName, platform: c.platform, capabilities: c.capabilities });
  }
  return out;
}

/**
 * 接管一条已完成握手的设备通道连接。
 * 设备身份以首帧 hello 为准（URL 上带的 deviceId 只是预登记，hello 之后会被覆盖）。
 */
export function attachDeviceSocket(ws: WebSocket, ctx: AttachContext): DeviceConn {
  const conn: DeviceConn = {
    connId: `c${++connSeq}`,
    userId: ctx.userId,
    deviceId: String(ctx.deviceId || '').trim() || `anon-${connSeq}`,
    deviceName: String(ctx.deviceName || '').trim() || '',
    platform: String(ctx.platform || '').trim() || '',
    capabilities: Array.isArray(ctx.capabilities) ? ctx.capabilities.map(String).slice(0, 16) : [],
    subscribe: new Set<string>(DEVICE_CHANNELS),
    seq: 0,
    lastSeenAt: Date.now(),
    ws,
    bulkQueue: [],
    bulkDraining: false,
  };
  conns.add(conn);

  const send = (frame: unknown, ch = 'clip') => sendRaw(conn, frame, ch);
  const error = (message: string) => send({ t: 'error', message });

  const hello = (msg: any) => {
    const deviceId = String(msg.deviceId || conn.deviceId).trim();
    if (deviceId) conn.deviceId = deviceId;
    conn.deviceName = String(msg.deviceName || conn.deviceName || conn.deviceId).slice(0, 64);
    conn.platform = String(msg.platform || conn.platform).slice(0, 32);
    if (Array.isArray(msg.capabilities)) conn.capabilities = msg.capabilities.map(String).slice(0, 16);
    if (Array.isArray(msg.subscribe)) {
      const wanted = msg.subscribe.map(String).filter((c: string) => (DEVICE_CHANNELS as readonly string[]).includes(c));
      conn.subscribe = new Set<string>(wanted.length ? wanted : DEVICE_CHANNELS);
    }
    // 设备身份登记：与 HTTP /api/devices/hello 同一张表，WS 在线也算心跳
    try {
      upsertDevice(conn.userId, {
        deviceId: conn.deviceId,
        name: conn.deviceName || undefined,
        platform: conn.platform || undefined,
        capabilities: conn.capabilities,
      });
    } catch { /* 身份登记失败不拦通道（脏 deviceId 由 hello 后续帧纠正） */ }
    send({
      t: 'welcome',
      deviceId: conn.deviceId,
      serverTime: Date.now(),
      channels: DEVICE_CHANNELS,
      peers: peersOf(conn.userId, conn),
    });
  };

  (ws as any).on?.('message', (raw: unknown) => {
    conn.lastSeenAt = Date.now();
    let msg: any;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : String((raw as any)?.toString?.() ?? raw));
    } catch {
      error('消息不是合法 JSON');
      return;
    }
    switch (msg?.t) {
      case 'hello':
        hello(msg);
        break;
      case 'ping':
        send({ t: 'pong', ts: Number(msg.ts) || Date.now() });
        break;
      case 'pong':
        break; // lastSeenAt 已在入口刷新
      case 'pub': {
        const ch = String(msg.ch || '');
        if (!(DEVICE_CHANNELS as readonly string[]).includes(ch)) {
          error(`未知通道 ${ch}（仅支持 ${DEVICE_CHANNELS.join(' / ')}）`);
          return;
        }
        const ts = Date.now();
        // 先给业务订阅者（落库 / AI 管线等），再转发给其他设备
        for (const fn of handlers) {
          try {
            fn({ userId: conn.userId, deviceId: conn.deviceId, deviceName: conn.deviceName, ch, payload: msg.payload, ts });
          } catch { /* 订阅者异常不传染 */ }
        }
        publishToChannel(conn.userId, ch, msg.payload, { exceptConn: conn, from: conn });
        break;
      }
      default:
        error(`未知消息类型 ${String(msg?.t)}`);
    }
  });

  const close = () => {
    conns.delete(conn);
    conn.bulkQueue.length = 0;
  };
  (ws as any).on?.('close', close);
  (ws as any).on?.('error', close);

  // 服务端心跳：定期 ping，DEAD_AFTER_MS 内没有任何上行帧就断开（半开连接清理）
  const timer = setInterval(() => {
    if (!conns.has(conn)) {
      clearInterval(timer);
      return;
    }
    if (Date.now() - conn.lastSeenAt > DEAD_AFTER_MS) {
      try { (conn.ws as any).terminate?.(); } catch { /* 已断 */ }
      close();
      clearInterval(timer);
      return;
    }
    send({ t: 'ping', ts: Date.now() });
  }, HEARTBEAT_MS);
  if (typeof (timer as any)?.unref === 'function') (timer as any).unref();

  return conn;
}

export interface PublishOptions {
  /** 排除的连接（上行 pub 的发起方不回环给自己） */
  exceptConn?: DeviceConn;
  /** 只发给指定设备（KVM 输入必须定向转发，绝不广播） */
  onlyDeviceId?: string;
  /** 排除的设备（同设备多连接时不把自己的消息推回自己） */
  exceptDeviceId?: string;
  /** 消息来源设备（缺省为服务端） */
  from?: { deviceId: string; deviceName: string };
}

/** 向某用户的在线设备广播一条通道消息；返回送达连接数。 */
export function publishToChannel(userId: string, ch: string, payload: unknown, opts: PublishOptions = {}): number {
  if (!(DEVICE_CHANNELS as readonly string[]).includes(ch)) return 0;
  let sent = 0;
  for (const conn of conns) {
    if (conn.userId !== userId) continue;
    if (opts.exceptConn && conn === opts.exceptConn) continue;
    if (opts.exceptDeviceId && conn.deviceId === opts.exceptDeviceId) continue;
    if (opts.onlyDeviceId && conn.deviceId !== opts.onlyDeviceId) continue;
    if (!conn.subscribe.has(ch)) continue;
    const frame = {
      t: 'msg',
      ch,
      from: opts.from?.deviceId || 'server',
      fromName: opts.from?.deviceName || '本机',
      payload,
      seq: ++conn.seq,
      ts: Date.now(),
    };
    sendRaw(conn, frame, ch);
    sent++;
  }
  return sent;
}

/** 订阅上行 pub（业务侧接入点）；返回退订函数。 */
export function onDeviceMessage(fn: DeviceMessageHandler): () => void {
  handlers.add(fn);
  return () => { handlers.delete(fn); };
}

/** 通道状态（设置页「多设备」在线判定 / 排查用）。 */
export function deviceChannelStats(): { connections: number; devices: Array<{ deviceId: string; deviceName: string; platform: string; channels: string[]; lastSeenAt: number }> } {
  const devices = [...conns].map((c) => ({
    deviceId: c.deviceId,
    deviceName: c.deviceName,
    platform: c.platform,
    channels: [...c.subscribe],
    lastSeenAt: c.lastSeenAt,
  }));
  return { connections: conns.size, devices };
}

// ===== HTTP upgrade 接入 =====
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });

function isLoopback(req: IncomingMessage): boolean {
  const ip = String((req.socket as any)?.remoteAddress || '');
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

/**
 * 处理 /api/device/ws 的 upgrade。返回 false = 拒绝（调用方回 401 并销毁 socket）。
 * ★ upgrade 不经过 Express 中间件链，鉴权必须在这里补（与插件 WS 同一教训）。
 */
export function handleDeviceWsUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
  let url: URL;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    return false;
  }
  const token = url.searchParams.get('pairToken') || '';
  let userId: string | null = null;
  if (token) {
    if (verifyPairToken(token)) userId = 'guest';
  } else if (isLoopback(req)) {
    userId = 'guest';
  }
  if (!userId) return false;

  wss.handleUpgrade(req, socket, head, (ws) => {
    attachDeviceSocket(ws as unknown as WebSocket, {
      userId: userId as string,
      deviceId: url.searchParams.get('deviceId') || '',
      deviceName: url.searchParams.get('deviceName') || '',
      platform: url.searchParams.get('platform') || '',
    });
  });
  return true;
}

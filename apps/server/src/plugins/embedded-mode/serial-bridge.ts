/**
 * 嵌入式 P1 串口桥（服务端协调器）。
 *
 * 硬约束（方案 §九）：
 *   · 前端不直接读写串口、不执行任意本机命令 —— 一切经本协调器；
 *   · 同一串口同一时间只允许一个会话（一个写者）；
 *   · 帧记录复用共享层 SerialSession：坏帧标注、缓冲上限、摘要导出全走同一实现；
 *   · 应用退出/会话关闭时停止写入并释放端口锁。
 *
 * 真实 serialport 是**可选原生依赖**（`pnpm --filter @yan-zhi/server add serialport`）：
 * 未安装时端口枚举/打开返回结构化错误与安装提示，不阻断 TCP 桥与应用内模拟实验。
 */
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import {
  SerialSession,
  formatHex,
  looksLikeHex,
  parseHexPayload,
  serialSummaryOf,
  isSafeSerialPort,
  type SerialFrame,
  type SerialOpenConfig,
  type SerialTransport,
} from '@yan-zhi/shared';

export type BridgeKind = 'serial' | 'tcp';

export interface BridgeOpenRequest {
  readonly kind: BridgeKind;
  /** serial: COM/tty 路径；tcp 时忽略。 */
  readonly port?: string;
  readonly baud?: number;
  /** tcp: 远程实验台的串口转 TCP 端点（如 ser2net / ESP32 桥）。 */
  readonly host?: string;
  readonly tcpPort?: number;
}

export interface BridgeSession {
  readonly id: string;
  readonly kind: BridgeKind;
  /** 锁键：COM 路径或 host:port。 */
  readonly lockKey: string;
  readonly label: string;
  readonly session: SerialSession;
  transport: SerialTransport | null;
  createdAt: number;
  closed: boolean;
}

export type BridgeError =
  | { ok: false; code: 'PORT_BUSY' | 'INVALID_INPUT' | 'SERIAL_UNAVAILABLE' | 'OPEN_FAILED' | 'NOT_FOUND' | 'CLOSED'; message: string; hint?: string };

const sessions = new Map<string, BridgeSession>();
/** lockKey → sessionId：同一端口/端点全局只允许一个活动会话（写者锁）。 */
const portLocks = new Map<string, string>();

export function bridgeLockInfo(): Record<string, string> {
  return Object.fromEntries(portLocks);
}

function isTcpHost(value: string): boolean {
  return /^[A-Za-z0-9._-]{1,253}$/.test(value);
}

/** TCP 串口桥传输（远程实验台）。net.Socket 即可，测试可用本机 server 验证。 */
export class TcpSerialTransport implements SerialTransport {
  readonly kind = 'real' as const;
  private socket: net.Socket | null = null;
  private dataCb: ((bytes: Uint8Array) => void) | null = null;
  private errorCb: ((err: unknown) => void) | null = null;
  private endCb: (() => void) | null = null;

  constructor(private readonly host: string, private readonly tcpPort: number) {}

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: this.host, port: this.tcpPort });
      let settled = false;
      socket.once('connect', () => { settled = true; this.socket = socket; resolve(); });
      socket.once('error', (err) => {
        if (!settled) { settled = true; reject(err); }
        else this.errorCb?.(err);
      });
      socket.on('data', (chunk: Buffer) => this.dataCb?.(new Uint8Array(chunk)));
      socket.on('close', () => this.endCb?.());
    });
  }

  close(): Promise<void> {
    const socket = this.socket;
    this.socket = null;
    if (!socket) return Promise.resolve();
    return new Promise((resolve) => { socket.end(); socket.once('close', resolve); });
  }

  write(bytes: Uint8Array): Promise<void> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new Error('closed'));
    return new Promise((resolve, reject) => {
      socket.write(Buffer.from(bytes), (err) => (err ? reject(err) : resolve()));
    });
  }

  onData(cb: (bytes: Uint8Array) => void): void { this.dataCb = cb; }
  onError(cb: (err: unknown) => void): void { this.errorCb = cb; }
  onEnd(cb: () => void): void { this.endCb = cb; }
}

/** 动态加载 serialport（可选原生依赖）；未安装返回 null 而非抛错。 */
async function loadSerialport(): Promise<any | null> {
  try {
    const mod = await import('serialport' as string);
    return (mod.SerialPort ?? mod.default?.SerialPort) || null;
  } catch {
    return null;
  }
}

export interface PortsListing {
  readonly available: boolean;
  readonly ports: Array<{ path: string; manufacturer?: string; serialNumber?: string; pnpId?: string }>;
  readonly hint?: string;
}

export async function listSerialPorts(): Promise<PortsListing> {
  const SerialPort = await loadSerialport();
  if (!SerialPort) {
    return {
      available: false,
      ports: [],
      hint: '未安装 serialport 原生依赖：pnpm --filter @yan-zhi/server add serialport；并安装 USB 串口驱动（CH340/CP210x）',
    };
  }
  try {
    const ports = await SerialPort.list();
    return { available: true, ports: ports.map((p: any) => ({ path: p.path, manufacturer: p.manufacturer, serialNumber: p.serialNumber, pnpId: p.pnpId })) };
  } catch (err) {
    return { available: true, ports: [], hint: `端口枚举失败：${String((err as Error)?.message ?? err)}` };
  }
}

/** serialport 传输（真实串口）。 */
function createSerialTransport(SerialPort: any, cfg: SerialOpenConfig): SerialTransport {
  let portInstance: any = null;
  let dataCb: ((bytes: Uint8Array) => void) | null = null;
  let errorCb: ((err: unknown) => void) | null = null;
  let endCb: (() => void) | null = null;
  return {
    kind: 'real',
    open: () => new Promise<void>((resolve, reject) => {
      try {
        portInstance = new SerialPort({
          path: cfg.port,
          baudRate: cfg.baud,
          dataBits: cfg.dataBits ?? 8,
          stopBits: cfg.stopBits ?? 1,
          parity: cfg.parity ?? 'none',
          autoOpen: false,
        }, (err?: Error | null) => (err ? reject(err) : resolve()));
        portInstance.on('data', (chunk: Buffer) => dataCb?.(new Uint8Array(chunk)));
        portInstance.on('error', (err: unknown) => errorCb?.(err));
        portInstance.on('close', () => endCb?.());
      } catch (err) {
        reject(err);
      }
    }),
    close: () => new Promise<void>((resolve) => {
      if (!portInstance || !portInstance.isOpen) return resolve();
      portInstance.close(() => resolve());
    }),
    write: (bytes: Uint8Array) => new Promise<void>((resolve, reject) => {
      if (!portInstance) return reject(new Error('closed'));
      portInstance.write(Buffer.from(bytes), (err?: Error | null) => (err ? reject(err) : resolve()));
    }),
    onData: (cb) => { dataCb = cb; },
    onError: (cb) => { errorCb = cb; },
    onEnd: (cb) => { endCb = cb; },
  };
}

export type BridgeOpenResult = { ok: true; session: BridgeSession } | BridgeError;

/** 打开桥接会话：拿端口锁 → 建 transport → 绑 SerialSession 帧缓冲。 */
export async function openBridge(req: BridgeOpenRequest): Promise<BridgeOpenResult> {
  if (req.kind === 'serial') {
    const port = String(req.port ?? '');
    if (!isSafeSerialPort(port)) return { ok: false, code: 'INVALID_INPUT', message: `非法串口名：${port || '(空)'}` };
    const lockKey = `serial:${port.toUpperCase()}`;
    if (portLocks.has(lockKey)) {
      return { ok: false, code: 'PORT_BUSY', message: `${port} 已被会话 ${portLocks.get(lockKey)} 占用`, hint: '先关闭占用该端口的会话或其它串口程序' };
    }
    const SerialPort = await loadSerialport();
    if (!SerialPort) {
      return { ok: false, code: 'SERIAL_UNAVAILABLE', message: 'serialport 原生依赖未安装', hint: 'pnpm --filter @yan-zhi/server add serialport，并安装 CH340/CP210x 驱动' };
    }
    const id = randomUUID();
    const session = new SerialSession({ transport: 'real-serial', maxFrames: 5000 });
    session.openSession();
    session.acquireWriter(`api:${id}`);
    const bridge: BridgeSession = {
      id, kind: 'serial', lockKey, label: port, session, transport: null, createdAt: Date.now(), closed: false,
    };
    const transport = createSerialTransport(SerialPort, { port, baud: req.baud ?? 115200 });
    bridge.transport = transport;
    wireTransport(bridge, transport);
    try {
      await transport.open();
    } catch (err) {
      const message = String((err as Error)?.message ?? err);
      session.closeSession();
      const busy = /busy|denied|EBUSY|占用/i.test(message);
      return busy
        ? { ok: false, code: 'PORT_BUSY', message: `打开 ${port} 失败：${message}`, hint: '关闭占用该串口的其它程序后重试' }
        : { ok: false, code: 'OPEN_FAILED', message: `打开 ${port} 失败：${message}`, hint: '确认端口存在并已装 USB 串口驱动' };
    }
    sessions.set(id, bridge);
    portLocks.set(lockKey, id);
    return { ok: true, session: bridge };
  }

  if (req.kind === 'tcp') {
    const host = String(req.host ?? '');
    const tcpPort = Number(req.tcpPort ?? 0);
    if (!isTcpHost(host) || !Number.isInteger(tcpPort) || tcpPort <= 0 || tcpPort > 65535) {
      return { ok: false, code: 'INVALID_INPUT', message: 'TCP 端点非法（host + 1-65535 端口）' };
    }
    const lockKey = `tcp:${host}:${tcpPort}`;
    if (portLocks.has(lockKey)) {
      return { ok: false, code: 'PORT_BUSY', message: `${host}:${tcpPort} 已被会话 ${portLocks.get(lockKey)} 占用` };
    }
    const id = randomUUID();
    const session = new SerialSession({ transport: 'real-serial', maxFrames: 5000 });
    session.openSession();
    session.acquireWriter(`api:${id}`);
    const bridge: BridgeSession = {
      id, kind: 'tcp', lockKey, label: `${host}:${tcpPort}`, session, transport: null, createdAt: Date.now(), closed: false,
    };
    const transport = new TcpSerialTransport(host, tcpPort);
    bridge.transport = transport;
    wireTransport(bridge, transport);
    try {
      await transport.open();
    } catch (err) {
      session.closeSession();
      return { ok: false, code: 'OPEN_FAILED', message: `连接 ${host}:${tcpPort} 失败：${String((err as Error)?.message ?? err)}`, hint: '确认远程实验台串口桥（ser2net 等）在监听、防火墙放行' };
    }
    sessions.set(id, bridge);
    portLocks.set(lockKey, id);
    return { ok: true, session: bridge };
  }

  return { ok: false, code: 'INVALID_INPUT', message: `未知桥接类型：${String((req as { kind?: string }).kind)}` };
}

function wireTransport(bridge: BridgeSession, transport: SerialTransport): void {
  transport.onData((bytes) => {
    if (!bridge.closed) bridge.session.feedRx(bytes, 'device');
  });
  transport.onError(() => { /* 错误以帧流中断呈现；close 时统一回收 */ });
  transport.onEnd(() => {
    // 对端断开：释放端口锁与写者（红线：断开必须明确恢复，不静默重开）。
    if (!bridge.closed) void closeBridge(bridge.id);
  });
}

/** 写入一帧：hex/ascii 自动识别；未打开/已关闭一律拒绝。 */
export function writeBridge(id: string, payload: string): { ok: true; frame: SerialFrame } | BridgeError {
  const bridge = sessions.get(id);
  if (!bridge) return { ok: false, code: 'NOT_FOUND', message: `会话不存在：${id}` };
  if (bridge.closed || !bridge.transport) return { ok: false, code: 'CLOSED', message: '会话已关闭' };
  const bytes = looksLikeHex(payload) ? parseHexPayload(payload) : new Uint8Array(Buffer.from(payload, 'utf8'));
  if (!bytes || !bytes.length) return { ok: false, code: 'INVALID_INPUT', message: 'payload 为空或非法 HEX' };
  const frame = bridge.session.feedTx(bytes, 'user');
  void bridge.transport.write(bytes).catch(() => {
    // 写失败不静默：rx 流会停，close 时给出摘要；此处保留 tx 记录以便排障。
  });
  return { ok: true, frame };
}

export interface BridgeFrameDto {
  readonly seq: number;
  readonly at: number;
  readonly direction: string;
  readonly source: string;
  readonly hex: string;
  readonly ascii: string;
  readonly parsedOk: boolean;
  readonly parsedCommand?: number;
  readonly parsedReason?: string;
}

export type BridgeFramesResult = { ok: true; frames: BridgeFrameDto[]; closed: boolean } | BridgeError;

export function readBridgeFrames(id: string, sinceSeq = 0): BridgeFramesResult {
  const bridge = sessions.get(id);
  if (!bridge) return { ok: false, code: 'NOT_FOUND', message: `会话不存在：${id}` };
  const frames = bridge.session.frames
    .filter((f) => f.seq > sinceSeq)
    .map((f) => ({
      seq: f.seq,
      at: f.at,
      direction: f.direction,
      source: f.source,
      hex: formatHex(f.bytes),
      ascii: Array.from(f.bytes, (b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '·')).join(''),
      parsedOk: f.parsed?.ok ?? false,
      ...(f.parsed ? { parsedCommand: f.parsed.command, parsedReason: f.parsed.reason } : {}),
    }));
  return { ok: true, frames, closed: bridge.closed };
}

/** 关闭会话：停写、关端口、留摘要（方案红线）。 */
export async function closeBridge(id: string): Promise<{ ok: true; summary: string } | BridgeError> {
  const bridge = sessions.get(id);
  if (!bridge) return { ok: false, code: 'NOT_FOUND', message: `会话不存在：${id}` };
  if (!bridge.closed) {
    bridge.closed = true;
    const summary = serialSummaryOf(bridge.session.frames);
    await bridge.transport?.close().catch(() => undefined);
    bridge.session.closeSession();
    portLocks.delete(bridge.lockKey);
    return { ok: true, summary };
  }
  return { ok: true, summary: serialSummaryOf(bridge.session.frames) };
}

export function listBridges(): Array<{ id: string; kind: string; label: string; closed: boolean; frameCount: number; createdAt: number }> {
  return Array.from(sessions.values()).map((b) => ({
    id: b.id, kind: b.kind, label: b.label, closed: b.closed, frameCount: b.session.frames.length, createdAt: b.createdAt,
  }));
}

/** 测试/进程退出清理：释放全部锁（幂等）。 */
export async function closeAllBridges(): Promise<void> {
  for (const id of Array.from(sessions.keys())) await closeBridge(id);
  sessions.clear();
  portLocks.clear();
}

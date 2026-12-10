/**
 * 应用内串口引擎（纯逻辑，无 DOM / 无系统调用）。
 *
 * P0 只做应用内形态：virtual-loopback（自己收自己）与 simulated-device（脚本化设备）。
 * 真实串口、TCP/UDP 桥接与系统级虚拟 COM 属于 P1/P2，这里不假装支持。
 *
 * 硬约束（与方案一致）：
 *   · 同一会话同一时间只能有一个写者（write 需先 acquireWriter）。
 *   · 坏帧不静默丢弃：解析失败也要产出带偏移量、实际长度和校验结果的记录。
 *   · 证据只带摘要（serialSummaryOf），完整字节留在本机日志缓冲区。
 */
import type { EmbeddedDeviceReply, EmbeddedTransportKind } from './contracts.js';

// ───────────────────────────── 字节与文本 ─────────────────────────────

/** HEX 文本 → 字节；非法字符返回 null（调用方必须显式报错，不静默丢弃）。 */
export function parseHexPayload(text: string): Uint8Array | null {
  const cleaned = text.replace(/[\s,:-]/g, '');
  if (!cleaned) return new Uint8Array(0);
  if (cleaned.length % 2 !== 0) return null;
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    const byte = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) return null;
    out[i] = byte;
  }
  return out;
}

/** 字节 → HEX 文本（两位大写，空格分隔）。 */
export function formatHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

/** 字节 → 可读 ASCII；不可打印字符统一显示为 ·。 */
export function formatAscii(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '·')).join('');
}

/** 字节 → Base64（仅用于导出，不参与判分）。 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoder = (globalThis as { btoa?: (input: string) => string }).btoa;
  if (encoder) return encoder(binary);
  return Buffer.from(bytes).toString('base64');
}

/** 判断一段文本更像 HEX 还是 ASCII（发送框自动识别用）。 */
export function looksLikeHex(text: string): boolean {
  const cleaned = text.replace(/[\s,:-]/g, '');
  return cleaned.length > 0 && cleaned.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(cleaned);
}

// ───────────────────────────── 帧模型 ─────────────────────────────

export type SerialDirection = 'rx' | 'tx';

export interface SerialFrame {
  readonly seq: number;
  readonly at: number;
  readonly direction: SerialDirection;
  readonly bytes: Uint8Array;
  /** rx 的来源：设备脚本 / 回环 / 真实串口；tx 恒为 user。 */
  readonly source: 'device' | 'loopback' | 'user';
  /** 解析结果；解析失败时带原因，绝不静默丢弃。 */
  readonly parsed?: ParsedFrame;
}

export interface GenericFrameSpec {
  /** 起始字节，例如 0xAA。 */
  readonly startByte: number;
  /** 长度字段相对帧头的偏移；长度值不含帧头与自身。 */
  readonly lengthOffset: number;
  /** 命令字段相对帧头的偏移。 */
  readonly commandOffset: number;
  readonly crc: 'none' | 'sum8' | 'crc8';
}

export const DEFAULT_GENERIC_FRAME_SPEC: GenericFrameSpec = {
  startByte: 0xaa,
  lengthOffset: 1,
  commandOffset: 2,
  crc: 'sum8',
};

export interface ParsedFrame {
  readonly ok: boolean;
  readonly startByte: number;
  readonly command: number;
  readonly payload: Uint8Array;
  readonly crcExpected?: number;
  readonly crcActual?: number;
  /** 失败时的偏移量（相对本帧起点）与实际长度，供界面展示。 */
  readonly failureOffset?: number;
  readonly failureLength?: number;
  readonly reason?: string;
}

export function sum8(bytes: Uint8Array, from = 0, to = bytes.length): number {
  let sum = 0;
  for (let i = from; i < to; i += 1) sum = (sum + bytes[i]) & 0xff;
  return sum;
}

/** CRC-8（多项式 0x07，初值 0x00）。 */
export function crc8(bytes: Uint8Array, from = 0, to = bytes.length): number {
  let crc = 0x00;
  for (let i = from; i < to; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

/** 按规格解析一帧；任何不满足都返回 ok=false 并带偏移量与实际长度。 */
export function parseGenericFrame(bytes: Uint8Array, spec: GenericFrameSpec = DEFAULT_GENERIC_FRAME_SPEC): ParsedFrame {
  if (bytes.length === 0) {
    return { ok: false, startByte: spec.startByte, command: 0, payload: new Uint8Array(0), failureOffset: 0, failureLength: 0, reason: '空帧' };
  }
  if (bytes[0] !== spec.startByte) {
    return {
      ok: false,
      startByte: bytes[0],
      command: 0,
      payload: new Uint8Array(0),
      failureOffset: 0,
      failureLength: bytes.length,
      reason: `起始字节应为 0x${spec.startByte.toString(16).toUpperCase()}，实际 0x${bytes[0].toString(16).toUpperCase()}`,
    };
  }
  if (bytes.length <= spec.lengthOffset) {
    return {
      ok: false,
      startByte: bytes[0],
      command: 0,
      payload: new Uint8Array(0),
      failureOffset: spec.lengthOffset,
      failureLength: bytes.length,
      reason: '缺少长度字段',
    };
  }
  const declared = bytes[spec.lengthOffset];
  const expectedTotal = spec.lengthOffset + 1 + declared;
  if (bytes.length < expectedTotal) {
    return {
      ok: false,
      startByte: bytes[0],
      command: bytes[spec.commandOffset] ?? 0,
      payload: new Uint8Array(0),
      failureOffset: bytes.length,
      failureLength: bytes.length,
      reason: `声明长度 ${declared}，实际只有 ${bytes.length - spec.lengthOffset - 1} 字节负载`,
    };
  }
  const command = bytes[spec.commandOffset] ?? 0;
  const crcIndex = expectedTotal - 1;
  const payloadEnd = spec.crc === 'none' ? expectedTotal : crcIndex;
  const payload = bytes.slice(spec.commandOffset + 1, payloadEnd);
  if (spec.crc === 'none') {
    return { ok: true, startByte: bytes[0], command, payload };
  }
  const expected = spec.crc === 'sum8'
    ? sum8(bytes, 0, crcIndex)
    : crc8(bytes, 0, crcIndex);
  const actual = bytes[crcIndex];
  if (expected !== actual) {
    return {
      ok: false,
      startByte: bytes[0],
      command,
      payload,
      crcExpected: expected,
      crcActual: actual,
      failureOffset: crcIndex,
      failureLength: bytes.length,
      reason: `校验不符：期望 0x${expected.toString(16).toUpperCase()}，实际 0x${actual.toString(16).toUpperCase()}`,
    };
  }
  return { ok: true, startByte: bytes[0], command, payload, crcExpected: expected, crcActual: actual };
}

/**
 * 组装一帧的 HEX 文本：`AA <len> <cmd> <payload…> <crc>`（sum8 覆盖 crc 之前全部字节）。
 * 课程实验数据用它生成 deviceFrames / sendFrames，避免手写校验和算错。
 */
export function assembleFrame(command: number, payload: Uint8Array = new Uint8Array(0), crc: GenericFrameSpec['crc'] = 'sum8'): string {
  const head = [DEFAULT_GENERIC_FRAME_SPEC.startByte, 2 + payload.length, command & 0xff];
  const body = crc === 'none'
    ? [...head, ...payload]
    : [...head, ...payload, 0]; // 末位先占位，随后写入校验值
  if (crc !== 'none') {
    body[body.length - 1] = crc === 'sum8'
      ? sum8(Uint8Array.from(body.slice(0, -1)))
      : crc8(Uint8Array.from(body.slice(0, -1)));
  }
  return formatHex(Uint8Array.from(body));
}

/** 按起始字节把字节流切成帧（遇到坏帧也切出来，交给界面标注）。 */
export function splitFrames(bytes: Uint8Array, spec: GenericFrameSpec = DEFAULT_GENERIC_FRAME_SPEC): Uint8Array[] {
  const frames: Uint8Array[] = [];
  let index = 0;
  while (index < bytes.length) {
    if (bytes[index] !== spec.startByte) {
      index += 1;
      continue;
    }
    const declared = bytes[index + spec.lengthOffset];
    const total = spec.lengthOffset + 1 + (declared ?? 0);
    if (!declared || index + total > bytes.length) {
      frames.push(bytes.slice(index));
      break;
    }
    frames.push(bytes.slice(index, index + total));
    index += total;
  }
  return frames;
}

// ───────────────────────────── 会话 ─────────────────────────────

export interface SerialSessionOptions {
  readonly transport: EmbeddedTransportKind;
  readonly deviceFrames?: readonly string[];
  readonly deviceReplies?: readonly EmbeddedDeviceReply[];
  readonly spec?: GenericFrameSpec;
  /** 帧缓冲区上限；超出后丢弃最旧帧（界面仍可导出已保留部分）。 */
  readonly maxFrames?: number;
  readonly now?: () => number;
}

export type WriteResult =
  | { ok: true; frame: SerialFrame }
  | { ok: false; reason: 'closed' | 'not-writer' | 'bad-payload' };

/**
 * 应用内串口会话。
 *
 * 只负责「字节进、字节出 + 帧记录」；UI 的暂停显示、清屏、导出都读 frames，
 * 不在这里做（保持纯逻辑可单测）。
 */
export class SerialSession {
  private readonly options: Required<Omit<SerialSessionOptions, 'deviceFrames' | 'deviceReplies' | 'spec'>> & {
    deviceFrames: readonly string[];
    deviceReplies: readonly EmbeddedDeviceReply[];
    spec: GenericFrameSpec;
  };

  private buffer: SerialFrame[] = [];
  private seq = 0;
  private writer: string | null = null;
  private open = false;
  private readonly listeners = new Set<(frame: SerialFrame) => void>();

  constructor(options: SerialSessionOptions) {
    this.options = {
      transport: options.transport,
      deviceFrames: options.deviceFrames ?? [],
      deviceReplies: options.deviceReplies ?? [],
      spec: options.spec ?? DEFAULT_GENERIC_FRAME_SPEC,
      maxFrames: options.maxFrames ?? 2000,
      now: options.now ?? (() => Date.now()),
    };
  }

  get isOpen(): boolean {
    return this.open;
  }

  get frames(): readonly SerialFrame[] {
    return this.buffer;
  }

  get transport(): EmbeddedTransportKind {
    return this.options.transport;
  }

  subscribe(listener: (frame: SerialFrame) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 打开会话；模拟设备会立刻按顺序上报 deviceFrames。 */
  openSession(): void {
    if (this.open) return;
    this.open = true;
    for (const payload of this.options.deviceFrames) {
      const bytes = this.decode(payload);
      if (!bytes) continue;
      this.push('rx', bytes, 'device');
    }
  }

  /** 关闭会话：停止一切写入并清空写者（退出/断线时的硬约束）。 */
  closeSession(): void {
    this.open = false;
    this.writer = null;
  }

  /** 取得写者身份；同一时间只允许一个写者。 */
  acquireWriter(id: string): boolean {
    if (!this.open) return false;
    if (this.writer && this.writer !== id) return false;
    this.writer = id;
    return true;
  }

  releaseWriter(id: string): void {
    if (this.writer === id) this.writer = null;
  }

  /** 发送一帧；必须先 acquireWriter，且会话已打开。 */
  write(id: string, payload: string): WriteResult {
    if (!this.open) return { ok: false, reason: 'closed' };
    if (this.writer !== id) return { ok: false, reason: 'not-writer' };
    const bytes = this.decode(payload);
    if (!bytes) return { ok: false, reason: 'bad-payload' };
    const frame = this.push('tx', bytes, 'user');
    if (this.options.transport === 'virtual-loopback') {
      this.push('rx', bytes, 'loopback');
    } else {
      for (const rule of this.options.deviceReplies) {
        const match = this.decode(rule.match);
        if (!match || !containsBytes(bytes, match)) continue;
        const reply = this.decode(rule.reply);
        if (reply) this.push('rx', reply, 'device');
      }
    }
    return { ok: true, frame };
  }

  /** 清空缓冲区（不影响打开状态与写者）。 */
  clear(): void {
    this.buffer = [];
  }

  /**
   * 外部数据入帧（P1 服务端桥接真实串口/TCP 用）：直接进帧缓冲并解析，
   * 不触发设备应答规则；来源标记为 device（rx）或 user（tx 由写者回显）。
   */
  feedRx(bytes: Uint8Array, source: SerialFrame['source'] = 'device'): SerialFrame {
    return this.push('rx', bytes, source);
  }

  feedTx(bytes: Uint8Array, source: SerialFrame['source'] = 'user'): SerialFrame {
    return this.push('tx', bytes, source);
  }

  private decode(payload: string): Uint8Array | null {
    if (looksLikeHex(payload)) return parseHexPayload(payload);
    return new Uint8Array(Array.from(payload, (ch) => ch.charCodeAt(0) & 0xff));
  }

  private push(direction: SerialDirection, bytes: Uint8Array, source: SerialFrame['source']): SerialFrame {
    this.seq += 1;
    const frame: SerialFrame = {
      seq: this.seq,
      at: this.options.now(),
      direction,
      bytes,
      source,
      parsed: parseGenericFrame(bytes, this.options.spec),
    };
    this.buffer.push(frame);
    if (this.buffer.length > this.options.maxFrames) {
      this.buffer = this.buffer.slice(this.buffer.length - this.options.maxFrames);
    }
    for (const listener of this.listeners) listener(frame);
    return frame;
  }
}

/** 子序列匹配（用于「收到含某片段的帧」这类判定）。 */
export function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  if (needle.length === 0) return false;
  if (needle.length > haystack.length) return false;
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    let hit = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) {
        hit = false;
        break;
      }
    }
    if (hit) return true;
  }
  return false;
}

/** 证据用的串口摘要：只留计数与首尾若干帧的 HEX，不含完整日志。 */
export function serialSummaryOf(frames: readonly SerialFrame[], sample = 3): string {
  const rx = frames.filter((frame) => frame.direction === 'rx');
  const tx = frames.filter((frame) => frame.direction === 'tx');
  const bad = frames.filter((frame) => frame.parsed && !frame.parsed.ok).length;
  const head = frames.slice(0, sample).map((frame) => `${frame.direction}:${formatHex(frame.bytes)}`);
  const tail = frames.slice(-sample).map((frame) => `${frame.direction}:${formatHex(frame.bytes)}`);
  return [
    `rx=${rx.length} tx=${tx.length} 坏帧=${bad}`,
    `首帧 ${head.join(' | ') || '无'}`,
    `末帧 ${tail.join(' | ') || '无'}`,
  ].join('；');
}

// ───────────────────────────── 传输接口（P1 真实串口） ─────────────────────────────

/** 串口打开配置（真实串口用；应用内传输忽略波特率等仍可复用同一接口）。 */
export interface SerialOpenConfig {
  readonly port: string;
  readonly baud: number;
  readonly dataBits?: 5 | 6 | 7 | 8;
  readonly stopBits?: 1 | 1.5 | 2;
  readonly parity?: 'none' | 'even' | 'odd';
}

/** 统一传输层：真实串口（服务端 serialport）、回环、模拟设备都实现它。
 *  open 的 cfg 可选：serial/TCP 传输在构造时已捕获端口与波特率，接口只作形态约束。 */
export interface SerialTransport {
  readonly kind: EmbeddedTransportKind | 'real';
  open(cfg?: SerialOpenConfig): Promise<void>;
  close(): Promise<void>;
  write(bytes: Uint8Array): Promise<void>;
  onData(cb: (bytes: Uint8Array) => void): void;
  onError(cb: (err: unknown) => void): void;
  onEnd(cb: () => void): void;
}

/** 枚举到的物理/虚拟端口。 */
export interface SerialPortInfo {
  readonly path: string;
  readonly manufacturer?: string;
  readonly serialNumber?: string;
  readonly pnpId?: string;
}

/** 测试 / 无硬件用的假传输：记录写入，外部可 feed 收到的字节。 */
export class FakeTransport implements SerialTransport {
  readonly kind = 'real' as const;
  readonly written: Uint8Array[] = [];
  isOpen = false;
  private dataCb: ((bytes: Uint8Array) => void) | null = null;
  private errorCb: ((err: unknown) => void) | null = null;
  private endCb: (() => void) | null = null;

  constructor(private readonly onOpenError?: (cfg: SerialOpenConfig) => unknown) {}

  async open(cfg: SerialOpenConfig): Promise<void> {
    if (this.onOpenError) throw this.onOpenError(cfg);
    this.isOpen = true;
  }
  async close(): Promise<void> {
    this.isOpen = false;
    this.endCb?.();
  }
  async write(bytes: Uint8Array): Promise<void> {
    if (!this.isOpen) throw new Error('closed');
    this.written.push(bytes);
  }
  onData(cb: (bytes: Uint8Array) => void): void { this.dataCb = cb; }
  onError(cb: (err: unknown) => void): void { this.errorCb = cb; }
  onEnd(cb: () => void): void { this.endCb = cb; }
  /** 模拟设备端发来字节。 */
  feed(bytes: Uint8Array): void { this.dataCb?.(bytes); }
  fail(err: unknown): void { this.errorCb?.(err); }
}

// ───────────────────────────── 多通道曲线 ─────────────────────────────

/** 一条曲线通道：从帧负载指定字节偏移取数。 */
export interface ChannelSpec {
  readonly name: string;
  /** 相对负载起点的字节偏移。 */
  readonly offset: number;
  /** 1 或 2 字节，大端。 */
  readonly width: 1 | 2;
  readonly signed?: boolean;
  readonly scale?: number;
}

/** 从一段字节里按规格取所有通道值；越界的通道跳过（不报错，便于混合帧流）。 */
export function parseChannels(bytes: Uint8Array, specs: readonly ChannelSpec[]): number[] {
  const out: number[] = [];
  for (const spec of specs) {
    const end = spec.offset + spec.width;
    if (spec.offset < 0 || end > bytes.length) continue;
    let raw = 0;
    for (let i = 0; i < spec.width; i += 1) raw = (raw << 8) | bytes[spec.offset + i];
    if (spec.signed) {
      const max = 1 << (spec.width * 8);
      if (raw >= max / 2) raw -= max;
    }
    out.push(raw * (spec.scale ?? 1));
  }
  return out;
}

export interface CurveSeries {
  /** 相对首帧的时间轴（毫秒）。 */
  readonly t: number[];
  /** 通道名 → 与 t 对齐的数值数组（缺值帧该通道跳过，长度可能短于 t）。 */
  readonly channels: Record<string, number[]>;
}

/** 由接收帧构建多通道曲线（优先取解析后的负载，回退原始字节）。 */
export function buildCurveSeries(
  frames: readonly SerialFrame[],
  specs: readonly ChannelSpec[],
): CurveSeries {
  const rx = frames.filter((frame) => frame.direction === 'rx');
  if (!rx.length) return { t: [], channels: Object.fromEntries(specs.map((s) => [s.name, []])) };
  const origin = rx[0].at;
  const t: number[] = [];
  const channels: Record<string, number[]> = Object.fromEntries(specs.map((s) => [s.name, []]));
  for (const frame of rx) {
    t.push(frame.at - origin);
    const source = frame.parsed?.payload?.length ? frame.parsed.payload : frame.bytes;
    specs.forEach((spec, index) => {
      const value = parseChannels(source, [spec])[0];
      if (value !== undefined) channels[spec.name].push(value);
      void index;
    });
  }
  return { t, channels };
}

// ───────────────────────────── CSV 导出 ─────────────────────────────

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** 帧序列导出 CSV（seq/方向/来源/时间戳/HEX/ASCII），供离线分析。 */
export function framesToCsv(frames: readonly SerialFrame[]): string {
  const lines = ['seq,direction,source,ts,hex,ascii'];
  for (const frame of frames) {
    lines.push([
      String(frame.seq),
      frame.direction,
      frame.source,
      String(frame.at),
      csvCell(formatHex(frame.bytes)),
      csvCell(formatAscii(frame.bytes)),
    ].join(','));
  }
  return `${lines.join('\n')}\n`;
}

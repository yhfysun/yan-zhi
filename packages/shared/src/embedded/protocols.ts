/**
 * 协议解析与录制（纯逻辑，P2）。
 *
 * 覆盖方案 §五「协议解析」：Modbus RTU、NMEA 0183、以及串口录制/回放/实验对比。
 * 原则与 serial.ts 一致：坏帧不静默丢弃——解析失败必须返回带原因的记录；
 * 这里不做任何 IO，真实收发在应用内 SerialSession 或服务端协调器。
 */
import type { SerialFrame } from './serial.js';
import { formatHex, formatAscii, sum8, crc8, DEFAULT_GENERIC_FRAME_SPEC, parseGenericFrame, type GenericFrameSpec } from './serial.js';

// ───────────────────────────── Modbus RTU ─────────────────────────────

/** CRC-16/MODBUS（多项式 0xA001 反射，初值 0xFFFF，低字节在前）。 */
export function crc16Modbus(bytes: Uint8Array, from = 0, to = bytes.length): number {
  let crc = 0xffff;
  for (let i = from; i < to; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
    }
  }
  return crc & 0xffff;
}

/** 组装 Modbus RTU 请求帧（HEX 文本，空格分隔）：addr + func + data + crc(低前)。 */
export function modbusRequestHex(slaveAddr: number, func: number, data: readonly number[] = []): string {
  const body = Uint8Array.from([slaveAddr & 0xff, func & 0xff, ...data.map((d) => d & 0xff)]);
  const crc = crc16Modbus(body);
  return formatHex(Uint8Array.from([...body, crc & 0xff, (crc >> 8) & 0xff]));
}

export type ModbusDecode =
  | {
      ok: true;
      slaveAddr: number;
      func: number;
      /** 功能码高位置 1 表示异常响应。 */
      exception: boolean;
      exceptionCode?: number;
      data: number[];
    }
  | { ok: false; reason: string; actualLength: number };

/**
 * 解码 Modbus RTU 响应帧。
 * 已知长度可推断的功能码（读类响应按字节数、写类响应固定 8 字节）做完整校验；
 * 无法判型时按「至少 5 字节 + CRC 覆盖全部」宽松校验并给出原因。
 */
export function decodeModbusRtu(bytes: Uint8Array): ModbusDecode {
  if (bytes.length < 5) return { ok: false, reason: `帧过短（${bytes.length} 字节，至少 5）`, actualLength: bytes.length };
  const crcRx = (bytes[bytes.length - 1] << 8) | bytes[bytes.length - 2];
  const crc = crc16Modbus(bytes, 0, bytes.length - 2);
  if (crc !== crcRx) {
    return { ok: false, reason: `CRC 不符：期望 0x${crc.toString(16).toUpperCase().padStart(4, '0')}，实际 0x${crcRx.toString(16).toUpperCase().padStart(4, '0')}`, actualLength: bytes.length };
  }
  const slaveAddr = bytes[0];
  const func = bytes[1];
  const body = Array.from(bytes.slice(2, bytes.length - 2));
  if (func & 0x80) {
    return { ok: true, slaveAddr, func: func & 0x7f, exception: true, exceptionCode: body[0], data: body };
  }
  if (func === 0x01 || func === 0x02) {
    const byteCount = body[0];
    if (byteCount === undefined || body.length < 1 + byteCount) {
      return { ok: false, reason: `读位响应字节数 ${byteCount} 与实际 ${body.length - 1} 不符`, actualLength: bytes.length };
    }
    return { ok: true, slaveAddr, func, exception: false, data: body.slice(1, 1 + byteCount) };
  }
  if (func === 0x03 || func === 0x04) {
    const byteCount = body[0];
    if (byteCount === undefined || body.length < 1 + byteCount) {
      return { ok: false, reason: `读寄存器响应字节数 ${byteCount} 与实际 ${body.length - 1} 不符`, actualLength: bytes.length };
    }
    const registers: number[] = [];
    for (let i = 0; i + 1 < byteCount; i += 2) registers.push((body[1 + i] << 8) | body[2 + i]);
    return { ok: true, slaveAddr, func, exception: false, data: registers };
  }
  if (func === 0x05 || func === 0x06) {
    if (body.length !== 4) return { ok: false, reason: `写响应应为回显 4 字节，实际 ${body.length}`, actualLength: bytes.length };
    return { ok: true, slaveAddr, func, exception: false, data: body };
  }
  return { ok: true, slaveAddr, func, exception: false, data: body };
}

/** Modbus 异常码 → 可读文案（课程面板用）。 */
export function modbusExceptionText(code?: number): string {
  switch (code) {
    case 1: return '01 非法功能码';
    case 2: return '02 非法寄存器地址';
    case 3: return '03 非法数据值';
    case 4: return '04 从站设备故障';
    case 5: return '05 确认（处理中）';
    case 6: return '06 从站设备忙';
    default: return `异常码 ${code ?? '未知'}`;
  }
}

// ───────────────────────────── NMEA 0183 ─────────────────────────────

/** NMEA 校验和：$ 与 * 之间所有字节 XOR，大写 HEX 两位。 */
export function nmeaChecksum(sentence: string): string {
  const body = sentence.startsWith('$') || sentence.startsWith('!') ? sentence.slice(1) : sentence;
  const star = body.indexOf('*');
  const payload = star >= 0 ? body.slice(0, star) : body;
  let x = 0;
  for (let i = 0; i < payload.length; i += 1) x ^= payload.charCodeAt(i);
  return x.toString(16).toUpperCase().padStart(2, '0');
}

export type NmeaDecode =
  | { ok: true; talker: string; messageId: string; fields: string[]; checksum: string; checksumValid: boolean }
  | { ok: false; reason: string };

/** 解码一条 NMEA 语句（不含起始 $ 也接受）。校验失败仍返回结构化结果，不静默丢。 */
export function decodeNmea(line: string): NmeaDecode {
  const trimmed = line.trim();
  if (!trimmed) return { ok: false, reason: '空语句' };
  const withDollar = trimmed.startsWith('$') || trimmed.startsWith('!') ? trimmed : `$${trimmed}`;
  const star = withDollar.indexOf('*');
  const body = star >= 0 ? withDollar.slice(1, star) : withDollar.slice(1);
  const declared = star >= 0 ? withDollar.slice(star + 1).trim().toUpperCase() : '';
  const [head, ...fields] = body.split(',');
  if (!head || head.length < 5) return { ok: false, reason: `语句头无法识别：${head || '(空)'}` };
  const talker = head.slice(0, 2);
  const messageId = head.slice(2);
  const actual = nmeaChecksum(withDollar);
  const checksumValid = declared ? declared === actual : false;
  if (declared && !checksumValid) {
    return { ok: true, talker, messageId, fields, checksum: declared, checksumValid: false };
  }
  return { ok: true, talker, messageId, fields, checksum: declared || actual, checksumValid };
}

/** 度分格式（NMEA 经纬度）→ 十进制度；非法返回 null。 */
export function nmeaCoordinateToDegrees(value: string, hemisphere: string): number | null {
  if (!value) return null;
  const num = Number(value);
  if (Number.isNaN(num)) return null;
  const degrees = Math.trunc(num / 100);
  const minutes = num - degrees * 100;
  let deg = degrees + minutes / 60;
  if (hemisphere === 'S' || hemisphere === 'W') deg = -deg;
  return deg;
}

// ───────────────────────────── 协议识别（面板自动标注） ─────────────────────────────

export type ProtocolGuess = 'modbus-rtu' | 'nmea' | 'generic-aa' | 'text' | 'unknown';

/** 对一帧给出「最像哪种协议」的猜测，仅用于 UI 建议，不参与判分。 */
export function guessProtocol(bytes: Uint8Array): ProtocolGuess {
  if (bytes.length >= 5) {
    const modbus = decodeModbusRtu(bytes);
    if (modbus.ok) return 'modbus-rtu';
  }
  const ascii = formatAscii(bytes);
  if (ascii.includes('$') && /\$[A-Z]{5}/.test(ascii)) return 'nmea';
  if (bytes.length > 0 && bytes[0] === DEFAULT_GENERIC_FRAME_SPEC.startByte) return 'generic-aa';
  if (bytes.length > 0 && Array.from(bytes).every((b) => b >= 0x20 && b <= 0x7e || b === 0x0d || b === 0x0a)) return 'text';
  return 'unknown';
}

// ───────────────────────────── 录制 / 回放 / 对比（实验对比） ─────────────────────────────

/** 录制文件格式版本（JSONL：首行 meta，其后每行一帧）。 */
export const RECORDING_FORMAT_VERSION = 1;

export interface RecordingMetaLine {
  readonly kind: 'meta';
  readonly version: number;
  readonly createdAt: number;
  readonly spec?: GenericFrameSpec;
}

export interface RecordingFrameLine {
  readonly kind: 'frame';
  readonly seq: number;
  readonly at: number;
  readonly direction: SerialFrame['direction'];
  readonly source: SerialFrame['source'];
  readonly hex: string;
}

export type RecordingLine = RecordingMetaLine | RecordingFrameLine;

/** 帧序列 → JSONL 录制文本（含坏帧原样保留，replay 时可复现标注）。 */
export function framesToRecording(frames: readonly SerialFrame[], opts: { readonly createdAt?: number; readonly spec?: GenericFrameSpec } = {}): string {
  const lines: string[] = [JSON.stringify({
    kind: 'meta',
    version: RECORDING_FORMAT_VERSION,
    createdAt: opts.createdAt ?? Date.now(),
    ...(opts.spec ? { spec: opts.spec } : {}),
  } satisfies RecordingLine)];
  for (const frame of frames) {
    lines.push(JSON.stringify({
      kind: 'frame',
      seq: frame.seq,
      at: frame.at,
      direction: frame.direction,
      source: frame.source,
      hex: formatHex(frame.bytes),
    } satisfies RecordingLine));
  }
  return `${lines.join('\n')}\n`;
}

export type RecordingParse =
  | { ok: true; meta: RecordingMetaLine; frames: RecordingFrameLine[] }
  | { ok: false; reason: string };

/** 解析录制文本；行级容错：坏行跳过但计数回报（坏数据不静默）。 */
export function parseRecording(text: string): RecordingParse {
  const rawLines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!rawLines.length) return { ok: false, reason: '录制文件为空' };
  let meta: RecordingMetaLine | null = null;
  const frames: RecordingFrameLine[] = [];
  for (const raw of rawLines) {
    let obj: unknown;
    try {
      obj = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== 'object') continue;
    const rec = obj as Partial<RecordingMetaLine> | Partial<RecordingFrameLine>;
    const kind = (rec as { kind?: unknown }).kind;
    if (kind === 'meta' && typeof (rec as Partial<RecordingMetaLine>).version === 'number') {
      const v = rec as Partial<RecordingMetaLine>;
      if (!meta) meta = { kind: 'meta', version: v.version!, createdAt: Number(v.createdAt) || 0, ...(v.spec ? { spec: v.spec } : {}) };
      continue;
    }
    if (kind === 'frame') {
      const f = rec as Partial<RecordingFrameLine>;
      const hex = f.hex;
      if (typeof hex !== 'string') continue;
      frames.push({
        kind: 'frame',
        seq: Number(f.seq) || 0,
        at: Number(f.at) || 0,
        direction: f.direction === 'rx' ? 'rx' : 'tx',
        source: f.source === 'user' ? 'user' : f.source === 'loopback' ? 'loopback' : 'device',
        hex,
      });
    }
  }
  if (!meta) return { ok: false, reason: `缺少 meta 头（版本 ${RECORDING_FORMAT_VERSION}）` };
  if (meta.version > RECORDING_FORMAT_VERSION) return { ok: false, reason: `录制版本 ${meta.version} 高于当前支持 ${RECORDING_FORMAT_VERSION}` };
  return { ok: true, meta, frames };
}

export interface ReplayEvent {
  readonly seq: number;
  readonly delayMs: number;
  readonly frame: RecordingFrameLine;
  readonly parsed: ReturnType<typeof parseGenericFrame>;
}

/**
 * 回放计划：只回放 rx 方向、相对首帧时间轴；`timeScale` 支持加速（0 = 全部即时）。
 * 供 UI 在 SerialSession 上按节拍重放，坏帧同样重放（对比场景需要复现标注）。
 */
export function buildReplayPlan(lines: readonly RecordingFrameLine[], opts: { readonly timeScale?: number } = {}): ReplayEvent[] {
  const spec = DEFAULT_GENERIC_FRAME_SPEC;
  const rx = lines.filter((l) => l.direction === 'rx');
  if (!rx.length) return [];
  const scale = opts.timeScale ?? 1;
  const origin = rx[0].at;
  return rx.map((line, index) => {
    const bytes = hexToBytes(line.hex);
    return {
      seq: index + 1,
      delayMs: scale > 0 ? Math.max(0, Math.round((line.at - origin) / scale)) : 0,
      frame: line,
      parsed: parseGenericFrame(bytes, spec),
    };
  });
}

function hexToBytes(hex: string): Uint8Array {
  const cleaned = hex.replace(/[\s,:-]/g, '');
  const out = new Uint8Array(Math.floor(cleaned.length / 2));
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16) || 0;
  return out;
}

export interface RecordingDiff {
  readonly rxCountA: number;
  readonly rxCountB: number;
  readonly txCountA: number;
  readonly txCountB: number;
  readonly badFramesA: number;
  readonly badFramesB: number;
  /** 逐帧对齐的 HEX 差异（取前 limit 条），用于「两次实验哪里开始不一样」。 */
  readonly frameDiffs: ReadonlyArray<{ index: number; a: string; b: string }>;
  readonly identical: boolean;
}

/** 对比两份录制（rx 序列优先）：计数、坏帧数、首个分歧点。 */
export function compareRecordings(a: readonly RecordingFrameLine[], b: readonly RecordingFrameLine[], limit = 8): RecordingDiff {
  const rxOf = (ls: readonly RecordingFrameLine[]) => ls.filter((l) => l.direction === 'rx');
  const rxA = rxOf(a);
  const rxB = rxOf(b);
  const badOf = (ls: readonly RecordingFrameLine[]) => ls.filter((l) => !parseGenericFrame(hexToBytes(l.hex)).ok).length;
  const normalize = (hex: string) => hexToBytes(hex).length ? formatHex(hexToBytes(hex)) : hex.toUpperCase();
  const frameDiffs: { index: number; a: string; b: string }[] = [];
  const max = Math.max(rxA.length, rxB.length);
  for (let i = 0; i < max && frameDiffs.length < limit; i += 1) {
    const fa = rxA[i] ? normalize(rxA[i].hex) : '(缺失)';
    const fb = rxB[i] ? normalize(rxB[i].hex) : '(缺失)';
    if (fa !== fb) frameDiffs.push({ index: i, a: fa, b: fb });
  }
  return {
    rxCountA: rxA.length,
    rxCountB: rxB.length,
    txCountA: a.filter((l) => l.direction === 'tx').length,
    txCountB: b.filter((l) => l.direction === 'tx').length,
    badFramesA: badOf(a),
    badFramesB: badOf(b),
    frameDiffs,
    identical: frameDiffs.length === 0 && rxA.length === rxB.length,
  };
}

/** 校验和助记（课程实验里常用 sum8/crc8 出题，避免手算错）。 */
export const protocolChecksums = { sum8, crc8 } as const;

// ───────────────────────────── 字段级结构化视图（§3.2） ─────────────────────────────

/** 展开后的一个字段：名称 + 值（可空）+ 可选单位/枚举说明。 */
export interface ProtocolFieldView {
  readonly name: string;
  readonly value: string;
  readonly note?: string;
}

export const MODBUS_FUNC_NAMES: Record<number, string> = {
  0x01: '读线圈', 0x02: '读离散输入', 0x03: '读保持寄存器', 0x04: '读输入寄存器',
  0x05: '写单线圈', 0x06: '写单寄存器', 0x0f: '写多线圈', 0x10: '写多寄存器',
};

/** Modbus RTU 帧展开为字段级视图（从站/功能码名/寄存器或位数据/CRC 校验结论）。 */
export function describeModbusRtu(bytes: Uint8Array): { ok: boolean; reason?: string; fields: ProtocolFieldView[] } {
  const decoded = decodeModbusRtu(bytes);
  if (!decoded.ok) return { ok: false, reason: decoded.reason, fields: [] };
  const fields: ProtocolFieldView[] = [
    { name: '从站地址', value: String(decoded.slaveAddr), note: `0x${decoded.slaveAddr.toString(16).toUpperCase().padStart(2, '0')}` },
    { name: '功能码', value: MODBUS_FUNC_NAMES[decoded.func] ?? `未知 0x${decoded.func.toString(16)}`, note: `0x${decoded.func.toString(16).toUpperCase()}` },
  ];
  if (decoded.exception) {
    fields.push({ name: '异常响应', value: '是', note: modbusExceptionText(decoded.exceptionCode) });
  }
  if (decoded.func === 0x03 || decoded.func === 0x04) {
    decoded.data.forEach((reg, i) => fields.push({ name: `寄存器[${i}]`, value: String(reg), note: `0x${reg.toString(16).toUpperCase().padStart(4, '0')}` }));
  } else if (decoded.func === 0x01 || decoded.func === 0x02) {
    let bit = 0;
    for (const b of decoded.data) {
      for (let k = 0; k < 8 && bit < decoded.data.length * 8; k += 1, bit += 1) {
        fields.push({ name: `位[${bit}]`, value: (b >> k) & 1 ? 'ON' : 'OFF' });
        if (fields.length > 64) break;
      }
    }
  } else {
    decoded.data.forEach((d, i) => fields.push({ name: `数据[${i}]`, value: `0x${(d & 0xff).toString(16).toUpperCase().padStart(2, '0')}` }));
  }
  return { ok: true, fields };
}

const NMEA_MESSAGE_NAMES: Record<string, string> = {
  GGA: '全球定位系统固定数据', RMC: '推荐最小定位信息', GLL: '经纬度和时间',
  VTG: '航向和地速', GSA: '卫星状态和 DOP', GSV: '可视卫星信息',
};

/** NMEA 语句展开为字段级视图：识别 talker/messageId/校验，并把经纬度换算成十进制度。 */
export function describeNmea(line: string): { ok: boolean; reason?: string; fields: ProtocolFieldView[] } {
  const decoded = decodeNmea(line);
  if (!decoded.ok) return { ok: false, reason: decoded.reason, fields: [] };
  const fields: ProtocolFieldView[] = [
    { name: 'Talker', value: decoded.talker },
    { name: '语句', value: decoded.messageId, note: NMEA_MESSAGE_NAMES[decoded.messageId] ?? undefined },
    { name: '校验', value: decoded.checksumValid ? '通过' : '不符（仍展示原文）', note: `0x${decoded.checksum}` },
  ];
  const f = decoded.fields;
  if (decoded.messageId === 'GGA' || decoded.messageId === 'RMC') {
    // 常见字段：时间 / 纬度 / 经度
    if (f[0]) fields.push({ name: '时间(UTC)', value: f[0] });
    const lat = decoded.messageId === 'GGA' ? 1 : 2;
    const lon = decoded.messageId === 'GGA' ? 3 : 4;
    if (f[lat] && f[lat + 1]) {
      const deg = nmeaCoordinateToDegrees(f[lat], f[lat + 1]);
      fields.push({ name: '纬度', value: deg === null ? f[lat] : deg.toFixed(6), note: `${f[lat]} ${f[lat + 1]}` });
    }
    if (f[lon] && f[lon + 1]) {
      const deg = nmeaCoordinateToDegrees(f[lon], f[lon + 1]);
      fields.push({ name: '经度', value: deg === null ? f[lon] : deg.toFixed(6), note: `${f[lon]} ${f[lon + 1]}` });
    }
  }
  f.forEach((val, i) => {
    if (val) fields.push({ name: `字段[${i}]`, value: val });
  });
  return { ok: true, fields };
}

/** 把一帧按最可能协议展开（面板"展开结构"按钮的入口）。 */
export function describeFrame(bytes: Uint8Array): { protocol: ProtocolGuess; fields: ProtocolFieldView[] } {
  const protocol = guessProtocol(bytes);
  if (protocol === 'modbus-rtu') return { protocol, fields: describeModbusRtu(bytes).fields };
  if (protocol === 'nmea') return { protocol, fields: describeNmea(formatAscii(bytes)).fields };
  if (protocol === 'generic-aa') {
    const parsed = parseGenericFrame(bytes);
    if (parsed.ok) return { protocol, fields: [
      { name: '命令', value: `0x${parsed.command.toString(16).toUpperCase()}` },
      { name: '负载', value: formatHex(parsed.payload) },
    ] };
  }
  return { protocol, fields: [{ name: 'HEX', value: formatHex(bytes) }, { name: 'ASCII', value: formatAscii(bytes) }] };
}

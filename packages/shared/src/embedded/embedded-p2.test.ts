import { describe, expect, it } from 'vitest';
import {
  crc16Modbus,
  modbusRequestHex,
  decodeModbusRtu,
  modbusExceptionText,
  nmeaChecksum,
  decodeNmea,
  nmeaCoordinateToDegrees,
  guessProtocol,
  framesToRecording,
  parseRecording,
  buildReplayPlan,
  compareRecordings,
  formatHex,
  type SerialFrame,
} from './index.js';

const frame = (seq: number, at: number, direction: SerialFrame['direction'], bytes: number[], source: SerialFrame['source'] = 'device'): SerialFrame => ({
  seq, at, direction, source, bytes: Uint8Array.from(bytes),
});

describe('Modbus RTU', () => {
  it('crc16 标准校验向量：ASCII "123456789" → 0x4B37', () => {
    const check = new Uint8Array(Array.from('123456789', (c) => c.charCodeAt(0)));
    expect(crc16Modbus(check)).toBe(0x4b37);
    const req = Uint8Array.from([0x01, 0x03, 0x00, 0x00, 0x00, 0x02]);
    const crc = crc16Modbus(req);
    // 帧线上 CRC 低字节在前
    expect(modbusRequestHex(1, 3, [0x00, 0x00, 0x00, 0x02])).toBe(
      formatHex(Uint8Array.from([0x01, 0x03, 0x00, 0x00, 0x00, 0x02, crc & 0xff, (crc >> 8) & 0xff])),
    );
  });

  it('解码读寄存器响应（4 寄存器 × 2 字节大端）', () => {
    const body = [0x01, 0x03, 0x08, 0x00, 0x64, 0x00, 0xc8, 0x01, 0x2c, 0x01, 0x90];
    const bytes = Uint8Array.from([...body, crc16Modbus(Uint8Array.from(body)) & 0xff, (crc16Modbus(Uint8Array.from(body)) >> 8) & 0xff]);
    const out = decodeModbusRtu(bytes);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.slaveAddr).toBe(1);
      expect(out.func).toBe(3);
      expect(out.data).toEqual([100, 200, 300, 400]);
    }
  });

  it('CRC 错误返回原因；异常响应给出异常码文案', () => {
    const bad = Uint8Array.from([0x01, 0x03, 0x02, 0x00, 0x64, 0xff, 0xff]);
    const out = decodeModbusRtu(bad);
    expect(out.ok).toBe(false); // CRC 失败，不静默
    if (!out.ok) expect(out.reason).toContain('CRC');
    const excBody = [0x01, 0x83, 0x02];
    const crc = crc16Modbus(Uint8Array.from(excBody));
    const exc = decodeModbusRtu(Uint8Array.from([...excBody, crc & 0xff, (crc >> 8) & 0xff]));
    expect(exc.ok).toBe(true);
    if (exc.ok) {
      expect(exc.exception).toBe(true);
      expect(modbusExceptionText(exc.exceptionCode)).toContain('非法寄存器地址');
    }
  });
});

describe('NMEA 0183', () => {
  it('校验和正确语句：解析 talker/messageId/fields', () => {
    const sentence = '$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47';
    expect(nmeaChecksum(sentence)).toBe('47');
    const out = decodeNmea(sentence);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.talker).toBe('GP');
      expect(out.messageId).toBe('GGA');
      expect(out.checksumValid).toBe(true);
      expect(out.fields.length).toBeGreaterThan(10);
    }
  });

  it('校验和不匹配：仍返回结构化结果且 checksumValid=false', () => {
    const out = decodeNmea('$GPRMC,081836,A,3751.65,S,14507.36,E,000.0,360.0,130998,011.3,E*00');
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.checksumValid).toBe(false);
  });

  it('经纬度度分制 → 十进制度，南纬西经取负', () => {
    expect(nmeaCoordinateToDegrees('4807.038', 'N')).toBeCloseTo(48.1173, 3);
    expect(nmeaCoordinateToDegrees('3751.65', 'S')).toBeCloseTo(-37.8608, 3);
    expect(nmeaCoordinateToDegrees('', 'N')).toBeNull();
  });
});

describe('协议识别', () => {
  it('Modbus 帧识别为 modbus-rtu；$ 语句识别为 nmea；AA 头识别 generic', () => {
    const body = [0x01, 0x06, 0x00, 0x01, 0x00, 0x03];
    const crc = crc16Modbus(Uint8Array.from(body));
    expect(guessProtocol(Uint8Array.from([...body, crc & 0xff, (crc >> 8) & 0xff]))).toBe('modbus-rtu');
    expect(guessProtocol(new Uint8Array(Array.from('$GPGGA,x*47', (c) => c.charCodeAt(0))))).toBe('nmea');
    expect(guessProtocol(Uint8Array.from([0xaa, 0x03, 0x10, 0x00]))).toBe('generic-aa');
    expect(guessProtocol(Uint8Array.from([0x00, 0x01]))).toBe('unknown');
  });
});

describe('录制 / 回放 / 对比', () => {
  const frames = [
    frame(1, 1000, 'rx', [0xaa, 0x03, 0x10, 0x0d]),
    frame(2, 1200, 'tx', [0xaa, 0x03, 0x20, 0x2a], 'user'),
    frame(3, 1500, 'rx', [0xbb, 0x01]), // 坏帧（无 AA 头）也要保留
  ];

  it('round-trip：导出 JSONL 再解析回同样帧数', () => {
    const text = framesToRecording(frames, { createdAt: 0 });
    const parsed = parseRecording(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.frames.length).toBe(3);
      expect(parsed.frames[1].hex).toBe(formatHex(Uint8Array.from([0xaa, 0x03, 0x20, 0x2a])));
    }
  });

  it('缺 meta 头的文本被拒（坏数据不静默）', () => {
    const out = parseRecording('{"kind":"frame","hex":"AA 03"}\n');
    expect(out.ok).toBe(false);
  });

  it('回放计划只含 rx、按时间轴缩放；坏帧也在', () => {
    const parsed = parseRecording(framesToRecording(frames, { createdAt: 0 }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const plan = buildReplayPlan(parsed.frames, { timeScale: 2 });
    expect(plan.map((e) => e.delayMs)).toEqual([0, 250]);
    expect(plan[1].parsed.ok).toBe(false); // 坏帧保留
  });

  it('对比：一致序列 identical=true；首个分歧帧被定位', () => {
    const a = parseRecording(framesToRecording(frames, { createdAt: 0 }));
    const b = parseRecording(framesToRecording([
      frames[0],
      frames[1],
      frame(3, 1500, 'rx', [0xcc, 0x01]),
    ], { createdAt: 0 }));
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(compareRecordings(a.frames, a.frames).identical).toBe(true);
    const diff = compareRecordings(a.frames, b.frames);
    expect(diff.identical).toBe(false);
    expect(diff.frameDiffs[0].index).toBe(1); // rx[1] 起分歧（0xbb vs 0xcc）
    expect(diff.rxCountA).toBe(2);
  });
});

import { describe, expect, it } from 'vitest';
import {
  validateFrameSpec,
  parseByteInput,
  assembleFrameWithSpec,
  parseGenericFrame,
  buildCurvePoints,
  downsampleCurve,
  curveReadoutAt,
  curvePointsToCsv,
  framesToCsvDelta,
  DEFAULT_GENERIC_FRAME_SPEC,
  formatHex,
  crc16Modbus,
  describeModbusRtu,
  describeNmea,
  describeFrame,
  buildTroubleshootingContext,
  embeddedBoardProfileOf,
  BOARD_KNOWLEDGE,
  boardKnowledgeOf,
  matchFaultCases,
  ADVANCED_MODULE_CONTENT,
  advancedBoardsForModule,
  EMBEDDED_BOARD_PROFILES,
  EMBEDDED_EXPERIMENTS,
  REAL_HARDWARE_EXPERIMENTS,
  realHardwareExperimentsForModule,
  buildLearningReport,
  reportSummary,
  scheduleLab,
  labUtilization,
  isValidLabDevice,
  type SerialFrame,
  type EmbeddedLessonEvidence,
} from './index.js';

const mk = (seq: number, at: number, direction: SerialFrame['direction'], bytes: number[], source: SerialFrame['source'] = 'device'): SerialFrame =>
  ({ seq, at, direction, source, bytes: Uint8Array.from(bytes), parsed: parseGenericFrame(Uint8Array.from(bytes)) });

describe('§3.1 帧规格编辑器', () => {
  it('validateFrameSpec 拒命令≤长度偏移、坏 crc、超范围；放行默认', () => {
    expect(validateFrameSpec(DEFAULT_GENERIC_FRAME_SPEC)).toEqual([]);
    expect(validateFrameSpec({ ...DEFAULT_GENERIC_FRAME_SPEC, commandOffset: 1 }).length).toBeGreaterThan(0);
    expect(validateFrameSpec({ ...DEFAULT_GENERIC_FRAME_SPEC, startByte: 300 }).length).toBeGreaterThan(0);
  });
  it('parseByteInput 支持十进制/0x，非法返回 null', () => {
    expect(parseByteInput('0xAA')).toBe(170);
    expect(parseByteInput('170')).toBe(170);
    expect(parseByteInput('zz')).toBeNull();
    expect(parseByteInput('999')).toBeNull();
  });
  it('assembleFrameWithSpec 与 parseGenericFrame 互逆（非默认偏移 + crc8）', () => {
    const spec = { startByte: 0x55, lengthOffset: 1, commandOffset: 2, crc: 'crc8' as const };
    const hex = assembleFrameWithSpec(0x21, Uint8Array.from([0x10, 0x20]), spec);
    const parsed = parseGenericFrame(Uint8Array.from(hex.split(' ').map((h) => Number.parseInt(h, 16))), spec);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.command).toBe(0x21);
      expect(Array.from(parsed.payload)).toEqual([0x10, 0x20]);
    }
  });
});

describe('§3.3 曲线实时化', () => {
  const specs = [{ name: 'a', offset: 0, width: 1 as const }, { name: 'b', offset: 1, width: 1 as const }];
  const frames = [mk(1, 0, 'rx', [10, 100]), mk(2, 100, 'rx', [12, 102]), mk(3, 200, 'rx', [14, 104])];
  it('增量构建：只追加 since 之后的帧，复用 origin 不跳变', () => {
    const first = buildCurvePoints(frames.slice(0, 2), specs, {});
    expect(first.points.length).toBe(2);
    const second = buildCurvePoints(frames, specs, { sinceSeq: first.lastSeq, points: first.points, origin: first.origin });
    expect(second.points.length).toBe(3);
    expect(second.points[2].t).toBe(200);
  });
  it('游标读数取最近样本；降采样到上限', () => {
    const { points } = buildCurvePoints(frames, specs, {});
    expect(curveReadoutAt(points, 90)?.values).toEqual([12, 102]); // 最近 t=100
    expect(curveReadoutAt(points, 10)?.values).toEqual([10, 100]);
    expect(downsampleCurve(points, 2).length).toBeLessThanOrEqual(2);
  });
  it('曲线 CSV + 帧增量 CSV', () => {
    const { points } = buildCurvePoints(frames, specs, {});
    expect(curvePointsToCsv(points, ['a', 'b'], -1)).toContain('t,a,b');
    expect(curvePointsToCsv(points, ['a', 'b'], 150).trim().split('\n')).toHaveLength(2);
    expect(framesToCsvDelta(frames, 1).trim().split('\n')).toHaveLength(2);
  });
});

describe('§3.2 协议字段级视图', () => {
  it('Modbus 读寄存器展开为字段', () => {
    const body = [0x01, 0x03, 0x04, 0x00, 0x64, 0x00, 0xc8];
    const crc = crc16Modbus(Uint8Array.from(body));
    const view = describeModbusRtu(Uint8Array.from([...body, crc & 0xff, (crc >> 8) & 0xff]));
    expect(view.ok).toBe(true);
    expect(view.fields.some((f) => f.name === '功能码' && f.value === '读保持寄存器')).toBe(true);
    expect(view.fields.some((f) => f.value === '100')).toBe(true);
  });
  it('NMEA GGA 换算经纬度', () => {
    const view = describeNmea('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47');
    expect(view.ok).toBe(true);
    expect(view.fields.some((f) => f.name === '纬度' && f.value.startsWith('48.11'))).toBe(true);
  });
  it('describeFrame 自动选协议', () => {
    const body = [0x01, 0x03, 0x02, 0x00, 0x64];
    const crc = crc16Modbus(Uint8Array.from(body));
    expect(describeFrame(Uint8Array.from([...body, crc & 0xff, (crc >> 8) & 0xff])).protocol).toBe('modbus-rtu');
    expect(describeFrame(Uint8Array.from([0x00, 0x01])).protocol).toBe('unknown');
  });
});

describe('§2.4 排障上下文 + 知识库', () => {
  const board = embeddedBoardProfileOf('stm32f103-c8t6')!;
  it('buildTroubleshootingContext 只送 ≤400 摘要 + 建议', () => {
    const ctx = buildTroubleshootingContext(board, { action: 'flash', ok: false, kind: 'flash-failed', message: 'y'.repeat(600) });
    expect(ctx.digest.length).toBeLessThanOrEqual(400);
    expect(ctx.suggestions.join('')).toContain('BOOT0');
    expect(ctx.boardId).toBe('stm32f103-c8t6');
  });
  it('板卡知识库 + 故障案例匹配（蓝 pill 串口下载）', () => {
    expect(BOARD_KNOWLEDGE.every((k) => embeddedBoardProfileOf(k.boardId))).toBe(true);
    expect(boardKnowledgeOf('stc89c52')?.keySpecs.ADC).toContain('无');
    const hits = matchFaultCases({ kind: 'flash-failed', digest: 'Performing STCFly boot0' });
    expect(hits.map((h) => h.id)).toContain('fc-bluepill');
    expect(advancedBoardsForModule(8, EMBEDDED_BOARD_PROFILES).some((b) => b.id === 'stm32f103-c8t6')).toBe(true);
    expect(ADVANCED_MODULE_CONTENT[6].boards).toContain('esp32-s3');
  });
});

describe('§4.1 第 6-9 真机实验', () => {
  it('九个课程实验不变；真机实验是独立数组、覆盖 6-9', () => {
    expect(EMBEDDED_EXPERIMENTS).toHaveLength(9);
    expect(REAL_HARDWARE_EXPERIMENTS.map((e) => e.module).sort()).toEqual([6, 7, 8, 9]);
    expect(realHardwareExperimentsForModule(9)[0].transport).toBe('real-serial');
    expect(REAL_HARDWARE_EXPERIMENTS.every((e) => e.boards.every((b) => embeddedBoardProfileOf(b)))).toBe(true);
  });
});

describe('§4.3 掌握度报告', () => {
  const ev = (experimentId: string, status: EmbeddedLessonEvidence['status'], recordedAt: number): EmbeddedLessonEvidence => ({
    coursePackageId: '嵌入式开发', lessonId: 'l', experimentId, status, checks: [{ id: 'c', passed: status !== 'failed' }], recordedAt,
  });
  it('按课程九实验聚合，真机通过单独计；待加强列出', () => {
    const report = buildLearningReport('嵌入式开发', [
      ev('embedded-l2-gpio-minimal', 'real-pass', 2),
      ev('embedded-l3-timer-adc', 'simulated-pass', 1),
      ev('embedded-l1-board-toolchain', 'failed', 1),
    ]);
    expect(report.total).toBe(9);
    expect(report.mastered).toBe(2);
    expect(report.realMastered).toBe(1);
    expect(reportSummary(report)).toContain('掌握度 2/9');
    expect(reportSummary(report)).toContain('待加强');
    expect(report.byModule[2].mastered).toBe(1);
  });
});

describe('§5.1 远程实验室调度', () => {
  const now = 1000;
  it('非法端点被拒', () => {
    expect(isValidLabDevice({ host: 'bad host', tcpPort: 70000 })).toBe(false);
  });
  it('选最早可用；全占用则排队等待释放', () => {
    const a = { id: 'd1', label: 'a', boardId: 'esp32-s3', host: 'h', tcpPort: 1, status: 'occupied' as const, hold: { userId: 'u', startedAt: 0, releaseAt: 5000 } };
    const b = { id: 'd2', label: 'b', boardId: 'esp32-s3', host: 'h', tcpPort: 2, status: 'idle' as const };
    const dec = scheduleLab([a, b], { userId: 'me', durationMs: 1000, now });
    expect(dec.ok && dec.deviceId === 'd2' && dec.waitMs === 0).toBe(true);
    const q = scheduleLab([a], { userId: 'me', durationMs: 1000, now });
    expect(q.waitMs).toBe(4000);
  });
  it('利用率快照 + 无台/不匹配返回不可用', () => {
    const util = labUtilization([
      { id: 'd1', label: 'a', boardId: 'esp32-s3', host: 'h', tcpPort: 1, status: 'occupied', hold: { userId: 'u', startedAt: 0, releaseAt: 5000 } },
      { id: 'd2', label: 'b', boardId: 'uno', host: 'h', tcpPort: 2, status: 'idle' },
    ], now);
    expect(util.occupied).toBe(1);
    expect(util.idle).toBe(1);
    expect(util.utilization).toBeCloseTo(0.5, 2);
    expect(scheduleLab([], { userId: 'x', durationMs: 1000, now }).ok).toBe(false);
  });
});

void formatHex;

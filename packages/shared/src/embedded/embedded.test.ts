import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GENERIC_FRAME_SPEC,
  EMBEDDED_BOARD_PROFILES,
  EMBEDDED_EXPERIMENTS,
  SerialSession,
  assembleFrame,
  buildEmbeddedEvidence,
  buildExperimentLaunch,
  containsBytes,
  embeddedBoardProfileOf,
  embeddedExperimentIdForLesson,
  embeddedExperimentOf,
  evalCheck,
  evaluateEmbeddedChecks,
  formatAscii,
  formatHex,
  isEmbeddedEvidencePassing,
  isEmbeddedExperimentId,
  looksLikeHex,
  parseGenericFrame,
  parseHexPayload,
  serialSummaryOf,
  splitFrames,
  sum8,
} from './index.js';

const hex = (text: string): Uint8Array => parseHexPayload(text) ?? new Uint8Array(0);

describe('embedded/serial · 字节与文本', () => {
  it('HEX 解析接受空格/冒号/短横，奇数长度与非法字符返回 null', () => {
    expect(formatHex(hex('AA03-50:07 FF'))).toBe('AA 03 50 07 FF');
    expect(parseHexPayload('AA0')).toBeNull();
    expect(parseHexPayload('ZZ')).toBeNull();
    expect(parseHexPayload('')).toEqual(new Uint8Array(0));
  });

  it('looksLikeHex 只在「全是十六进制字符且长度为偶」时为真，避免把 ABc 当文本', () => {
    expect(looksLikeHex('AA 03')).toBe(true);
    expect(looksLikeHex('HELLO')).toBe(false);
    expect(looksLikeHex('ABG1')).toBe(false);
    expect(looksLikeHex('')).toBe(false);
  });

  it('不可打印字节显示为 ·，可打印区间还原 ASCII', () => {
    expect(formatAscii(hex('42 4F 4F 54 00'))).toBe('BOOT·');
  });

  it('containsBytes 只认连续子序列', () => {
    expect(containsBytes(hex('AA 03 50 07 FF'), hex('03 50'))).toBe(true);
    expect(containsBytes(hex('AA 03 50 07 FF'), hex('AA 50'))).toBe(false);
    expect(containsBytes(hex('AA 03'), hex(''))).toBe(false);
  });
});

describe('embedded/serial · 帧规格与坏帧', () => {
  it('assembleFrame 写出的帧可被 parseGenericFrame 判为通过', () => {
    const frame = assembleFrame(0x50, hex('07'));
    const parsed = parseGenericFrame(hex(frame));
    expect(parsed.ok).toBe(true);
    expect(parsed.command).toBe(0x50);
    expect(formatHex(parsed.payload)).toBe('07');
  });

  it('校验和错误必须产出 ok=false，并给出偏移量、实际长度与期望值', () => {
    const parsed = parseGenericFrame(hex('AA 03 50 07 00'));
    expect(parsed.ok).toBe(false);
    expect(parsed.failureLength).toBe(5);
    expect(parsed.crcExpected).not.toBe(parsed.crcActual);
    expect(parsed.reason).toContain('校验不符');
  });

  it('起始字节错误 / 长度不足 / 空帧都不静默丢弃', () => {
    expect(parseGenericFrame(hex('BB 03 50 07 9C')).ok).toBe(false);
    expect(parseGenericFrame(hex('BB 03 50 07 9C')).reason).toContain('起始字节');
    expect(parseGenericFrame(hex('AA')).reason).toBe('缺少长度字段');
    expect(parseGenericFrame(new Uint8Array(0)).reason).toBe('空帧');
    expect(parseGenericFrame(hex('AA 09 50 07')).reason).toContain('声明长度 9');
  });

  it('sum8 覆盖 crc 之前全部字节；splitFrames 按声明长度切流', () => {
    const bytes = hex('AA 03 50 07');
    expect(sum8(bytes)).toBe(parseGenericFrame(hex(`${formatHex(bytes)} 00`)).crcExpected);
    const stream = new Uint8Array([...hex(assembleFrame(0x10, hex('42'))), ...hex(assembleFrame(0x20))]);
    const frames = splitFrames(stream);
    expect(frames.length).toBe(2);
    expect(frames.every((frame) => parseGenericFrame(frame).ok)).toBe(true);
  });

  it('默认帧规格是 AA 头 + 长度 + 命令 + sum8', () => {
    expect(DEFAULT_GENERIC_FRAME_SPEC.startByte).toBe(0xaa);
    expect(DEFAULT_GENERIC_FRAME_SPEC.crc).toBe('sum8');
  });
});

describe('embedded/serial · 应用内会话', () => {
  it('virtual-loopback 写入后自收同一帧', () => {
    const session = new SerialSession({ transport: 'virtual-loopback', now: () => 1000 });
    session.openSession();
    expect(session.acquireWriter('panel')).toBe(true);
    const result = session.write('panel', assembleFrame(0x50, hex('07')));
    expect(result.ok).toBe(true);
    const directions = session.frames.map((frame) => frame.direction);
    expect(directions).toEqual(['tx', 'rx']);
    expect(session.frames.at(-1)?.source).toBe('loopback');
  });

  it('simulated-device 打开即上报 deviceFrames，命中应答规则后回包', () => {
    const session = new SerialSession({
      transport: 'simulated-device',
      deviceFrames: [assembleFrame(0x10, hex('42 4F 4F 54'))],
      deviceReplies: [{ match: assembleFrame(0x20, hex('01')), reply: assembleFrame(0x21, hex('01')) }],
    });
    session.openSession();
    expect(session.frames.length).toBe(1);
    expect(session.frames[0].direction).toBe('rx');
    session.acquireWriter('panel');
    session.write('panel', assembleFrame(0x20, hex('01')));
    expect(session.frames.map((frame) => frame.direction)).toEqual(['rx', 'tx', 'rx']);
  });

  it('同一时间只允许一个写者；未打开或交还后写入被拒', () => {
    const session = new SerialSession({ transport: 'virtual-loopback' });
    expect(session.acquireWriter('a')).toBe(false);
    session.openSession();
    expect(session.acquireWriter('a')).toBe(true);
    expect(session.acquireWriter('b')).toBe(false);
    expect(session.write('b', 'AA').ok).toBe(false);
    session.releaseWriter('a');
    expect(session.acquireWriter('b')).toBe(true);
    session.closeSession();
    expect(session.write('b', 'AA')).toEqual({ ok: false, reason: 'closed' });
  });

  it('非十六进制文本按 ASCII 字节发出，坏帧被记录并标注原因（不静默丢弃）', () => {
    const session = new SerialSession({ transport: 'virtual-loopback' });
    session.openSession();
    session.acquireWriter('panel');
    expect(session.write('panel', 'ZZ')).toMatchObject({ ok: true });
    const frame = session.frames[0];
    expect(Array.from(frame.bytes)).toEqual([0x5a, 0x5a]);
    expect(frame.parsed?.ok).toBe(false);
    expect(frame.parsed?.reason).toContain('起始字节');
  });

  it('缓冲区超上限丢最旧帧，seq 仍单调递增', () => {
    const session = new SerialSession({ transport: 'virtual-loopback', maxFrames: 3 });
    session.openSession();
    session.acquireWriter('panel');
    for (let i = 0; i < 4; i += 1) session.write('panel', assembleFrame(0x50, Uint8Array.from([i])));
    expect(session.frames.length).toBe(3);
    expect(session.frames.map((frame) => frame.seq)).toEqual([6, 7, 8]);
  });

  it('subscribe 收到每一帧；退订后不再收到', () => {
    const session = new SerialSession({ transport: 'virtual-loopback' });
    const seen: number[] = [];
    const off = session.subscribe((frame) => seen.push(frame.seq));
    session.openSession();
    session.acquireWriter('panel');
    session.write('panel', assembleFrame(0x50));
    off();
    session.write('panel', assembleFrame(0x51));
    expect(seen).toEqual([1, 2]); // 回环一次写入会产出 tx + rx 两帧，都经过监听器
  });

  it('clear 清空缓冲但不关闭会话', () => {
    const session = new SerialSession({ transport: 'virtual-loopback' });
    session.openSession();
    session.acquireWriter('panel');
    session.write('panel', assembleFrame(0x50));
    session.clear();
    expect(session.frames.length).toBe(0);
    expect(session.isOpen).toBe(true);
  });

  it('摘要只带计数与首尾采样，不含完整日志', () => {
    const session = new SerialSession({ transport: 'simulated-device', deviceFrames: [assembleFrame(0x10, hex('42 4F 4F 54'))] });
    session.openSession();
    const summary = serialSummaryOf(session.frames, 1);
    expect(summary).toContain('rx=1 tx=0');
    expect(summary).toContain('坏帧=0');
    expect(summary.split('；').length).toBe(3);
  });
});

describe('embedded/evaluate · 不允许「点击完成」', () => {
  const experiment = EMBEDDED_EXPERIMENTS[1];

  it('frame-sent / frame-received 由帧流判定，manual 必须显式确认', () => {
    const session = new SerialSession({
      transport: experiment.transport,
      deviceReplies: experiment.deviceReplies,
    });
    session.openSession();
    session.acquireWriter('panel');
    session.write('panel', experiment.sendFrames[0].payload);

    expect(evalCheck(experiment.checks[0], session.frames)).toBe(true);
    expect(evaluateEmbeddedChecks(experiment, session.frames).map((c) => c.passed)).toEqual([true, true]);
    const evidence = buildEmbeddedEvidence(experiment, session.frames, {
      coursePackageId: '嵌入式开发',
      lessonId: 'embedded-l2-gpio-minimal',
      now: () => 1234,
    });
    expect(evidence.status).toBe('simulated-pass');
    expect(evidence.flashResult).toBe('skipped');
    expect(evidence.recordedAt).toBe(1234);
    expect(isEmbeddedEvidencePassing(evidence)).toBe(true);
  });

  it('没发过帧就是 failed，manual 项不会被判过', () => {
    const evidence = buildEmbeddedEvidence(experiment, [], {
      coursePackageId: '嵌入式开发',
      lessonId: 'embedded-l2-gpio-minimal',
    });
    expect(evidence.status).toBe('failed');
    expect(evidence.checks.every((check) => !check.passed)).toBe(true);
    expect(isEmbeddedEvidencePassing(evidence)).toBe(false);
    expect(isEmbeddedEvidencePassing(null)).toBe(false);
  });

  it('real-serial 全过才记 real-pass', () => {
    const loop = EMBEDDED_EXPERIMENTS[4];
    const session = new SerialSession({ transport: loop.transport });
    session.openSession();
    session.acquireWriter('panel');
    for (const frame of loop.sendFrames) session.write('panel', frame.payload);
    const evidence = buildEmbeddedEvidence(
      { ...loop, transport: 'real-serial' },
      session.frames,
      {
        coursePackageId: '嵌入式开发',
        lessonId: loop.experimentId,
        manualChecks: Object.fromEntries(loop.checks.map((check) => [check.id, true])),
      },
    );
    expect(evidence.status).toBe('real-pass');
  });

  it('跳转参数只带标识，不带设备数据', () => {
    const launch = buildExperimentLaunch(EMBEDDED_EXPERIMENTS[0], {
      coursePackageId: '嵌入式开发',
      lessonId: EMBEDDED_EXPERIMENTS[0].experimentId,
      returnRoute: '/learning-v2',
    });
    expect(launch.transport).toBe('simulated-device');
    expect(launch.boardProfileId).toBe('esp32-s3');
    expect(Object.keys(launch).sort()).toEqual(['boardProfileId', 'coursePackageId', 'experimentId', 'lessonId', 'returnRoute', 'transport']);
  });
});

describe('embedded/experiments · 课程实验目录', () => {
  it('九个实验按课程模块顺序排列，id 唯一且合法', () => {
    expect(EMBEDDED_EXPERIMENTS).toHaveLength(9);
    expect(new Set(EMBEDDED_EXPERIMENTS.map((e) => e.experimentId)).size).toBe(9);
    expect(EMBEDDED_EXPERIMENTS.every((e) => isEmbeddedExperimentId(e.experimentId))).toBe(true);
    expect(embeddedExperimentIdForLesson(1)).toBe(EMBEDDED_EXPERIMENTS[0].experimentId);
    expect(embeddedExperimentIdForLesson(10)).toBeUndefined();
    expect(embeddedExperimentOf('不存在')).toBeUndefined();
  });

  it('P0 全部是应用内传输，且每条检查都能在帧流上自证', () => {
    for (const experiment of EMBEDDED_EXPERIMENTS) {
      expect(['simulated-device', 'virtual-loopback']).toContain(experiment.transport);
      expect(experiment.checks.length).toBeGreaterThan(0);
      for (const check of experiment.checks) {
        if (check.kind === 'frame-received' || check.kind === 'frame-sent') {
          expect(check.expect && check.expect.length > 0).toBe(true);
          expect(parseHexPayload(check.expect ?? '')).not.toBeNull();
        }
        if (check.kind === 'manual') expect(check.note).toBeTruthy();
      }
    }
  });

  it('每个实验都能跑通：按声明发完 sendFrames 后自动检查全部通过', () => {
    for (const experiment of EMBEDDED_EXPERIMENTS) {
      const session = new SerialSession({
        transport: experiment.transport,
        deviceFrames: experiment.deviceFrames,
        deviceReplies: experiment.deviceReplies,
      });
      session.openSession();
      expect(session.acquireWriter('panel')).toBe(true);
      for (const frame of experiment.sendFrames) {
        const result = session.write('panel', frame.payload);
        expect(result.ok).toBe(true);
      }
      const auto = experiment.checks.filter((check) => check.kind !== 'manual');
      expect(auto.length).toBeGreaterThan(0);
      for (const check of auto) {
        expect(evalCheck(check, session.frames), `${experiment.experimentId} / ${check.id}`).toBe(true);
      }
    }
  });

  it('设备上报与应答帧本身是合法帧；唯一故意坏帧只在协议课里作为教学样本', () => {
    const intentionalBad = ['embedded-l5-protocol-crc'];
    for (const experiment of EMBEDDED_EXPERIMENTS) {
      for (const payload of experiment.deviceFrames ?? []) {
        expect(parseGenericFrame(hex(payload)).ok, payload).toBe(true);
      }
      for (const rule of experiment.deviceReplies ?? []) {
        expect(parseGenericFrame(hex(rule.reply)).ok, rule.reply).toBe(true);
      }
      for (const frame of experiment.sendFrames) {
        const valid = parseGenericFrame(hex(frame.payload)).ok;
        // 除协议课故意发出的坏帧外，所有待发送帧都必须是合法帧。
        if (!intentionalBad.includes(experiment.experimentId)) {
          expect(valid, `${experiment.experimentId}/${frame.payload}`).toBe(true);
        }
      }
    }
  });
});

describe('embedded/boards · 板卡 profile', () => {
  it('ESP32-S3 是首块参考板，命令只以模板形态存在', () => {
    const esp = embeddedBoardProfileOf('esp32-s3');
    expect(esp?.chip).toBe('ESP32-S3');
    expect(esp?.defaultBaud).toBe(115200);
    expect(esp?.frameworks).toContain('arduino');
    expect(esp?.uploadCommandTemplate).toContain('{port}');
    expect(embeddedBoardProfileOf('nope')).toBeUndefined();
    expect(EMBEDDED_BOARD_PROFILES.every((board) => board.docsUrl.startsWith('https://'))).toBe(true);
  });
});

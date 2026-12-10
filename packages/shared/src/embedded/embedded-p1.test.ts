import { describe, expect, it } from 'vitest';
import {
  ESP32_S3_PROFILE,
  STC89C52_PROFILE,
  UNO_PROFILE,
  embeddedBoardsForModule,
  embeddedBoardSupportsModule,
  tokenizeCommand,
  isSafeSerialPort,
  planToolchainCommand,
  needsManualFlash,
  runToolchain,
  classifyToolchainFailure,
  parseChannels,
  buildCurveSeries,
  framesToCsv,
  formatHex,
  type EmbeddedBoardProfile,
  type ProcessRunner,
  type SerialFrame,
} from './index.js';

const okRunner = (out = ''): ProcessRunner => async () => ({ code: 0, stdout: out, stderr: '' });
const failRunner = (stderr: string, code = 1): ProcessRunner => async () => ({ code, stdout: '', stderr });

describe('embedded toolchain 命令白名单与规划', () => {
  it('tokenizeCommand 尊重引号、不交给 shell', () => {
    expect(tokenizeCommand('arduino-cli compile --fqbn "esp32:esp32:esp32s3" /tmp/p')).toEqual([
      'arduino-cli', 'compile', '--fqbn', 'esp32:esp32:esp32s3', '/tmp/p',
    ]);
  });

  it('白名单内可执行文件放行（esp32 build/detect/monitor）', () => {
    const vars = { port: 'COM5', baud: 115200, buildDir: '/tmp/b', project: '/tmp/p', buildLog: '/tmp/b.log' };
    expect(planToolchainCommand(ESP32_S3_PROFILE, 'build', vars).error).toBeUndefined();
    expect(planToolchainCommand(ESP32_S3_PROFILE, 'detect', vars).error).toBeUndefined();
    expect(planToolchainCommand(ESP32_S3_PROFILE, 'monitor', vars).error).toBeUndefined();
  });

  it('白名单外的可执行文件被拒绝', () => {
    const evil: EmbeddedBoardProfile = {
      ...ESP32_S3_PROFILE, toolchain: 'arduino-cli', buildCommandTemplate: 'rm -rf {project}',
    };
    const plan = planToolchainCommand(evil, 'build', { project: '/tmp/p' });
    expect(plan.error).toContain('命令被白名单拒绝');
  });

  it('端口注入被挡；未满足的占位符被挡', () => {
    expect(isSafeSerialPort('COM1; rm -rf /')).toBe(false);
    expect(isSafeSerialPort('/dev/ttyUSB0')).toBe(true);
    expect(planToolchainCommand(ESP32_S3_PROFILE, 'flash', { port: 'COM5; x' }).error).toContain('非法串口名');
    expect(planToolchainCommand(ESP32_S3_PROFILE, 'flash', {}).error).toContain('未满足');
  });

  it('runToolchain 成功 / 缺工具链 / 编译错误 / 端口占用', async () => {
    const vars = { port: 'COM5', baud: 115200, buildDir: '/tmp/b', project: '/tmp/p' };
    const det = await runToolchain(ESP32_S3_PROFILE, 'detect', vars, okRunner('arduino-cli 1.2.3'));
    expect(det.ok).toBe(true);
    expect(det.detail).toContain('1.2.3');

    const miss = await runToolchain(ESP32_S3_PROFILE, 'detect', vars, failRunner('arduino-cli: command not found'));
    expect(miss.kind).toBe('toolchain-missing');
    expect(miss.hint).toContain('PATH');

    const build = await runToolchain(ESP32_S3_PROFILE, 'build', vars, failRunner('error: undefined reference to `setup`'));
    expect(build.kind).toBe('build-error');

    const busy = await runToolchain(ESP32_S3_PROFILE, 'flash', vars, failRunner('access is denied, port busy'));
    expect(busy.kind).toBe('port-occupied');
  });

  it('classifyToolchainFailure 能识别缺驱动', () => {
    const c = classifyToolchainFailure('monitor', { code: 1, stdout: '', stderr: 'could not open COM7, check CP210x driver' });
    expect(c.kind).toBe('driver-missing');
  });

  it('STC89C52 烧录需人工确认（无 CLI）', async () => {
    expect(needsManualFlash(STC89C52_PROFILE)).toBe(true);
    const out = await runToolchain(STC89C52_PROFILE, 'flash', { port: 'COM3', baud: 9600 }, okRunner());
    expect(out.kind).toBe('manual-required');
    expect(out.ok).toBe(false);
  });
});

describe('embedded boards 能力矩阵', () => {
  it('联网模块(7)只有 ESP32-S3 原生，51/Uno 不可', () => {
    const native7 = embeddedBoardsForModule(7).map((b) => b.id);
    expect(native7).toContain('esp32-s3');
    expect(native7).not.toContain('stc89c52');
    expect(native7).not.toContain('arduino-uno');
    expect(embeddedBoardSupportsModule(UNO_PROFILE, 7)).toBe(false);
  });

  it('地基模块(1/2/5)三块板都能做；51 的 I2C/SPI 是位操作', () => {
    for (const b of [ESP32_S3_PROFILE, UNO_PROFILE, STC89C52_PROFILE]) {
      expect(embeddedBoardSupportsModule(b, 1)).toBe(true);
      expect(embeddedBoardSupportsModule(b, 5)).toBe(true);
    }
    expect(STC89C52_PROFILE.moduleSupport?.[4]).toBe('bit-bang');
  });
});

describe('embedded 曲线与 CSV', () => {
  it('parseChannels 大端 / 有符号 / 缩放', () => {
    const bytes = Uint8Array.from([0x01, 0x90, 0x2C]);
    expect(parseChannels(bytes, [{ name: 'a', offset: 0, width: 2 }])).toEqual([400]);
    expect(parseChannels(bytes, [{ name: 'b', offset: 2, width: 1 }])).toEqual([44]);
    // 0xFF = -1 (signed byte)
    expect(parseChannels(Uint8Array.from([0xff]), [{ name: 's', offset: 0, width: 1, signed: true }])).toEqual([-1]);
    expect(parseChannels(bytes, [{ name: 'c', offset: 0, width: 2, scale: 0.5 }])).toEqual([200]);
  });

  it('buildCurveSeries 由接收帧构建时间轴与通道', () => {
    const f = (at: number, bytes: number[]): SerialFrame => ({
      seq: at, at, direction: 'rx', source: 'device', bytes: Uint8Array.from(bytes),
    });
    const series = buildCurveSeries([f(1000, [0x00, 0x64]), f(1100, [0x00, 0xC8])], [{ name: 'v', offset: 0, width: 2 }]);
    expect(series.t).toEqual([0, 100]);
    expect(series.channels.v).toEqual([100, 200]);
  });

  it('framesToCsv 输出表头与转义行', () => {
    const frame: SerialFrame = {
      seq: 1, at: 5, direction: 'tx', source: 'user', bytes: Uint8Array.from([0xaa, 0x03]),
    };
    const csv = framesToCsv([frame]);
    expect(csv.split('\n')[0]).toBe('seq,direction,source,ts,hex,ascii');
    expect(csv).toContain(`1,tx,user,5,${formatHex(Uint8Array.from([0xaa, 0x03]))}`);
    expect(csv.endsWith('\n')).toBe(true);
  });
});

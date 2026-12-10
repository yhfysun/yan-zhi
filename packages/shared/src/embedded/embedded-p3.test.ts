import { describe, expect, it } from 'vitest';
import {
  EMBEDDED_BOARD_PROFILES,
  embeddedBoardProfileOf,
  planCoreInstall,
  espIdfSetTargetPlan,
  espIdfEnvProbe,
  planErase,
  planToolchainCommand,
  arduinoFqbnPrefix,
} from './index.js';

// 本轮范围：P0（§6.2 后端审计 / §6.3 回归）+ P1（§1.1 serialport 随包 / §1.3 TCP 鉴权重连 /
// §2.1 ESP-IDF）+ §2.2/§2.3 第二块板（STM32F103C8T6 蓝 pill 一块到完整）。
// 共享层用例覆盖：新板卡 profile、ESP-IDF 命令、core 安装引导、擦除白名单。

describe('板卡扩展（§2.1 / §2.2）', () => {
  it('新增 STM32F103(蓝pill) / ESP-IDF profile，均在总表且带模块矩阵', () => {
    for (const id of ['stm32f103-c8t6', 'esp32-s3-idf']) {
      const b = embeddedBoardProfileOf(id);
      expect(b, id).toBeTruthy();
      expect(b!.moduleSupport?.[1]).toBeTruthy();
      expect(EMBEDDED_BOARD_PROFILES.some((x) => x.id === id)).toBe(true);
    }
  });

  it('STM32F103 蓝 pill：FQBN 为 Generic_F103C8，编译/烧录/监视/探测模板齐全', () => {
    const b = embeddedBoardProfileOf('stm32f103-c8t6')!;
    expect(b.buildCommandTemplate).toContain('--fqbn STM32:stm32:Generic_F103C8');
    expect(b.uploadCommandTemplate).toContain('arduino-cli upload');
    expect(b.monitorCommandTemplate).toContain('arduino-cli monitor');
    expect(b.detectCommandTemplate).toBe('arduino-cli version');
  });

  it('STM32 四个验证点命令都走 arduino-cli 白名单（无越权可执行）', () => {
    const b = embeddedBoardProfileOf('stm32f103-c8t6')!;
    for (const [action, vars] of [
      ['detect', {}],
      ['build', { buildDir: 'out', project: 'blink' }],
      ['flash', { port: 'COM7', buildDir: 'out', baud: 115200 }],
      ['monitor', { port: 'COM7', baud: 115200 }],
    ] as const) {
      const plan = planToolchainCommand(b, action, vars as Record<string, string | number>);
      expect(plan.error, action).toBeUndefined();
      expect(plan.argv[0]).toBe('arduino-cli');
    }
  });

  it('ESP-IDF：build/flash/detect 模板走 idf.py 白名单，set-target 非法值被拒', () => {
    const b = embeddedBoardProfileOf('esp32-s3-idf')!;
    expect(planToolchainCommand(b, 'build').argv[0]).toBe('idf.py');
    expect(planToolchainCommand(b, 'flash', { port: 'COM5' }).argv).toEqual(['idf.py', '-p', 'COM5', 'flash']);
    expect(planToolchainCommand(b, 'detect').argv).toEqual(['idf.py', '--version']);
    expect(espIdfSetTargetPlan('esp32s3').argv).toEqual(['idf.py', 'set-target', 'esp32s3']);
    expect(espIdfSetTargetPlan('esp;rm -rf').error).toBeTruthy();
    expect(espIdfEnvProbe({}).missingHint).toContain('IDF_PATH');
    expect(espIdfEnvProbe({ IDF_PATH: '/x', IDF_TOOLS_PATH: '/y' }).missingHint).toBeUndefined();
  });
});

describe('arduino-cli core 安装引导（§2.3）', () => {
  it('生成 update-index → core install 两步白名单命令', () => {
    const out = planCoreInstall('STM32:stm32');
    expect(out.error).toBeUndefined();
    expect(out.steps[0].argv.slice(0, 3)).toEqual(['arduino-cli', 'core', 'update-index']);
    expect(out.steps[1].argv).toEqual(['arduino-cli', 'core', 'install', 'STM32:stm32']);
  });
  it('非法 core / 非法离线 URL 被拒；合法 URL 进 --additional-urls', () => {
    expect(planCoreInstall('bad core;rm').error).toBeTruthy();
    expect(planCoreInstall('STM32:stm32', { additionalUrls: ['ftp://x'] }).error).toBeTruthy();
    const off = planCoreInstall('STM32:stm32', { additionalUrls: ['https://example.com/package_index.json'] });
    expect(off.steps[1].argv).toContain('--additional-urls');
    expect(arduinoFqbnPrefix(embeddedBoardProfileOf('stm32f103-c8t6')!)).toBe('STM32:stm32');
  });
});

describe('全片擦除白名单（§6.2 / §2.2）', () => {
  it('esp-idf 走 idf.py erase；arduino-cli 板引导专用工具、keil 人工', () => {
    expect(planErase(embeddedBoardProfileOf('esp32-s3-idf')!, { port: 'COM5' }).argv).toEqual(['idf.py', '-p', 'COM5', 'erase']);
    expect(planErase(embeddedBoardProfileOf('stm32f103-c8t6')!).error).toBeTruthy();
    expect(planErase(embeddedBoardProfileOf('stc89c52')!).error).toContain('STC-ISP');
  });
});

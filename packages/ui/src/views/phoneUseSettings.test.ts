import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = readFileSync(resolve(__dirname, 'PhoneUseSettings.vue'), 'utf8');
const SETTINGS = readFileSync(resolve(__dirname, 'Settings.vue'), 'utf8');
const ROUTER = readFileSync(resolve(__dirname, '../router/index.ts'), 'utf8');

describe('手机操作设置页', () => {
  it('设置首层有手机操作入口并直达独立页面', () => {
    expect(SETTINGS).toContain("label: '手机操作'");
    expect(SETTINGS).toContain("path: '/phone-use'");
    expect(SETTINGS).toContain('!!g.path');
    expect(ROUTER).toContain("path: '/phone-use'");
    expect(ROUTER).toContain('PhoneUseSettings.vue');
  });

  it('连接、急停和恢复都有明确状态', () => {
    expect(SRC).toContain('无障碍服务未连接');
    expect(SRC).toContain('手机操作已急停');
    expect(SRC).toContain('由我恢复');
    expect(SRC).toContain('driver.resume()');
  });

  it('关键按钮满足移动端 48px 触控高度并覆盖底部安全区', () => {
    expect(SRC).toMatch(/\.phone-use-btn\s*\{[\s\S]{0,100}min-height:\s*48px/);
    expect(SRC).toMatch(/env\(safe-area-inset-bottom(?:\s*,\s*0px)?\)/);
  });

  it('无线调试页提供配对、发现和 shell 验证入口，并明确后台屏边界', () => {
    expect(SRC).toContain('无线调试与后台屏');
    expect(SRC).toContain('wirelessDebuggingEnabled');
    expect(SRC).toContain('pairWirelessDebug');
    expect(SRC).toContain('connectWirelessDebug');
    expect(SRC).toContain('startWirelessDebugDiscovery');
    expect(SRC).toContain('autocomplete="one-time-code"');
    expect(SRC).toContain('配对码只留在本次内存中');
    expect(SRC).toContain('startBackgroundDisplay');
    expect(SRC).toContain('openBackgroundApp');
    expect(SRC).toContain('后台虚拟屏');
    expect(SRC).toContain('后台屏 Helper');
    expect(SRC).not.toContain('后台屏已连接');
  });
});

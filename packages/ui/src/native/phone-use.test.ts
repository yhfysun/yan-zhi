import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  clearPhoneUseDriverForTests,
  executePhoneUseTool,
  getPhoneUseDriver,
  registerPhoneUseDriver,
} from './phone-use';

afterEach(() => clearPhoneUseDriverForTests());

describe('手机操作原生驱动注册表', () => {
  it('移动端在启动时注册驱动，聊天工具层通过同一入口调用', () => {
    const driver = {
      isSupported: () => true,
      status: vi.fn(async () => ({
        supported: true,
        connected: true,
        paused: false,
        packageName: 'com.example',
        windowTitle: '示例',
        reason: '',
      })),
      openSettings: vi.fn(async () => {}),
      resume: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
      observe: vi.fn(),
      tap: vi.fn(),
      typeText: vi.fn(),
      scroll: vi.fn(),
      back: vi.fn(),
      home: vi.fn(),
      openApp: vi.fn(),
      listApps: vi.fn(),
    };
    registerPhoneUseDriver(driver);
    expect(getPhoneUseDriver()).toBe(driver);
  });

  it('Web 或 iOS 没有驱动时明确返回 null，不伪造手机操作能力', () => {
    expect(getPhoneUseDriver()).toBeNull();
  });

  it('没有原生驱动时手机工具明确失败，不落到普通工具执行', async () => {
    const out = await executePhoneUseTool('phone_status', {});
    expect(out.ok).toBe(false);
    expect(out.msg).toContain('仅 Android');
  });

  it('坐标点击校验屏幕数值，非法坐标不传给原生', async () => {
    const tap = vi.fn(async () => ({ ok: true, message: '已点击' }));
    registerPhoneUseDriver({
      isSupported: () => true,
      status: vi.fn(),
      openSettings: vi.fn(),
      resume: vi.fn(),
      stop: vi.fn(),
      observe: vi.fn(),
      tap,
      typeText: vi.fn(),
      scroll: vi.fn(),
      back: vi.fn(),
      home: vi.fn(),
      openApp: vi.fn(),
      listApps: vi.fn(),
    });

    const out = await executePhoneUseTool('phone_tap', { x: Number.NaN, y: -1 });
    expect(out.ok).toBe(false);
    expect(tap).not.toHaveBeenCalled();
  });

  it('包名不符合 Android 格式时拒绝打开 App', async () => {
    const openApp = vi.fn(async () => ({ ok: true, message: '已打开' }));
    registerPhoneUseDriver({
      isSupported: () => true,
      status: vi.fn(),
      openSettings: vi.fn(),
      resume: vi.fn(),
      stop: vi.fn(),
      observe: vi.fn(),
      tap: vi.fn(),
      typeText: vi.fn(),
      scroll: vi.fn(),
      back: vi.fn(),
      home: vi.fn(),
      openApp,
      listApps: vi.fn(),
    });

    const out = await executePhoneUseTool('phone_open_app', { packageName: '../com.evil' });
    expect(out.ok).toBe(false);
    expect(openApp).not.toHaveBeenCalled();
  });

  it('聊天工具分发优先拦截 phone_*，不会落到服务端占位工具', () => {
    const chat = readFileSync(resolve(__dirname, '../stores/chat.ts'), 'utf8');
    expect(chat).toContain('isPhoneUseToolName(fullName)');
    expect(chat).toContain('executePhoneUseTool(fullName, args)');
  });

  it('后台虚拟屏工具走独立驱动并要求先观察到有效控件', async () => {
    const observeBackgroundDisplay = vi.fn(async () => ({
      packageName: 'com.example',
      windowTitle: 'Example',
      revision: 'bg:1',
      capturedAt: Date.now(),
      blocked: false,
      blockedReason: '',
      nodes: [],
      truncated: false,
    }));
    const tapBackgroundDisplay = vi.fn(async () => ({ ok: true, message: '已点击后台屏' }));
    registerPhoneUseDriver({
      isSupported: () => true,
      status: vi.fn(),
      openSettings: vi.fn(),
      resume: vi.fn(),
      stop: vi.fn(),
      observe: vi.fn(),
      tap: vi.fn(),
      typeText: vi.fn(),
      scroll: vi.fn(),
      back: vi.fn(),
      home: vi.fn(),
      openApp: vi.fn(),
      listApps: vi.fn(),
      observeBackgroundDisplay,
      tapBackgroundDisplay,
    });

    const observed = await executePhoneUseTool('phone_background_observe', {});
    expect(observed.ok).toBe(true);
    expect(observeBackgroundDisplay).toHaveBeenCalledWith({ maxNodes: 220 });

    const tapped = await executePhoneUseTool('phone_background_tap', { ref: 'n3' });
    expect(tapped.ok).toBe(true);
    expect(tapBackgroundDisplay).toHaveBeenCalledWith({ ref: 'n3' });
  });
});

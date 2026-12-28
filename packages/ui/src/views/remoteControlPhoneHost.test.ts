import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mobileMaxWidthFor } from '../native/rc-host';

const ROOT = resolve(__dirname, '../../../..');
const CLIENT = readFileSync(resolve(ROOT, 'packages/ui/src/views/RemoteControl.vue'), 'utf8');
const HOST = readFileSync(resolve(ROOT, 'packages/ui/src/components/RcMobileHost.vue'), 'utf8');
const SIGNALING = readFileSync(resolve(ROOT, 'packages/ui/src/composables/useRcHostSignaling.ts'), 'utf8');

describe('手机控手机 2026-12-28 收口守门', () => {
  it('入口按移动端重做：同账号控制设备 / 连接码 / 本机被控，并明确无需 SIM 卡', () => {
    expect(CLIENT).toContain('rc-tabs rc-tabs-mobile');
    expect(CLIENT).toContain('控制设备');
    expect(CLIENT).toContain('本机被控');
    expect(CLIENT).toContain('无需 SIM 卡');
    expect(CLIENT).toContain('一键开启被控');
    expect(CLIENT).toContain('一键连接');
    expect(CLIENT).toContain('openAccessibilityForHost');
    expect(CLIENT).toContain('enableHostOneClick');
  });

  it('手机被控会话不再默认显示桌面仿真鼠标，改用手机底栏', () => {
    expect(CLIENT).toContain("mouseVisible.value = isTouch && hostKind.value !== 'android'");
    expect(CLIENT).toContain('class="rc-phone-dock"');
    expect(CLIENT).toContain("hostKind !== 'android' && mouseVisible");
    expect(CLIENT).toContain('.rc-page.is-phone-host .rc-stage');
    expect(CLIENT).toContain('.platform-mobile .rc-sidebar.is-phone-host');
  });

  it('文件下载先按 content-type 判错，再读二进制 blob；手机端可保存到用户可见目录', () => {
    const idx = CLIENT.indexOf('async function downloadFile');
    expect(idx).toBeGreaterThan(0);
    const block = CLIENT.slice(idx, idx + 900);
    expect(block).toContain("res.headers.get('content-type')");
    expect(block.indexOf('await res.blob()')).toBeGreaterThan(block.indexOf("contentType.includes('application/json')"));
    expect(CLIENT).toContain('saveBytesToDevice');
    expect(CLIENT).toContain('fileMaxLabel');
  });

  it('采集中断/投屏等待会回传控制端，输入动作串行执行', () => {
    expect(SIGNALING).toContain("type: 'stream.stopped'");
    expect(SIGNALING).toContain("type: 'stream.consent-pending'");
    expect(SIGNALING).toContain('mobileInputQueue = mobileInputQueue.then');
    expect(SIGNALING).toContain("case 'clipboard.set.req'");
  });

  it('被控确认弹窗说明真实权限语义，信任只沿用本次观看/操控档位', () => {
    expect(HOST).toContain('允许操作后');
    expect(HOST).toContain('沿用本次观看/操控权限');
    expect(HOST).not.toContain('密码、验证码等敏感页面会被拒绝操作');
  });

  it('手机画面三档画质真正拉开最长边像素，不再全部钳成 1280', () => {
    const smooth = mobileMaxWidthFor(1080, 2400, 0.6);
    const balance = mobileMaxWidthFor(1080, 2400, 0.8);
    const sharp = mobileMaxWidthFor(1080, 2400, 1);
    expect(smooth).toBe(768);
    expect(balance).toBe(1024);
    expect(sharp).toBe(1280);
    expect(smooth).toBeLessThan(balance);
    expect(balance).toBeLessThan(sharp);
  });
});

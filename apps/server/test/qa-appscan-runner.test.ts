import { describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { detectAppScanStatus, runAppScan } from '../src/qa/appscan-runner.js';

describe('qa AppScan adapter', () => {
  it('状态探测返回明确平台、模板和不可用原因', () => {
    const status = detectAppScanStatus();
    expect(status.platform).toBe(process.platform);
    expect(status.message.length).toBeGreaterThan(0);
    if (!status.available) expect(status.templates).toEqual({});
  });

  it('没有书面授权确认时绝不启动 AppScanCMD', async () => {
    const result = await runAppScan({
      targetUrl: 'not-a-url',
      template: 'quick',
      confirmed: false,
    }, path.join(os.tmpdir(), 'yanzhi-qa-appscan-test'));
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBeNull();
    expect(result.message).toMatch(/授权|未检测到|未启用/);
  });
});

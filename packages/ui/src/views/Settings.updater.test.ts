import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SETTINGS = readFileSync(resolve(__dirname, 'Settings.vue'), 'utf8');
const PRELOAD = readFileSync(resolve(__dirname, '../../../../apps/desktop/preload.cjs'), 'utf8');
const MAIN = readFileSync(resolve(__dirname, '../../../../apps/desktop/main.cjs'), 'utf8');

describe('设置 · 桌面在线更新', () => {
  it('关于页可配置升级地址、恢复默认并检查/下载/安装', () => {
    expect(SETTINGS).toContain('软件更新');
    expect(SETTINGS).toContain('https://vigorduovex.xyz 或 http://192.168.1.10:8080/update');
    expect(SETTINGS).toContain('保存并检查');
    expect(SETTINGS).toContain('恢复默认');
    expect(SETTINGS).toContain('检查更新');
    expect(SETTINGS).toContain('下载更新');
    expect(SETTINGS).toContain('立即重启安装');
  });

  it('preload 与主进程使用同一组 updater IPC', () => {
    for (const action of ['get-state', 'check', 'download', 'install', 'set-server-url', 'reset-server-url']) {
      expect(PRELOAD).toContain(`desktop-updater:${action}`);
      expect(MAIN).toContain(`desktop-updater:${action}`);
    }
  });
});

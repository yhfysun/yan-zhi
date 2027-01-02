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
    // 升级地址改为失焦/回车自动保存，不再保留「保存并检查」按钮
    expect(SETTINGS).toContain('@change="saveUpdaterServer"');
    expect(SETTINGS).toContain('恢复默认');
    expect(SETTINGS).toContain('检查更新');
    expect(SETTINGS).toContain('下载更新');
    expect(SETTINGS).toContain('立即重启安装');
  });

  it('★ 更新失败给人话不甩原始 HttpError（2026-12-31 用户实报 404 大红横幅）', () => {
    expect(SETTINGS).toContain('friendlyUpdaterError');
    expect(SETTINGS).toContain('当前渠道暂无更新元数据');
    // 原始报错只进折叠详情区，不再作为 toast 全文弹出
    expect(SETTINGS).toContain('错误详情（排障用）');
    expect(SETTINGS).not.toMatch(/ElMessage\.error\(result\?\.(error|errorRaw)/);
  });

  it('preload 与主进程使用同一组 updater IPC', () => {
    for (const action of ['get-state', 'check', 'download', 'install', 'set-server-url', 'reset-server-url']) {
      expect(PRELOAD).toContain(`desktop-updater:${action}`);
      expect(MAIN).toContain(`desktop-updater:${action}`);
    }
  });
});

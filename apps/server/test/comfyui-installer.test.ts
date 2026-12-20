/**
 * ComfyUI 安装器测试（2026-12-20）：复用 local-model-panel 双通道断言 + 硬件门禁。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../..');
const regSrc = readFileSync(path.join(ROOT, 'apps/server/src/services/installer-registry.ts'), 'utf-8');
const installSrc = readFileSync(path.join(ROOT, 'apps/server/src/services/comfyui-install.ts'), 'utf-8');

describe('comfyui 安装器注册', () => {
  it('INSTALLERS 注册了 comfyui', () => {
    expect(regSrc).toContain('comfyui: comfyuiInstaller');
  });
  it('契约字段齐全', () => {
    const idx = regSrc.indexOf('const comfyuiInstaller: Installer');
    const seg = regSrc.slice(idx, idx + 1200);
    for (const field of ['id:', 'title:', 'purpose:', 'bytes:', 'sources:', 'targetDir:', 'eta:', 'isInstalled', 'install(', 'manualHint:']) {
      expect(seg, `缺字段 ${field}`).toContain(field);
    }
  });
  it('双通道共用同一 install()：注册表不自己写下载', () => {
    expect(regSrc).toContain('installComfyuiPortable(');
    expect(regSrc.slice(regSrc.indexOf('const comfyuiInstaller'), regSrc.indexOf('export const INSTALLERS'))).not.toContain('createWriteStream');
  });
});

describe('安装边界（用户强调）', () => {
  it('目标目录是用户目录（LOCALAPPDATA），不是发布包', () => {
    expect(installSrc).toContain("process.env.LOCALAPPDATA");
    expect(installSrc).toContain("'yan-zhi', 'comfyui'");
  });
  it('装前硬件体检，不达标拒绝安装', () => {
    const idx = installSrc.indexOf('export async function installComfyuiPortable');
    const seg = installSrc.slice(idx, idx + 1400);
    expect(seg).toContain('inspectMachine()');
    expect(seg).toContain('recommendTier(');
    expect(seg).toContain('if (!gate.meets)');
    expect(seg).toContain('已取消安装');
  });
  it('不重复下载视频模型（只装便携包 + 引导）', () => {
    expect(installSrc).toContain('不重复下载视频模型');
    expect(installSrc).toContain('comfyuiModelGuidance');
  });
  it('写启动脚本 start-comfyui.bat', () => {
    expect(installSrc).toContain('start-comfyui.bat');
  });
  it('下载源国内优先', () => {
    expect(installSrc).toContain('cnFirst(GITHUB_RELEASE_SOURCES)');
  });
});

// 独立包导出测试（plan.md Task 8.1/8.2 验收）
// 验证：质量门槛（校验不过拒绝导出并带诊断）、素材许可审计、包内容（无 evidence/versions、
//       有 CREDITS/RELEASE/清单哈希）、解压即运行（含入口与资产）、构建与发布记录落库。
import { describe, expect, it } from 'vitest';
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';
import { exportGamePackage } from '../src/services/game-export-service.js';
import { createGameProject, deleteGameProject, getGameBuild, listGamePublications } from '../src/services/game-project-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';

const HEALTHY_FILES = [
  { path: 'game.json', content: JSON.stringify({ schemaVersion: 1, id: 'x', title: '导出测试', runtime: 'canvas2d', orientation: 'landscape', entry: 'index.html', status: 'draft', currentRevision: 1 }) },
  { path: 'index.html', content: '<!DOCTYPE html><html><head><link rel="stylesheet" href="./style.css"></head><body><canvas id="game"></canvas><script src="./main.js"></script></body></html>' },
  { path: 'style.css', content: 'body { margin: 0; }' },
  { path: 'main.js', content: 'console.log("exported game");' },
  { path: 'assets/bg.png', content: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
];

function seedProject(title: string, files: Array<{ path: string; content: string | Buffer }>): string {
  const project = createGameProject({ title, runtime: 'canvas2d', userId: 'guest' });
  writeProjectRevision({ projectId: project.id, expectedRevision: 0, summary: 'seed', files });
  return project.id;
}

describe('exportGamePackage（Task 8.1）', () => {
  it('健康工程：导出 ZIP，内容完整且排除内部目录，构建+发布记录落库', async () => {
    const projectId = seedProject('导出测试', HEALTHY_FILES);
    const result = exportGamePackage(projectId);
    expect(fs.existsSync(result.zipPath)).toBe(true);
    expect(result.files).toBe(7); // 5 个工程文件 + CREDITS + RELEASE
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);

    const zip = new AdmZip(result.zipPath);
    const names = zip.getEntries().map((e) => e.entryName);
    expect(names).toContain('index.html');
    expect(names).toContain('assets/bg.png');
    expect(names).toContain('CREDITS.md');
    expect(names).toContain('RELEASE.md');
    expect(names.every((n) => !n.startsWith('evidence/'))).toBe(true);
    expect(names.every((n) => !n.startsWith('versions/'))).toBe(true);

    // 解压即运行：入口与资产解压后可直接打开（无需言智）
    const extracted = path.join(path.dirname(result.zipPath), 'extract-test');
    zip.extractAllTo(extracted, true);
    expect(fs.readFileSync(path.join(extracted, 'main.js'), 'utf8')).toContain('exported game');
    fs.rmSync(extracted, { recursive: true, force: true });

    // RELEASE.md 有内容哈希与清单
    const release = zip.readAsText('RELEASE.md');
    expect(release).toContain(result.sha256);

    // 构建 + 发布记录
    const build = getGameBuild(result.buildId);
    expect(build?.status).toBe('passed');
    expect(build?.manifestHash).toBe(result.sha256);
    const pubs = listGamePublications(projectId).filter((p) => p.target === 'local-zip');
    expect(pubs.some((p) => p.buildId === result.buildId)).toBe(true);

    deleteGameProject(projectId);
  });

  it('质量门槛：外链工程拒绝导出并返回诊断', () => {
    const projectId = seedProject('有外链', [
      { path: 'game.json', content: JSON.stringify({ schemaVersion: 1, id: 'x', title: 't', runtime: 'canvas2d', orientation: 'landscape', entry: 'index.html', status: 'draft', currentRevision: 1 }) },
      { path: 'index.html', content: '<html><body><img src="https://evil.example/a.png"></body></html>' },
    ]);
    try {
      exportGamePackage(projectId);
      expect.unreachable('应该被质量门槛拦下');
    } catch (e) {
      const err = e as { code?: string; details?: { diagnostics?: Array<{ code: string }> } };
      expect(err.code).toBe('INVALID_INPUT');
      expect(err.details?.diagnostics?.some((d) => d.code === 'EXTERNAL_LINK')).toBe(true);
    }
    deleteGameProject(projectId);
  });

  it('素材许可审计：未登记许可的资产拦截导出', async () => {
    const projectId = seedProject('素材缺许可', [...HEALTHY_FILES]);
    // 直接登记一个无 provenance 的资产（模拟用户拖入未标注素材）
    const { registerGameAsset } = await import('../src/services/game-project-store.js');
    registerGameAsset({ projectId, path: 'assets/bg.png', kind: 'image' }); // 无 provenance
    try {
      exportGamePackage(projectId);
      expect.unreachable('应该被许可审计拦下');
    } catch (e) {
      const err = e as { code?: string; details?: { assets?: string[] } };
      expect(err.code).toBe('INVALID_INPUT');
      expect(err.details?.assets).toContain('assets/bg.png');
    }
    deleteGameProject(projectId);
  });
});

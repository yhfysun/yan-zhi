// 分享端到端测试（plan.md Task 8.3 验收）：导出 → 令牌门禁分享 → 内容可访问 →
// 错误令牌 404 → 停止后失效。分享只服务导出包（不含证据/版本快照工作区）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { createGameStudioRouter } from '../src/plugins/game-studio/routes.js';
import { exportGamePackage } from '../src/services/game-export-service.js';
import { createGameProject, deleteGameProject, getGameBuild } from '../src/services/game-project-store.js';

let lastBuildId = '';
import { writeProjectRevision } from '../src/services/game-revision-service.js';
import { gamePreviewServer } from '../src/plugins/game-studio/preview.js';

let server: Server;
let baseUrl = '';
let projectId = '';

beforeAll(async () => {
  const manifest = createGameProject({ title: '分享测试游戏', runtime: 'canvas2d', userId: 'guest' });
  projectId = manifest.id;
  writeProjectRevision({
    projectId,
    expectedRevision: 0,
    summary: 'seed',
    files: [
      { path: 'game.json', content: JSON.stringify({ schemaVersion: 1, id: 'x', title: '分享测试游戏', runtime: 'canvas2d', orientation: 'landscape', entry: 'index.html', status: 'draft', currentRevision: 1 }) },
      { path: 'index.html', content: '<!DOCTYPE html><html><body><h1>share me</h1></body></html>' },
    ],
  });

  const app = express();
  app.use(express.json());
  app.use('/api/plugin/game-studio', createGameStudioRouter());
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  await gamePreviewServer.stop();
});

async function api(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

describe('game share（Task 8.3）', () => {
  it('导出 → 开启分享 → 分享 URL 可访问构建内容', async () => {
    const exported = exportGamePackage(projectId);
    lastBuildId = exported.buildId;
    expect(exported.sha256).toMatch(/^[0-9a-f]{64}$/);

    const share = await api('POST', `/api/plugin/game-studio/projects/${projectId}/share`, {});
    expect(share.status).toBe(200);
    expect(share.json.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/share\/[0-9a-f]{32}\//);

    const page = await fetch(share.json.url);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('share me');
  });

  it('错误令牌 404；ZIP 内不存在路径 404', async () => {
    const share = await api('POST', `/api/plugin/game-studio/projects/${projectId}/share`, {});
    const origin = new URL(share.json.url).origin;

    const badToken = await fetch(`${origin}/share/${'0'.repeat(32)}/`);
    expect(badToken.status).toBe(404);

    const good = new URL(share.json.url).pathname.replace(/\/$/, '');
    const missing = await fetch(`${origin}${good}/missing.js`);
    expect(missing.status).toBe(404);
  });

  it('停止分享后令牌立即失效', async () => {
    const share = await api('POST', `/api/plugin/game-studio/projects/${projectId}/share`, {});
    const url = new URL(share.json.url);

    const stop = await api('POST', `/api/plugin/game-studio/projects/${projectId}/share/stop`, {});
    expect(stop.json.stopped).toBeGreaterThanOrEqual(1);

    const after = await fetch(share.json.url);
    expect(after.status).toBe(404);

    // 导出包本体不受影响
    const build = getGameBuild(lastBuildId);
    expect(build?.status).toBe('passed');
  });

  it('未导出过的工程开启分享被拒（没有可分享的构建）', async () => {
    const fresh = createGameProject({ title: '未导出', runtime: 'canvas2d', userId: 'guest' });
    try {
      const res = await api('POST', `/api/plugin/game-studio/projects/${fresh.id}/share`, {});
      expect(res.status).toBe(400);
      expect(res.json.error.message).toContain('导出');
    } finally {
      deleteGameProject(fresh.id);
    }
  });
});


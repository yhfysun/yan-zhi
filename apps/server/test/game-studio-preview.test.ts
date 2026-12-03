// 游戏预览运行器测试（plan.md Task 2.2 验收）
// 覆盖：独立端口监听、入口/静态资源 MIME、CSP 与控制台桥注入、路径穿越 404、停止后端口释放。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { createGameStudioRouter, gamePreviewServer } from '../src/plugins/game-studio/routes.js';
import { createGameProject, getGameProject } from '../src/services/game-project-store.js';
import { installGameTemplate } from '../src/services/game-template-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';
import { createBlankCanvas2DScaffold } from '../src/plugins/game-studio/scaffold.js';

let server: Server;
let baseUrl = '';
let projectId = '';
let templateId = '';

beforeAll(async () => {
  // 用真实创建链路造一个工程（脚手架 revision 1）
  const manifest = createGameProject({ title: '预览测试游戏', runtime: 'canvas2d', orientation: 'landscape', userId: 'guest' });
  projectId = manifest.id;
  writeProjectRevision({
    projectId,
    expectedRevision: 0,
    summary: '脚手架',
    files: [
      ...createBlankCanvas2DScaffold({ manifest }),
      { path: 'assets/dot.png', content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
    ],
  });
  templateId = installGameTemplate({
    title: '模板预览测试',
    description: '只读模板预览',
    runtime: 'canvas2d',
    orientation: 'portrait',
    entry: 'index.html',
    provenance: { source: 'test@preview', license: 'UNLICENSED', author: '测试' },
    files: [
      {
        path: 'index.html',
        content: '<!doctype html><html><head><title>只读模板</title></head><body><script src="./src/main.js"></script></body></html>',
      },
      {
        path: 'src/main.js',
        content: 'requestAnimationFrame(function tick(){ requestAnimationFrame(tick); });',
      },
    ],
  }).id;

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

async function previewApi(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

describe('game-studio 预览运行器', () => {
  it('启动返回独立 loopback origin；status 反映运行中', async () => {
    const start = await previewApi('POST', '/api/plugin/game-studio/preview/start', { projectId });
    expect(start.status).toBe(200);
    expect(start.json.running).toBe(true);
    expect(start.json.url).toContain(`127.0.0.1:${start.json.port}/p/${projectId}/?rev=1`);

    const status = await previewApi('GET', '/api/plugin/game-studio/preview/status');
    expect(status.json.running).toBe(true);
    expect(status.json.port).toBe(start.json.port);

    // 幂等：再次 start 复用同一端口
    const again = await previewApi('POST', '/api/plugin/game-studio/preview/start', { projectId });
    expect(again.json.port).toBe(start.json.port);
  });

  it('入口 HTML：200 + CSP + 控制台桥注入 + 脚手架内容', async () => {
    const status = await previewApi('POST', '/api/plugin/game-studio/preview/start', { projectId });
    const res = await fetch(status.json.url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self' 'unsafe-inline'");
    // 回归：Game-as-Code 单文件模板的内联 <script> 必须能执行（否则预览黑屏）
    const html = await res.text();
    expect(html).toContain('<canvas id="game"');
    expect(html).toContain('/_yz/console-bridge.js');
    expect(html).toContain('<title>预览测试游戏</title>');
  });

  it('静态资源按 MIME 返回；控制台桥脚本可取', async () => {
    const status = await previewApi('POST', '/api/plugin/game-studio/preview/start', { projectId });
    const origin = status.json.origin;

    const mainJs = await fetch(`${origin}/p/${projectId}/src/main.js`);
    expect(mainJs.status).toBe(200);
    expect(mainJs.headers.get('content-type')).toContain('text/javascript');
    expect(await mainJs.text()).toContain('requestAnimationFrame');

    const png = await fetch(`${origin}/p/${projectId}/assets/dot.png`);
    expect(png.status).toBe(200);
    expect(png.headers.get('content-type')).toBe('image/png');

    const bridge = await fetch(`${origin}/_yz/console-bridge.js`);
    expect(bridge.status).toBe(200);
    expect(await bridge.text()).toContain('yz-game-console');
  });

  it('弹幕桥：HTML 注入 + 脚本可取 + 契约完整', async () => {
    const status = await previewApi('POST', '/api/plugin/game-studio/preview/start', { projectId });
    const origin = status.json.origin;

    const html = await (await fetch(status.json.url)).text();
    expect(html).toContain('/_yz/danmaku-bridge.js');
    // 两个桥互不排斥：控制台桥仍在
    expect(html).toContain('/_yz/console-bridge.js');

    const bridge = await fetch(`${origin}/_yz/danmaku-bridge.js`);
    expect(bridge.status).toBe(200);
    expect(bridge.headers.get('content-type')).toContain('text/javascript');
    const js = await bridge.text();
    // 游戏侧契约：handler 钩子、on 注册、source 白名单、暂停开关
    expect(js).toContain('__yzDanmakuHandler');
    expect(js).toContain('__yzDanmaku');
    expect(js).toContain("data.source !== 'yz-danmaku'");
    expect(js).toContain('paused');
    // 昵称/文本截断，防超长弹幕拖垮渲染
    expect(js).toContain('clip(raw.user, 24)');
    expect(js).toContain('clip(raw.text, 120)');
  });

  it('只读模板可直接预览：不创建工程也能运行并注入弹幕桥', async () => {
    const start = await previewApi('POST', '/api/plugin/game-studio/preview/start', { templateId });
    expect(start.status).toBe(200);
    expect(start.json.url).toContain(`/t/${templateId}/`);

    const htmlRes = await fetch(start.json.url);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('content-security-policy')).toContain("default-src 'self'");
    const html = await htmlRes.text();
    expect(html).toContain('<title>只读模板</title>');
    expect(html).toContain('/_yz/console-bridge.js');
    expect(html).toContain('/_yz/danmaku-bridge.js');

    const jsRes = await fetch(`${start.json.origin}/t/${templateId}/src/main.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('text/javascript');
    expect(await jsRes.text()).toContain('requestAnimationFrame');
  });

  it('隔离与安全：穿越路径 404、不存在工程 404、未知路径 404', async () => {
    const status = await previewApi('POST', '/api/plugin/game-studio/preview/start', { projectId });
    const origin = status.json.origin;

    expect((await fetch(`${origin}/p/${projectId}/../secret.txt`)).status).toBe(404);
    expect((await fetch(`${origin}/p/gp_00000000000000000000000000000000/`)).status).toBe(404);
    expect((await fetch(`${origin}/whatever`)).status).toBe(404);
    // 目录穿越绕不过 workspace 层校验（normalizeWorkspaceRelPath 抛 400 → 500 兜底也拒绝返回内容）
    const escaped = await fetch(`${origin}/p/${projectId}/%2e%2e%2f%2e%2e%2fescape.txt`);
    expect([400, 404, 500]).toContain(escaped.status);
    expect(await escaped.text()).not.toContain('escape');
  });

  it('不存在工程的 preview/start 返回 404', async () => {
    const res = await previewApi('POST', '/api/plugin/game-studio/preview/start', { projectId: 'gp_00000000000000000000000000000000' });
    expect(res.status).toBe(404);
    expect(res.json.error.code).toBe('NOT_FOUND');
  });

  it('不存在模板的 preview/start 返回 404', async () => {
    const res = await previewApi('POST', '/api/plugin/game-studio/preview/start', {
      templateId: 'gt_00000000000000000000000000000000',
    });
    expect(res.status).toBe(404);
    expect(res.json.error.code).toBe('NOT_FOUND');
  });

  it('stop 后端口释放、status 回到未运行', async () => {
    const stop = await previewApi('POST', '/api/plugin/game-studio/preview/stop');
    expect(stop.json.running).toBe(false);

    const status = await previewApi('GET', '/api/plugin/game-studio/preview/status');
    expect(status.json.running).toBe(false);

    expect(getGameProject(projectId)).not.toBeNull(); // 预览停止不影响工程
  });
});

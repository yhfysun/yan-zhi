// 游戏工作室路由测试（plan.md Task 2.1 验收）：真实 HTTP 链路覆盖
// 创建（脚手架 revision 1）→ 列表 → 读取 → 版本写入 → 409 冲突 → 恢复 → 删除（文件+行）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { createGameStudioRouter } from '../src/plugins/game-studio/routes.js';
import { gameProjectDir } from '../src/services/game-workspace-store.js';
import { getGameProject } from '../src/services/game-project-store.js';

let server: Server;
let baseUrl = '';

const JSON_HEADERS = { 'content-type': 'application/json' };

async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { ...JSON_HEADERS, ...headers } : headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

async function createCocosProject(title: string): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-cocos-route-'));
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ name: title }));
  const imported = await api('POST', '/api/plugin/game-studio/projects/import', {
    sourcePath: dir,
    title,
    orientation: 'landscape',
    engine: 'cocos',
  });
  fs.rmSync(dir, { recursive: true, force: true });
  expect(imported.status).toBe(201);
  return imported.json.project.id as string;
}

beforeAll(async () => {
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
});

describe('game-studio 路由：工程闭环', () => {
  let projectId = '';

  it('status 显示工程与预览能力已开放，证据与发布仍建设中', async () => {
    const { status, json } = await api('GET', '/api/plugin/game-studio/status');
    expect(status).toBe(200);
    expect(json.features.projects).toBe(true);
    expect(json.features.preview).toBe(true);
    expect(json.features.evidence).toBe(false);
  });

  it('POST /projects 创建空白 Canvas 2D 工程，脚手架作为 revision 1 落盘', async () => {
    const { status, json } = await api('POST', '/api/plugin/game-studio/projects', {
      title: '路由测试小游戏',
      orientation: 'portrait',
    });
    expect(status).toBe(201);
    projectId = json.project.id;
    expect(json.project.runtime).toBe('canvas2d');
    expect(json.project.orientation).toBe('portrait');
    expect(json.project.status).toBe('draft');
    expect(json.project.currentRevision).toBe(1);

    // 真实工作区：入口 + 脚本 + 设计文档都在
    const files = (await api('GET', `/api/plugin/game-studio/projects/${projectId}`)).json;
    const paths = files.files.map((f: { path: string }) => f.path);
    expect(paths).toContain('game.json');
    expect(paths).toContain('index.html');
    expect(paths).toContain('src/main.js');
    expect(paths).toContain('design/brief.md');
    expect(paths).toContain('design/assets.csv');
    expect(paths).toContain('design/knowledge.md');

    // 脚手架可运行的最小内容
    const html = (await api('GET', `/api/plugin/game-studio/projects/${projectId}/files/index.html`)).json;
    expect(html.content).toContain('<canvas id="game"');
    const main = (await api('GET', `/api/plugin/game-studio/projects/${projectId}/files/src/main.js`)).json;
    expect(main.content).toContain('requestAnimationFrame');

    const audit = await api('GET', `/api/plugin/game-studio/projects/${projectId}/asset-audit`);
    expect(audit.status).toBe(200);
    expect(audit.json.ok).toBe(true);
    expect(audit.json.blocking).toEqual([]);
  });

  it('POST /projects engine=godot 创建可导出的 Godot 2D 工程并保存真实 runtime', async () => {
    const created = await api('POST', '/api/plugin/game-studio/projects', {
      title: '路由 Godot 工程',
      orientation: 'landscape',
      engine: 'godot',
    });
    expect(created.status).toBe(201);
    const godotId = created.json.project.id;
    expect(created.json.project.runtime).toBe('external-godot');
    expect(created.json.project.engine).toBe('godot');
    const detail = await api('GET', `/api/plugin/game-studio/projects/${godotId}`);
    const paths = detail.json.files.map((item: { path: string }) => item.path);
    expect(paths).toEqual(expect.arrayContaining(['project.godot', 'main.tscn', 'scripts/main.gd', 'export_presets.cfg']));
    const removed = await api('DELETE', `/api/plugin/game-studio/projects/${godotId}`);
    expect(removed.status).toBe(200);
  });

  it('GET/PATCH targets 返回引擎支持矩阵并持久化目标配置；工具链检测真实返回', async () => {
    const initial = await api('GET', `/api/plugin/game-studio/projects/${projectId}/targets`);
    expect(initial.status).toBe(200);
    expect(initial.json.engine).toBe('canvas');
    expect(initial.json.targets.find((t: any) => t.id === 'web').support).toBe('supported');
    expect(initial.json.targets.find((t: any) => t.id === 'wechat-minigame').support).toBe('unsupported');
    expect(initial.json.targets.find((t: any) => t.id === 'steam-windows').support).toBe('unsupported');

    // Canvas 工程不允许挂小游戏目标，避免伪造构建能力
    const canvasBlocked = await api('PATCH', `/api/plugin/game-studio/projects/${projectId}/targets/wechat-minigame`, {
      status: 'configured',
      profile: { appId: 'wx-not-supported' },
    });
    expect(canvasBlocked.status).toBe(400);
    expect(canvasBlocked.json.error.code).toBe('INVALID_INPUT');

    const cocosId = await createCocosProject('路由 Cocos 小游戏');

    const patch = await api('PATCH', `/api/plugin/game-studio/projects/${cocosId}/targets/wechat-minigame`, {
      status: 'configured',
      profile: { appId: 'wx-route-id', appIdRef: 'vault:wx:route', subpackages: true },
    });
    expect(patch.status).toBe(200);
    expect(patch.json.targets.find((t: any) => t.id === 'wechat-minigame').profile.appId).toBe('wx-route-id');

    const blockedLinux = await api('PATCH', `/api/plugin/game-studio/projects/${cocosId}/targets/steam-linux`, {
      status: 'configured',
      profile: { steamAppId: '1000' },
    });
    expect(blockedLinux.status).toBe(400);
    expect(blockedLinux.json.error.code).toBe('INVALID_INPUT');

    const tools = await api('GET', '/api/plugin/game-studio/toolchains');
    expect(tools.status).toBe(200);
    expect(tools.json.engines).toBeTruthy();
    expect(Array.isArray(tools.json.platformTools)).toBe(true);
    expect(tools.json.platformTools.some((tool: any) => tool.id === 'steamcmd')).toBe(true);

    await api('DELETE', `/api/plugin/game-studio/projects/${cocosId}`);
  });

  it('平台连接只返回 hasSecret，同步资源后可自动填充当前工程目标', async () => {
    const created = await api('POST', '/api/plugin/game-studio/platform/connections', {
      platform: 'wechat',
      accountLabel: '路由测试微信',
      authMode: 'api-token',
      secret: { privateKey: 'route-never-echo' },
    });
    expect(created.status).toBe(201);
    expect(created.json.connection.hasSecret).toBe(true);
    expect(JSON.stringify(created.json)).not.toContain('route-never-echo');
    const connectionId = created.json.connection.id;

    const synced = await api(
      'PUT',
      `/api/plugin/game-studio/platform/connections/${connectionId}/resources`,
      {
        resources: [
          { type: 'minigame', externalId: 'wx-route-minigame', name: '路由小游戏' },
          { type: 'ad-unit', externalId: 'wx-route-ad', name: '激励视频', metadata: { kind: 'rewarded' } },
        ],
      },
    );
    expect(synced.status).toBe(200);
    expect(synced.json.connection.resources).toHaveLength(2);

    const cocosId = await createCocosProject('路由平台连接 Cocos');

    const matched = await api(
      'POST',
      `/api/plugin/game-studio/projects/${cocosId}/targets/wechat-minigame/auto-configure`,
      {},
    );
    expect(matched.status).toBe(200);
    const target = matched.json.targets.targets.find((item: any) => item.id === 'wechat-minigame');
    expect(target.profile.appId).toBe('wx-route-minigame');
    expect(target.profile.adPlacements[0]).toMatchObject({ kind: 'rewarded', adUnitId: 'wx-route-ad' });

    const removed = await api('DELETE', `/api/plugin/game-studio/platform/connections/${connectionId}`);
    expect(removed.status).toBe(200);
    expect(removed.json.removed).toBe(true);
    await api('DELETE', `/api/plugin/game-studio/projects/${cocosId}`);
  });

  it('POST /ground-truth 对未声明知识表的工程返回可审计失败证据', async () => {
    const { status, json } = await api(
      'POST',
      `/api/plugin/game-studio/projects/${projectId}/ground-truth`,
      {},
    );
    expect(status).toBe(200);
    expect(json.kind).toBe('groundTruth');
    expect(json.status).toBe('failed');
    expect(json.diagnostics[0].code).toBe('GROUND_TRUTH_KNOWLEDGE_MISSING');
  });

  it('GET /projects 列出真实工程（含刚创建的）', async () => {
    const { status, json } = await api('GET', '/api/plugin/game-studio/projects');
    expect(status).toBe(200);
    expect(json.projects.some((p: { id: string }) => p.id === projectId)).toBe(true);
  });

  it('PUT /files 写入新版本；过期 expectedRevision 返回 409 VERSION_CONFLICT', async () => {
    const write = await api('PUT', `/api/plugin/game-studio/projects/${projectId}/files`, {
      expectedRevision: 1,
      summary: '改玩法',
      files: [{ path: 'src/main.js', content: 'console.log("v2");' }],
      requestId: 'route-req-1',
    });
    expect(write.status).toBe(200);
    expect(write.json.created).toBe(true);
    expect(write.json.revision.revision).toBe(2);

    // request_id 幂等重试：返回首次创建的 revision 2，不产生 revision 3，也不改文件
    const retry = await api('PUT', `/api/plugin/game-studio/projects/${projectId}/files`, {
      expectedRevision: 2,
      summary: '网络重试',
      files: [{ path: 'src/main.js', content: 'console.log("retry");' }],
      requestId: 'route-req-1',
    });
    expect(retry.json.created).toBe(false);
    expect(retry.json.revision.revision).toBe(2);
    const afterRetry = (await api('GET', `/api/plugin/game-studio/projects/${projectId}/files/src/main.js`)).json;
    expect(afterRetry.content).toContain('v2');

    const conflict = await api('PUT', `/api/plugin/game-studio/projects/${projectId}/files`, {
      expectedRevision: 1,
      summary: '过期写入',
      files: [{ path: 'src/main.js', content: 'console.log("stale");' }],
    });
    expect(conflict.status).toBe(409);
    expect(conflict.json.error.code).toBe('VERSION_CONFLICT');
    expect(conflict.json.error.details).toMatchObject({ expected: 1, actual: 2 });
  });

  it('restore 恢复 revision 1 产生新版本；revisions 列表完整', async () => {
    const restore = await api('POST', `/api/plugin/game-studio/projects/${projectId}/revisions/restore`, {
      expectedRevision: 2,
      revision: 1,
    });
    expect(restore.status).toBe(200);
    expect(restore.json.revision.revision).toBe(3);

    const main = (await api('GET', `/api/plugin/game-studio/projects/${projectId}/files/src/main.js`)).json;
    expect(main.content).toContain('requestAnimationFrame'); // 回到脚手架初版内容

    const revs = (await api('GET', `/api/plugin/game-studio/projects/${projectId}/revisions`)).json;
    expect(revs.revisions.map((r: { revision: number }) => r.revision)).toEqual([3, 2, 1]);
  });

  it('穿越式文件读取返回 400；不存在的工程返回 404', async () => {
    const traversal = await api('GET', `/api/plugin/game-studio/projects/${projectId}/files/..%2F..%2Fpackage.json`);
    expect(traversal.status).toBe(400);

    const missing = await api('GET', '/api/plugin/game-studio/projects/gp_00000000000000000000000000000000');
    expect(missing.status).toBe(404);
    expect(missing.json.error.code).toBe('NOT_FOUND');
  });

  it('DELETE 删除工程：工作区目录与 DB 行都消失', async () => {
    const dirBefore = gameProjectDir(projectId);
    expect(fs.existsSync(dirBefore)).toBe(true);

    const del = await api('DELETE', `/api/plugin/game-studio/projects/${projectId}`);
    expect(del.status).toBe(200);
    expect(del.json.removed).toBe(true);

    expect(fs.existsSync(dirBefore)).toBe(false);
    expect(getGameProject(projectId)).toBeNull();
  });
});

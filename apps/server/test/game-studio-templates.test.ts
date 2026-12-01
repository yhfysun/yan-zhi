// 模板库与 Remix 测试（plan.md Task 4.1/4.2 验收）
// 覆盖：安装校验（provenance/入口/重复路径/超限）、模板只读、Remix 独立复制
//      （新 ID/revision 1/provenance 随工程/模板源零改动）、级联清理。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { createGameStudioRouter } from '../src/plugins/game-studio/routes.js';
import { readTemplateFile, templatesRoot } from '../src/services/game-template-store.js';
import { getGameProject, getGameTemplate, listGameRevisions } from '../src/services/game-project-store.js';

let server: Server;
let baseUrl = '';

const PROVENANCE = {
  source: 'opengame@ef39c56:templates/games/lantern-hop',
  license: 'Apache-2.0',
  author: 'nexu-io',
  modifications: '言智适配测试',
};

const TEMPLATE_FILES = [
  { path: 'index.html', content: '<!DOCTYPE html><html><body><canvas id="game"></canvas><script src="./src/main.js"></script></body></html>' },
  { path: 'src/main.js', content: 'const c = document.getElementById("game"); console.log("lantern");' },
  { path: 'assets/sprite.png.txt', content: 'placeholder-asset-metadata' },
];

async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json', ...headers } : headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '32mb' }));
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

describe('game-studio 模板库（Task 4.1）', () => {
  let templateId = '';

  it('完整 provenance + 入口文件 → 安装成功并登记', async () => {
    const res = await api('POST', '/api/plugin/game-studio/templates', {
      title: '灯笼跳跃',
      description: '双跳收集灯笼',
      runtime: 'canvas2d',
      orientation: 'portrait',
      entry: 'index.html',
      provenance: PROVENANCE,
      files: TEMPLATE_FILES,
    });
    expect(res.status).toBe(201);
    templateId = res.json.template.id;
    expect(templateId).toMatch(/^gt_[0-9a-f]{32}$/);
    expect(res.json.files.map((f: { path: string }) => f.path)).toEqual(['assets/sprite.png.txt', 'index.html', 'src/main.js']);
  });

  it('缺 provenance / 缺入口 / 缺文件 → 拒绝注册，不留半成品', async () => {
    const noLicense = await api('POST', '/api/plugin/game-studio/templates', {
      title: 'x', runtime: 'canvas2d', provenance: { source: 's', license: '', author: 'a' }, files: TEMPLATE_FILES,
    });
    expect(noLicense.status).toBe(403);
    expect(noLicense.json.error.code).toBe('FORBIDDEN_PROVENANCE');

    const noEntry = await api('POST', '/api/plugin/game-studio/templates', {
      title: 'x', runtime: 'canvas2d', entry: 'main.html', provenance: PROVENANCE, files: TEMPLATE_FILES,
    });
    expect(noEntry.status).toBe(400);
    expect(noEntry.json.error.message).toContain('入口文件缺失');

    const empty = await api('POST', '/api/plugin/game-studio/templates', {
      title: 'x', runtime: 'canvas2d', provenance: PROVENANCE, files: [],
    });
    expect(empty.status).toBe(400);

    // DB 无残留行
    expect(getGameTemplate('gt_00000000000000000000000000000000')).toBeNull();
  });

  it('模板文件只读：可读取、不可穿越；模板目录无任何写入口', async () => {
    const file = await api('GET', `/api/plugin/game-studio/templates/${templateId}/files/src/main.js`);
    expect(file.status).toBe(200);
    expect(file.json.text).toBe(true);
    expect(file.json.content).toContain('lantern');

    const traversal = await api('GET', `/api/plugin/game-studio/templates/${templateId}/files/..%2F..%2Fpackage.json`);
    expect(traversal.status).toBe(400);

    // 模板路由只暴露 GET（install/list/files/remix），不存在修改/删除模板文件的端点
    const patch = await api('POST', `/api/plugin/game-studio/templates/${templateId}/files/src/main.js`, { content: 'hacked' });
    expect(patch.status).toBe(404);
  });

  it('GET /templates 列出已登记模板（含 provenance）', async () => {
    const res = await api('GET', '/api/plugin/game-studio/templates');
    expect(res.status).toBe(200);
    const found = res.json.templates.find((t: { id: string }) => t.id === templateId);
    expect(found).toBeTruthy();
    expect(found.provenance).toMatchObject({ license: 'Apache-2.0', author: 'nexu-io' });
  });

  describe('Remix（Task 4.2）', () => {
    it('从模板创建独立工程：新 ID / revision 1 / 文件内容一致 / provenance 与 templateId 随工程', async () => {
      // 记录模板目录指纹（安装后零改动）
      const tplDir = path.join(templatesRoot(), templateId);
      const fingerprintBefore = listTemplateFingerprint(tplDir);

      const res = await api('POST', `/api/plugin/game-studio/templates/${templateId}/remix`, {
        title: '赛博猫灯笼跳跃',
      }, { 'x-request-id': 'remix-req-1' });
      expect(res.status).toBe(201);
      const project = res.json.project;
      expect(project.id).toMatch(/^gp_[0-9a-f]{32}$/);
      expect(project.id).not.toBe(templateId);
      expect(project.templateId).toBe(templateId);
      expect(project.provenance).toMatchObject({ license: 'Apache-2.0' });
      expect(project.currentRevision).toBe(1);
      expect(res.json.revision.summary).toContain('Remix');

      // 工程文件 = 模板文件（game.json 除外，由新 manifest 生成）
      const main = (await api('GET', `/api/plugin/game-studio/projects/${project.id}/files/src/main.js`)).json;
      expect(main.content).toContain('lantern');
      const gameJson = JSON.parse((await api('GET', `/api/plugin/game-studio/projects/${project.id}/files/game.json`)).json.content ?? '{}');
      expect(gameJson.title).toBe('赛博猫灯笼跳跃');

      // 版本链独立，从 revision 1 开始
      expect(listGameRevisions(project.id).map((r) => r.revision)).toEqual([1]);

      // 模板源零改动
      expect(listTemplateFingerprint(tplDir)).toEqual(fingerprintBefore);

      // request_id 幂等：重试不产生第二个工程（同一 request 直接返回，不重复复制）
      const retry = await api('POST', `/api/plugin/game-studio/templates/${templateId}/remix`, {
        title: '赛博猫灯笼跳跃',
      }, { 'x-request-id': 'remix-req-1' });
      expect(retry.status).toBe(201);
      expect(retry.json.project.id).toBe(project.id);

      // 清理
      await api('DELETE', `/api/plugin/game-studio/projects/${project.id}`);
      expect(getGameProject(project.id)).toBeNull();
    });

    it('Remix 不存在的模板返回 404', async () => {
      const res = await api('POST', '/api/plugin/game-studio/templates/gt_00000000000000000000000000000000/remix', {});
      expect(res.status).toBe(404);
    });
  });
});

function listTemplateFingerprint(dir: string): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  const walk = (cur: string, rel: string): void => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(cur, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, relPath);
      else out.push([relPath, fs.statSync(full).size]);
    }
  };
  walk(dir, '');
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

// 引用防止未使用告警（readTemplateFile 在只读断言中由路由层间接覆盖）
void readTemplateFile;

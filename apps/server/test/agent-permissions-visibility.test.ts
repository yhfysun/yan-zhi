import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let db: typeof import('../src/db.js').db;
let server: Server;
let baseUrl = '';
let meToken = '';
let otherToken = '';
let meId = '';
let otherId = '';

const PREFIX = 'apv_test_';
const OWN_AGENT = `${PREFIX}own`;
const BUILTIN_AGENT = `${PREFIX}builtin`;
const DEFAULT_AGENT = `${PREFIX}default`;
const PUBLIC_AGENT = `${PREFIX}public`;
const ACL_AGENT = `${PREFIX}acl`;
const NOW = Date.now();

function insertUser(id: string, username: string) {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, display_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, username, username, '!test', NOW, NOW);
}

function insertAgent(id: string, owner: string, flags: { builtin?: number; isDefault?: number; isPublic?: number } = {}) {
  db.prepare(
    `INSERT OR REPLACE INTO agent
      (id, user_id, name, description, system_prompt, type, builtin_tool_ids, custom_tool_ids,
       mcp_tool_mounts, skill_ids, sub_agent_ids, category, is_public, is_builtin, is_default,
       agent_kind, version, created_at, updated_at)
     VALUES (?, ?, ?, '', '测试提示词', 'harness', '[]', '[]', '[]', '[]', '[]', '', ?, ?, ?, 'main', 1, ?, ?)`,
  ).run(
    id, owner, `测试-${id}`, flags.isPublic ?? 0, flags.builtin ?? 0, flags.isDefault ?? 0, NOW, NOW,
  );
}

function clean() {
  db.prepare('DELETE FROM resource_acl WHERE resource_type = ? AND resource_id LIKE ?').run('agent', `${PREFIX}%`);
  db.prepare('DELETE FROM agent WHERE id LIKE ?').run(`${PREFIX}%`);
  db.prepare('DELETE FROM app_config WHERE key LIKE ?').run(`agent_visibility:${PREFIX}%`);
  db.prepare('DELETE FROM app_config WHERE key IN (?, ?)').run(
    `agent_visibility:${meId}`, `agent_visibility:${otherId}`,
  );
}

async function request(path: string, token: string, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
}

beforeAll(async () => {
  process.env.YZ_TEST_FORCE_SQLJS = '1';
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'yz-agent-permissions-'));
  process.env.YZ_AUTH_MODE = 'multi';
  process.env.JWT_SECRET = 'agent-permissions-test-secret';

  const dbModule = await import('../src/db.js');
  db = dbModule.db;
  const authModule = await import('../src/auth.js');
  const rbacModule = await import('../src/rbac.js');
  const { default: agentRoutes } = await import('../src/routes/agents.js');
  rbacModule.seedRbac();

  meId = `${PREFIX}member`;
  otherId = `${PREFIX}other`;
  insertUser(meId, 'agent_permission_member');
  insertUser(otherId, 'agent_permission_other');
  meToken = authModule.issueAuthToken(meId, 'agent_permission_member');
  otherToken = authModule.issueAuthToken(otherId, 'agent_permission_other');

  const app = express();
  app.use(express.json());
  app.use('/api/agents', agentRoutes);
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  clean();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  clean();
  insertAgent(OWN_AGENT, meId);
  insertAgent(BUILTIN_AGENT, meId, { builtin: 1, isPublic: 1 });
  insertAgent(DEFAULT_AGENT, meId, { isDefault: 1, isPublic: 1 });
  insertAgent(PUBLIC_AGENT, otherId, { isPublic: 1 });
  insertAgent(ACL_AGENT, otherId);
  db.prepare(
    'INSERT OR REPLACE INTO resource_acl (resource_type, resource_id, user_id, created_at) VALUES (?, ?, ?, ?)',
  ).run('agent', ACL_AGENT, meId, NOW);
});

describe('智能体权限分层', () => {
  it('列表返回 canManage / shared / hidden：普通成员只能管理自己的自建项', async () => {
    const res = await request('/api/agents', meToken);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    const byId = new Map(body.data.map((row: any) => [row.id, row]));

    expect(byId.get(OWN_AGENT)).toMatchObject({ canManage: true, shared: false, hidden: false });
    expect(byId.get(BUILTIN_AGENT)).toMatchObject({ canManage: false });
    expect(byId.get(DEFAULT_AGENT)).toMatchObject({ canManage: false });
    expect(byId.get(PUBLIC_AGENT)).toBeUndefined();
    expect(byId.get(ACL_AGENT)).toMatchObject({ canManage: false, shared: true });
  });

  it('平台内置、默认、他人公开和 ACL 授权项均无法修改或删除', async () => {
    for (const id of [BUILTIN_AGENT, DEFAULT_AGENT, ACL_AGENT]) {
      const patch = await request(`/api/agents/${id}`, meToken, {
        method: 'PATCH',
        body: JSON.stringify({ name: '越权改名' }),
      });
      expect(patch.status, `PATCH ${id}`).toBe(403);
      expect(await patch.json()).toMatchObject({ code: 'AGENT_READ_ONLY' });

      const del = await request(`/api/agents/${id}`, meToken, { method: 'DELETE' });
      expect(del.status, `DELETE ${id}`).toBe(403);
      expect(await del.json()).toMatchObject({ code: 'AGENT_READ_ONLY' });
    }
    const publicPatch = await request(`/api/agents/${PUBLIC_AGENT}`, meToken, {
      method: 'PATCH',
      body: JSON.stringify({ name: '公开项未拉取不可直接修改' }),
    });
    expect(publicPatch.status).toBe(404);

    const reset = await request(`/api/agents/${BUILTIN_AGENT}/reset`, meToken, { method: 'POST' });
    expect(reset.status).toBe(403);
    expect(await reset.json()).toMatchObject({ code: 'AGENT_READ_ONLY' });
  });

  it('自建智能体仍可修改与删除', async () => {
    const patch = await request(`/api/agents/${OWN_AGENT}`, meToken, {
      method: 'PATCH',
      body: JSON.stringify({ name: '我的新名称' }),
    });
    expect(patch.status).toBe(200);
    expect((await patch.json() as any).data.name).toBe('我的新名称');

    const del = await request(`/api/agents/${OWN_AGENT}`, meToken, { method: 'DELETE' });
    expect(del.status).toBe(200);
    expect(db.prepare('SELECT id FROM agent WHERE id = ?').get(OWN_AGENT)).toBeUndefined();
  });

  it('隐藏偏好按用户隔离，可恢复，且不改动智能体定义', async () => {
    const hide = await request(`/api/agents/${BUILTIN_AGENT}/visibility`, meToken, {
      method: 'PATCH',
      body: JSON.stringify({ hidden: true }),
    });
    expect(hide.status).toBe(200);
    expect((await hide.json() as any).data.hidden).toBe(true);

    const mine = await (await request('/api/agents', meToken)).json() as any;
    const other = await (await request('/api/agents', otherToken)).json() as any;
    expect(mine.data.find((row: any) => row.id === BUILTIN_AGENT)?.hidden).toBe(true);
    expect(other.data.find((row: any) => row.id === BUILTIN_AGENT)?.hidden).toBe(false);

    const stored = db.prepare('SELECT updated_at FROM agent WHERE id = ?').get(BUILTIN_AGENT) as any;
    expect(stored.updated_at).toBe(NOW);

    const restore = await request(`/api/agents/${BUILTIN_AGENT}/visibility`, meToken, {
      method: 'PATCH',
      body: JSON.stringify({ hidden: false }),
    });
    expect(restore.status).toBe(200);
    expect((await restore.json() as any).data.hidden).toBe(false);
  });

  it('不能给不存在或无权访问的智能体设置显示状态', async () => {
    const res = await request(`/api/agents/${PREFIX}missing/visibility`, meToken, {
      method: 'PATCH',
      body: JSON.stringify({ hidden: true }),
    });
    expect(res.status).toBe(404);
  });
});

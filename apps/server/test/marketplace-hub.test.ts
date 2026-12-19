import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let server: Server;
let baseUrl = '';
let memberToken = '';
let otherToken = '';
let adminToken = '';
let superToken = '';
let memberId = '';
let otherId = '';
let adminId = '';
let superId = '';
let workspaceId = '';
let db: typeof import('../src/db.js').db;
let updateWorkspace: typeof import('../src/services/enterprise-workspace.js').updateWorkspace;

async function api(path: string, token: string, init: RequestInit = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'x-yz-workspace': workspaceId,
      ...(init.headers || {}),
    },
  });
}

function insertUser(id: string, username: string, superAdmin = false) {
  db.prepare(
    `INSERT OR IGNORE INTO user
      (id, username, display_name, password_hash, platform_role, created_at, updated_at)
     VALUES (?, ?, ?, 'x', ?, ?, ?)`,
  ).run(id, username, username, superAdmin ? 'super_admin' : null, Date.now(), Date.now());
}

function insertAgent(id: string, owner: string, name: string, prompt = 'v1') {
  const now = Date.now();
  db.prepare(
    `INSERT OR REPLACE INTO agent
      (id, user_id, name, description, system_prompt, type, builtin_tool_ids, custom_tool_ids,
       mcp_tool_mounts, skill_ids, sub_agent_ids, is_public, version, created_at, updated_at)
     VALUES (?, ?, ?, '', ?, 'harness', '[]', '[]', '[]', '[]', '[]', 0, 1, ?, ?)`,
  ).run(id, owner, name, prompt, now, now);
}

beforeAll(async () => {
  process.env.YZ_TEST_FORCE_SQLJS = '1';
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'yz-marketplace-hub-'));
  process.env.YZ_AUTH_MODE = 'multi';
  process.env.JWT_SECRET = 'marketplace-hub-test-secret';

  const dbModule = await import('../src/db.js');
  db = dbModule.db;
  const authModule = await import('../src/auth.js');
  const rbacModule = await import('../src/rbac.js');
  const workspaceModule = await import('../src/services/enterprise-workspace.js');
  const { default: hubRoutes } = await import('../src/routes/marketplace-hub.js');
  updateWorkspace = workspaceModule.updateWorkspace;
  rbacModule.seedRbac();

  memberId = 'hub_member';
  otherId = 'hub_other';
  adminId = 'hub_admin';
  superId = 'hub_super';
  insertUser(memberId, 'hub_member');
  insertUser(otherId, 'hub_other');
  insertUser(adminId, 'hub_admin');
  insertUser(superId, 'hub_super', true);
  memberToken = authModule.issueAuthToken(memberId, 'hub_member');
  otherToken = authModule.issueAuthToken(otherId, 'hub_other');
  adminToken = authModule.issueAuthToken(adminId, 'hub_admin');
  superToken = authModule.issueAuthToken(superId, 'hub_super');

  const workspace = workspaceModule.createWorkspace({ name: '测试企业', slug: 'hub-test' });
  workspaceId = workspace.id;
  workspaceModule.addWorkspaceMember(adminId, workspaceId, 'tenant_admin');
  workspaceModule.addWorkspaceMember(memberId, workspaceId, 'member');
  workspaceModule.addWorkspaceMember(otherId, workspaceId, 'member');
  rbacModule.invalidatePermissionCache();

  const app = express();
  app.use(express.json());
  app.use('/api/marketplace-hub', hubRoutes);
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('官方默认商城与企业商城', () => {
  it('普通成员不能创建商城，企业管理员可创建三类企业商城', async () => {
    const denied = await api('/api/marketplace-hub/channels', memberToken, {
      method: 'POST',
      body: JSON.stringify({ kind: 'agent', name: '越权商城' }),
    });
    expect(denied.status).toBe(403);

    for (const kind of ['agent', 'skill', 'tool']) {
      const created = await api('/api/marketplace-hub/channels', adminToken, {
        method: 'POST',
        body: JSON.stringify({ kind, name: `企业${kind}商城` }),
      });
      expect(created.status).toBe(200);
      expect((await created.json() as any).data).toMatchObject({ kind, scope: 'workspace' });
    }
  });

  it('企业管理员控制官方默认商城是否对企业可见', async () => {
    let channels = await (await api('/api/marketplace-hub/channels?kind=agent', memberToken)).json() as any;
    expect(channels.data.items.some((item: any) => item.scope === 'official')).toBe(true);

    updateWorkspace(workspaceId, { settings: { officialMarketplaceEnabled: false } });
    channels = await (await api('/api/marketplace-hub/channels?kind=agent', memberToken)).json() as any;
    expect(channels.data.officialMarketplaceEnabled).toBe(false);
    expect(channels.data.items.some((item: any) => item.scope === 'official')).toBe(false);

    updateWorkspace(workspaceId, { settings: { officialMarketplaceEnabled: true } });
  });

  it('普通成员只能推送自己的条目到所属企业商城，不能写入官方默认商城', async () => {
    const own = 'hub_agent_member';
    const foreign = 'hub_agent_foreign';
    insertAgent(own, memberId, '成员智能体');
    insertAgent(foreign, otherId, '他人智能体');
    const channels = await (await api('/api/marketplace-hub/channels?kind=agent', memberToken)).json() as any;
    const official = channels.data.items.find((item: any) => item.scope === 'official');
    const enterprise = channels.data.items.find((item: any) => item.scope === 'workspace');

    const officialDenied = await api(`/api/marketplace-hub/channels/${official.id}/items`, memberToken, {
      method: 'POST',
      body: JSON.stringify({ itemType: 'agent', itemId: own }),
    });
    expect(officialDenied.status).toBe(403);

    const foreignDenied = await api(`/api/marketplace-hub/channels/${enterprise.id}/items`, memberToken, {
      method: 'POST',
      body: JSON.stringify({ itemType: 'agent', itemId: foreign }),
    });
    expect(foreignDenied.status).toBe(403);

    const pushed = await api(`/api/marketplace-hub/channels/${enterprise.id}/items`, memberToken, {
      method: 'POST',
      body: JSON.stringify({ itemType: 'agent', itemId: own }),
    });
    expect(pushed.status).toBe(200);
    expect((await pushed.json() as any).data).toMatchObject({ name: '成员智能体', version: 1 });
  });

  it('官方商城保存独立副本和版本：源删除仍可拉取，旧版本可恢复', async () => {
    const sourceId = 'hub_official_copy_source';
    insertAgent(sourceId, superId, '官方示例', 'prompt-v1');
    const channels = await (await api('/api/marketplace-hub/channels?kind=agent', superToken)).json() as any;
    const official = channels.data.items.find((item: any) => item.scope === 'official');

    const v1 = await api(`/api/marketplace-hub/channels/${official.id}/items`, superToken, {
      method: 'POST',
      body: JSON.stringify({ itemType: 'agent', itemId: sourceId }),
    });
    expect(v1.status).toBe(200);
    const listing = (await v1.json() as any).data;

    db.prepare('UPDATE agent SET system_prompt = ? WHERE id = ?').run('prompt-v2', sourceId);
    const v2 = await api(`/api/marketplace-hub/channels/${official.id}/items`, superToken, {
      method: 'POST',
      body: JSON.stringify({ itemType: 'agent', itemId: sourceId }),
    });
    expect((await v2.json() as any).data.version).toBe(2);

    const versions = await api(`/api/marketplace-hub/listings/${listing.id}/versions`, superToken);
    expect(versions.status).toBe(200);
    expect((await versions.json() as any).data.map((v: any) => v.version)).toEqual([2, 1]);

    const restore = await api(`/api/marketplace-hub/listings/${listing.id}/restore`, superToken, {
      method: 'POST',
      body: JSON.stringify({ versionNo: 1 }),
    });
    expect(restore.status).toBe(200);
    expect((await restore.json() as any).data.version).toBe(3);

    db.prepare('DELETE FROM agent WHERE id = ?').run(sourceId);
    const pulled = await api(`/api/marketplace-hub/listings/${listing.id}/pull`, memberToken, { method: 'POST' });
    expect(pulled.status).toBe(200);
    const copyId = (await pulled.json() as any).data.id;
    const copy = db.prepare('SELECT * FROM agent WHERE id = ?').get(copyId) as any;
    expect(copy.user_id).toBe(memberId);
    expect(copy.system_prompt).toBe('prompt-v1');
    expect(copy.is_builtin).toBe(0);
  });

  it('隐藏商城与隐藏单条内容均按用户隔离', async () => {
    const channels = await (await api('/api/marketplace-hub/channels?kind=agent', memberToken)).json() as any;
    const enterprise = channels.data.items.find((item: any) => item.scope === 'workspace');
    const hidden = await api(`/api/marketplace-hub/channels/${enterprise.id}/hide`, memberToken, {
      method: 'PATCH',
      body: JSON.stringify({ hidden: true }),
    });
    expect((await hidden.json() as any).data.hidden).toBe(true);

    const mine = await (await api('/api/marketplace-hub/channels?kind=agent', memberToken)).json() as any;
    const other = await (await api('/api/marketplace-hub/channels?kind=agent', otherToken)).json() as any;
    expect(mine.data.items.find((item: any) => item.id === enterprise.id)?.hidden).toBe(true);
    expect(other.data.items.find((item: any) => item.id === enterprise.id)?.hidden).toBe(false);

    const items = await (await api(`/api/marketplace-hub/channels/${enterprise.id}/items`, memberToken)).json() as any;
    const listing = items.data[0];
    const itemHidden = await api(`/api/marketplace-hub/listings/${listing.id}/hide`, memberToken, {
      method: 'PATCH',
      body: JSON.stringify({ hidden: true }),
    });
    expect((await itemHidden.json() as any).data.hidden).toBe(true);
  });
});

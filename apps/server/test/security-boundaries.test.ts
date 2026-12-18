import { afterEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import { authMiddleware, optionalAuth } from '../src/auth.js';
import { db } from '../src/db.js';
import { executeApiTool } from '../src/mcp/api-tool-executor.js';
import { browserDataDir } from '../src/services/browser-memory.js';
import {
  assertHostedRemoteTargetAllowed,
  assertSafeOutboundUrl,
  fetchOutbound,
  isPrivateOrReservedAddress,
} from '../src/services/outbound-url.js';
import {
  listPeers,
  pingPeer,
  pollPeerMessages,
  sendPeerMessage,
  upsertPeer,
} from '../src/services/peers.js';
import { recordVerificationCode } from '../src/services/verification-codes.js';
import { effectiveTaskExecutionProfile } from '../src/services/scheduled-tasks.js';
import browserRoutes from '../src/routes/browser.js';
import liveModeRoutes from '../src/routes/live-mode.js';
import newsRoutes from '../src/routes/news.js';
import pluginRoutes from '../src/routes/plugins.js';
import pluginDraftRoutes from '../src/routes/plugin-drafts.js';
import skillForgeRoutes from '../src/routes/skill-forge.js';
import imRoutes from '../src/routes/im.js';
import { createDataSource, deleteDataSource } from '../src/services/datasource.js';
import { prepareImConnectorConfig } from '../src/services/im-credentials.js';

const OLD_AUTH = process.env.YZ_AUTH_MODE;
const OLD_PROFILE = process.env.YZ_EXECUTION_PROFILE;
const OLD_REQUIRE_LOGIN = process.env.YZ_ENTERPRISE_REQUIRE_LOGIN;
const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) {
    try { fn(); } catch { /* ignore */ }
  }
  if (OLD_AUTH === undefined) delete process.env.YZ_AUTH_MODE;
  else process.env.YZ_AUTH_MODE = OLD_AUTH;
  if (OLD_PROFILE === undefined) delete process.env.YZ_EXECUTION_PROFILE;
  else process.env.YZ_EXECUTION_PROFILE = OLD_PROFILE;
  if (OLD_REQUIRE_LOGIN === undefined) delete process.env.YZ_ENTERPRISE_REQUIRE_LOGIN;
  else process.env.YZ_ENTERPRISE_REQUIRE_LOGIN = OLD_REQUIRE_LOGIN;
});

function makeRes() {
  const out: { status: number; body: unknown } = { status: 200, body: null };
  const res: any = {
    status(code: number) {
      out.status = code;
      return res;
    },
    json(body: unknown) {
      out.body = body;
      return res;
    },
  };
  return { res, out };
}

async function runMiddleware(mw: any, req: any) {
  const { res, out } = makeRes();
  let nextCalled = false;
  await new Promise<void>((resolve) => {
    mw({ ...req }, res, () => { nextCalled = true; resolve(); });
    if (!nextCalled && out.status !== 200) resolve();
  });
  return { nextCalled, ...out };
}

async function withServer(
  mount: string,
  router: any,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(mount, router);
  app.use((err: any, _req: any, res: any, _next: any) => {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  });
  let server: Server;
  const baseUrl = await new Promise<string>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(`http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`);
    });
  });
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function tokenSuffix(): string {
  return crypto.randomBytes(5).toString('hex');
}

describe('认证回落与开放代理边界', () => {
  it('multi 模式下 optionalAuth 不接受远端匿名请求回落 guest', async () => {
    process.env.YZ_AUTH_MODE = 'multi';
    delete process.env.YZ_ENTERPRISE_REQUIRE_LOGIN;
    const remote = await runMiddleware(optionalAuth, {
      method: 'GET',
      headers: {},
      query: {},
      socket: { remoteAddress: '203.0.113.9' },
    });
    expect(remote.nextCalled).toBe(false);
    expect(remote.status).toBe(401);

    const loopbackReq: any = {
      method: 'GET',
      headers: {},
      query: {},
      socket: { remoteAddress: '127.0.0.1' },
    };
    const loopback = await runMiddleware(authMiddleware, loopbackReq);
    expect(loopback.nextCalled).toBe(true);
  });

  it('网络版浏览器代理直接拒绝，不提供服务器端开放代理', async () => {
    process.env.YZ_AUTH_MODE = 'guest';
    process.env.YZ_EXECUTION_PROFILE = 'hosted_network';
    await withServer('/api/browser', browserRoutes, async (baseUrl) => {
      const target = encodeURIComponent('http://127.0.0.1:3001/api/health');
      const response = await fetch(`${baseUrl}/api/browser/proxy?url=${target}`);
      expect(response.status).toBe(403);
      const body = await response.json() as { code?: string };
      expect(body.code).toBe('HOSTED_BROWSER_PROXY_DISABLED');
    });
  });

  it('直播与 Skill Forge 在 multi 模式下拒绝远端匿名请求', async () => {
    process.env.YZ_AUTH_MODE = 'multi';
    await withServer('/api/live', liveModeRoutes, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/live`, {
        headers: { 'x-forwarded-for': '203.0.113.10' },
      });
      expect(response.status).toBe(401);
    });
    await withServer('/api/skill-forge', skillForgeRoutes, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/skill-forge/list`, {
        headers: { 'x-forwarded-for': '203.0.113.10' },
      });
      expect(response.status).toBe(401);
    });
    await withServer('/api/news', newsRoutes, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/news/feed`, {
        headers: { 'x-forwarded-for': '203.0.113.10' },
      });
      expect(response.status).toBe(401);
    });
  });
});

describe('出站 URL 与 SSRF 防护', () => {
  it('识别私网、回环、链路本地和云元数据地址', () => {
    expect(isPrivateOrReservedAddress('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedAddress('10.0.0.8')).toBe(true);
    expect(isPrivateOrReservedAddress('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedAddress('::1')).toBe(true);
    expect(isPrivateOrReservedAddress('93.184.216.34')).toBe(false);
  });

  it('hosted_network 拒绝本机/内网/元数据目标，本地桌面保持兼容', async () => {
    await expect(assertSafeOutboundUrl('http://127.0.0.1:3001', 'hosted_network', '测试地址')).rejects.toThrow(/禁止|已拒绝/);
    await expect(assertSafeOutboundUrl('http://169.254.169.254/latest/meta-data', 'hosted_network', '测试地址')).rejects.toThrow(/禁止|已拒绝/);
    await expect(assertSafeOutboundUrl('http://localhost:3001', 'hosted_network', '测试地址')).rejects.toThrow(/禁止|已拒绝/);
    await expect(fetchOutbound('http://127.0.0.1:3001', {}, { profile: 'hosted_network' })).rejects.toThrow(/禁止|已拒绝/);
    await expect(assertSafeOutboundUrl('http://127.0.0.1:3001', 'local_desktop', '测试地址')).resolves.toBeInstanceOf(URL);
  });

  it('插件设备中间件必须先完成登录鉴权，再绑定设备能力', () => {
    const indexSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'index.ts'), 'utf8');
    expect(indexSrc).toContain('authMiddleware, requireLocalOrDeviceSurface(deviceRequirements)');
    expect(indexSrc).toContain("if (!req.user?.userId)");
    expect(indexSrc).toContain("app.use(`/api/plugin/${pluginId}`, authMiddleware, r)");
  });

  it('远程运维目标允许私网库，但拒绝宿主机回环与云元数据', async () => {
    await expect(assertHostedRemoteTargetAllowed('10.0.0.8', 'hosted_network')).resolves.toBeUndefined();
    await expect(assertHostedRemoteTargetAllowed('127.0.0.1', 'hosted_network')).rejects.toThrow(/禁止|已拒绝/);
    await expect(assertHostedRemoteTargetAllowed('169.254.169.254', 'hosted_network')).rejects.toThrow(/禁止|已拒绝/);
  });
});

describe('API 工具租户隔离与执行面', () => {
  it('Peers 注册、列出、发送与轮询均按用户隔离', () => {
    const suffix = tokenSuffix();
    const aId = `peer-a-${suffix}`;
    const a2Id = `peer-a2-${suffix}`;
    const bId = `peer-b-${suffix}`;
    cleanup.push(() => {
      db.prepare('DELETE FROM chat_message WHERE from_peer_id IN (?, ?, ?) OR to_peer_id IN (?, ?, ?)')
        .run(aId, a2Id, bId, aId, a2Id, bId);
      db.prepare('DELETE FROM chat_peer WHERE node_id IN (?, ?, ?)').run(aId, a2Id, bId);
    });
    upsertPeer({ nodeId: aId, name: 'A', baseUrl: 'https://a.example.com' }, 'alice');
    upsertPeer({ nodeId: a2Id, name: 'A2', baseUrl: 'https://a2.example.com' }, 'alice');
    upsertPeer({ nodeId: bId, name: 'B', baseUrl: 'https://b.example.com' }, 'bob');

    expect(listPeers('alice').map((p) => p.nodeId)).toEqual(expect.arrayContaining([aId, a2Id]));
    expect(listPeers('alice').map((p) => p.nodeId)).not.toContain(bId);
    expect(() => pingPeer(bId, 'alice')).toThrow(/不存在/);
    expect(() => sendPeerMessage({ fromPeerId: aId, toPeerId: bId }, 'alice')).toThrow(/不存在/);
    sendPeerMessage({ fromPeerId: aId, toPeerId: a2Id, content: 'secret' }, 'alice');
    expect(pollPeerMessages(a2Id, 0, 10, 'alice')).toHaveLength(1);
    expect(pollPeerMessages(a2Id, 0, 10, 'bob')).toEqual([]);
  });

  it('验证码工具只读取当前用户，不读取 guest 全局池', async () => {
    const alice = `sec_alice_${tokenSuffix()}`;
    const bob = `sec_bob_${tokenSuffix()}`;
    cleanup.push(() => {
      db.prepare('DELETE FROM verification_code WHERE user_id IN (?, ?)').run(alice, bob);
    });
    recordVerificationCode({ userId: alice, code: '111111', body: '验证码 111111' });
    recordVerificationCode({ userId: bob, code: '222222', body: '验证码 222222' });
    const result = await executeApiTool('api_verification_code_latest', {}, alice);
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content[0].text)).toMatchObject({ code: '111111' });
  });

  it('任务类型读取与更新不能跨用户', async () => {
    const suffix = tokenSuffix();
    const id = `tt_security_${suffix}`;
    const key = `security_${suffix}`;
    const now = Date.now();
    cleanup.push(() => { db.prepare('DELETE FROM task_type WHERE id = ?').run(id); });
    db.prepare(
      `INSERT INTO task_type (id, key, label, summary, guide, agent_id, skill_ids_json, steps_json,
         parent_key, sort_order, enabled, is_builtin, force_sync, source, user_id, created_at, updated_at)
       VALUES (?, ?, '原始类型', '', '', NULL, '[]', '[]', NULL, 999, 1, 0, 0, 'user', 'alice', ?, ?)`,
    ).run(id, key, now, now);

    const aliceList = await executeApiTool('api_task_type_list', {}, 'alice');
    expect(aliceList.isError).toBe(false);
    expect(JSON.parse(aliceList.content[0].text).data.some((item: any) => item.id === id)).toBe(true);

    const bobList = await executeApiTool('api_task_type_list', {}, 'bob');
    expect(JSON.parse(bobList.content[0].text).data.some((item: any) => item.id === id)).toBe(false);

    const denied = await executeApiTool('api_task_type_update', { id, label: '被篡改' }, 'bob');
    expect(denied.isError).toBe(true);
    expect(denied.content[0].text).toMatch(/无权修改/);
    expect((db.prepare('SELECT label FROM task_type WHERE id = ?').get(id) as any)?.label).toBe('原始类型');
  });

  it('api_artifact_save 校验会话归属，不能写入其他用户工作区', async () => {
    const suffix = tokenSuffix();
    const alice = `sec_alice_${suffix}`;
    const bob = `sec_bob_${suffix}`;
    const aliceConv = `conv_sec_a_${suffix}`;
    const bobConv = `conv_sec_b_${suffix}`;
    const now = Date.now();
    cleanup.push(() => {
      db.prepare('DELETE FROM conversation WHERE id IN (?, ?)').run(aliceConv, bobConv);
      db.prepare('DELETE FROM user WHERE id IN (?, ?)').run(alice, bob);
    });
    db.prepare('INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(alice, `user_${alice}`, 'x', now);
    db.prepare('INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(bob, `user_${bob}`, 'x', now);
    db.prepare('INSERT INTO conversation (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(aliceConv, alice, 'Alice', now, now);
    db.prepare('INSERT INTO conversation (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(bobConv, bob, 'Bob', now, now);

    const denied = await executeApiTool(
      'api_artifact_save',
      { file_name: 'pwn.txt', data: Buffer.from('x').toString('base64') },
      alice,
      undefined,
      undefined,
      bobConv,
      undefined,
      'hosted_network',
    );
    expect(denied.isError).toBe(true);
    expect(denied.content[0].text).toMatch(/不属于当前用户/);
  });

  it('远程请求触发任务时不能继承任务历史 local_desktop 执行域', () => {
    process.env.YZ_EXECUTION_PROFILE = 'local_desktop';
    expect(effectiveTaskExecutionProfile({ execution_profile: 'local_desktop' }, 'hosted_network'))
      .toBe('hosted_network');
    expect(effectiveTaskExecutionProfile({ execution_profile: 'local_desktop' }))
      .toBe('local_desktop');
  });

  it('远程商城源在 hosted 下拒绝内网地址，API 工具还校验源归属', async () => {
    process.env.YZ_EXECUTION_PROFILE = 'hosted_network';
    const sourceId = `rms_${tokenSuffix()}`;
    const owner = `rms_owner_${tokenSuffix()}`;
    cleanup.push(() => {
      db.prepare('DELETE FROM remote_marketplace WHERE id = ?').run(sourceId);
      db.prepare('DELETE FROM user WHERE id = ?').run(owner);
    });
    db.prepare('INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(owner, `user_${owner}`, 'x', Date.now());
    db.prepare(
      `INSERT INTO remote_marketplace (id, user_id, name, type, base_url, auth_type, enabled, created_at)
       VALUES (?, ?, 'alice-source', 'tool', 'https://example.com', 'none', 1, ?)`,
    ).run(sourceId, owner, Date.now());

    const denied = await executeApiTool(
      'api_marketplace_browse',
      { sourceId },
      'bob',
      undefined,
      undefined,
      undefined,
      undefined,
      'hosted_network',
    );
    expect(denied.isError).toBe(true);
    expect(denied.content[0].text).toMatch(/远程源不存在/);
  });

  it('浏览器历史与记忆目录按用户分仓，不再写共享 workspace', () => {
    process.env.YZ_EXECUTION_PROFILE = 'hosted_network';
    const a = browserDataDir('alice');
    const b = browserDataDir('bob');
    expect(a).not.toBe(b);
    expect(a).toContain(`${path.sep}hosted-workspaces${path.sep}`);
  });

  it('网络版数据源禁止本地 SQLite 与回环库，但允许连接远程私网数据库', async () => {
    process.env.YZ_EXECUTION_PROFILE = 'hosted_network';
    const suffix = tokenSuffix();
    const userId = `sec_ds_${suffix}`;
    await expect(createDataSource(userId, {
      name: `local-sqlite-${suffix}`,
      type: 'sqlite',
      filePath: '/etc/passwd',
    })).rejects.toThrow(/禁止/);
    await expect(createDataSource(userId, {
      name: `loopback-db-${suffix}`,
      type: 'mysql',
      host: '127.0.0.1',
      database: 'app',
      username: 'root',
    })).rejects.toThrow(/禁止/);
    const remote = await createDataSource(userId, {
      name: `remote-db-${suffix}`,
      type: 'mysql',
      host: '10.0.0.8',
      database: 'app',
      username: 'reader',
    });
    expect(remote.host).toBe('10.0.0.8');
    deleteDataSource(userId, remote.id);
  });

  it('远程商城与管理工具安装都走统一出站校验', () => {
    const toolsRoute = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'routes', 'tools.ts'), 'utf8');
    const executor = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'mcp', 'api-tool-executor.ts'), 'utf8');
    const llmProxy = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'routes', 'llm-proxy.ts'), 'utf8');
    expect(toolsRoute).toMatch(/router\.post\('\/install'[\s\S]{0,900}fetchOutbound\(/);
    expect(executor).toMatch(/case 'api_tool_install'[\s\S]{0,900}fetchOutbound\(/);
    expect(llmProxy).toContain('fetchOutbound(');
    expect(llmProxy).not.toMatch(/await fetch\(/);
  });

  it('网络版禁止通过 Web 安装插件或审核插件草稿代码', async () => {
    process.env.YZ_AUTH_MODE = 'guest';
    process.env.YZ_EXECUTION_PROFILE = 'hosted_network';
    await withServer('/api/plugins', pluginRoutes, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/plugins/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(response.status).toBe(403);
      expect((await response.json() as { code?: string }).code).toBe('HOSTED_PLUGIN_INSTALL_DISABLED');
    });
    await withServer('/api/plugin-drafts', pluginDraftRoutes, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/plugin-drafts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(response.status).toBe(403);
      expect((await response.json() as { code?: string }).code).toBe('HOSTED_PLUGIN_DRAFT_DISABLED');
    });
  });

  it('IM 回调没有配置签名或桥接令牌时拒绝伪造事件', async () => {
    process.env.YZ_AUTH_MODE = 'guest';
    const suffix = tokenSuffix();
    const userId = `im_sec_${suffix}`;
    const userId2 = `im_sec2_${suffix}`;
    const feishuId = `im_fs_${suffix}`;
    const wechatId = `im_wx_${suffix}`;
    const wechatId2 = `im_wx2_${suffix}`;
    const now = Date.now();
    db.prepare('INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(userId, `im_${suffix}`, 'x', now);
    db.prepare('INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(userId2, `im2_${suffix}`, 'x', now);
    const feishu = prepareImConnectorConfig('feishu', {
      appId: 'cli_sec',
      appSecret: 'secret',
      verificationToken: 'feishu-verify-secret',
    });
    const wechat = prepareImConnectorConfig('wechat', {
      corpId: 'corp',
      secret: 'secret',
      token: 'wechat-verify-secret',
    });
    const wechat2 = prepareImConnectorConfig('wechat', {
      corpId: 'corp2',
      secret: 'secret2',
      token: 'wechat-second-secret',
    });
    db.prepare(
      `INSERT INTO im_connector
        (id, user_id, provider, name, config_json, config_enc, enabled, created_at, updated_at)
       VALUES (?, ?, 'feishu', '飞书安全测试', ?, ?, 1, ?, ?)`,
    ).run(feishuId, userId, feishu.safeConfigJson, feishu.configEnc, now, now);
    db.prepare(
      `INSERT INTO im_connector
        (id, user_id, provider, name, config_json, config_enc, enabled, created_at, updated_at)
       VALUES (?, ?, 'wechat', '企微安全测试', ?, ?, 1, ?, ?)`,
    ).run(wechatId, userId, wechat.safeConfigJson, wechat.configEnc, now, now);
    db.prepare(
      `INSERT INTO im_connector
        (id, user_id, provider, name, config_json, config_enc, enabled, created_at, updated_at)
       VALUES (?, ?, 'wechat', '企微租户二', ?, ?, 1, ?, ?)`,
    ).run(wechatId2, userId2, wechat2.safeConfigJson, wechat2.configEnc, now, now);
    try {
      await withServer('/api/im', imRoutes, async (baseUrl) => {
        const feishuResp = await fetch(`${baseUrl}/api/im/inbound/feishu`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'event_callback', event: { message: {} } }),
        });
        expect(feishuResp.status).toBe(401);
        const wechatResp = await fetch(`${baseUrl}/api/im/inbound/wechat`);
        expect(wechatResp.status).toBe(401);
        const timestamp = '1700000000';
        const nonce = 'nonce';
        const echostr = 'hello';
        const sig = crypto.createHash('sha1')
          .update(['wechat-second-secret', timestamp, nonce].sort().join(''))
          .digest('hex');
        const wechatOk = await fetch(
          `${baseUrl}/api/im/inbound/wechat?msg_signature=${sig}&timestamp=${timestamp}&nonce=${nonce}&echostr=${echostr}`,
        );
        expect(wechatOk.status).toBe(200);
        expect(await wechatOk.text()).toBe(echostr);
        const personalResp = await fetch(`${baseUrl}/api/im/inbound/wechat-personal`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        expect(personalResp.status).toBe(401);
      });
    } finally {
      db.prepare('DELETE FROM im_inbound_event WHERE connector_id IN (?, ?, ?)').run(feishuId, wechatId, wechatId2);
      db.prepare('DELETE FROM im_connector WHERE id IN (?, ?, ?)').run(feishuId, wechatId, wechatId2);
      db.prepare('DELETE FROM user WHERE id IN (?, ?)').run(userId, userId2);
    }
  });
});

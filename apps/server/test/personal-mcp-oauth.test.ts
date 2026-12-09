/**
 * P0 验收：个人 MCP 连接器 OAuth 2.1 闭环（动态客户端注册 + PKCE + 加密 token + 重新授权）。
 *
 * ★ 为什么全部真跑：state / PKCE / redirect_uri 校验属于「写错不报错、表现为别人拿到授权码也能换 token」
 *   的缺陷形态，静态断言抓不住。这里用真 express + 真 fetch + 真临时 SQLite，
 *   连 mock 的授权服务器与 MCP 上游也走真实 HTTP，确保「授权 → 工具发现 → 工具调用」整条链路打通。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createHash } from 'node:crypto';
import type { Server } from 'node:http';
import { db } from '../src/db.js';
import { decrypt, encrypt } from '../src/utils/crypto.js';
import { callMcpTool, disconnectAll } from '../src/mcp/client-manager.js';
import {
  completePersonalMcpOAuth, getPersonalMcpOAuthStatus, PERSONAL_MCP_OAUTH_CALLBACK_PATH,
  revokePersonalMcpOAuth, startPersonalMcpOAuth,
} from '../src/mcp/personal-oauth.js';
import { BUILTIN_MCP_CONNECTOR_TEMPLATES } from '../src/mcp/builtin-connectors.js';

const UID = 'u_personal_mcp_oauth';
const ACCESS_TOKEN = 'access-DO-NOT-LEAK-4242';
const REFRESH_TOKEN = 'refresh-DO-NOT-LEAK-4242';
const APP_ORIGIN = 'http://app.local';
const REDIRECT_URI = `${APP_ORIGIN}${PERSONAL_MCP_OAUTH_CALLBACK_PATH}`;

let upstream: Server;
let upstreamBase = '';
let serverId = '';

let tokenRequests: Record<string, string>[] = [];
let lastCodeChallenge = '';
let currentAccessToken = ACCESS_TOKEN;
let issuedCount = 0;
let refreshShouldFail = false;
let upstreamShouldReject = false;
let mcpHeadersSeen: Record<string, string>[] = [];

function resetMocks() {
  tokenRequests = [];
  lastCodeChallenge = '';
  currentAccessToken = ACCESS_TOKEN;
  issuedCount = 0;
  refreshShouldFail = false;
  upstreamShouldReject = false;
  mcpHeadersSeen = [];
}

function createUpstreamApp() {
  const app = express();
  app.get('/.well-known/oauth-protected-resource/mcp', (_req, res) => {
    res.json({
      resource: `${upstreamBase}/mcp`,
      authorization_servers: [upstreamBase],
      scopes_supported: ['mcp:tools'],
    });
  });
  app.get('/.well-known/oauth-authorization-server', (_req, res) => {
    res.json({
      issuer: upstreamBase,
      authorization_endpoint: `${upstreamBase}/authorize`,
      token_endpoint: `${upstreamBase}/token`,
      registration_endpoint: `${upstreamBase}/register`,
      code_challenge_methods_supported: ['S256'],
    });
  });
  app.post('/register', express.json(), (_req, res) => {
    // 动态客户端注册：公开客户端 + PKCE，不发 client_secret。
    res.json({ client_id: 'dcr-client-1', token_endpoint_auth_method: 'none' });
  });
  app.get('/authorize', (req, res) => {
    lastCodeChallenge = String(req.query.code_challenge || '');
    res.json({ ok: true, client_id: req.query.client_id, resource: req.query.resource });
  });
  app.post('/token', express.urlencoded({ extended: false }), (req, res) => {
    const b = req.body as Record<string, string>;
    tokenRequests.push({ ...b });
    if (b.grant_type === 'authorization_code') {
      const verifier = String(b.code_verifier || '');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      if (!verifier || !lastCodeChallenge || challenge !== lastCodeChallenge) {
        res.status(400).json({ error: 'invalid_grant' });
        return;
      }
      if (!b.code) { res.status(400).json({ error: 'invalid_grant' }); return; }
    } else if (b.grant_type === 'refresh_token') {
      if (refreshShouldFail || b.refresh_token !== REFRESH_TOKEN) {
        res.status(400).json({ error: 'invalid_grant' });
        return;
      }
    } else {
      res.status(400).json({ error: 'unsupported_grant_type' });
      return;
    }
    issuedCount += 1;
    currentAccessToken = `${ACCESS_TOKEN}-v${issuedCount}`;
    res.json({
      access_token: currentAccessToken,
      refresh_token: REFRESH_TOKEN,
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'mcp:tools',
    });
  });
  app.post('/mcp', express.json(), (req, res) => {
    const authorization = String(req.headers.authorization || '');
    mcpHeadersSeen.push({
      authorization,
      session: String(req.headers['mcp-session-id'] || ''),
      protocol: String(req.headers['mcp-protocol-version'] || ''),
    });
    if (upstreamShouldReject || authorization !== `Bearer ${currentAccessToken}`) {
      res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${upstreamBase}/.well-known/oauth-protected-resource/mcp"`);
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    const b = req.body || {};
    const result = b.method === 'initialize'
      ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mock-mcp', version: '1.0' } }
      : b.method === 'tools/list'
        ? { tools: [{ name: 'echo', description: '回声工具', inputSchema: { type: 'object', properties: {} } }] }
        : b.method === 'tools/call'
          ? { content: [{ type: 'text', text: 'pong' }] }
          : {};
    res.setHeader('Mcp-Session-Id', 'mock-session');
    res.json({ jsonrpc: '2.0', id: b.id, result });
  });
  return app;
}

async function listen(app: express.Express): Promise<[Server, string]> {
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as any).port;
  return [server, `http://127.0.0.1:${port}`];
}

function cleanDb() {
  db.prepare('DELETE FROM mcp_server_oauth_session WHERE mcp_server_id = ?').run(serverId);
  db.prepare('DELETE FROM mcp_server_oauth WHERE mcp_server_id = ?').run(serverId);
  db.prepare('DELETE FROM mcp_tool WHERE mcp_server_id = ?').run(serverId);
  db.prepare('DELETE FROM mcp_server WHERE id = ?').run(serverId);
  db.prepare('DELETE FROM user WHERE id = ?').run(UID);
}

/** 走完一次完整授权：发起 → 模拟浏览器访问授权页 → 回调换 token。 */
async function authorize(): Promise<void> {
  const started = await startPersonalMcpOAuth(serverId, UID, { publicOrigin: APP_ORIGIN });
  await fetch(started.authorizationUrl);
  const state = new URL(started.authorizationUrl).searchParams.get('state')!;
  const result = await completePersonalMcpOAuth({
    state,
    code: `auth-code-${Date.now()}`,
    currentRedirectUri: REDIRECT_URI,
  });
  expect(result.status).toBe('authorized');
}

beforeAll(async () => {
  [upstream, upstreamBase] = await listen(createUpstreamApp());
  db.prepare('INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(UID, 'personal_mcp_oauth', '!test', Date.now());
  serverId = 'mcp_personal_oauth_test';
  db.prepare(
    'INSERT INTO mcp_server (id, user_id, name, transport, url, headers_json, status, auto_reconnect, reconnect_interval, auto_connect, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, 1, 5000, 0, ?)',
  ).run(serverId, UID, 'Mock OAuth MCP', 'http', `${upstreamBase}/mcp`, '{}', Date.now());
});

afterAll(async () => {
  await disconnectAll();
  cleanDb();
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

describe('个人 MCP 连接器 OAuth 2.1', () => {
  it('动态注册 + PKCE 发起授权，不需要用户填写 client ID', async () => {
    resetMocks();
    const started = await startPersonalMcpOAuth(serverId, UID, { publicOrigin: APP_ORIGIN });
    expect(started.dynamicRegistration).toBe(true);

    const url = new URL(started.authorizationUrl);
    expect(url.origin).toBe(upstreamBase);
    expect(url.searchParams.get('client_id')).toBe('dcr-client-1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    // RFC 8707：目标 MCP Server 必须作为 resource 参数带上。
    expect(url.searchParams.get('resource')).toBe(`${upstreamBase}/mcp`);
    // 授权 URL 不含任何凭证。
    expect(started.authorizationUrl).not.toContain(ACCESS_TOKEN);
    expect(started.authorizationUrl).not.toContain(REFRESH_TOKEN);

    const status = getPersonalMcpOAuthStatus(serverId, UID);
    expect(status.status).toBe('pending');
    expect(status.dynamicClientRegistration).toBe(true);
  });

  it('回调换 token：token 密文落库，state 一次性', async () => {
    resetMocks();
    const started = await startPersonalMcpOAuth(serverId, UID, { publicOrigin: APP_ORIGIN });
    await fetch(started.authorizationUrl);
    const state = new URL(started.authorizationUrl).searchParams.get('state')!;
    const result = await completePersonalMcpOAuth({ state, code: 'auth-code-1', currentRedirectUri: REDIRECT_URI });
    expect(result.status).toBe('authorized');

    const row = db.prepare('SELECT * FROM mcp_server_oauth WHERE mcp_server_id = ?').get(serverId) as any;
    expect(row.token_enc).toBeTruthy();
    expect(String(row.token_enc)).not.toContain(ACCESS_TOKEN);
    expect(JSON.parse(decrypt(row.token_enc)).accessToken).toBe(currentAccessToken);
    // state 只存哈希，明文不落库。
    const session = db.prepare('SELECT * FROM mcp_server_oauth_session WHERE mcp_server_id = ? ORDER BY created_at DESC LIMIT 1').get(serverId) as any;
    expect(session.state_hash).not.toBe(state);
    expect(String(session.code_verifier_enc)).not.toContain('verifier');

    // 重放同一个 state 必须失败。
    await expect(completePersonalMcpOAuth({ state, code: 'auth-code-2', currentRedirectUri: REDIRECT_URI }))
      .rejects.toThrow(/state/);

    const status = getPersonalMcpOAuthStatus(serverId, UID);
    expect(status.status).toBe('authorized');
    expect(status.hasToken).toBe(true);
  });

  it('回调地址不匹配时拒绝（防换 Host / 反代前缀）', async () => {
    resetMocks();
    const started = await startPersonalMcpOAuth(serverId, UID, { publicOrigin: APP_ORIGIN });
    const state = new URL(started.authorizationUrl).searchParams.get('state')!;
    await expect(completePersonalMcpOAuth({
      state,
      code: 'auth-code-3',
      currentRedirectUri: 'https://evil.example.com/api/mcp-servers/oauth/callback',
    })).rejects.toThrow(/回调地址/);
  });

  it('授权后可直接调用工具，并回传会话 ID 与协议版本', async () => {
    resetMocks();
    await authorize();
    const text = await callMcpTool(serverId, 'echo', {});
    expect(text).toBe('pong');

    const listCall = mcpHeadersSeen.find((h) => h.session === 'mock-session');
    expect(listCall).toBeTruthy();
    expect(listCall!.protocol).toBe('2025-06-18');
    expect(listCall!.authorization).toBe(`Bearer ${currentAccessToken}`);
  });

  it('令牌过期时自动刷新，不重新发起授权', async () => {
    resetMocks();
    await authorize();
    const row = db.prepare('SELECT * FROM mcp_server_oauth WHERE mcp_server_id = ?').get(serverId) as any;
    const token = JSON.parse(decrypt(row.token_enc));
    token.expiresAt = Date.now() - 1000;
    db.prepare('UPDATE mcp_server_oauth SET token_enc = ?, expires_at = ? WHERE mcp_server_id = ?')
      .run(encrypt(JSON.stringify(token)), token.expiresAt, serverId);
    await disconnectAll();

    const before = issuedCount;
    const text = await callMcpTool(serverId, 'echo', {});
    expect(text).toBe('pong');
    expect(issuedCount).toBe(before + 1);
    expect(tokenRequests.some((r) => r.grant_type === 'refresh_token')).toBe(true);
  });

  it('上游持续 401 时转为「需要重新授权」，不泄露 token', async () => {
    resetMocks();
    await authorize();
    upstreamShouldReject = true;
    refreshShouldFail = true;
    await disconnectAll();

    await expect(callMcpTool(serverId, 'echo', {})).rejects.toThrow(/重新授权/);
    const status = getPersonalMcpOAuthStatus(serverId, UID);
    expect(status.status).toBe('reauthorization_required');
    expect(status.message).not.toContain(ACCESS_TOKEN);
  });

  it('撤销后拒绝连接并给出可行动错误', async () => {
    resetMocks();
    await authorize();
    revokePersonalMcpOAuth(serverId, UID);
    await disconnectAll();
    const status = getPersonalMcpOAuthStatus(serverId, UID);
    expect(status.status).toBe('revoked');
    expect(status.hasToken).toBe(false);
    await expect(callMcpTool(serverId, 'echo', {})).rejects.toThrow(/重新授权/);
  });

  it('内置模板提供 LibTV 一键连接，且不硬编码模型名', () => {
    const libtv = BUILTIN_MCP_CONNECTOR_TEMPLATES.find((t) => t.id === 'builtin-libtv');
    expect(libtv).toBeTruthy();
    expect(libtv!.url).toBe('https://mcp.liblib.tv/mcp');
    expect(libtv!.auth.mode).toBe('oauth2.1');
    expect(libtv!.auth.dynamicClientRegistration).toBe(true);
    expect(JSON.stringify(BUILTIN_MCP_CONNECTOR_TEMPLATES)).not.toContain('HappyWan');
  });
});

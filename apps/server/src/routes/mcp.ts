import { Router, Request, Response } from 'express';
import { v4 as uuid } from 'uuid';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { db } from '../db.js';
import { executionProfileForRequest, isHostedNetworkProfile } from '../execution-profile.js';
import {
  ensureConnected, disconnectServer, isConnected, getToolsFromDb, testServerConfig, callMcpTool,
  listMcpResources, readMcpResource, listMcpPrompts, getMcpPrompt,
} from '../mcp/client-manager.js';
import {
  completePersonalMcpOAuth, getPersonalMcpOAuthStatus, PERSONAL_MCP_OAUTH_CALLBACK_PATH,
  revokePersonalMcpOAuth, startPersonalMcpOAuth,
} from '../mcp/personal-oauth.js';
import { BUILTIN_MCP_CONNECTOR_TEMPLATES } from '../mcp/builtin-connectors.js';
import { parseCommunityMcpConfig } from '../mcp/community-import.js';
import { precheckMcpCommand, planInstall } from '../services/runtime-installer.js';

const router = Router();
router.use(authMiddleware);

function hostedMcpRequest(req: Request): boolean {
  return isHostedNetworkProfile(executionProfileForRequest(isLoopbackRequest(req)));
}

function denyHostedStdio(req: Request, res: Response, transport: unknown): boolean {
  if (!hostedMcpRequest(req) || String(transport || '') !== 'stdio') return false;
  res.status(403).json({
    error: '网络版禁止在 Web 后端启动本地 stdio MCP 进程；请改用远程 HTTP/SSE MCP 或显式运维连接。',
    code: 'HOSTED_STDIO_MCP_DISABLED',
  });
  return true;
}

/** 反代下用 X-Forwarded-Proto 还原外部协议，保证 redirect_uri 与发起时一致。 */
function requestOrigin(req: Request): string {
  const forwarded = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
  return `${forwarded || req.protocol}://${req.get('host')}`;
}

// ===== 连接管理：连接统一由后端持有，前端只发指令 =====

// POST /api/mcp-servers/:id/connect  由后端建立连接并同步工具清单
router.post('/:id/connect', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }
  if (denyHostedStdio(req, res, existing.transport)) return;
  try {
    const conn = await ensureConnected(sid, userId);
    res.json({ data: { ok: true, tools: getToolsFromDb(sid), connectedAt: conn.connectedAt } });
  } catch (e: any) {
    res.status(502).json({ error: e?.message || String(e) });
  }
});

// POST /api/mcp-servers/:id/disconnect
router.post('/:id/disconnect', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }
  await disconnectServer(sid);
  res.json({ ok: true });
});

// GET /api/mcp-servers/:id/status
router.get('/:id/status', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }
  res.json({ data: { connected: isConnected(sid), toolCount: getToolsFromDb(sid).length } });
});

// POST /api/mcp-servers/test  测试一份未保存的配置（不落库、不留连接）
router.post('/test', async (req: Request, res: Response) => {
  if (denyHostedStdio(req, res, (req.body || {}).transport || 'stdio')) return;
  const result = await testServerConfig(req.body || {});
  res.json({ data: result });
});

// POST /api/mcp-servers/precheck  依赖预检（P3b）：探测 command 是否存在 + 给出安装计划
//
// ★ 为什么单独一个接口而不是塞进 POST /：新建/编辑是**同步保存**，预检要 spawn 子进程
//   （where/which），塞进保存链路会让「保存配置」在 spawn 慢时卡住。拆开之后：
//   前端在用户点保存前先调它拿到提示，保存本身仍是纯落库、零延迟。
// ★ 判定「自动拉包型启动器」（npx/uvx…）为可用：这类命令本身就是按需拉包的通道，
//   「包不在本机」不是错误 —— 报错会让用户以为配置坏了。
router.post('/precheck', async (req: Request, res: Response) => {
  if (hostedMcpRequest(req)) {
    res.status(403).json({
      error: '网络版禁止在 Web 后端探测/启动本地 MCP 命令。',
      code: 'HOSTED_STDIO_MCP_DISABLED',
    });
    return;
  }
  const body = (req.body || {}) as { command?: string; args?: unknown[] };
  const command = String(body.command || '').trim();
  if (!command) { res.status(400).json({ error: '缺少 command' }); return; }
  const probe = await precheckMcpCommand(command);
  // 从 args 里猜包名（npx -y <pkg> / uvx <pkg>），用于「这个包多大、要不要问用户」
  const args = Array.isArray(body.args) ? body.args.map((a) => String(a)) : [];
  const pkg = args.find((a) => !a.startsWith('-') && /^(@?[a-z0-9][\w./@-]*)$/i.test(a)) || '';
  const plan = pkg ? planInstall(pkg, { kind: 'npm-package', action: `npx -y ${pkg}` }) : null;
  res.json({ data: { probe, plan } });
});

// POST /api/mcp-servers/:id/call  手动调用一次工具（MCP 管理页用）
router.post('/:id/call', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }
  if (denyHostedStdio(req, res, existing.transport)) return;
  const { toolName, args } = req.body || {};
  if (!toolName) { res.status(400).json({ error: '缺少 toolName' }); return; }
  try {
    const text = await callMcpTool(sid, toolName, args || {});
    res.json({ data: { ok: true, result: text } });
  } catch (e: any) {
    res.json({ data: { ok: false, msg: e?.message || String(e) } });
  }
});

// GET /api/mcp-servers/:id/resources  列出 resources（连接由后端代理建立）
router.get('/:id/resources', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }
  if (denyHostedStdio(req, res, existing.transport)) return;
  try {
    res.json({ data: await listMcpResources(sid) });
  } catch (e: any) {
    res.status(502).json({ error: e?.message || String(e) });
  }
});

// POST /api/mcp-servers/:id/resource-read  读取一个 resource
router.post('/:id/resource-read', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }
  if (denyHostedStdio(req, res, existing.transport)) return;
  const { uri } = req.body || {};
  if (!uri) { res.status(400).json({ error: '缺少 uri' }); return; }
  try {
    res.json({ data: await readMcpResource(sid, uri) });
  } catch (e: any) {
    res.status(502).json({ error: e?.message || String(e) });
  }
});

// GET /api/mcp-servers/:id/prompts  列出 prompts
router.get('/:id/prompts', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }
  if (denyHostedStdio(req, res, existing.transport)) return;
  try {
    res.json({ data: await listMcpPrompts(sid) });
  } catch (e: any) {
    res.status(502).json({ error: e?.message || String(e) });
  }
});

// POST /api/mcp-servers/:id/prompt-get  获取一个 prompt 内容
router.post('/:id/prompt-get', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }
  if (denyHostedStdio(req, res, existing.transport)) return;
  const { name, args } = req.body || {};
  if (!name) { res.status(400).json({ error: '缺少 name' }); return; }
  try {
    res.json({ data: await getMcpPrompt(sid, name, args || {}) });
  } catch (e: any) {
    res.status(502).json({ error: e?.message || String(e) });
  }
});

// POST /api/mcp-servers/import  从社区 mcpServers JSON 批量导入（兼容 awesome-mcp-servers / Claude Desktop / Cursor）
// 同名服务跳过（幂等）；网络版拒绝 stdio；导入后默认不自动连接，由用户确认后再连。
router.post('/import', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const body = (req.body || {}) as { config?: unknown };
  const parsed = parseCommunityMcpConfig(body.config !== undefined ? body.config : body);
  const created: any[] = [];
  const skipped: string[] = [];
  const errors = [...parsed.errors];
  let existingNames = new Set<string>();
  try {
    existingNames = new Set(
      (db.prepare('SELECT name FROM mcp_server WHERE user_id = ?').all(userId) as any[])
        .map((r) => String(r.name || '')),
    );
  } catch { /* 表异常时按无同名处理，插入会暴露真实错误 */ }
  for (const s of parsed.servers) {
    if (existingNames.has(s.name)) { skipped.push(s.name); continue; }
    if (s.transport === 'stdio' && hostedMcpRequest(req)) {
      errors.push({ name: s.name, error: '网络版禁止在 Web 后端启动本地 stdio MCP 进程；请改用远程 HTTP/SSE MCP' });
      continue;
    }
    try {
      const id = uuid();
      const now = Date.now();
      db.prepare(
        'INSERT INTO mcp_server (id, user_id, name, transport, command, args_json, env_json, url, headers_json, auto_reconnect, reconnect_interval, auto_connect, auth_credential_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(id, userId, s.name, s.transport, s.command || null, JSON.stringify(s.args || []),
        JSON.stringify(s.env || {}), s.url || null, JSON.stringify(s.headers || {}),
        1, 5000, 0, null, now);
      created.push(db.prepare('SELECT * FROM mcp_server WHERE id = ?').get(id));
      existingNames.add(s.name);
    } catch (e: any) {
      errors.push({ name: s.name, error: e?.message || String(e) });
    }
  }
  res.json({ data: { created, skipped, errors } });
});

// GET /api/mcp-servers/templates  内置连接器模板（LibTV 等），一键创建而不是手工填地址
router.get('/templates', (_req: Request, res: Response) => {
  res.json({ data: BUILTIN_MCP_CONNECTOR_TEMPLATES });
});

// ===== 个人连接器 OAuth 2.1：动态客户端注册 + PKCE，每用户独立授权 =====

// POST /api/mcp-servers/:id/oauth/start  返回授权 URL（不含 client_secret / verifier / token）
router.post('/:id/oauth/start', async (req: Request, res: Response) => {
  try {
    const result = await startPersonalMcpOAuth(req.params.id, req.user!.userId, { publicOrigin: requestOrigin(req) });
    res.json({ data: result });
  } catch (e: any) {
    res.status(e?.status || 400).json({ error: e?.message || String(e), code: e?.code });
  }
});

// GET /api/mcp-servers/:id/oauth/status
router.get('/:id/oauth/status', (req: Request, res: Response) => {
  try {
    res.json({ data: getPersonalMcpOAuthStatus(req.params.id, req.user!.userId) });
  } catch (e: any) {
    res.status(e?.status || 400).json({ error: e?.message || String(e), code: e?.code });
  }
});

// POST /api/mcp-servers/:id/oauth/revoke
router.post('/:id/oauth/revoke', (req: Request, res: Response) => {
  try {
    revokePersonalMcpOAuth(req.params.id, req.user!.userId);
    res.json({ ok: true });
  } catch (e: any) {
    res.status(e?.status || 400).json({ error: e?.message || String(e), code: e?.code });
  }
});

// GET /api/mcp-servers
router.get('/', (req: Request, res: Response) => {
  const rows = db.prepare('SELECT * FROM mcp_server WHERE user_id = ? ORDER BY created_at DESC').all(req.user!.userId);
  res.json({ data: rows });
});

// POST /api/mcp-servers
router.post('/', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { name, transport, command, args, env, url, headers, autoReconnect, reconnectInterval, autoConnect, authCredentialId } = req.body || {};
  if (!name || !transport) { res.status(400).json({ error: '名称和传输协议为必填项' }); return; }
  if (denyHostedStdio(req, res, transport)) return;

  const id = uuid();
  const now = Date.now();
  db.prepare(
    'INSERT INTO mcp_server (id, user_id, name, transport, command, args_json, env_json, url, headers_json, auto_reconnect, reconnect_interval, auto_connect, auth_credential_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, name, transport, command || null, JSON.stringify(args || []),
    JSON.stringify(env || {}), url || null, JSON.stringify(headers || {}),
    autoReconnect !== undefined ? (autoReconnect ? 1 : 0) : 1, reconnectInterval || 5000,
    autoConnect ? 1 : 0, authCredentialId || null, now);
  const row = db.prepare('SELECT * FROM mcp_server WHERE id = ?').get(id);
  res.json({ data: row });
});

// PATCH /api/mcp-servers/:id
router.patch('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId) as any;
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }

  const body = req.body || {};
  const nextTransport = body.transport !== undefined ? body.transport : existing.transport;
  if (denyHostedStdio(req, res, nextTransport)) return;
  const sets: string[] = [];
  const vals: any[] = [];
  const pushVal = (col: string, value: unknown) => { sets.push(`${col} = ?`); vals.push(value); };
  if (body.status !== undefined) pushVal('status', body.status ? 1 : 0);
  if (body.name !== undefined) pushVal('name', body.name);
  if (body.transport !== undefined) pushVal('transport', body.transport);
  if (body.command !== undefined) pushVal('command', body.command || null);
  if (body.args !== undefined) pushVal('args_json', JSON.stringify(body.args || []));
  if (body.env !== undefined) pushVal('env_json', JSON.stringify(body.env || {}));
  if (body.url !== undefined) pushVal('url', body.url || null);
  if (body.headers !== undefined) pushVal('headers_json', JSON.stringify(body.headers || {}));
  if (body.autoReconnect !== undefined) pushVal('auto_reconnect', body.autoReconnect ? 1 : 0);
  if (body.reconnectInterval !== undefined) pushVal('reconnect_interval', body.reconnectInterval || 5000);
  if (body.autoConnect !== undefined) pushVal('auto_connect', body.autoConnect ? 1 : 0);
  if (body.authCredentialId !== undefined) pushVal('auth_credential_id', body.authCredentialId || null);
  if (sets.length === 0) { res.json({ data: existing }); return; }
  vals.push(sid);
  db.prepare(`UPDATE mcp_server SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  const row = db.prepare('SELECT * FROM mcp_server WHERE id = ?').get(sid);
  res.json({ data: row });
});

// DELETE /api/mcp-servers/:id
router.delete('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }
  db.prepare('DELETE FROM mcp_server WHERE id = ?').run(sid);
  res.json({ ok: true });
});

// GET /api/mcp-servers/:id/tools
router.get('/:id/tools', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }
  const rows = db.prepare('SELECT * FROM mcp_tool WHERE mcp_server_id = ?').all(sid);
  const tools = (rows as any[]).map((t: any) => ({
    ...t,
    inputSchema: t.input_schema_json ? JSON.parse(t.input_schema_json) : {},
  }));
  res.json({ data: tools });
});

// PUT /api/mcp-servers/:id/tools - 批量覆盖工具列表（连接成功后用）
router.put('/:id/tools', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }

  const tools = req.body?.tools || [];
  const delStmt = db.prepare('DELETE FROM mcp_tool WHERE mcp_server_id = ?');
  const insStmt = db.prepare(
    'INSERT OR REPLACE INTO mcp_tool (id, mcp_server_id, name, description, input_schema_json, alias, remark) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );

  // 保留已有 alias/remark
  const oldRows = db.prepare('SELECT name, alias, remark FROM mcp_tool WHERE mcp_server_id = ?').all(sid) as any[];
  const oldMeta: Record<string, { alias?: string; remark?: string }> = {};
  for (const r of oldRows) {
    if (r.alias || r.remark) oldMeta[r.name] = { alias: r.alias, remark: r.remark };
  }

  const transaction = db.transaction(() => {
    delStmt.run(sid);
    for (const t of tools) {
      const meta = oldMeta[t.name as keyof typeof oldMeta] || {};
      insStmt.run(t.id, sid, t.name, t.description || null,
        JSON.stringify(t.inputSchema || {}),
        meta.alias || null, meta.remark || null);
    }
  });
  transaction();

  res.json({ ok: true });
});

// PATCH /api/mcp-servers/:id/tools/:name - 更新单个工具别名/备注
router.patch('/:id/tools/:name', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const tname = req.params.name;
  const existing = db.prepare('SELECT * FROM mcp_server WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: 'MCP 服务不存在' }); return; }

  const sets: string[] = [];
  const vals: any[] = [];
  if (req.body.alias !== undefined) { sets.push('alias = ?'); vals.push(req.body.alias || null); }
  if (req.body.remark !== undefined) { sets.push('remark = ?'); vals.push(req.body.remark || null); }
  if (sets.length === 0) { res.json({ ok: true }); return; }
  vals.push(sid, tname);
  db.prepare(`UPDATE mcp_tool SET ${sets.join(', ')} WHERE mcp_server_id = ? AND name = ?`).run(...vals);
  res.json({ ok: true });
});

/**
 * 公开回调：由第三方授权服务器通过浏览器重定向触发，带不了 JWT，
 * 因此单独导出并在 index.ts 里先于 /api/mcp-servers 注册。
 * 认证完全依赖一次性 state + PKCE + redirect_uri 来源校验。
 */
export const mcpOAuthCallbackRouter = Router();
mcpOAuthCallbackRouter.get('/callback', async (req: Request, res: Response) => {
  const q = req.query;
  try {
    const result = await completePersonalMcpOAuth({
      state: typeof q.state === 'string' ? q.state : undefined,
      code: typeof q.code === 'string' ? q.code : undefined,
      error: typeof q.error === 'string' ? q.error : undefined,
      currentRedirectUri: `${requestOrigin(req)}${PERSONAL_MCP_OAUTH_CALLBACK_PATH}`,
    });
    // 相对 Location：反代 / 多域名部署下由浏览器补全 origin；query 里不含任何凭证。
    const params = new URLSearchParams({
      mcp_oauth: result.status === 'authorized' ? 'success' : 'denied',
      server: result.serverId,
    });
    res.redirect(302, `/?${params.toString()}`);
  } catch (e: any) {
    res.status(e?.status || 400).json({ error: e?.message || String(e), code: e?.code });
  }
});

export default router;

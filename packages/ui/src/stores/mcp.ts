// MCP store
import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { McpServer, McpTransport, McpTool, McpCredential, McpAccessKey, McpAccessKeyCreated } from '@yan-zhi/shared';
import { getPlatformAdapter, McpClient } from '@yan-zhi/core';
import { uid } from '@yan-zhi/shared';
import { api } from '../api/client';
import { useAuthStore } from './auth';

function rowToServer(r: any): McpServer {
  return {
    id: r.id,
    name: r.name,
    transport: r.transport,
    command: r.command,
    args: r.args_json ? JSON.parse(r.args_json) : [],
    env: r.env_json ? JSON.parse(r.env_json) : {},
    url: r.url,
    headers: r.headers_json ? JSON.parse(r.headers_json) : {},
    status: r.status === 1 ? 'connected' : 'disconnected',
    autoReconnect: !!r.auto_reconnect,
    reconnectInterval: r.reconnect_interval,
    autoConnect: !!r.auto_connect,
  };
}

export const useMcpStore = defineStore('mcp', () => {
  const servers = ref<McpServer[]>([]);
  const tools = ref<Record<string, McpTool[]>>({});
  const resources = ref<Record<string, any[]>>({});
  const prompts = ref<Record<string, any[]>>({});
  const credentials = ref<McpCredential[]>([]);
  const accessKeys = ref<McpAccessKey[]>([]);
  const templates = ref<any[]>([]);
  const connecting = ref('');
  const logs = ref<Record<string, Array<{ time: number; method: string; ok: boolean; msg?: string }>>>({});
  const mcpTestClient = ref<McpClient | null>(null);

  const clients = new Map<string, McpClient>();
  const on = () => useAuthStore().useServerApi;

  function isDesktop() {
    try { return !!getPlatformAdapter().mcp; } catch { return false; }
  }

  function isStdioSupported() {
    try { return !!getPlatformAdapter().mcp?.supportsStdio; } catch { return false; }
  }

  function cancelTest() {
    mcpTestClient.value?.abort();
    mcpTestClient.value = null;
  }

  function mapToolRow(serverId: string, t: any): McpTool {
    return {
      id: t.id, mcpServerId: serverId,
      name: t.name, description: t.description,
      alias: t.alias || undefined,
      remark: t.remark || undefined,
      enabled: t.enabled !== 0 && t.enabled !== false,
      inputSchema: t.inputSchema || (t.input_schema_json ? JSON.parse(t.input_schema_json) : {}),
    };
  }

  async function loadServers() {
    if (on()) {
      const r = await api.get<any[]>('/mcp-servers');
      if ('data' in r) servers.value = (r.data as any[]).map(rowToServer);
      for (const s of servers.value) {
        try {
          const tr = await api.get<any[]>(`/mcp-servers/${s.id}/tools`);
          if ('data' in tr) tools.value[s.id] = (tr.data as any[]).map((t: any) => mapToolRow(s.id, t));
        } catch {
          if (!tools.value[s.id]) tools.value[s.id] = [];
        }
      }
      for (const s of servers.value) {
        if (s.autoConnect) {
          connect(s.id).catch(() => {});
        }
      }
      return;
    }
    const adapter = getPlatformAdapter();
    const rows = await adapter.db.query<any>('SELECT * FROM mcp_server ORDER BY created_at DESC');
    servers.value = rows.map(rowToServer);
    for (const s of servers.value) {
      const toolRows = await adapter.db.query<any>('SELECT * FROM mcp_tool WHERE mcp_server_id = ?', [s.id]);
      tools.value[s.id] = toolRows.map((t: any) => ({
        id: t.id, mcpServerId: s.id,
        name: t.name, description: t.description,
        alias: t.alias || undefined,
        remark: t.remark || undefined,
        enabled: t.enabled !== 0,
        inputSchema: t.input_schema_json ? JSON.parse(t.input_schema_json) : {},
      }));
    }
    const autoConnects = servers.value.filter(s => s.autoConnect).map(s =>
      connect(s.id).catch(() => {})
    );
    if (autoConnects.length > 0) Promise.allSettled(autoConnects);
  }

  async function addServer(data: {
    name: string; transport: McpTransport;
    command?: string; args?: string[]; env?: Record<string, string>;
    url?: string; headers?: Record<string, string>;
    autoReconnect?: boolean; reconnectInterval?: number; autoConnect?: boolean;
    authCredentialId?: string | null;
  }): Promise<McpServer> {
    if (on()) {
      const r = await api.post<any>('/mcp-servers', data);
      if ('data' in r) {
        const s = rowToServer(r.data);
        s.authCredentialId = (r.data as any).auth_credential_id || null;
        servers.value.unshift(s);
        return s;
      }
      throw new Error('添加 MCP 服务失败');
    }
    const adapter = getPlatformAdapter();
    const id = uid('mcp_');
    const row: any[] = [
      id, data.name, data.transport, data.command || null,
      data.args ? JSON.stringify(data.args) : '[]',
      data.env ? JSON.stringify(data.env) : '{}',
      data.url || null,
      data.headers ? JSON.stringify(data.headers) : '{}',
      0, data.autoReconnect !== false ? 1 : 0, data.reconnectInterval || 5000,
      data.autoConnect ? 1 : 0, data.authCredentialId || null, Date.now(),
    ];
    await adapter.db.exec(
      'INSERT INTO mcp_server (id, name, transport, command, args_json, env_json, url, headers_json, status, auto_reconnect, reconnect_interval, auto_connect, auth_credential_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      row,
    );
    const server: McpServer = {
      id, name: data.name, transport: data.transport,
      command: data.command, args: data.args || [], env: data.env || {},
      url: data.url, headers: data.headers || {},
      status: 'disconnected', autoReconnect: data.autoReconnect !== false,
      reconnectInterval: data.reconnectInterval || 5000, autoConnect: data.autoConnect !== false,
      authCredentialId: data.authCredentialId || null,
    };
    servers.value.unshift(server);
    return server;
  }

  async function updateServer(id: string, data: {
    name?: string; transport?: McpTransport;
    command?: string; args?: string[]; env?: Record<string, string>;
    url?: string; headers?: Record<string, string>;
    autoReconnect?: boolean; reconnectInterval?: number; autoConnect?: boolean;
  }): Promise<void> {
    const idx = servers.value.findIndex(s => s.id === id);
    if (idx === -1) return;
    if (on()) {
      await api.patch(`/mcp-servers/${id}`, data);
      await loadServers();
      return;
    }
    const adapter = getPlatformAdapter();
    await adapter.db.exec(
      `UPDATE mcp_server SET name=?, transport=?, command=?, args_json=?, env_json=?, url=?, headers_json=?,
       auto_reconnect=?, reconnect_interval=?, auto_connect=? WHERE id=?`,
      [
        data.name ?? servers.value[idx].name,
        data.transport ?? servers.value[idx].transport,
        data.command ?? servers.value[idx].command,
        data.args ? JSON.stringify(data.args) : JSON.stringify(servers.value[idx].args),
        data.env ? JSON.stringify(data.env) : JSON.stringify(servers.value[idx].env),
        data.url ?? servers.value[idx].url,
        data.headers ? JSON.stringify(data.headers) : JSON.stringify(servers.value[idx].headers),
        data.autoReconnect !== undefined ? (data.autoReconnect ? 1 : 0) : (servers.value[idx].autoReconnect ? 1 : 0),
        data.reconnectInterval ?? servers.value[idx].reconnectInterval,
        data.autoConnect !== undefined ? (data.autoConnect ? 1 : 0) : (servers.value[idx].autoConnect ? 1 : 0),
        id,
      ]
    );
    await loadServers();
  }

  async function deleteServer(id: string) {
    await disconnect(id);
    if (on()) {
      await api.delete(`/mcp-servers/${id}`);
    } else {
      const adapter = getPlatformAdapter();
      await adapter.db.exec('DELETE FROM mcp_tool WHERE mcp_server_id = ?', [id]);
      await adapter.db.exec('DELETE FROM mcp_server WHERE id = ?', [id]);
    }
    await loadServers();
  }

  async function connect(id: string): Promise<{ ok: boolean; msg: string }> {
    const s = servers.value.find((x) => x.id === id);
    if (!s) return { ok: false, msg: '服务不存在' };

    // 服务端模式：连接由后端持有（前端关闭后 mcp_* 工具依然可用）
    if (on()) {
      connecting.value = id;
      try {
        const r = await api.post<any>(`/mcp-servers/${id}/connect`);
        if ('error' in r) throw new Error(r.error);
        // 后端连接成功后已把工具清单同步进 DB，重新拉取即可
        const tr = await api.get<any[]>(`/mcp-servers/${id}/tools`);
        if ('data' in tr) tools.value[id] = (tr.data as any[]).map((t: any) => mapToolRow(id, t));
        const rr = await api.get<any[]>(`/mcp-servers/${id}/resources`).catch(() => null);
        resources.value[id] = (rr && 'data' in rr ? (rr.data as any[]) : []) || [];
        const pr = await api.get<any[]>(`/mcp-servers/${id}/prompts`).catch(() => null);
        prompts.value[id] = (pr && 'data' in pr ? (pr.data as any[]) : []) || [];
        const idx = servers.value.findIndex((x) => x.id === id);
        if (idx !== -1) servers.value[idx] = { ...servers.value[idx], status: 'connected' };
        addLog(id, 'connect', true);
        return { ok: true, msg: `连接成功，${tools.value[id]?.length || 0} 个工具` };
      } catch (e: any) {
        const idx = servers.value.findIndex((x) => x.id === id);
        if (idx !== -1) servers.value[idx] = { ...servers.value[idx], status: 'disconnected' };
        addLog(id, 'connect', false, e?.message);
        return { ok: false, msg: e?.message || '连接失败' };
      } finally {
        connecting.value = '';
      }
    }

    // 本地模式（未登录）：前端直连
    if (clients.has(id)) return { ok: true, msg: '已连接' };
    connecting.value = id;
    try {
      const client = new McpClient(s);
      await client.connect();
      clients.set(id, client);
      const list = await client.listTools();
      if (!list || list.length === 0) {
        const existing = tools.value[id];
        if (existing && existing.length > 0) {
          clients.delete(id);
          try { await client.disconnect(); } catch {}
          return { ok: true, msg: `已连接但工具列表为空，保留 ${existing.length} 个缓存工具` };
        }
      }
      tools.value[id] = list || [];
      try { resources.value[id] = await client.listResources(); } catch { resources.value[id] = []; }
      try { prompts.value[id] = await client.listPrompts(); } catch { prompts.value[id] = []; }
      if (list && list.length > 0) {
        const adapter = getPlatformAdapter();
        // 保留已有 alias/remark/enabled
        const oldRows = await adapter.db.query<any>('SELECT name, alias, remark, enabled FROM mcp_tool WHERE mcp_server_id = ?', [id]);
        const oldMeta: Record<string, { alias?: string; remark?: string; enabled?: number }> = {};
        for (const r of oldRows) oldMeta[r.name] = { alias: r.alias, remark: r.remark, enabled: r.enabled };
        await adapter.db.exec('DELETE FROM mcp_tool WHERE mcp_server_id = ?', [id]);
        for (const t of list) {
          const meta = oldMeta[t.name] || {};
          await adapter.db.exec(
            'INSERT INTO mcp_tool (id, mcp_server_id, name, description, input_schema_json, alias, remark, enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [uid('mt_'), id, t.name, t.description || null, JSON.stringify(t.inputSchema), meta.alias || null, meta.remark || null, meta.enabled ?? 1],
          );
        }
      }
      const adapter = getPlatformAdapter();
      await adapter.db.exec('UPDATE mcp_server SET status = ? WHERE id = ?', [1, id]);
      const idx = servers.value.findIndex((x) => x.id === id);
      if (idx !== -1) servers.value[idx] = { ...servers.value[idx], status: 'connected' };
      addLog(id, 'connect', true);
      return { ok: true, msg: `连接成功，${list.length} 个工具` };
    } catch (e: any) {
      let msg = e?.message || '连接失败';
      if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
        msg = '网络请求失败，请检查 URL 是否正确或服务器是否允许跨域访问（CORS）';
      }
      // 连接失败时更新状态为 disconnected
      const idx = servers.value.findIndex((x) => x.id === id);
      if (idx !== -1) servers.value[idx] = { ...servers.value[idx], status: 'disconnected' };
      const adapter = getPlatformAdapter();
      adapter.db.exec('UPDATE mcp_server SET status = ? WHERE id = ?', [0, id]).catch(() => {});
      addLog(id, 'connect', false, e?.message);
      return { ok: false, msg };
    } finally {
      connecting.value = '';
    }
  }

  async function updateToolMeta(serverId: string, toolName: string, meta: { alias?: string; remark?: string }) {
    const list = tools.value[serverId];
    if (!list) return;
    const idx = list.findIndex(t => t.name === toolName);
    if (idx < 0) return;

    const aliased = { ...list[idx], ...meta };
    if (!meta.alias) delete aliased.alias;
    if (!meta.remark) delete aliased.remark;
    list[idx] = aliased;

    if (on()) {
      await api.patch(`/mcp-servers/${serverId}/tools/${encodeURIComponent(toolName)}`, meta).catch(() => {});
    } else {
      const adapter = getPlatformAdapter();
      const sets: string[] = [];
      const vals: any[] = [];
      if (meta.alias !== undefined) { sets.push('alias = ?'); vals.push(meta.alias || null); }
      if (meta.remark !== undefined) { sets.push('remark = ?'); vals.push(meta.remark || null); }
      if (sets.length > 0) {
        vals.push(serverId, toolName);
        await adapter.db.exec(`UPDATE mcp_tool SET ${sets.join(', ')} WHERE mcp_server_id = ? AND name = ?`, vals);
      }
    }
  }

  async function setToolEnabled(serverId: string, toolName: string, enabled: boolean) {
    const list = tools.value[serverId];
    if (!list) return;
    const idx = list.findIndex(t => t.name === toolName);
    if (idx >= 0) list[idx] = { ...list[idx], enabled };
    if (on()) {
      await api.patch(`/mcp-servers/${serverId}/tools/${encodeURIComponent(toolName)}`, { enabled }).catch(() => {});
    } else {
      const adapter = getPlatformAdapter();
      await adapter.db.exec('UPDATE mcp_tool SET enabled = ? WHERE mcp_server_id = ? AND name = ?', [enabled ? 1 : 0, serverId, toolName]);
    }
  }

  async function disconnect(id: string) {
    if (on()) {
      await api.post(`/mcp-servers/${id}/disconnect`).catch(() => {});
    } else {
      const client = clients.get(id);
      if (client) { try { await client.disconnect(); } catch {} clients.delete(id); }
      const adapter = getPlatformAdapter();
      await adapter.db.exec('UPDATE mcp_server SET status = ? WHERE id = ?', [0, id]);
    }
    const idx = servers.value.findIndex((x) => x.id === id);
    if (idx !== -1) servers.value[idx] = { ...servers.value[idx], status: 'disconnected' };
  }

  async function testServerConfig(config: any): Promise<{ ok: boolean; msg: string; tools?: any[]; durationMs?: number }> {
    // 服务端模式：测试也由后端执行（可测 stdio，且不受浏览器 CORS 限制）
    if (on()) {
      const r = await api.post<any>('/mcp-servers/test', config);
      if ('data' in r) return r.data;
      return { ok: false, msg: (r as any).error || '连接失败' };
    }
    const start = Date.now();
    const temp = { id: '_tmp', name: '_tmp', transport: config.transport, command: config.command, args: config.args || [], env: config.env || {}, url: config.url, headers: config.headers || {}, status: 'disconnected' as const, autoReconnect: false, reconnectInterval: 5000, autoConnect: false };
    const client = new McpClient(temp);
    mcpTestClient.value = client;
    try {
      await client.connect();
      const tools = await client.listTools();
      return { ok: true, msg: `连接成功，${tools.length} 个工具`, tools, durationMs: Date.now() - start };
    } catch (e: any) {
      let msg = e?.message || '连接失败';
      if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
        msg = '网络请求失败，请检查 URL 是否正确或服务端是否允许跨域（CORS）。提示：浏览器端连接 SSE 服务通常需要服务端配置 CORS 头。';
      }
      return { ok: false, msg, durationMs: Date.now() - start };
    } finally {
      try { await client.disconnect(); } catch {}
      mcpTestClient.value = null;
    }
  }

  /**
   * 依赖预检（P3b）：探测 command 是否存在 + 给出安装计划（体积 → 静默/确认）。
   *
   * ★ 为什么要在「测试连接」之前单独跑：测试连接失败时，用户看到的是
   *   「连接失败」（spawn ENOENT 之类的底层错误），无从判断是**命令没装**
   *   还是配置写错。预检把原因说清（含是否是 npx/uvx 这类自动拉包型启动器），
   *   并顺带告知「装它要不要先问用户」（体积策略）。
   * ★ 只在服务端模式可用：浏览器端没有 child_process，直接返回 null 让 UI 跳过。
   */
  async function precheckServer(command: string, args?: string[]): Promise<{
    probe: { command: string; available: boolean; autoPull: boolean; hint: string; resolvedPath: string | null };
    plan: { decision: 'silent' | 'confirm' | 'manual'; estimatedBytes: number | null; reason: string; action: string } | null;
  } | null> {
    if (!on()) return null;
    if (!String(command || '').trim()) return null;
    const r = await api.post<any>('/mcp-servers/precheck', { command, args: args || [] });
    if ('data' in r) return r.data;
    return null;
  }

  async function callTool(serverId: string, toolName: string, args: unknown): Promise<{ ok: true; result: unknown } | { ok: false; msg: string }> {
    const start = Date.now();
    if (on()) {
      const r = await api.post<any>(`/mcp-servers/${serverId}/call`, { toolName, args });
      if ('data' in r) {
        const d = r.data as any;
        if (d.ok) {
          addLog(serverId, `tools/call:${toolName}`, true, `${Date.now() - start}ms`);
          return { ok: true, result: d.result };
        }
        addLog(serverId, `tools/call:${toolName}`, false, d.msg);
        return { ok: false, msg: d.msg };
      }
      addLog(serverId, `tools/call:${toolName}`, false, (r as any).error);
      return { ok: false, msg: (r as any).error };
    }
    const c = clients.get(serverId);
    if (!c) return { ok: false, msg: '服务未连接' };
    try {
      const r = await c.callTool(toolName, args);
      addLog(serverId, `tools/call:${toolName}`, true, `${Date.now() - start}ms`);
      return { ok: true, result: r };
    } catch (e: any) {
      addLog(serverId, `tools/call:${toolName}`, false, e?.message);
      return { ok: false, msg: e?.message };
    }
  }

  async function readResource(serverId: string, uri: string) {
    if (on()) {
      const r = await api.post<any[]>(`/mcp-servers/${serverId}/resource-read`, { uri });
      if ('data' in r) {
        addLog(serverId, `resources/read:${uri}`, true);
        return { ok: true, contents: r.data };
      }
      addLog(serverId, `resources/read:${uri}`, false, (r as any).error);
      return { ok: false, msg: (r as any).error };
    }
    const c = clients.get(serverId);
    if (!c) return { ok: false, msg: '服务未连接' };
    try {
      const r = await c.readResource(uri);
      addLog(serverId, `resources/read:${uri}`, true);
      return { ok: true, contents: r };
    } catch (e: any) {
      addLog(serverId, `resources/read:${uri}`, false, e?.message);
      return { ok: false, msg: e?.message };
    }
  }

  async function getPrompt(serverId: string, name: string, args?: Record<string, string>) {
    if (on()) {
      const r = await api.post<any>(`/mcp-servers/${serverId}/prompt-get`, { name, args });
      if ('data' in r) {
        addLog(serverId, `prompts/get:${name}`, true);
        return { ok: true, result: r.data };
      }
      addLog(serverId, `prompts/get:${name}`, false, (r as any).error);
      return { ok: false, msg: (r as any).error };
    }
    const c = clients.get(serverId);
    if (!c) return { ok: false, msg: '服务未连接' };
    try {
      const r = await c.getPrompt(name, args);
      addLog(serverId, `prompts/get:${name}`, true);
      return { ok: true, result: r };
    } catch (e: any) {
      addLog(serverId, `prompts/get:${name}`, false, e?.message);
      return { ok: false, msg: e?.message };
    }
  }

  // ===== MCP 凭证/令牌保险库 =====
  async function loadCredentials() {
    if (!on()) { credentials.value = []; return; }
    const r = await api.get<any[]>('/mcp-credentials');
    if ('data' in r) credentials.value = r.data as McpCredential[];
  }

  async function createCredential(data: {
    name: string; scheme: 'bearer' | 'raw'; target: 'header' | 'env';
    key?: string; secret: string;
  }): Promise<McpCredential> {
    const r = await api.post<any>('/mcp-credentials', data);
    if ('data' in r) {
      const c = r.data as McpCredential;
      const idx = credentials.value.findIndex((x) => x.id === c.id);
      if (idx === -1) credentials.value.unshift(c); else credentials.value[idx] = c;
      return c;
    }
    throw new Error('创建凭证失败');
  }

  async function generateCredentialToken(bytes?: number): Promise<string> {
    const r = await api.post<any>('/mcp-credentials/generate', { bytes });
    if ('data' in r && r.data?.token) return r.data.token;
    throw new Error('生成令牌失败');
  }

  async function revealCredential(id: string): Promise<string> {
    const r = await api.get<any>(`/mcp-credentials/${id}/secret`);
    if ('data' in r && r.data?.secret) return r.data.secret;
    throw new Error('查看凭证失败');
  }

  async function deleteCredential(id: string) {
    await api.delete(`/mcp-credentials/${id}`);
    credentials.value = credentials.value.filter((c) => c.id !== id);
  }

  // ===== 入站 MCP 访问凭证（对外签发，绑定到当前用户） =====
  async function loadAccessKeys() {
    if (!on()) { accessKeys.value = []; return; }
    const r = await api.get<any[]>('/mcp-access-keys');
    if ('data' in r) accessKeys.value = r.data as McpAccessKey[];
  }

  async function createAccessKey(name: string, expiresInDays?: number): Promise<McpAccessKeyCreated> {
    const r = await api.post<any>('/mcp-access-keys', { name, expiresInDays });
    if ('data' in r) {
      const k = r.data as McpAccessKeyCreated;
      const idx = accessKeys.value.findIndex((x) => x.id === k.id);
      if (idx === -1) accessKeys.value.unshift(k); else accessKeys.value[idx] = k;
      return k;
    }
    throw new Error('签发访问凭证失败');
  }

  async function revokeAccessKey(id: string) {
    await api.delete(`/mcp-access-keys/${id}`);
    accessKeys.value = accessKeys.value.filter((k) => k.id !== id);
  }

  // ===== 连接器市场：内置模板目录 + 个人连接器 OAuth 2.1（仅服务端模式） =====
  async function loadTemplates(): Promise<any[]> {
    if (!on()) return templates.value;
    const r = await api.get<any[]>('/mcp-servers/templates');
    if ('data' in r) templates.value = (r.data as any[]) || [];
    return templates.value;
  }

  /** 发起 OAuth 授权，返回 authorize URL 由前端新窗口打开。 */
  async function startOAuth(serverId: string): Promise<string> {
    const r = await api.post<any>(`/mcp-servers/${serverId}/oauth/start`, {});
    if ('data' in r && r.data?.authorizationUrl) return r.data.authorizationUrl;
    throw new Error((r as any).error || '授权发起失败，请稍后重试');
  }

  async function oauthStatus(serverId: string): Promise<{ status: string; message: string }> {
    const r = await api.get<any>(`/mcp-servers/${serverId}/oauth/status`);
    if ('data' in r) {
      return { status: String(r.data?.status || 'not_authorized'), message: String(r.data?.message || '') };
    }
    return { status: 'unknown', message: (r as any).error || '授权状态查询失败' };
  }

  async function revokeOAuth(serverId: string): Promise<void> {
    await api.post(`/mcp-servers/${serverId}/oauth/revoke`, {});
  }

  /**
   * 从社区 mcpServers JSON 批量导入（仅服务端模式）。
   * 兼容 awesome-mcp-servers / Claude Desktop / Cursor 配置格式；同名服务由后端跳过。
   */
  async function importServers(config: string): Promise<{
    created: number; skipped: string[]; errors: Array<{ name: string; error: string }>;
  }> {
    if (!on()) throw new Error('本地/离线模式不支持批量导入，请登录后使用');
    const r = await api.post<any>('/mcp-servers/import', { config });
    if ('data' in r) {
      const d = r.data || {};
      await loadServers();
      return {
        created: Array.isArray(d.created) ? d.created.length : 0,
        skipped: Array.isArray(d.skipped) ? d.skipped : [],
        errors: Array.isArray(d.errors) ? d.errors : [],
      };
    }
    throw new Error((r as any).error || '导入失败');
  }

  function addLog(serverId: string, method: string, ok: boolean, msg?: string) {
    if (!logs.value[serverId]) logs.value[serverId] = [];
    logs.value[serverId].unshift({ time: Date.now(), method, ok, msg });
    if (logs.value[serverId].length > 100) logs.value[serverId].pop();
  }

  function getLogs(serverId: string) {
    return logs.value[serverId] || [];
  }

  return {
    servers, tools, resources, prompts, connecting, credentials, accessKeys, templates,
    loadServers, addServer, updateServer, deleteServer,
    connect, disconnect, updateToolMeta, setToolEnabled, callTool, readResource, getPrompt,
    testServerConfig, precheckServer, cancelTest, getLogs, isDesktop, isStdioSupported,
    loadCredentials, createCredential, generateCredentialToken, revealCredential, deleteCredential,
    loadAccessKeys, createAccessKey, revokeAccessKey,
    loadTemplates, startOAuth, oauthStatus, revokeOAuth, importServers,
  };
});

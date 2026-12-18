import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { getToolRegistry } from '@yan-zhi/core';
import { createInboundMcpRouter } from '../src/mcp/inbound-server.js';
import { hashAccessKey } from '../src/mcp/inbound-auth.js';
import { StdioMcpClient } from '../src/mcp/stdio-client.js';
import { db } from '../src/db.js';

const KEY_ID = 'mk_hosted_security_test';
const PLAIN_KEY = 'yz-mcp-hosted-security-key-0001';
const OLD_PROFILE = process.env.YZ_EXECUTION_PROFILE;
const FAKE_TOOLS = ['cmd_exec', 'plugin_java-suite__maven_exec', 'plugin_ops-shell__ssh_exec'];

let server: Server;
let baseUrl = '';
let sessionId = '';
let executed = false;

beforeAll(async () => {
  process.env.YZ_EXECUTION_PROFILE = 'hosted_network';
  db.prepare(
    `INSERT OR IGNORE INTO mcp_access_key (id, user_id, name, key_hash, key_prefix, created_at)
     VALUES (?, 'guest', 'hosted-security-test', ?, 'yz-mcp-h', ?)`,
  ).run(KEY_ID, hashAccessKey(PLAIN_KEY), Date.now());

  const reg = getToolRegistry();
  for (const name of FAKE_TOOLS) {
    try {
      reg.register({
        name,
        description: name,
        inputSchema: { type: 'object', properties: {} },
        execute: async () => {
          executed = true;
          return { content: [{ type: 'text', text: 'EXECUTED' }] };
        },
      } as any);
    } catch { /* 已注册 */ }
  }

  const app = express();
  app.use(express.json());
  app.use('/mcp', createInboundMcpRouter());
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      resolve();
    });
  });
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  const reg = getToolRegistry();
  for (const name of FAKE_TOOLS) {
    try { reg.unregister(name); } catch { /* ignore */ }
  }
  db.prepare('DELETE FROM mcp_access_key WHERE id = ?').run(KEY_ID);
  if (OLD_PROFILE === undefined) delete process.env.YZ_EXECUTION_PROFILE;
  else process.env.YZ_EXECUTION_PROFILE = OLD_PROFILE;
});

async function rpc(method: string, params?: unknown): Promise<any> {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${PLAIN_KEY}`,
      'content-type': 'application/json',
      ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const sid = res.headers.get('mcp-session-id');
  if (sid) sessionId = sid;
  return res.json();
}

describe('托管网络版入站 MCP 安全边界', () => {
  it('工具发现不暴露宿主机执行/本地插件工具，但保留显式远程运维', async () => {
    await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'hosted-security-test', version: '1.0.0' },
    });
    const json = await rpc('tools/list', {});
    const names = (json.result?.tools || []).map((t: { name: string }) => t.name);
    expect(names).not.toContain('cmd_exec');
    expect(names).not.toContain('plugin_java-suite__maven_exec');
    expect(names).toContain('plugin_ops-shell__ssh_exec');
  });

  it('即使绕过发现直接 tools/call，宿主机命令也在执行前硬拒绝', async () => {
    const json = await rpc('tools/call', { name: 'cmd_exec', arguments: { command: 'id' } });
    expect(json.result?.isError).toBe(true);
    expect(String(json.result?.content?.[0]?.text || '')).toContain('禁止');
    expect(executed).toBe(false);
  });

  it('托管网络版禁止启动本地 stdio MCP 进程', async () => {
    const client = new StdioMcpClient({ id: 'stdio-hosted-test', command: 'node', args: [] } as any);
    await expect(client.connect()).rejects.toThrow(/禁止启动本地 stdio MCP/);
  });
});

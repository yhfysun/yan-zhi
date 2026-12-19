// 入站 MCP 端到端测试（Task 5.1 扩展：游戏制作工具以 MCP 形态暴露给外部 Agent）
// 链路：访问凭证 → initialize → tools/list（含 plugin_game-studio__* 前缀工具）→
//       tools/call 真实创建工程 → 列表可查。
// 与 index.ts 的 syncPluginTools 同语义：插件工具以 plugin_<pluginId>__<name> 前缀进全局注册表。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { getToolRegistry } from '@yan-zhi/core';
import { createInboundMcpRouter } from '../src/mcp/inbound-server.js';
import { hashAccessKey } from '../src/mcp/inbound-auth.js';
import { db } from '../src/db.js';
import { registerGameProjectTools } from '../src/plugins/game-studio/tools.js';
import { deleteGameProject, getGameProject, listGameProjects } from '../src/services/game-project-store.js';

const KEY_ID = 'mk_game_tools_test';
const PLAIN_KEY = 'yz-mcp-game-test-key-0001';
const PREFIX = 'plugin_game-studio__';

let server: Server;
let baseUrl = '';
let createdProjectId = '';

beforeAll(async () => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run('guest', 'guest', '!test-no-login', 0);
  db.prepare(
    `INSERT OR IGNORE INTO mcp_access_key (id, user_id, name, key_hash, key_prefix, created_at)
     VALUES (?, 'guest', 'game-tools-test', ?, 'yz-mcp-g', ?)`,
  ).run(KEY_ID, hashAccessKey(PLAIN_KEY), Date.now());

  // 与 index.ts 的 syncPluginTools 同语义：插件工具以 plugin_<id>__<name> 注册进全局注册表
  const pluginTools: Array<{ name: string; tool: any }> = [];
  registerGameProjectTools({
    registerTool: (tool: any) => {
      pluginTools.push({ name: tool.name, tool });
      return { dispose: () => {} };
    },
  } as never);
  const reg = getToolRegistry();
  for (const { name, tool } of pluginTools) {
    try {
      reg.register({ ...tool, name: `${PREFIX}${name}` });
    } catch { /* 已注册跳过 */ }
  }

  const app = express();
  app.use(express.json({ limit: '32mb' }));
  app.use('/mcp', createInboundMcpRouter());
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
  const reg = getToolRegistry();
  for (const name of reg.names().filter((n) => n.startsWith(PREFIX))) reg.unregister(name);
  db.prepare('DELETE FROM mcp_access_key WHERE id = ?').run(KEY_ID);
  if (createdProjectId) deleteGameProject(createdProjectId);
});

const AUTH = { authorization: `Bearer ${PLAIN_KEY}`, 'content-type': 'application/json' };
let sessionId = '';

async function rawRpc(method: string, params?: unknown, withAuth = true): Promise<{ status: number; json: any; sessionId?: string }> {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      ...(withAuth ? AUTH : { 'content-type': 'application/json' }),
      ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const sid = res.headers.get('mcp-session-id');
  if (sid) sessionId = sid;
  return { status: res.status, json: await res.json().catch(() => null), sessionId: sid ?? undefined };
}

async function rpc(method: string, params?: unknown): Promise<{ status: number; json: any }> {
  const { status, json } = await rawRpc(method, params);
  return { status, json };
}

describe('入站 MCP：游戏制作工具（外部 Agent 直连）', () => {
  it('无凭证 401', async () => {
    sessionId = '';
    const { status } = await rawRpc('tools/list', {}, false);
    expect(status).toBe(401);
  });

  it('initialize 建立会话（Streamable HTTP 协议）', async () => {
    sessionId = '';
    const { status, sessionId: sid } = await rawRpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'yz-mcp-test', version: '0.0.1' },
    });
    expect(status).toBe(200);
    expect(sid).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('tools/list 包含全部 31 个游戏工具（plugin_game-studio__ 前缀）', async () => {
    const { status, json } = await rpc('tools/list');
    expect(status).toBe(200);
    const names: string[] = (json.result?.tools ?? []).map((t: { name: string }) => t.name);
    const gameTools = names.filter((n) => n.startsWith(PREFIX));
    expect(gameTools.length).toBe(31);
    for (const expected of [
      'game_project_list', 'game_project_create', 'game_project_import', 'game_project_write_files',
      'game_project_validate', 'game_project_ground_truth', 'game_project_verify', 'game_project_arena', 'game_project_playtest', 'game_template_remix',
      'game_project_export', 'game_project_build', 'external_engines_detect',
      'game_toolchain_detect', 'game_target_list', 'game_target_configure',
      'game_target_upload', 'game_platform_connection_list', 'game_platform_resource_sync', 'game_target_auto_configure',
      'game_ad_mock_test', 'game_asset_register', 'game_asset_audit', 'game_steam_build_check',
    ]) {
      expect(names).toContain(`${PREFIX}${expected}`);
    }
  });

  it('tools/call 真实创建工程并可在列表查到', async () => {
    const { status, json } = await rpc('tools/call', {
      name: `${PREFIX}game_project_create`,
      arguments: { title: 'MCP 创建的游戏', orientation: 'portrait', requestId: 'mcp-req-1' },
    });
    expect(status).toBe(200);
    expect(json.result?.isError).toBeFalsy();
    const payload = JSON.parse(json.result.content[0].text);
    createdProjectId = payload.project.id;
    expect(payload.project.orientation).toBe('portrait');
    expect(payload.project.currentRevision).toBe(1);
    expect(listGameProjects('guest').some((p) => p.id === createdProjectId)).toBe(true);

    // 通过 MCP 读取工程
    const got = await rpc('tools/call', {
      name: `${PREFIX}game_project_get`,
      arguments: { projectId: createdProjectId },
    });
    const gotPayload = JSON.parse(got.json.result.content[0].text);
    expect(gotPayload.project.id).toBe(createdProjectId);
    expect(gotPayload.files.some((f: { path: string }) => f.path === 'src/main.js')).toBe(true);
  });

  it('tools/call 校验工具产出真实诊断', async () => {
    const { json } = await rpc('tools/call', {
      name: `${PREFIX}game_project_validate`,
      arguments: { projectId: createdProjectId },
    });
    const payload = JSON.parse(json.result.content[0].text);
    expect(payload.ok).toBe(true);
    expect(payload.evidenceId).toMatch(/^ge_/);
    expect(getGameProject(createdProjectId)).not.toBeNull();
  });
});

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
let adminToken = '';

async function request(path: string, token: string) {
  return fetch(`${baseUrl}${path}`, { headers: { authorization: `Bearer ${token}` } });
}

beforeAll(async () => {
  process.env.YZ_TEST_FORCE_SQLJS = '1';
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'yz-llm-logs-perm-'));
  process.env.YZ_AUTH_MODE = 'multi';
  process.env.JWT_SECRET = 'llm-logs-permissions-secret';

  const { db } = await import('../src/db.js');
  const { issueAuthToken } = await import('../src/auth.js');
  const { seedRbac, ADMIN_ROLE_ID } = await import('../src/rbac.js');
  const { default: llmLogsRoutes } = await import('../src/routes/llm-logs.js');
  seedRbac();
  const now = Date.now();
  const member = 'logs_member';
  const other = 'logs_other';
  const admin = 'logs_admin';
  for (const [id, username] of [[member, 'logs_member'], [other, 'logs_other'], [admin, 'logs_admin']] as const) {
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, display_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, username, username, 'x', now, now);
  }
  db.prepare('INSERT OR IGNORE INTO user_role (user_id, role_id, created_at) VALUES (?, ?, ?)').run(admin, ADMIN_ROLE_ID, now);
  memberToken = issueAuthToken(member, 'logs_member');
  adminToken = issueAuthToken(admin, 'logs_admin');
  for (const [id, owner] of [['conv_member_for_logs', member], ['conv_other_for_logs', other]] as const) {
    db.prepare(
      'INSERT OR REPLACE INTO conversation (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(id, owner, `会话-${owner}`, now, now);
  }
  for (const [id, conv, owner, content] of [
    ['msg_member_for_logs', 'conv_member_for_logs', member, '自己的内容'],
    ['msg_other_for_logs', 'conv_other_for_logs', other, '别人的内容'],
  ] as const) {
    db.prepare(
      `INSERT OR REPLACE INTO message (id, conversation_id, user_id, role, content, tokens, created_at)
       VALUES (?, ?, ?, 'assistant', ?, 10, ?)`,
    ).run(id, conv, owner, content, now);
  }

  const app = express();
  app.use(express.json());
  app.use('/api/llm', llmLogsRoutes);
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('LLM 交互日志权限', () => {
  it('普通成员不能读取全局日志、筛选选项和跨用户汇总', async () => {
    for (const path of ['/api/llm/logs', '/api/llm/logs/options', '/api/llm/logs/stats?by=user', '/api/llm/logs/overview']) {
      const res = await request(path, memberToken);
      expect(res.status, path).toBe(403);
    }
  });

  it('平台管理员可以读取全局日志', async () => {
    const res = await request('/api/llm/logs', adminToken);
    expect(res.status).toBe(200);
  });

  it('普通成员只能读取自己的消息详情与全文，不能按 ID 越权访问他人消息', async () => {
    expect((await request('/api/llm/logs/msg_member_for_logs/detail', memberToken)).status).toBe(200);
    expect((await request('/api/llm/logs/msg_other_for_logs/detail', memberToken)).status).toBe(403);
    expect((await request('/api/llm/logs/message/msg_member_for_logs/content', memberToken)).status).toBe(200);
    expect((await request('/api/llm/logs/message/msg_other_for_logs/content', memberToken)).status).toBe(403);
  });

  it('普通成员不能通过会话轨迹接口越权读取他人会话', async () => {
    expect((await request('/api/llm/trajectory?conversationId=conv_member_for_logs', memberToken)).status).toBe(200);
    expect((await request('/api/llm/trajectory?conversationId=conv_other_for_logs', memberToken)).status).toBe(403);
    expect((await request('/api/llm/trajectory/summary?conversationId=conv_member_for_logs', memberToken)).status).toBe(200);
    expect((await request('/api/llm/trajectory/summary?conversationId=conv_other_for_logs', memberToken)).status).toBe(403);
    expect((await request('/api/llm/trajectory?conversationId=conv_other_for_logs', adminToken)).status).toBe(200);
  });
});

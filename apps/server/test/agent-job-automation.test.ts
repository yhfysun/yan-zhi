import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db.js';
import '../src/rbac.js';
import { createRuntimeNode } from '../src/enterprise/runtime.js';
import { setAgentRuntimeBinding } from '../src/services/agent-jobs.js';
import { runScheduledTask } from '../src/services/scheduled-tasks.js';
import hooksRouter from '../src/routes/hooks.js';

const USER = 'guest';
const AGENT = 'a_agent_job_automation';

let server: Server | null = null;
let base = '';

beforeAll(async () => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER, 'guest', '', Date.now());
  db.prepare(
    `INSERT OR IGNORE INTO agent
      (id, user_id, name, description, system_prompt, type, builtin_tool_ids, sub_agent_ids,
       skill_ids, is_default, is_public, is_builtin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'harness', '[]', '[]', '[]', 0, 1, 0, ?, ?)`,
  ).run(AGENT, USER, '自动化 AI 同事', '自动触发测试', '你是测试执行器', Date.now(), Date.now());
  const node = createRuntimeNode(USER, { name: '自动化测试节点' });
  setAgentRuntimeBinding(USER, AGENT, {
    executorKind: 'cli',
    runtimeNodeId: node.node.id,
    provider: 'codex',
    concurrencyLimit: 1,
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).workspace = { workspace: { id: 'ws_hook_trusted' } };
    next();
  });
  app.use('/api/hooks', hooksRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server!.address() as any).port}/api/hooks`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

describe('AI 工作单自动化入口', () => {
  it('定时任务支持并发策略 skip：上次未完成时不再重复建单', async () => {
    const id = `st-agent-${Date.now()}`;
    const now = Date.now();
    db.prepare(
      `INSERT INTO scheduled_task
        (id, user_id, name, prompt, agent_id, task_type, agent_job_config_json,
         workspace_id, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'agent_job', ?, ?, 1, ?, ?)`,
    ).run(
      id, USER, '每日巡检 AI 工作单', '检查并汇报状态', AGENT,
      JSON.stringify({ concurrencyPolicy: 'skip', workspaceId: 'ws_spoofed' }),
      'ws_trusted',
      now, now,
    );
    const task = db.prepare('SELECT * FROM scheduled_task WHERE id = ?').get(id);
    const first = await runScheduledTask(task);
    const second = await runScheduledTask(task);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    const count = (db.prepare(
      "SELECT COUNT(*) AS n FROM agent_job WHERE source_kind = 'scheduled_task' AND source_id = ?",
    ).get(id) as any).n;
    expect(count).toBe(1);
    const workspaceId = (db.prepare(
      "SELECT workspace_id FROM agent_job WHERE source_kind = 'scheduled_task' AND source_id = ?",
    ).get(id) as any).workspace_id;
    expect(workspaceId).toBe('ws_trusted');
  });

  it('Webhook 携带 agentJob 时幂等创建 AI 工作单', async () => {
    const eventId = `evt-${Date.now()}`;
    const payload = {
      eventId,
      payload: { branch: 'main', status: 'failed' },
      agentJob: {
        agentId: AGENT,
        workspaceId: 'ws_spoofed',
        title: 'CI 失败分诊',
        instruction: '分析 CI 失败原因并给出修复建议',
      },
    };
    const firstRes = await fetch(`${base}/ci_event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const first = await firstRes.json() as any;
    expect(firstRes.status).toBe(200);
    expect(first.data.agentJobId).toBeTruthy();

    const secondRes = await fetch(`${base}/ci_event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const second = await secondRes.json() as any;
    expect(second.data).toMatchObject({ ok: true, duplicate: true });
    const count = (db.prepare(
      "SELECT COUNT(*) AS n FROM agent_job WHERE source_kind = 'hook' AND source_id = ?",
    ).get(`ci_event:${eventId}`) as any).n;
    expect(count).toBe(1);
    const workspaceId = (db.prepare(
      "SELECT workspace_id FROM agent_job WHERE source_kind = 'hook' AND source_id = ?",
    ).get(`ci_event:${eventId}`) as any).workspace_id;
    expect(workspaceId).toBe('ws_hook_trusted');
  });
});

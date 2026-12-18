import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db.js';
import '../src/rbac.js';
import { createRuntimeNode } from '../src/enterprise/runtime.js';
import { setAgentRuntimeBinding } from '../src/services/agent-jobs.js';
import { createWorkspace } from '../src/services/enterprise-workspace.js';
import { runScheduledTask } from '../src/services/scheduled-tasks.js';
import hooksRouter from '../src/routes/hooks.js';

const USER = 'guest';
const AGENT = 'a_agent_job_automation';

let server: Server | null = null;
let base = '';
let workspaceId = '';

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
  workspaceId = createWorkspace({
    name: 'AI 自动化测试空间',
    slug: `agent-job-auto-${Date.now().toString(36)}`,
  }).id;
  db.prepare(
    `INSERT INTO enterprise_member (tenant_id, user_id, role, status, created_at, updated_at)
     VALUES (?, ?, 'member', 'active', ?, ?)`,
  ).run(workspaceId, USER, Date.now(), Date.now());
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
    (req as any).workspace = { workspace: { id: workspaceId } };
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
      workspaceId,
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
    const jobWorkspaceId = (db.prepare(
      "SELECT workspace_id FROM agent_job WHERE source_kind = 'scheduled_task' AND source_id = ?",
    ).get(id) as any).workspace_id;
    expect(jobWorkspaceId).toBe(workspaceId);
  });

  it('成员被移出企业空间后，旧定时任务不再创建 AI 工作单', async () => {
    const id = `st-agent-revoked-${Date.now()}`;
    const now = Date.now();
    db.prepare(
      `INSERT INTO scheduled_task
        (id, user_id, name, prompt, agent_id, task_type, agent_job_config_json,
         workspace_id, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'agent_job', ?, ?, 1, ?, ?)`,
    ).run(
      id, USER, '失效成员定时任务', '不应继续执行', AGENT,
      JSON.stringify({ concurrencyPolicy: 'queue' }), workspaceId, now, now,
    );
    db.prepare(
      "UPDATE enterprise_member SET status = 'removed', updated_at = ? WHERE tenant_id = ? AND user_id = ?",
    ).run(now, workspaceId, USER);
    try {
      const task = db.prepare('SELECT * FROM scheduled_task WHERE id = ?').get(id);
      const result = await runScheduledTask(task);
      expect(result.ok).toBe(false);
      expect(result.error).toContain('无权');
      const count = (db.prepare(
        "SELECT COUNT(*) AS n FROM agent_job WHERE source_kind = 'scheduled_task' AND source_id = ?",
      ).get(id) as any).n;
      expect(count).toBe(0);
    } finally {
      db.prepare(
        "UPDATE enterprise_member SET status = 'active', updated_at = ? WHERE tenant_id = ? AND user_id = ?",
      ).run(Date.now(), workspaceId, USER);
    }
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
    const jobWorkspaceId = (db.prepare(
      "SELECT workspace_id FROM agent_job WHERE source_kind = 'hook' AND source_id = ?",
    ).get(`ci_event:${eventId}`) as any).workspace_id;
    expect(jobWorkspaceId).toBe(workspaceId);
  });
});

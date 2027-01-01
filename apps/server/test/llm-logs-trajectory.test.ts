import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db.js';
import llmLogsRoutes from '../src/routes/llm-logs.js';

// ★ 会话轨迹接口回归（2026-12-10，对标 DSH 轨迹视图）
//   钉住核心不变量：跨 role 正序、工具调用↔结果配对、tool 行不单独成步、
//   子智能体标注、汇总口径（turns/calls/toolCalls/tokens/usage）。
let server: Server;
let baseUrl = '';
const CONV = 'conv_traj_test';

beforeAll(async () => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run('guest', 'guest', '!test-no-login', 0);
  db.prepare(
    'INSERT OR IGNORE INTO conversation (id, user_id, title, permission_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(CONV, 'guest', '轨迹回归会话', 'default', 0, 0);

  const addMsg = (o: any) => db.prepare(`
    INSERT INTO message (id, conversation_id, user_id, role, content, tool_calls_json, tool_call_id,
      reasoning_content, tokens, parent_tool_call_id, sub_agent_id, sub_agent_name, sub_agent_depth,
      duration_ms, prompt_tokens, completion_tokens, cached_tokens, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(o.id, CONV, 'guest', o.role, o.content ?? null, o.toolCalls ?? null, o.toolCallId ?? null,
    o.reasoning ?? null, o.tokens ?? 0, o.parent ?? null, o.subId ?? null, o.subName ?? null,
    o.subDepth ?? null, o.dur ?? null, o.pt ?? null, o.ct ?? null, o.cache ?? null, o.at);

  // 1) 用户输入
  addMsg({ id: 'm1', role: 'user', content: '打开项目', at: 1000 });
  // 2) 助手：正文 + 工具调用（带 usage 明细）
  addMsg({ id: 'm2', role: 'assistant', content: '先看目录', reasoning: 'r1', tokens: 100,
    toolCalls: JSON.stringify([{ id: 'c1', function: { name: 'pwsh', arguments: '{"command":"ls"}' } }]),
    dur: 2000, pt: 50, ct: 50, cache: 30, at: 1100 });
  // 3) 工具结果（应回连到 m2 的 c1，不单独成步）
  addMsg({ id: 'm3', role: 'tool', content: 'file1\nfile2', toolCallId: 'c1', at: 1200 });
  // 4) 子智能体中间步（挂在 c1 下）
  addMsg({ id: 'm4', role: 'assistant', content: '子结论', tokens: 30, parent: 'c1',
    subId: 'sa1', subName: 'explore', subDepth: 1, dur: 500, pt: 10, ct: 20, cache: 0, at: 1500 });
  // 5) 助手收尾（无工具）
  addMsg({ id: 'm5', role: 'assistant', content: '完成', tokens: 40,
    dur: 1000, pt: 20, ct: 20, cache: 10, at: 2300 });

  const app = express();
  app.use(express.json());
  app.use('/api/llm', llmLogsRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const port = (server.address() as any)?.port ?? 0;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  db.prepare('DELETE FROM message WHERE conversation_id = ?').run(CONV);
  db.prepare('DELETE FROM conversation WHERE id = ?').run(CONV);
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('GET /api/llm/trajectory', () => {
  it('跨 role 正序 + 工具结果配对 + tool 行不单独成步 + 子智能体标注', async () => {
    const res = await fetch(`${baseUrl}/api/llm/trajectory?conversationId=${CONV}`);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    const steps = body.data.steps as any[];

    // tool 行（m3）被并入 m2，故 5 条消息 → 4 步
    expect(steps.length).toBe(4);
    // 正序：user → tool(带调用) → 子智能体 → assistant
    expect(steps.map((s) => s.id)).toEqual(['m1', 'm2', 'm4', 'm5']);
    expect(steps[0].type).toBe('user');
    expect(steps[1].type).toBe('tool');
    expect(steps[3].type).toBe('assistant');

    // 工具调用与结果配对
    const call = steps[1].toolCalls[0];
    expect(call.name).toBe('pwsh');
    expect(call.result).toBe('file1\nfile2');

    // 子智能体标注
    expect(steps[2].subAgent).toMatchObject({ id: 'sa1', name: 'explore', depth: 1, parentToolCallId: 'c1' });

    // 汇总口径
    const s = body.data.summary;
    expect(s.turns).toBe(1);
    expect(s.calls).toBe(3);          // assistant 行数：m2/m4/m5
    expect(s.toolCalls).toBe(1);
    expect(s.totalTokens).toBe(170);  // 100+30+40
    expect(s.promptTokens).toBe(80);  // 50+10+20
    expect(s.completionTokens).toBe(90); // 50+20+20
    expect(s.cachedTokens).toBe(40);  // 30+0+10
    expect(s.subAgents).toHaveLength(1);
    // DSH 底栏三段所需派生指标：模型用时=Σassistant 墙钟；当前上下文=最后一次 prompt_tokens；
    // 本 mock 的 created_at 跨度(1300ms)小于模型用时(3500ms)，故工具用时钳到 0（钉住 Math.max 兜底）
    expect(s.modelMs).toBe(3500);
    expect(s.lastPromptTokens).toBe(20);
    expect(s.toolMs).toBe(0);
  });

  it('关联真实 model/platform 行时不因 created_at 歧义报 500，并带出实际执行模型明细', async () => {
    db.prepare(
      'INSERT OR IGNORE INTO platform (id, user_id, name, protocol, api_url, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('plat_traj_test', 'guest', '轨迹测试平台', 'openai', 'https://up.example', 100);
    db.prepare(
      'INSERT OR IGNORE INTO model (id, platform_id, user_id, model_id, alias, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('model_traj_test', 'plat_traj_test', 'guest', 'agnes-3.0-flash', 'agnes 3.0 Flash', 100);
    db.prepare('UPDATE message SET model_id = ? WHERE id = ?').run('model_traj_test', 'm5');
    try {
      const res = await fetch(`${baseUrl}/api/llm/trajectory?conversationId=${CONV}`);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      const last = body.data.steps.find((s: any) => s.id === 'm5');
      expect(last?.model).toMatchObject({
        id: 'model_traj_test',
        name: 'agnes 3.0 Flash',
        modelId: 'agnes-3.0-flash',
        platformName: '轨迹测试平台',
        protocol: 'openai',
      });
    } finally {
      db.prepare('UPDATE message SET model_id = NULL WHERE id = ?').run('m5');
      db.prepare('DELETE FROM model WHERE id = ?').run('model_traj_test');
      db.prepare('DELETE FROM platform WHERE id = ?').run('plat_traj_test');
    }
  });

  it('缺 conversationId 报 400', async () => {
    const res = await fetch(`${baseUrl}/api/llm/trajectory`);
    expect(res.status).toBe(400);
  });
});

// ★ 底部状态栏常驻的数据源（2026-12-12）：「对话」页签不挂 TrajectoryView，靠这个轻量汇总接口
//   按整会话聚合（不受 /trajectory 分页批次影响），两个页签共用同一份口径。
describe('GET /api/llm/trajectory/summary', () => {
  it('整会话聚合：steps 排除 tool 行，派生指标与 /trajectory 口径一致', async () => {
    const res = await fetch(`${baseUrl}/api/llm/trajectory/summary?conversationId=${CONV}`);
    expect(res.status).toBe(200);
    const s = ((await res.json() as any).data).summary;
    expect(s.totalMessages).toBe(5);
    expect(s.steps).toBe(4);          // 5 行 - 1 条 tool 行
    expect(s.turns).toBe(1);
    expect(s.calls).toBe(3);
    expect(s.toolCalls).toBe(1);
    expect(s.totalTokens).toBe(170);
    expect(s.promptTokens).toBe(80);
    expect(s.completionTokens).toBe(90);
    expect(s.cachedTokens).toBe(40);
    expect(s.modelMs).toBe(3500);     // Σassistant 墙钟
    expect(s.toolMs).toBe(0);         // 跨度<模型用时，钳到 0
    expect(s.lastPromptTokens).toBe(20); // 最后一次 assistant 的 prompt_tokens
    expect(s.subAgents).toBe(1);
  });

  it('缺 conversationId 报 400', async () => {
    const res = await fetch(`${baseUrl}/api/llm/trajectory/summary`);
    expect(res.status).toBe(400);
  });
});

describe('GET /api/llm/logs/conversations', () => {
  it('返回会话级聚合，含目标会话', async () => {
    const res = await fetch(`${baseUrl}/api/llm/logs/conversations?limit=200`);
    expect(res.status).toBe(200);
    const rows = (await res.json() as any).data as any[];
    const mine = rows.find((r) => r.id === CONV);
    expect(mine).toBeTruthy();
    expect(mine.calls).toBe(3);
    expect(mine.turns).toBe(1);
    expect(mine.sub_calls).toBe(1);
    expect(mine.tokens).toBe(170);
  });
});

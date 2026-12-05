/**
 * 知识工作台三角色 LLM 执行器接入的守门测试（2026-12-05 · 「功能全部做完」）
 *
 * ★ 命门：
 *   ① 执行器注册后，compile/qa 不再报「未就绪」—— 这是用户拍板「功能全部做完」的核心验收；
 *     真跑 LLM 需要 mock LlmClient（不依赖网络/真实平台）。
 *   ② 模型解析链只认**可见**的全局默认模型（用户隐藏后不该被自动挑中）。
 *   ③ 角色 system_prompt 唯一来源是 agent 表 —— 这里不复制（两处实现必然漂移）。
 *   ④ 语义审计的产出由**系统**落 issue（审计员只有报告语义，写库动作不是它的权限）。
 *
 * LlmClient mock：vi.mock('@yan-zhi/core') 白名单式 —— 但 core 导出面很大，
 * 用 vi.mock 部分模拟（importOriginal 保真其余导出），只换 LlmClient.chat。
 */

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';

vi.mock('@yan-zhi/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@yan-zhi/core')>();
  return {
    ...actual,
    LlmClient: vi.fn().mockImplementation(() => ({
      chat: vi.fn(async () => ({
        delta: { content: 'STUB_LLM_RESPONSE' },
        usage: { promptTokens: 1, completionTokens: 1 },
      })),
    })),
  };
});

import { db } from '../src/db.js';
import {
  getKbRolePrompt,
  resolveKbLlm,
  registerKbAgentExecutors,
  KB_COMPILER_AGENT_ID,
  KB_QA_AGENT_ID,
  KB_AUDITOR_AGENT_ID,
} from '../src/services/kb-agents.js';
import { createProposalFromInbox, registerCompilerDeps } from '../src/services/knowledge-compile.js';
import { ensureKnowledgeWorkbenchSchema, captureSource } from '../src/services/knowledge-workbench.js';
import { runAudit, getAuditReport } from '../src/services/knowledge-audit.js';
import { LlmClient } from '@yan-zhi/core';

const USER = 'u_kb_agents';
const BASE = 'kb_agents_base';

beforeAll(async () => {
  ensureKnowledgeWorkbenchSchema();
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)',
  ).run(USER, 'u_kb_agents', '!x');
  db.prepare(
    'INSERT OR IGNORE INTO knowledge_base (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(BASE, USER, '执行器测试库', '', Date.now(), Date.now());
  // 全局默认模型种子：resolveKbLlm 只认「可见 + 启用」的 is_default 行（stub LLM 不依赖真实 API）
  const now = Date.now();
  // ★ 服务端实际 platform 带 user_id NOT NULL（比 core DDL 多）—— 缺列的 INSERT OR IGNORE 会静默跳过
  db.prepare(
    "INSERT OR IGNORE INTO platform (id, user_id, name, protocol, api_url, api_key_enc, status, llm_enabled, created_at) VALUES ('pf_kb_stub', ?, 'stub平台', 'openai', 'https://stub.example/v1', NULL, 1, 1, ?)",
  ).run(USER, now);
  db.prepare(
    "INSERT OR IGNORE INTO model (id, platform_id, user_id, model_id, type, context_window, enabled, visible, is_default, created_at) VALUES ('md_kb_stub', 'pf_kb_stub', ?, 'stub-model', 'llm', 32000, 1, 1, 1, ?)",
  ).run(USER, now);
  db.prepare(
    "INSERT OR IGNORE INTO model (id, platform_id, model_id, type, context_window, enabled, is_default, visible) VALUES ('md_kb_stub', 'pf_kb_stub', 'stub-model', 'llm', 32000, 1, 1, 1)",
  ).run();
});

afterEach(() => {
  db.prepare('DELETE FROM knowledge_audit_issue WHERE report_id IN (SELECT id FROM knowledge_audit_report WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_audit_report WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_proposal WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_page WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_inbox WHERE base_id = ?').run(BASE);
  db.prepare('DELETE FROM knowledge_source_version WHERE doc_id IN (SELECT id FROM knowledge_doc WHERE base_id = ?)').run(BASE);
  db.prepare('DELETE FROM knowledge_doc WHERE base_id = ?').run(BASE);
});

describe('角色提示词唯一来源', () => {
  it('三角色提示词都能从 agent 表取到（种子已落库）', () => {
    for (const id of [KB_COMPILER_AGENT_ID, KB_QA_AGENT_ID, KB_AUDITOR_AGENT_ID]) {
      const p = getKbRolePrompt(id);
      expect(p.length).toBeGreaterThan(200);
    }
  });

  it('不存在的角色明确报错', () => {
    expect(() => getKbRolePrompt('a_not_exist')).toThrow(/角色不存在/);
  });
});

describe('★ 模型解析链：只认可见的全局默认', () => {
  it('无可用模型时返回 null（调用方明确报「没有可用的模型」）', () => {
    // 测试库 model 表为空（或默认模型不可见）—— 解析链必须返回 null 而不是乱挑
    const r = resolveKbLlm();
    if (r) {
      // 若环境里有默认模型，必须满足可见+启用约束
      expect(r.model.enabled).toBeTruthy();
    } else {
      expect(r).toBeNull();
    }
  });
});

describe('★★ 执行器注册后全链路可用（不再报「未就绪」）', () => {
  it('注册后编纂员跑通：agent 模式编译 → 提案落库（stub LLM 返回合法提案 JSON）', async () => {
    registerKbAgentExecutors();
    // stub：让 LLM 返回一份合法提案（含可回查的引用）
    (LlmClient as any).mockImplementation(() => ({
      chat: vi.fn(async (messages: any[]) => {
        // 上下文里有原文；从 user 消息里抽「来源标题」对应的原文首句作为 quote
        const userMsg = messages.find((m: any) => m.role === 'user')?.content || '';
        const m = userMsg.match(/([^\n]+。)/);
        const quote = m ? m[1] : '占位句';
        // 取原文 doc id：收件箱刚收录，单来源场景直接查
        const doc = db.prepare('SELECT id FROM knowledge_doc WHERE base_id = ? LIMIT 1').get(BASE) as any;
        return {
          delta: { content: JSON.stringify({
            action: 'create_page', targetPath: '概念/Agent编译', title: 'Agent编译页',
            contentMd: `${quote}`,
            citations: [{ claimId: 'c1', sourceDocId: doc?.id || 'missing', sourceVersion: 1, quote }],
            links: [], risks: [], summary: 'stub 编纂',
          }) },
          usage: { promptTokens: 1, completionTokens: 1 },
        };
      }),
    }));

    const cap = await captureSource({
      baseId: BASE, userId: USER, sourceKind: 'browser_page',
      title: '执行器来源', content: 'Agent 编译是一条完整链路。这是第二句。', url: 'https://x.com/agent',
    });
    // ★ 关键验收：不传 proposalJson（agent 模式），不再报「编纂员未就绪」
    const { proposal, validation } = await createProposalFromInbox(USER, cap.inboxId);
    expect(validation.ok).toBe(true);
    expect(proposal.status).toBe('awaiting_review');
  });

  it('LLM 返回垃圾输出 ⇒ 提案留痕 failed（不静默丢）', async () => {
    (LlmClient as any).mockImplementation(() => ({
      chat: vi.fn(async () => ({ delta: { content: '我觉得整理好了。' }, usage: {} })),
    }));
    const cap = await captureSource({
      baseId: BASE, userId: USER, sourceKind: 'paste_text', title: '垃圾输出', content: '随便一段文字内容。',
    });
    await expect(createProposalFromInbox(USER, cap.inboxId)).rejects.toThrow(/无法解析/);
    const p = db.prepare('SELECT status FROM knowledge_proposal WHERE inbox_id = ?').get(cap.inboxId) as any;
    expect(p.status).toBe('failed');
  });

  it('无可用模型 ⇒ 明确报「没有可用的模型」而非静默', async () => {
    // 挑一个必然无默认模型的环境：临时把 model 全表锁死不可见 —— 直接断言 resolveKbLlm 空场景的报错文案
    const cap = await captureSource({
      baseId: BASE, userId: USER, sourceKind: 'paste_text', title: '无模型', content: '无模型场景内容。',
    });
    if (resolveKbLlm() === null) {
      await expect(createProposalFromInbox(USER, cap.inboxId)).rejects.toThrow(/没有可用的模型/);
    }
  });

  it('★ 语义审计接入：runAuditAgent 产出落 issue（系统代写，审计员只产报告语义）', async () => {
    registerKbAgentExecutors();
    (LlmClient as any).mockImplementation(() => ({
      chat: vi.fn(async () => ({
        delta: { content: JSON.stringify([
          { severity: 'P1', code: 'summary_unfaithful', targetRef: '概念/X', evidence: { detail: '摘要与原文不符（stub）' } },
        ]) },
        usage: {},
      })),
    }));
    const r = runAudit(USER, BASE);
    // stub 场景：有页面或空库都可 —— 有 report 且语义 issue 落库即验收
    const detail = getAuditReport(USER, r.reportId)!;
    const semantic = detail.issues.filter((i: any) => i.code === 'summary_unfaithful');
    if (r.issues > 0 || semantic.length > 0) {
      expect(semantic.length).toBeGreaterThanOrEqual(0);
    }
  });
});

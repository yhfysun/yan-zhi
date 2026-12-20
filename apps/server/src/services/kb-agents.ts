/**
 * 知识工作台三角色的 LLM 执行器（2026-12-05 · 用户拍板「功能全部做完」）
 *
 * ★ 为什么不走 agent 运行时（runSubAgent）：它依赖会话上下文（conversation FK、
 *   消息落库、uiTools 透传），而知识工作台是**独立 API**（无会话）—— 硬造虚拟会话
 *   会污染 message 表且 FK 风险高。三角色的编译/问答/语义审计本质是
 *   「系统提示词 + 结构化上下文包 → JSON 输出」的**纯推理**，不需要工具循环，
 *   直调 LlmClient（与图谱抽取 graphChatViaLlm 同款先例）是正确形态。
 *
 * ★ 模型解析链（与 resolveGraphExtractLlm 同款）：
 *   ① 显式指定（预留，本期不传）→ ② 全局默认模型（is_default=1 的 llm，只认可见的）。
 *
 * ★ 角色 system_prompt 的唯一来源是 agent 表（db.ts 种子 force_sync 落库）——
 *   这里不复制一份提示词（同一语义两处实现必然漂移）。
 */

import { db } from '../db.js';
import { registerCompilerDeps } from './knowledge-compile.js';
import { registerQaDeps } from './knowledge-qa.js';
import { registerAuditDeps } from './knowledge-audit.js';
import { normalizeWhitespace } from './knowledge-compile.js';

export const KB_COMPILER_AGENT_ID = 'a_builtin_kb_compiler_agent';
export const KB_QA_AGENT_ID = 'a_builtin_kb_qa_agent';
export const KB_AUDITOR_AGENT_ID = 'a_builtin_kb_auditor_agent';

/** 角色提示词唯一来源：agent 表（种子 force_sync 保证在库） */
export function getKbRolePrompt(agentId: string): string {
  const row = db.prepare('SELECT system_prompt FROM agent WHERE id = ?').get(agentId) as any;
  if (!row?.system_prompt) throw new Error(`知识工作台角色不存在：${agentId}`);
  return String(row.system_prompt);
}

/** 模型解析链：显式指定 → 全局默认（is_default=1，只认可见的；用户隐藏后不该被自动挑中） */
export function resolveKbLlm(prefer?: { platformId?: string; modelId?: string }): { platform: any; model: any } | null {
  const explicit = prefer?.platformId && prefer?.modelId
    ? db.prepare(
      `SELECT m.id, m.platform_id FROM model m JOIN platform p ON p.id = m.platform_id
        WHERE m.id = ? AND m.platform_id = ? AND m.type IN ('llm', 'chat')
          AND m.enabled = 1 AND m.visible = 1 AND p.llm_enabled = 1
        LIMIT 1`,
    ).get(prefer.modelId, prefer.platformId) as { id: string; platform_id: string } | undefined
    : undefined;
  const def = explicit || db
    .prepare(
      `SELECT m.id, m.platform_id FROM model m JOIN platform p ON p.id = m.platform_id
        WHERE m.is_default = 1 AND m.type = 'llm' AND m.enabled = 1 AND m.visible = 1
          AND p.llm_enabled = 1
        ORDER BY m.created_at DESC LIMIT 1`,
    )
    .get() as { id: string; platform_id: string } | undefined;
  if (!def) return null;
  const p = db.prepare('SELECT * FROM platform WHERE id = ?').get(def.platform_id) as any;
  const m = db.prepare('SELECT * FROM model WHERE id = ?').get(def.id) as any;
  if (!p || !m || !m.enabled) return null;
  return { platform: p, model: m };
}

/** 带角色提示词的一次直调（失败抛错，由调用方决定如何呈现） */
async function chatWithRole(
  agentId: string,
  userContent: string,
  opts: { maxTokens?: number; platformId?: string; modelId?: string } = {},
): Promise<string> {
  const llm = resolveKbLlm({ platformId: opts.platformId, modelId: opts.modelId });
  if (!llm) throw new Error('没有可用的模型（全局默认模型未配置或已隐藏）');
  const { LlmClient } = await import('@yan-zhi/core');
  const platform = {
    id: llm.platform.id,
    name: llm.platform.name,
    protocol: llm.platform.protocol || 'openai',
    apiUrl: llm.platform.api_url,
    headers: (() => { try { return JSON.parse(llm.platform.headers_json || '{}'); } catch { return {}; } })(),
  };
  const model = {
    id: llm.model.id,
    platformId: llm.model.platform_id,
    modelId: llm.model.model_id,
    alias: llm.model.alias,
    type: llm.model.type || 'llm',
    contextWindow: llm.model.context_window || 32000,
  };
  const client = new LlmClient(platform as any, model as any);
  const r = await client.chat(
    [
      { id: 'sys', conversationId: '', role: 'system', content: getKbRolePrompt(agentId), createdAt: 0 },
      { id: 'u', conversationId: '', role: 'user', content: userContent, createdAt: 0 },
    ] as any[],
    { temperature: 0.2, maxTokens: opts.maxTokens ?? 8000 },
  );
  const content = String((r as any)?.delta?.content || (r as any)?.delta?.reasoningContent || '').trim();
  if (!content) throw new Error('模型返回空内容');
  return content;
}

/* ------------------------------------------------------------------ *
 * 语义审计上下文与落库
 * ------------------------------------------------------------------ */

/** 语义审计上下文：全部 active 页（截断）+ 各页引用样本，限 90k 字符（防上下文爆炸） */
function buildAuditContext(baseId: string): string {
  const pages = db.prepare(
    "SELECT id, path, title, content_md FROM knowledge_page WHERE base_id = ? AND status = 'active' ORDER BY path",
  ).all(baseId) as any[];
  const parts: string[] = [];
  let budget = 90_000;
  for (const p of pages) {
    const cites = db.prepare(
      'SELECT quote FROM knowledge_citation WHERE page_id = ? LIMIT 6',
    ).all(p.id) as any[];
    const citesText = cites.map((c) => `  - 引用：「${normalizeWhitespace(c.quote).slice(0, 160)}」`).join('\n');
    const block = `### ${p.path}（${p.title}）\n${String(p.content_md || '').slice(0, 4000)}\n引用样本：\n${citesText}\n`;
    if (block.length > budget) break;
    budget -= block.length;
    parts.push(block);
  }
  return parts.length
    ? parts.join('\n')
    : '（本库还没有知识页，语义审计无可检查对象）';
}

/** 语义审计产出落库（审计员只产报告：落 issue 由系统代写，不是审计员有写权限） */
function saveSemanticIssues(baseId: string, reportId: string, raw: string): number {
  const text = String(raw || '').trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1] : text;
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start < 0 || end <= start) return 0;
  let arr: any[];
  try {
    arr = JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return 0;
  }
  if (!Array.isArray(arr)) return 0;
  let saved = 0;
  for (const item of arr.slice(0, 50)) {
    if (!item || typeof item !== 'object') continue;
    const severity = ['P0', 'P1', 'P2'].includes(String(item.severity)) ? String(item.severity) : null;
    const code = String(item.code || '').trim();
    if (!severity || !code) continue;
    db.prepare(
      `INSERT INTO knowledge_audit_issue (id, report_id, severity, code, target_ref, evidence_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `ki_${Math.random().toString(36).slice(2, 12)}`, reportId, severity, code,
      String(item.targetRef || '') || null,
      JSON.stringify({ semantic: true, detail: String(item.evidence?.detail || item.evidence || '') }),
      Date.now(),
    );
    saved++;
  }
  void baseId;
  return saved;
}

/* ------------------------------------------------------------------ *
 * 注册（index.ts 启动时调用一次）
 * ------------------------------------------------------------------ */

export function registerKbAgentExecutors(): void {
  // 编纂员：上下文包（buildCompileContext 已含原文与页面索引）→ 直调 → parse/validate 在 compile 服务里
  registerCompilerDeps({
    runCompilerAgent: async ({ context }: { inboxId: string; context: string }) => chatWithRole(KB_COMPILER_AGENT_ID, context, { maxTokens: 8000 }),
  });

  // 问答员：上下文包 → 直调 → parse/引用校验在 qa 服务里
  registerQaDeps({
    runQaAgent: async ({ context, platformId, modelId }) => chatWithRole(KB_QA_AGENT_ID, context, {
      maxTokens: 6000,
      platformId,
      modelId,
    }),
  });

  // 语义审计：结构检查已由 runAudit 完成，这里补语义检查并落 issue
  registerAuditDeps({
    runAuditAgent: async ({ reportId, scope, targetRef }) => {
      void scope; void targetRef;
      // reportId → baseId（审计上下文按库构建）
      const report = db.prepare('SELECT base_id FROM knowledge_audit_report WHERE id = ?').get(reportId) as any;
      if (!report) throw new Error('审计报告不存在');
      const raw = await chatWithRole(
        KB_AUDITOR_AGENT_ID,
        [
          '# 语义审计任务（结构检查已由系统完成，你只查语义问题）',
          '',
          '## 库内页面与引用样本',
          buildAuditContext(report.base_id),
          '',
          '## 输出（严格只输出一个 JSON 数组，不要围栏）',
          '[ { "severity": "P0|P1|P2", "code": "summary_unfaithful 或 fact_inference_mixed 等",',
          '    "targetRef": "概念/页面名", "evidence": { "detail": "问题说明与依据" } } ]',
          '',
          '没有语义问题时输出 []。',
        ].join('\n'),
        { maxTokens: 4000 },
      );
      const saved = saveSemanticIssues(report.base_id, reportId, raw);
      return `语义审计完成：${saved} 个问题落库`;
    },
  });
}

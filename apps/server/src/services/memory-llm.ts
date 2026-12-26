// 记忆子系统共用的小模型调用出口（2026-12-08 抽取）。
// 此前 findDefaultModel / callModel 在 memory-dreaming 内部，memory-summary / memory-experience
// 直接 import 会形成 dreaming → summary → dreaming 循环依赖；抽到这里三方共用。
// 模型口径与前端模型下拉一致：只认「可见」的 LLM；调用统一走 chatViaRow（LlmClient）。
import { db } from '../db.js';
import { chatViaRow } from './llm-call.js';
import { TOKEN_DEAD_PLATFORM_IDS_SQL } from './token-pool.js';
import { modelPriorityOrderSql } from './model-ranking.js';

/** 记忆整理/摘要/经验卡共用的默认模型：只认「可见」的模型与平台。 */
export function findDefaultModel(userId: string): any | null {
  return (
    db.prepare(
      `SELECT m.id, m.model_id, p.id AS pid, p.api_url, p.api_key_enc, p.protocol, p.headers_json
       FROM model m JOIN platform p ON p.id = m.platform_id
       WHERE m.user_id = ? AND m.enabled = 1 AND m.type = 'llm' AND m.visible = 1 AND p.llm_enabled = 1
         AND p.id NOT IN (${TOKEN_DEAD_PLATFORM_IDS_SQL})
       ORDER BY ${modelPriorityOrderSql('m')}, CASE
         WHEN m.is_default = 1 AND p.is_builtin = 0 THEN 0
         WHEN m.is_default = 1 THEN 1
         ELSE 2
       END, m.created_at ASC
       LIMIT 1`,
    ).get(userId) || null
  );
}

/**
 * 非流式 LLM 调用：走统一出口 chatViaRow —— 协议头/错误 hint/发送前清洗与主链路同源。
 * Anthropic 协议保留 2048 max_tokens 口径；OpenAI 分支不带 max_tokens（undefined 不序列化）。
 */
export async function callModel(model: any, messages: Array<{ role: string; content: string }>): Promise<string> {
  const { content } = await chatViaRow(
    model,
    messages as Array<{ role: 'system' | 'user' | 'assistant' | 'tool'; content: string }>,
    { maxTokens: model.protocol === 'anthropic' ? 2048 : undefined },
  );
  return content;
}

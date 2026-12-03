import { db } from '../db.js';
import { chatViaRow } from '../services/llm-call.js';
import { loadModelRow } from '../services/model-row.js';
import { resolveFirstModel } from '../services/model-pools.js';

export interface CareerModelResult {
  content: string;
  model: string;
  tokens: number;
}

export async function callCareerModel(
  userId: string,
  messages: Array<{ role: 'system' | 'user'; content: string }>,
  maxTokens = 2600,
): Promise<CareerModelResult> {
  const first = resolveFirstModel(db, { userId }, 'llm');
  if (!first) throw new Error('未找到可用模型，请先在“设置 → 模型平台”配置并启用模型');
  const row = loadModelRow(userId, first.platformId, first.model.id);
  if (!row) throw new Error('默认模型不可用，请检查模型平台配置');
  const result = await chatViaRow(row, messages, { maxTokens });
  if (!result.content.trim()) throw new Error('模型返回为空');
  return {
    content: result.content,
    model: String(row.model_id || first.model.modelId || first.model.id),
    tokens: result.tokens,
  };
}

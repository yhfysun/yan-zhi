import { db } from '../db.js';
import { chatViaRow } from '../services/llm-call.js';
import { loadModelRow } from '../services/model-row.js';
import { resolvePool } from '../services/model-pools.js';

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
  const candidates = resolvePool(db, { userId }, 'llm').slice(0, 3);
  if (!candidates.length) throw new Error('未找到可用模型，请先在“设置 → 模型平台”配置并启用模型');
  const failures: string[] = [];
  for (const candidate of candidates) {
    const row = loadModelRow(userId, candidate.platformId, candidate.model.id);
    if (!row) continue;
    try {
      const result = await chatViaRow(row, messages, { maxTokens });
      if (!result.content.trim()) throw new Error('模型返回为空');
      return {
        content: result.content,
        model: String(row.model_id || candidate.model.modelId || candidate.model.id),
        tokens: result.tokens,
      };
    } catch (error) {
      failures.push(`${candidate.model.alias || candidate.model.modelId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`候选模型均调用失败：${failures.slice(0, 3).join('；') || '无可用模型'}`);
}

// 分包节省估算（2026-12-27，cheap-ag「分级分包」账单视图）。
// 口径：同一会话里，子任务（source='sub_agent'）实际由便宜模型完成；
// 若把这些子任务 token 按主模型（同会话主循环中花费最高的模型）的均价计算，
// 与实际子任务花费之差即「分包节省估算」。纯展示口径，不参与计费/扣费。
import { db } from '../db.js';

export interface ContractorSavingsSummary {
  conversations: number;
  subAgentCalls: number;
  subAgentTokens: number;
  /** 子任务实际花费（元） */
  actualCny: number;
  /** 若由主模型完成子任务 token 的估算花费（元） */
  hypotheticalCny: number;
  /** 节省估算 = max(0, hypothetical - actual) */
  savedCny: number;
  /** 节省占估算比例（0~1） */
  savedRatio: number;
  mainModels: string[];
}

interface UsageRow {
  conversation_id: string;
  model_id: string | null;
  source: string;
  input_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  output_tokens: number | null;
  cost_cny: number | null;
}

function rowTokens(r: UsageRow): number {
  return (Number(r.input_tokens) || 0)
    + (Number(r.cache_read_tokens) || 0)
    + (Number(r.cache_write_tokens) || 0)
    + (Number(r.output_tokens) || 0);
}

function money(v: number): number {
  return Math.round(v * 1e6) / 1e6;
}

export function computeContractorSavings(opts: {
  userId?: string;
  since?: number;
  until?: number;
  conversationId?: string;
} = {}): ContractorSavingsSummary {
  const where: string[] = ["kind = 'token'"];
  const args: unknown[] = [];
  if (opts.userId) { where.push('user_id = ?'); args.push(opts.userId); }
  if (opts.conversationId) { where.push('conversation_id = ?'); args.push(opts.conversationId); }
  if (opts.since) { where.push('created_at >= ?'); args.push(opts.since); }
  if (opts.until) { where.push('created_at <= ?'); args.push(opts.until); }
  let rows: UsageRow[] = [];
  try {
    rows = db.prepare(
      `SELECT conversation_id, model_id, source, input_tokens, cache_read_tokens,
              cache_write_tokens, output_tokens, cost_cny
         FROM usage_event WHERE ${where.join(' AND ')}`,
    ).all(...args) as UsageRow[];
  } catch {
    rows = [];
  }

  const byConversation = new Map<string, UsageRow[]>();
  for (const row of rows) {
    const list = byConversation.get(row.conversation_id) || [];
    list.push(row);
    byConversation.set(row.conversation_id, list);
  }

  let conversations = 0;
  let subAgentCalls = 0;
  let subAgentTokens = 0;
  let actualCny = 0;
  let hypotheticalCny = 0;
  const mainModels = new Set<string>();

  for (const list of byConversation.values()) {
    // 主模型 = 主循环/总结等非子任务来源中花费最高的模型
    const mainByModel = new Map<string, { tokens: number; cost: number }>();
    for (const r of list) {
      if (r.source === 'sub_agent') continue;
      const model = String(r.model_id || '');
      if (!model) continue;
      const cur = mainByModel.get(model) || { tokens: 0, cost: 0 };
      cur.tokens += rowTokens(r);
      cur.cost += Number(r.cost_cny) || 0;
      mainByModel.set(model, cur);
    }
    const mainEntry = [...mainByModel.entries()]
      .filter(([, v]) => v.tokens > 0 && v.cost > 0)
      .sort((a, b) => b[1].cost - a[1].cost)[0];
    const subRows = list.filter((r) => r.source === 'sub_agent');
    if (!subRows.length) continue;
    conversations += 1;
    const mainPricePerToken = mainEntry ? mainEntry[1].cost / mainEntry[1].tokens : 0;
    if (mainEntry) mainModels.add(mainEntry[0]);
    for (const r of subRows) {
      const tokens = rowTokens(r);
      const actual = Number(r.cost_cny) || 0;
      subAgentCalls += 1;
      subAgentTokens += tokens;
      actualCny += actual;
      if (mainPricePerToken > 0) hypotheticalCny += tokens * mainPricePerToken;
      else hypotheticalCny += actual;
    }
  }

  const savedCny = Math.max(0, hypotheticalCny - actualCny);
  return {
    conversations,
    subAgentCalls,
    subAgentTokens,
    actualCny: money(actualCny),
    hypotheticalCny: money(hypotheticalCny),
    savedCny: money(savedCny),
    savedRatio: hypotheticalCny > 0 ? Math.round((savedCny / hypotheticalCny) * 1000) / 1000 : 0,
    mainModels: [...mainModels],
  };
}

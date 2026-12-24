import { db } from '../db.js';

export interface UsageWindowSummary {
  key: '5h' | '7d';
  label: string;
  from: number;
  to: number;
  calls: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  totalTokens: number;
  costCny: number;
  estimatedCalls: number;
}

const WINDOWS: Array<{ key: '5h' | '7d'; label: string; ms: number }> = [
  { key: '5h', label: '近 5 小时', ms: 5 * 60 * 60 * 1000 },
  { key: '7d', label: '近 7 天', ms: 7 * 24 * 60 * 60 * 1000 },
];

export function getLocalUsageWindows(userId: string, now = Date.now()): UsageWindowSummary[] {
  return WINDOWS.map(({ key, label, ms }) => {
    const from = now - ms;
    const row = db.prepare(
      `SELECT COUNT(*) AS calls,
              COALESCE(SUM(input_tokens), 0) AS input_tokens,
              COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
              COALESCE(SUM(output_tokens), 0) AS output_tokens,
              COALESCE(SUM(cost_cny), 0) AS cost_cny,
              COALESCE(SUM(estimated), 0) AS estimated_calls
       FROM usage_event
       WHERE user_id = ? AND created_at >= ? AND created_at <= ?`,
    ).get(userId, from, now) as any;
    const inputTokens = Number(row?.input_tokens || 0);
    const cacheReadTokens = Number(row?.cache_read_tokens || 0);
    const outputTokens = Number(row?.output_tokens || 0);
    return {
      key,
      label,
      from,
      to: now,
      calls: Number(row?.calls || 0),
      inputTokens,
      cacheReadTokens,
      outputTokens,
      totalTokens: inputTokens + cacheReadTokens + outputTokens,
      costCny: Number(Number(row?.cost_cny || 0).toFixed(4)),
      estimatedCalls: Number(row?.estimated_calls || 0),
    };
  });
}

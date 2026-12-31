// 官方免费额度省钱账（2026-12-31 多渠道接入方案 P0）。
//
// ★ 口径：凡 preset_key ∈ FREE_TIER_PROVIDER_KEYS 的平台的 token 调用，实际计费成本
//   （usage_event.cost_cny，免费模型通常为 0）与「当时刊例价快照」折算金额之差 = 省下的钱。
//   纯只读汇总，零 schema 迁移；单价快照缺失的调用计入 unpricedCalls，不虚构金额。

import {
  FREE_TIER_PROVIDER_KEYS,
  FREE_TIER_DISCLAIMER,
  computeCost,
  type ModelPricing,
  type TokenUsageDetail,
} from '@yan-zhi/shared';
import { db } from '../db.js';

export interface FreeTierSavingsEntry {
  presetKey: string;
  platformName: string;
  calls: number;
  totalTokens: number;
  savedCny: number;
}

export interface FreeTierSavingsSummary {
  calls: number;
  totalTokens: number;
  savedCny: number;
  unpricedCalls: number;
  byPlatform: FreeTierSavingsEntry[];
  disclaimer: string;
}

const FREE_KEYS = [...FREE_TIER_PROVIDER_KEYS];
const PLACEHOLDERS = FREE_KEYS.map(() => '?').join(',');

interface UsageEventRow {
  preset_key: string;
  platform_name: string;
  model_id: string | null;
  input_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  output_tokens: number | null;
  cost_cny: number | null;
  price_snapshot_json: string | null;
}

export function computeFreeTierSavings(userId: string): FreeTierSavingsSummary {
  const rows = db.prepare(
    `SELECT p.preset_key, p.name AS platform_name, e.model_id, e.input_tokens, e.cache_read_tokens,
            e.cache_write_tokens, e.output_tokens, e.cost_cny, e.price_snapshot_json
       FROM usage_event e
       JOIN platform p ON p.id = e.platform_id
      WHERE e.user_id = ? AND e.kind = 'token' AND p.preset_key IN (${PLACEHOLDERS})`,
  ).all(userId, ...FREE_KEYS) as UsageEventRow[];

  const byPlatform = new Map<string, FreeTierSavingsEntry>();
  let calls = 0;
  let totalTokens = 0;
  let savedCny = 0;
  let unpricedCalls = 0;

  for (const row of rows) {
    calls += 1;
    const tokens = (row.input_tokens || 0) + (row.cache_read_tokens || 0)
      + (row.cache_write_tokens || 0) + (row.output_tokens || 0);
    totalTokens += tokens;
    const entry = byPlatform.get(row.preset_key) || {
      presetKey: row.preset_key,
      platformName: row.platform_name,
      calls: 0,
      totalTokens: 0,
      savedCny: 0,
    };
    entry.calls += 1;
    entry.totalTokens += tokens;

    let snapshot: ModelPricing | undefined;
    try {
      const parsed = row.price_snapshot_json ? JSON.parse(row.price_snapshot_json) : null;
      if (parsed && typeof parsed === 'object') snapshot = parsed as ModelPricing;
    } catch { /* 坏快照按未计价处理 */ }

    const detail: TokenUsageDetail = {
      inputTokens: row.input_tokens || 0,
      cacheReadTokens: row.cache_read_tokens || 0,
      cacheWriteTokens: row.cache_write_tokens || 0,
      outputTokens: row.output_tokens || 0,
    };
    const listPrice = computeCost(detail, snapshot);
    if (listPrice.unpriced) {
      unpricedCalls += 1;
    } else {
      const saved = listPrice.cny - (row.cost_cny || 0);
      entry.savedCny += Math.max(0, saved);
      savedCny += Math.max(0, saved);
    }
    byPlatform.set(row.preset_key, entry);
  }

  return {
    calls,
    totalTokens,
    savedCny: Math.round(savedCny * 100) / 100,
    unpricedCalls,
    byPlatform: [...byPlatform.values()].map((e) => ({ ...e, savedCny: Math.round(e.savedCny * 100) / 100 })),
    disclaimer: FREE_TIER_DISCLAIMER,
  };
}

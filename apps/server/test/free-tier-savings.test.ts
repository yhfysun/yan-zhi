// 官方免费额度省钱账守门（2026-12-31 方案 P0）。
//
// ★ 守门点：
//   ① 只有 FREE_TIER preset 平台的调用计入省钱账，其它平台严格排除；
//   ② 省钱金额 = 刊例价快照折算 − 实际 cost_cny，负值截 0；
//   ③ 快照缺失的调用计入 unpricedCalls，不虚构金额。

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { computeFreeTierSavings } from '../src/services/free-tier-savings.js';

const USER_ID = 'u_free_tier_savings_test';
let freePlatformId = '';
let paidPlatformId = '';

const SNAPSHOT = { configured: true, currency: 'CNY', input: 4, output: 16 };

function insertEvent(id: string, platformId: string, opts: {
  input?: number; output?: number; cost?: number; snapshot?: unknown;
}): void {
  db.prepare(
    `INSERT INTO usage_event
      (id, conversation_id, user_id, platform_id, model_id, source, kind,
       input_tokens, output_tokens, cost_cny, price_snapshot_json, estimated, created_at)
     VALUES (?, 'conv_free_tier', ?, ?, 'm_test', 'main', 'token', ?, ?, ?, ?, 0, ?)`,
  ).run(
    id,
    USER_ID,
    platformId,
    opts.input ?? 0,
    opts.output ?? 0,
    opts.cost ?? 0,
    opts.snapshot === undefined ? null : JSON.stringify(opts.snapshot),
    Date.now(),
  );
}

describe('免费额度省钱账', () => {
  beforeAll(() => {
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
    ).run(USER_ID, 'free_tier_savings_test', '!test-no-login', 0);
    db.prepare('DELETE FROM usage_event WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
    db.prepare(
      `INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, llm_enabled, is_builtin, preset_key, pause_min_ms, pause_max_ms, created_at)
       VALUES ('pf_free', ?, '智谱 · 免费', 'openai', 'https://open.bigmodel.cn/api/paas/v4', '', '{}', 1, 1, 0, 'zhipu-bigmodel', 0, 0, ?)`,
    ).run(USER_ID, Date.now());
    db.prepare(
      `INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, llm_enabled, is_builtin, preset_key, pause_min_ms, pause_max_ms, created_at)
       VALUES ('pf_paid', ?, 'DeepSeek 付费', 'openai', 'https://api.deepseek.com', '', '{}', 1, 1, 0, 'deepseek', 0, 0, ?)`,
    ).run(USER_ID, Date.now());
    freePlatformId = 'pf_free';
    paidPlatformId = 'pf_paid';

    // 免费渠道：10 万输入 + 1000 输出，实际 0 成本 → 省下 0.4 + 0.016 = 0.416 元
    insertEvent('evt_free_1', freePlatformId, { input: 100_000, output: 1_000, cost: 0, snapshot: SNAPSHOT });
    // 免费渠道但快照缺失 → unpricedCalls，不虚构金额
    insertEvent('evt_free_nosnap', freePlatformId, { input: 5_000, output: 100, cost: 0, snapshot: null });
    // 付费渠道即使有快照也严格排除
    insertEvent('evt_paid_1', paidPlatformId, { input: 999_999, output: 9_999, cost: 1.23, snapshot: SNAPSHOT });
  });

  afterAll(() => {
    db.prepare('DELETE FROM usage_event WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM user WHERE id = ?').run(USER_ID);
  });

  it('只汇总免费渠道，金额 = 刊例价 − 实际成本', () => {
    const s = computeFreeTierSavings(USER_ID);
    expect(s.calls).toBe(2); // 付费渠道被排除
    expect(s.totalTokens).toBe(100_000 + 1_000 + 5_000 + 100);
    expect(s.savedCny).toBeCloseTo(0.416, 2);
    expect(s.byPlatform).toHaveLength(1);
    expect(s.byPlatform[0]).toMatchObject({ presetKey: 'zhipu-bigmodel', calls: 2, totalTokens: 106_100 });
  });

  it('快照缺失计入 unpricedCalls，不虚构金额', () => {
    const s = computeFreeTierSavings(USER_ID);
    expect(s.unpricedCalls).toBe(1);
  });

  it('其它用户数据不串账', () => {
    const s = computeFreeTierSavings('u_nobody_else');
    expect(s.calls).toBe(0);
    expect(s.savedCny).toBe(0);
  });
});

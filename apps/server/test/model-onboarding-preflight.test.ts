// 模型接入向导 · 只读预检守门（2027-01-01 方案 §3）。
//
// ★ 守门点：
//   ① 推荐排序由真实预检状态计算，纯函数可测；
//   ② /api/model-onboarding/preflight 返回脱敏状态（不含凭据 / 本机文件路径）；
//   ③ /api/cost-budget/free-tier-savings 主线只读路由恢复，返回真实省钱账。

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db.js';

const USER_ID = 'u_model_onboarding_test';

vi.mock('../src/auth.js', () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    req.user = { userId: USER_ID };
    next();
  },
}));

const { default: modelOnboardingRoutes, recommendOnboardingChannels } = await import('../src/routes/model-onboarding.js');
const { default: costBudgetRoutes } = await import('../src/routes/cost-budget.js');

let server: Server;
let baseUrl = '';

describe('模型接入向导 · 预检与省钱账', () => {
  beforeAll(async () => {
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
    ).run(USER_ID, 'model_onboarding_test', '!test-no-login', 0);
    db.prepare('DELETE FROM usage_event WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
    db.prepare(
      `INSERT INTO platform
        (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, preset_key, pause_min_ms, pause_max_ms, created_at)
       VALUES (?, ?, '火山方舟 · 豆包', 'openai', 'https://ark.cn-beijing.volces.com', NULL, '{}', 'healthy', 0, 'volces-ark', 0, 0, ?)`,
    ).run('plat_onboarding_free', USER_ID, Date.now());
    db.prepare(
      `INSERT INTO model
        (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, pricing_json, description, enabled, is_default, is_builtin, created_at)
       VALUES ('m_onboarding_free', 'plat_onboarding_free', ?, 'doubao-seed', '豆包', 'llm', 32768, '{}', '{}', NULL, 1, 0, 0, ?)`,
    ).run(USER_ID, Date.now());
    db.prepare(
      `INSERT INTO usage_event
        (id, conversation_id, user_id, platform_id, model_id, source, kind,
         input_tokens, output_tokens, cost_cny, price_snapshot_json, estimated, created_at)
       VALUES ('ev_onboarding_free', 'conv_onboarding', ?, 'plat_onboarding_free', 'doubao-seed', 'main', 'token',
               1000, 500, 0, ?, 0, ?)`,
    ).run(USER_ID, JSON.stringify({ configured: true, currency: 'CNY', input: 4, output: 16 }), Date.now());

    const app = express();
    app.use('/api/model-onboarding', modelOnboardingRoutes);
    app.use('/api/cost-budget', costBudgetRoutes);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    db.prepare('DELETE FROM usage_event WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM user WHERE id = ?').run(USER_ID);
  });

  it('推荐排序按真实预检状态计算，且始终覆盖 5 条通道', () => {
    const base = {
      tencentLocalFound: false,
      ollamaAvailable: false,
      hasEnabledPlatform: true,
      hasConfiguredSubscription: false,
      freeSavingsCalls: 0,
    };
    expect(recommendOnboardingChannels(base)).toEqual(['quick', 'free', 'api', 'web', 'local']);
    expect(recommendOnboardingChannels({ ...base, tencentLocalFound: true })[0]).toBe('quick');
    expect(recommendOnboardingChannels({ ...base, ollamaAvailable: true, hasEnabledPlatform: false })[0]).toBe('local');
    expect(recommendOnboardingChannels({ ...base, freeSavingsCalls: 3, hasEnabledPlatform: false })[0]).toBe('free');

    const all = recommendOnboardingChannels({ ...base, tencentLocalFound: true, ollamaAvailable: true });
    expect(new Set(all).size).toBe(5);
  });

  it('GET /api/model-onboarding/preflight 返回脱敏预检与真实省钱账', async () => {
    const res = await fetch(`${baseUrl}/api/model-onboarding/preflight`);
    expect(res.status).toBe(200);
    const body = await res.json();
    const data = body.data;
    expect(data.tencentLocal).toHaveProperty('found');
    expect(data.tencentLocal).not.toHaveProperty('file');
    expect(data.ollama).toHaveProperty('available');
    expect(Array.isArray(data.subscriptionProviders)).toBe(true);
    expect(Array.isArray(data.platforms)).toBe(true);
    expect(data.platforms.some((p: any) => p.id === 'plat_onboarding_free' && p.modelCount >= 1)).toBe(true);
    expect(data.freeTierSavings.calls).toBeGreaterThanOrEqual(1);
    expect(new Set(data.recommended).size).toBe(5);
    // 整包不得泄漏任何凭据字段
    expect(JSON.stringify(data)).not.toMatch(/accessToken|refreshToken|apiKeyEnc|api_key_enc|"file"/);
  });

  it('GET /api/cost-budget/free-tier-savings 主线入口恢复且返回真实汇总', async () => {
    const res = await fetch(`${baseUrl}/api/cost-budget/free-tier-savings`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.calls).toBeGreaterThanOrEqual(1);
    expect(body.data.savedCny).toBeGreaterThan(0);
    expect(body.data.byPlatform.some((e: any) => e.presetKey === 'volces-ark')).toBe(true);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  ensureCodexPlatform,
  getSubscriptionPlatformStatus,
  listCodexAccounts,
  persistCodexSession,
  removeCodexAccount,
  saveCodexAccountModels,
  saveCodexAccountUsage,
  syncCodexModelUnion,
  syncCodexModels,
} from '../src/services/subscription-store.js';

const USER_ID = 'u_subscription_store_test';
let platformId = '';

describe('订阅账号持久化', () => {
  beforeAll(() => {
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
    ).run(USER_ID, 'subscription_store_test', '!test-no-login', 0);
    db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
    platformId = ensureCodexPlatform(USER_ID).id;
  });

  afterAll(() => {
    db.prepare('DELETE FROM subscription_account WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM model WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM user WHERE id = ?').run(USER_ID);
  });

  it('创建禁用的订阅平台，登录后才启用', () => {
    const platform = db.prepare('SELECT protocol, llm_enabled, preset_key FROM platform WHERE id = ?').get(platformId) as any;
    expect(platform).toMatchObject({ protocol: 'subscription', llm_enabled: 0, preset_key: 'codex-subscription' });
  });

  it('token 只以密文保存，状态接口不返回凭据', () => {
    const account = persistCodexSession(USER_ID, platformId, {
      accessToken: 'plain-access-token',
      refreshToken: 'plain-refresh-token',
      expiresAt: Date.now() + 3600_000,
      accountId: 'acct_store_1',
      email: 'store@example.com',
      planType: 'plus',
    });
    const row = db.prepare('SELECT credential_enc FROM subscription_account WHERE id = ?').get(account.id) as any;
    expect(row.credential_enc).not.toContain('plain-access-token');
    expect(row.credential_enc).not.toContain('plain-refresh-token');
    expect(JSON.stringify(getSubscriptionPlatformStatus(USER_ID, platformId))).not.toContain('plain-access-token');
  });

  it('同步模型后写入普通模型表并启用平台', () => {
    syncCodexModels(USER_ID, platformId, [{
      id: 'gpt-5.4-codex',
      name: 'GPT-5.4 Codex',
      contextWindow: 400000,
      reasoningEfforts: ['low', 'high'],
      fastTier: true,
    }]);
    const model = db.prepare('SELECT model_id, enabled, context_window FROM model WHERE platform_id = ?').get(platformId) as any;
    const platform = db.prepare('SELECT llm_enabled FROM platform WHERE id = ?').get(platformId) as any;
    expect(model).toMatchObject({ model_id: 'gpt-5.4-codex', enabled: 1, context_window: 400000 });
    expect(platform.llm_enabled).toBe(1);
  });

  it('刷新模型时不覆盖用户别名和手填上下文窗口', () => {
    db.prepare('UPDATE model SET alias = ?, context_window = ? WHERE platform_id = ?')
      .run('我的 Codex', 200000, platformId);
    syncCodexModels(USER_ID, platformId, [{
      id: 'gpt-5.4-codex',
      name: 'GPT-5.4 Codex 新名称',
      contextWindow: 500000,
    }]);
    const model = db.prepare('SELECT alias, context_window FROM model WHERE platform_id = ?').get(platformId) as any;
    expect(model).toMatchObject({ alias: '我的 Codex', context_window: 200000 });
  });

  it('多个账号的模型目录取并集，账号状态带各自额度', () => {
    const first = listCodexAccounts(USER_ID, platformId)[0];
    saveCodexAccountModels(first.id, [{
      id: 'gpt-5.4-codex',
      name: 'GPT-5.4 Codex',
      contextWindow: 400000,
    }]);
    const second = persistCodexSession(USER_ID, platformId, {
      accessToken: 'second-access',
      refreshToken: 'second-refresh',
      expiresAt: Date.now() + 3600_000,
      accountId: 'acct_store_2',
      email: 'second@example.com',
      planType: 'pro',
    });
    saveCodexAccountModels(second.id, [{ id: 'account-only-model', name: 'Account Only' }]);
    saveCodexAccountUsage(second.id, {
      windows: [{ kind: 'weekly', usedPercent: 73, resetsAt: Date.now() + 3600_000 }],
      refreshedAt: Date.now(),
    });
    const models = syncCodexModelUnion(USER_ID, platformId);
    expect(models.map((model) => model.id)).toEqual(expect.arrayContaining(['gpt-5.4-codex', 'account-only-model']));
    const status = getSubscriptionPlatformStatus(USER_ID, platformId);
    expect(status.models).toHaveLength(2);
    expect(status.accounts.find((account) => account.accountKey === 'acct_store_2')?.usage?.windows[0].usedPercent).toBe(73);
  });

  it('移除最后一个账号后禁用平台和模型', () => {
    const accounts = listCodexAccounts(USER_ID, platformId);
    expect(accounts.length).toBeGreaterThanOrEqual(2);
    for (const account of accounts) {
      expect(removeCodexAccount(USER_ID, account.id)).toBe(true);
    }
    const platform = db.prepare('SELECT llm_enabled FROM platform WHERE id = ?').get(platformId) as any;
    const model = db.prepare('SELECT enabled FROM model WHERE platform_id = ?').get(platformId) as any;
    expect(platform.llm_enabled).toBe(0);
    expect(model.enabled).toBe(0);
  });
});

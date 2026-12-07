import crypto from 'node:crypto';
import type {
  SubscriptionAccountView,
  SubscriptionModelView,
  SubscriptionPlatformStatus,
  SubscriptionUsageView,
} from '@yan-zhi/shared';
import { db } from '../db.js';
import { DEFAULT_CONTEXT_WINDOW } from '../constants.js';
import { decrypt, encrypt } from '../utils/crypto.js';
import {
  CODEX_API_URL,
  CODEX_PREEMPT_MS,
  fetchCodexUsage,
  isPermanentCodexRefreshError,
  listCodexModels,
  refreshCodexSession,
  type CodexSession,
} from './subscription-codex.js';
import type { CodexPoolAccount } from './subscription-codex-pool.js';

const CODEX_PLATFORM_PREFIX = 'sub_codex_';

interface SubscriptionAccountRow {
  id: string;
  platform_id: string;
  user_id: string;
  provider: 'codex';
  account_key: string;
  display_name?: string | null;
  email?: string | null;
  plan_type?: string | null;
  status: SubscriptionAccountView['status'];
  credential_enc: string;
  models_json?: string | null;
  usage_json?: string | null;
  expires_at?: number | null;
  last_refresh_at?: number | null;
  last_used_at?: number | null;
  created_at: number;
  updated_at: number;
}

export function codexPlatformId(userId: string): string {
  const suffix = crypto.createHash('sha256').update(userId).digest('hex').slice(0, 16);
  return `${CODEX_PLATFORM_PREFIX}${suffix}`;
}

export function ensureCodexPlatform(userId: string): { id: string; created: boolean } {
  const id = codexPlatformId(userId);
  const existing = db.prepare('SELECT id FROM platform WHERE id = ? AND user_id = ?').get(id, userId);
  if (existing) return { id, created: false };
  db.prepare(
    `INSERT INTO platform
      (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, llm_enabled, is_builtin, preset_key, pause_min_ms, pause_max_ms, created_at)
     VALUES (?, ?, ?, 'subscription', ?, '', ?, 1, 0, 1, 'codex-subscription', 0, 0, ?)`,
  ).run(
    id,
    userId,
    'ChatGPT 订阅（Codex）',
    CODEX_API_URL,
    JSON.stringify({ provider: 'codex', experimental: true }),
    Date.now(),
  );
  return { id, created: true };
}

function rowToAccount(row: SubscriptionAccountRow): SubscriptionAccountView {
  return {
    id: row.id,
    platformId: row.platform_id,
    provider: row.provider,
    accountKey: row.account_key,
    ...(row.display_name ? { displayName: row.display_name } : {}),
    ...(row.email ? { email: row.email } : {}),
    ...(row.plan_type ? { planType: row.plan_type } : {}),
    status: row.status,
    ...(row.expires_at ? { expiresAt: row.expires_at } : {}),
    ...(parseUsage(row) ? { usage: parseUsage(row)! } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function accountId(userId: string, platformId: string, accountKey: string): string {
  const suffix = crypto.createHash('sha256')
    .update(`${userId}\0${platformId}\0${accountKey}`)
    .digest('hex')
    .slice(0, 24);
  return `subacct_${suffix}`;
}

function parseModels(row: SubscriptionAccountRow | undefined): SubscriptionModelView[] {
  if (!row?.models_json) return [];
  try {
    const parsed = JSON.parse(row.models_json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseUsage(row: SubscriptionAccountRow | undefined): SubscriptionUsageView | undefined {
  if (!row?.usage_json) return undefined;
  try {
    const parsed = JSON.parse(row.usage_json);
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function subscribeModelRowId(platformId: string, wireModelId: string): string {
  const suffix = crypto.createHash('sha256')
    .update(`${platformId}\0${wireModelId}`)
    .digest('hex')
    .slice(0, 24);
  return `submodel_${suffix}`;
}

export function listCodexAccounts(userId: string, platformId = codexPlatformId(userId)): SubscriptionAccountRow[] {
  return db.prepare(
    `SELECT * FROM subscription_account
      WHERE user_id = ? AND platform_id = ? AND provider = 'codex'
      ORDER BY updated_at DESC`,
  ).all(userId, platformId) as SubscriptionAccountRow[];
}

export function getCodexAccount(userId: string, accountIdValue: string): SubscriptionAccountRow | undefined {
  return db.prepare(
    `SELECT * FROM subscription_account
      WHERE id = ? AND user_id = ? AND provider = 'codex'`,
  ).get(accountIdValue, userId) as SubscriptionAccountRow | undefined;
}

function refreshIfNeeded(
  row: SubscriptionAccountRow,
  session: CodexSession,
  force = false,
): Promise<CodexSession> {
  if (!force && session.expiresAt - Date.now() > CODEX_PREEMPT_MS) {
    return Promise.resolve(session);
  }
  return refreshCodexSession(session).then((next) => {
    persistCodexSession(row.user_id, row.platform_id, next, row.models_json || '[]', row.usage_json);
    return next;
  });
}

export function loadCodexSession(
  row: SubscriptionAccountRow,
  options?: { forceRefresh?: boolean },
): Promise<CodexSession> {
  let session: CodexSession;
  try {
    session = JSON.parse(decrypt(row.credential_enc)) as CodexSession;
  } catch (error) {
    markCodexAccountError(row.id, '凭据无法解密，请重新登录');
    throw error;
  }
  return refreshIfNeeded(row, session, options?.forceRefresh === true).catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    if (isPermanentCodexRefreshError(error)) setCodexAccountStatus(row.id, 'expired');
    throw new Error(`Codex 登录刷新失败：${message}`);
  });
}

export function persistCodexSession(
  userId: string,
  platformId: string,
  session: CodexSession,
  modelsJson = '[]',
  usageJson?: string | null,
): SubscriptionAccountView {
  const now = Date.now();
  const id = accountId(userId, platformId, session.accountId);
  const existing = db.prepare('SELECT id FROM subscription_account WHERE id = ?').get(id);
  const encrypted = encrypt(JSON.stringify(session));
  if (existing) {
    db.prepare(
      `UPDATE subscription_account SET
        email = ?, plan_type = ?, status = 'connected', credential_enc = ?,
        models_json = ?, usage_json = ?, expires_at = ?, last_refresh_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      session.email || null,
      session.planType || null,
      encrypted,
      modelsJson,
      usageJson ?? null,
      session.expiresAt,
      now,
      now,
      id,
    );
  } else {
    db.prepare(
      `INSERT INTO subscription_account
        (id, platform_id, user_id, provider, account_key, display_name, email, plan_type, status,
         credential_enc, models_json, usage_json, expires_at, last_refresh_at, created_at, updated_at)
       VALUES (?, ?, ?, 'codex', ?, ?, ?, ?, 'connected', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      platformId,
      userId,
      session.accountId,
      session.email || session.accountId,
      session.email || null,
      session.planType || null,
      encrypted,
      modelsJson,
      usageJson ?? null,
      session.expiresAt,
      now,
      now,
      now,
    );
  }
  db.prepare('UPDATE platform SET llm_enabled = 1 WHERE id = ? AND user_id = ?').run(platformId, userId);
  const row = db.prepare('SELECT * FROM subscription_account WHERE id = ?').get(id) as SubscriptionAccountRow;
  return rowToAccount(row);
}

export function setCodexAccountStatus(accountIdValue: string, status: SubscriptionAccountView['status']): void {
  db.prepare('UPDATE subscription_account SET status = ?, updated_at = ? WHERE id = ?')
    .run(status, Date.now(), accountIdValue);
  if (status === 'connected') return;
  const row = db.prepare('SELECT user_id, platform_id FROM subscription_account WHERE id = ?')
    .get(accountIdValue) as { user_id: string; platform_id: string } | undefined;
  if (!row) return;
  const connected = db.prepare(
    `SELECT 1 FROM subscription_account
      WHERE user_id = ? AND platform_id = ? AND status = 'connected' LIMIT 1`,
  ).get(row.user_id, row.platform_id);
  if (!connected) {
    db.prepare('UPDATE platform SET llm_enabled = 0 WHERE id = ? AND user_id = ?')
      .run(row.platform_id, row.user_id);
    db.prepare('UPDATE model SET enabled = 0 WHERE platform_id = ? AND user_id = ?')
      .run(row.platform_id, row.user_id);
  }
}

export function markCodexAccountError(accountIdValue: string, _message: string): void {
  setCodexAccountStatus(accountIdValue, 'error');
}

export function saveCodexAccountModels(accountIdValue: string, models: SubscriptionModelView[]): void {
  db.prepare('UPDATE subscription_account SET models_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(models), Date.now(), accountIdValue);
}

export function saveCodexAccountUsage(accountIdValue: string, usage: SubscriptionUsageView): void {
  db.prepare('UPDATE subscription_account SET usage_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(usage), Date.now(), accountIdValue);
}

export function syncCodexModels(userId: string, platformId: string, models: SubscriptionModelView[]): void {
  const now = Date.now();
  const existing = db.prepare(
    'SELECT id, model_id, is_default FROM model WHERE platform_id = ? AND user_id = ?',
  ).all(platformId, userId) as Array<{ id: string; model_id: string; is_default: number }>;
  const byWireId = new Map(existing.map((row) => [row.model_id, row]));
  const remoteIds = new Set(models.map((model) => model.id));
  const hasDefault = existing.some((row) => row.is_default === 1 && remoteIds.has(row.model_id));
  const insert = db.prepare(
    `INSERT INTO model
      (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, pricing_json,
       description, enabled, visible, is_default, is_builtin, created_at)
     VALUES (?, ?, ?, ?, ?, 'llm', ?, ?, '{}', ?, 1, 1, ?, 0, ?)`,
  );
  const update = db.prepare(
    `UPDATE model SET alias = CASE WHEN alias IS NULL OR TRIM(alias) = '' THEN ? ELSE alias END,
      context_window = CASE WHEN context_window IS NULL OR context_window = ? THEN ? ELSE context_window END,
      capabilities_json = ?, description = ?,
      enabled = 1, is_builtin = 0 WHERE id = ?`,
  );
  db.transaction(() => {
    let defaultAssigned = hasDefault;
    for (const model of models) {
      const row = byWireId.get(model.id);
      const capabilities = ['reasoning', 'function_call', 'vision'];
      if (row) {
        update.run(
          model.name,
          DEFAULT_CONTEXT_WINDOW,
          model.contextWindow ?? null,
          JSON.stringify(capabilities),
          model.description || null,
          row.id,
        );
      } else {
        const isDefault = !defaultAssigned;
        defaultAssigned = true;
        insert.run(
          subscribeModelRowId(platformId, model.id),
          platformId,
          userId,
          model.id,
          model.name,
          model.contextWindow ?? null,
          JSON.stringify(capabilities),
          model.description || null,
          isDefault ? 1 : 0,
          now,
        );
      }
    }
    for (const row of existing) {
      if (!remoteIds.has(row.model_id)) {
        db.prepare('UPDATE model SET enabled = 0 WHERE id = ?').run(row.id);
      }
    }
  })();
  db.prepare('UPDATE platform SET llm_enabled = ? WHERE id = ? AND user_id = ?')
    .run(remoteIds.size > 0 ? 1 : 0, platformId, userId);
}

export function syncCodexModelUnion(userId: string, platformId: string): SubscriptionModelView[] {
  const models = new Map<string, SubscriptionModelView>();
  for (const account of listCodexAccounts(userId, platformId)) {
    for (const model of parseModels(account)) {
      const current = models.get(model.id);
      if (!current) {
        models.set(model.id, model);
        continue;
      }
      models.set(model.id, {
        ...current,
        ...model,
        contextWindow: Math.min(current.contextWindow || model.contextWindow || Infinity, model.contextWindow || current.contextWindow || Infinity),
        reasoningEfforts: [...new Set([...(current.reasoningEfforts || []), ...(model.reasoningEfforts || [])])],
      });
    }
  }
  const union = [...models.values()].map((model) => ({
    ...model,
    ...(Number.isFinite(model.contextWindow) ? {} : { contextWindow: undefined }),
  }));
  syncCodexModels(userId, platformId, union);
  return union;
}

export async function refreshCodexAccount(
  userId: string,
  accountIdValue: string,
): Promise<{ account: SubscriptionAccountView; models: SubscriptionModelView[]; usage?: SubscriptionUsageView }> {
  const row = getCodexAccount(userId, accountIdValue);
  if (!row) throw new Error('Codex 订阅账号不存在');
  const session = await loadCodexSession(row, { forceRefresh: true });
  const [models, usage] = await Promise.all([
    listCodexModels(session),
    fetchCodexUsage(session).catch(() => undefined),
  ]);
  saveCodexAccountModels(row.id, models);
  if (usage) saveCodexAccountUsage(row.id, usage);
  syncCodexModelUnion(userId, row.platform_id);
  const updated = getCodexAccount(userId, row.id)!;
  return { account: rowToAccount(updated), models, ...(usage ? { usage } : {}) };
}

export function getSubscriptionPlatformStatus(userId: string, platformId: string): SubscriptionPlatformStatus {
  const accounts = listCodexAccounts(userId, platformId);
  const modelMap = new Map<string, SubscriptionModelView>();
  for (const account of accounts) {
    for (const model of parseModels(account)) {
      if (!modelMap.has(model.id)) modelMap.set(model.id, model);
    }
  }
  const models = [...modelMap.values()];
  const usage = parseUsage(accounts[0]);
  return {
    platformId,
    accounts: accounts.map(rowToAccount),
    models,
    ...(usage ? { usage } : {}),
  };
}

export function removeCodexAccount(userId: string, accountIdValue: string): boolean {
  const row = getCodexAccount(userId, accountIdValue);
  if (!row) return false;
  db.prepare('DELETE FROM subscription_account WHERE id = ?').run(row.id);
  const remaining = listCodexAccounts(userId, row.platform_id);
  if (!remaining.length) {
    db.prepare('UPDATE platform SET llm_enabled = 0 WHERE id = ? AND user_id = ?').run(row.platform_id, userId);
    db.prepare('UPDATE model SET enabled = 0 WHERE platform_id = ? AND user_id = ?').run(row.platform_id, userId);
  }
  syncCodexModelUnion(userId, row.platform_id);
  return true;
}

export function getPrimaryCodexAccount(userId: string, platformId: string): SubscriptionAccountRow | undefined {
  return listCodexAccounts(userId, platformId).find((row) => row.status === 'connected');
}

export function touchCodexAccount(accountIdValue: string): void {
  db.prepare('UPDATE subscription_account SET last_used_at = ?, updated_at = ? WHERE id = ?')
    .run(Date.now(), Date.now(), accountIdValue);
}

export function listCodexPoolAccounts(userId: string, platformId: string): Array<CodexPoolAccount & SubscriptionAccountRow> {
  return listCodexAccounts(userId, platformId).map((row) => ({
    ...row,
    usage: parseUsage(row),
    lastUsedAt: row.last_used_at || undefined,
  })) as Array<CodexPoolAccount & SubscriptionAccountRow>;
}

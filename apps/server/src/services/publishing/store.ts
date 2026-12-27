import crypto from 'node:crypto';
import { v4 as uuid } from 'uuid';
import { db } from '../../db.js';
import { decrypt, encrypt } from '../../utils/crypto.js';
import type {
  PublishAccountPublic,
  PublishAccountWithCredentials,
  PublishAttemptRecord,
  PublishChannel,
  PublishContentRecord,
  PublishContentWithTargets,
  PublishFormat,
  PublishMetricRecord,
  PublishTargetRecord,
  PublishTargetStatus,
} from './types.js';

const parseJson = <T>(raw: unknown, fallback: T): T => {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

function finiteInt(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, stableValue(v)]),
  );
}

export function stableJson(value: unknown): string {
  return JSON.stringify(stableValue(value ?? null));
}

export function sha256Text(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function contentHash(input: {
  title: string;
  content?: string | null;
  tags?: string | null;
  mediaPaths?: string[] | null;
  collection?: string | null;
}): string {
  return sha256Text(stableJson({
    title: String(input.title || ''),
    content: String(input.content || ''),
    tags: String(input.tags || ''),
    mediaPaths: Array.isArray(input.mediaPaths) ? input.mediaPaths.map(String) : [],
    collection: input.collection ? String(input.collection) : null,
  }));
}

export function targetSnapshotHash(
  content: Pick<PublishContentRecord, 'contentHash'>,
  input: { platform: string; accountId?: string | null; variant?: Record<string, unknown> | null },
): string {
  return sha256Text(stableJson({
    contentHash: content.contentHash,
    platform: input.platform,
    accountId: input.accountId || null,
    variant: input.variant || {},
  }));
}

export function platformDefaultFormat(platform: string): PublishFormat {
  const p = String(platform || '').trim().toLowerCase();
  if (p === 'douyin' || p === 'kuaishou' || p === 'bilibili' || p === 'shipinhao') return 'video';
  if (p === 'wechat') return 'article';
  if (p === 'xiaohongshu' || p === 'weibo') return 'image_text';
  if (p === 'csdn' || p === 'juejin' || p === 'zhihu' || p === 'toutiao' || p === 'baijiahao') return 'article';
  return 'image_text';
}

export function platformDefaultChannel(platform: string): PublishChannel {
  const p = String(platform || '').trim().toLowerCase();
  if (p === 'kuaishou' || p === 'bilibili' || p === 'douyin' || p === 'wechat' || p === 'weibo') return 'official_api';
  if (['xiaohongshu', 'csdn', 'juejin', 'zhihu', 'toutiao', 'baijiahao', 'shipinhao'].includes(p)) {
    return 'browser_recipe';
  }
  return 'manual_handoff';
}

function rowToAccount(row: any): PublishAccountPublic {
  const metadata = parseJson<Record<string, unknown>>(row.metadata_json, {});
  const credentialFields = Array.isArray(metadata.credentialFields)
    ? metadata.credentialFields.map(String).filter(Boolean)
    : [];
  return {
    id: String(row.id),
    userId: String(row.user_id),
    platform: String(row.platform),
    label: String(row.label || row.platform),
    authMode: row.auth_mode === 'browser_session' || row.auth_mode === 'manual'
      ? row.auth_mode
      : 'oauth',
    status: row.status === 'expired' || row.status === 'revoked' ? row.status : 'active',
    credentialFields,
    metadata,
    expiresAt: finiteInt(row.expires_at),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function rowToContent(row: any): PublishContentRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    conversationId: row.conversation_id ? String(row.conversation_id) : null,
    title: String(row.title || ''),
    content: String(row.content || ''),
    tags: String(row.tags || ''),
    mediaPaths: parseJson<string[]>(row.media_paths_json, []).map(String).filter(Boolean),
    collection: row.collection ? String(row.collection) : null,
    contentHash: String(row.content_hash || ''),
    sourceType: row.source_type ? String(row.source_type) : null,
    sourceUrl: row.source_url ? String(row.source_url) : null,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function rowToTarget(row: any): PublishTargetRecord {
  return {
    id: String(row.id),
    contentId: String(row.content_id),
    userId: String(row.user_id),
    platform: String(row.platform),
    accountId: row.account_id ? String(row.account_id) : null,
    format: row.format === 'video'
      || row.format === 'image_text'
      || row.format === 'article'
      || row.format === 'audio'
      ? row.format
      : 'image_text',
    channel: row.channel === 'official_api'
      || row.channel === 'manual_handoff'
      ? row.channel
      : 'browser_recipe',
    variant: parseJson<Record<string, unknown>>(row.variant_json, {}),
    snapshotHash: String(row.snapshot_hash || ''),
    status: String(row.status || 'pending_confirm') as PublishTargetStatus,
    idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
    scheduledAt: finiteInt(row.scheduled_at),
    attemptCount: Number(row.attempt_count) || 0,
    submittedAt: finiteInt(row.submitted_at),
    publishedAt: finiteInt(row.published_at),
    platformContentId: row.platform_content_id ? String(row.platform_content_id) : null,
    platformUrl: row.platform_url ? String(row.platform_url) : null,
    remoteRef: row.remote_ref ? String(row.remote_ref) : null,
    remoteContentSha: row.remote_content_sha ? String(row.remote_content_sha) : null,
    lastErrorCode: row.last_error_code ? String(row.last_error_code) : null,
    lastErrorMessage: row.last_error_message ? String(row.last_error_message) : null,
    legacySource: Number(row.legacy_source) === 1,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function rowToAttempt(row: any): PublishAttemptRecord {
  return {
    id: String(row.id),
    targetId: String(row.target_id),
    userId: String(row.user_id),
    action: String(row.action || ''),
    status: row.status === 'success' ? 'success' : 'failed',
    requestId: row.request_id ? String(row.request_id) : null,
    platformCode: row.platform_code ? String(row.platform_code) : null,
    message: row.message ? String(row.message) : null,
    evidence: parseJson<Record<string, unknown>>(row.evidence_json, {}),
    startedAt: Number(row.started_at) || 0,
    finishedAt: finiteInt(row.finished_at),
  };
}

function rowToMetric(row: any): PublishMetricRecord {
  return {
    id: String(row.id),
    targetId: String(row.target_id),
    userId: String(row.user_id),
    views: finiteInt(row.views),
    likes: finiteInt(row.likes),
    comments: finiteInt(row.comments),
    shares: finiteInt(row.shares),
    favorites: finiteInt(row.favorites),
    raw: parseJson<Record<string, unknown>>(row.raw_json, {}),
    capturedAt: Number(row.captured_at) || 0,
  };
}

function accountRow(id: string, userId?: string): any {
  return userId
    ? db.prepare('SELECT * FROM publish_account WHERE id = ? AND user_id = ?').get(id, userId)
    : db.prepare('SELECT * FROM publish_account WHERE id = ?').get(id);
}

function contentRow(id: string, userId?: string): any {
  return userId
    ? db.prepare('SELECT * FROM publish_content WHERE id = ? AND user_id = ?').get(id, userId)
    : db.prepare('SELECT * FROM publish_content WHERE id = ?').get(id);
}

function targetRow(id: string, userId?: string): any {
  return userId
    ? db.prepare('SELECT * FROM publish_target WHERE id = ? AND user_id = ?').get(id, userId)
    : db.prepare('SELECT * FROM publish_target WHERE id = ?').get(id);
}

export function listPublishAccounts(userId: string, platform?: string): PublishAccountPublic[] {
  const rows = platform
    ? db.prepare(
      'SELECT * FROM publish_account WHERE user_id = ? AND platform = ? ORDER BY updated_at DESC',
    ).all(userId, platform)
    : db.prepare(
      'SELECT * FROM publish_account WHERE user_id = ? ORDER BY updated_at DESC',
    ).all(userId);
  return (rows as any[]).map(rowToAccount);
}

export function getPublishAccountWithCredentials(
  userId: string,
  accountId: string,
): PublishAccountWithCredentials | null {
  const row = accountRow(accountId, userId);
  if (!row) return null;
  const base = rowToAccount(row);
  const credentials = parseJson<Record<string, string>>(decrypt(String(row.credential_enc || '')), {});
  return {
    ...base,
    credentials: Object.fromEntries(
      Object.entries(credentials).map(([k, v]) => [k, String(v ?? '')]),
    ),
  };
}

export function createPublishAccount(
  userId: string,
  input: {
    platform: string;
    label?: string;
    authMode?: 'oauth' | 'browser_session' | 'manual';
    credentials: Record<string, string>;
    metadata?: Record<string, unknown>;
    expiresAt?: number | null;
  },
): PublishAccountPublic {
  const platform = String(input.platform || '').trim().toLowerCase();
  if (!platform) throw new Error('platform 不能为空');
  const credentials = Object.fromEntries(
    Object.entries(input.credentials || {})
      .map(([k, v]) => [String(k), String(v ?? '').trim()])
      .filter(([, v]) => v),
  );
  if (!Object.keys(credentials).length) throw new Error('credentials 至少需要一个字段');
  const id = uuid();
  const now = Date.now();
  const metadata = {
    ...(input.metadata || {}),
    credentialFields: Object.keys(credentials),
  };
  db.prepare(`
    INSERT INTO publish_account (
      id, user_id, platform, label, auth_mode, credential_enc, metadata_json,
      status, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
  `).run(
    id,
    userId,
    platform,
    String(input.label || platform).trim().slice(0, 80) || platform,
    input.authMode || 'oauth',
    encrypt(JSON.stringify(credentials)),
    JSON.stringify(metadata),
    input.expiresAt ?? null,
    now,
    now,
  );
  return rowToAccount(accountRow(id, userId));
}

export function deletePublishAccount(userId: string, accountId: string): boolean {
  const row = accountRow(accountId, userId);
  if (!row) return false;
  const now = Date.now();
  db.prepare(
    `UPDATE publish_target SET account_id = NULL, status = 'pending_confirm', updated_at = ?
     WHERE user_id = ? AND account_id = ?`,
  ).run(now, userId, accountId);
  return db.prepare('DELETE FROM publish_account WHERE id = ? AND user_id = ?')
    .run(accountId, userId).changes > 0;
}

export interface PublishOAuthAppWithSecret {
  userId: string;
  platform: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string[];
  createdAt: number;
  updatedAt: number;
}

export function savePublishOAuthApp(
  userId: string,
  input: {
    platform: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    scopes?: string[];
  },
): PublishOAuthAppWithSecret {
  const platform = String(input.platform || '').trim().toLowerCase();
  const clientId = String(input.clientId || '').trim();
  const clientSecret = String(input.clientSecret || '').trim();
  const redirectUri = String(input.redirectUri || '').trim();
  if (!platform || !clientId || !clientSecret || !redirectUri) {
    throw new Error('platform / clientId / clientSecret / redirectUri 必填');
  }
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    throw new Error('redirectUri 必须是合法 http/https 地址');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('redirectUri 只支持 http/https');
  }
  const scopes = (input.scopes || []).map(String).map((item) => item.trim()).filter(Boolean);
  const now = Date.now();
  db.prepare(`
    INSERT INTO publish_oauth_app (
      user_id, platform, client_id, client_secret_enc, redirect_uri, scopes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, platform) DO UPDATE SET
      client_id = excluded.client_id,
      client_secret_enc = excluded.client_secret_enc,
      redirect_uri = excluded.redirect_uri,
      scopes = excluded.scopes,
      updated_at = excluded.updated_at
  `).run(
    userId,
    platform,
    clientId,
    encrypt(clientSecret),
    redirectUri,
    scopes.join(','),
    now,
    now,
  );
  return getPublishOAuthAppWithSecret(userId, platform)!;
}

export function getPublishOAuthAppWithSecret(
  userId: string,
  platform: string,
): PublishOAuthAppWithSecret | null {
  const row = db.prepare(
    'SELECT * FROM publish_oauth_app WHERE user_id = ? AND platform = ?',
  ).get(userId, String(platform || '').trim().toLowerCase()) as any;
  if (!row) return null;
  return {
    userId: String(row.user_id),
    platform: String(row.platform),
    clientId: String(row.client_id),
    clientSecret: decrypt(String(row.client_secret_enc || '')),
    redirectUri: String(row.redirect_uri),
    scopes: String(row.scopes || '').split(',').map((item) => item.trim()).filter(Boolean),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

export function createPublishOAuthState(input: {
  state: string;
  userId: string;
  platform: string;
  label?: string | null;
  expiresAt: number;
  now?: number;
}): void {
  const now = input.now ?? Date.now();
  db.prepare('DELETE FROM publish_oauth_state WHERE expires_at < ?').run(now);
  db.prepare(`
    INSERT INTO publish_oauth_state (state, user_id, platform, label, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    input.state,
    input.userId,
    input.platform,
    input.label || null,
    input.expiresAt,
    now,
  );
}

export function consumePublishOAuthState(state: string, now = Date.now()): {
  state: string;
  userId: string;
  platform: string;
  label: string | null;
  expiresAt: number;
} | null {
  const key = String(state || '').trim();
  if (!key) return null;
  const row = db.prepare('SELECT * FROM publish_oauth_state WHERE state = ?').get(key) as any;
  db.prepare('DELETE FROM publish_oauth_state WHERE state = ?').run(key);
  if (!row || Number(row.expires_at) < now) return null;
  return {
    state: key,
    userId: String(row.user_id),
    platform: String(row.platform),
    label: row.label ? String(row.label) : null,
    expiresAt: Number(row.expires_at),
  };
}

export function updatePublishAccountCredentials(
  userId: string,
  accountId: string,
  credentials: Record<string, string>,
  patch: {
    label?: string;
    metadata?: Record<string, unknown>;
    expiresAt?: number | null;
    status?: 'active' | 'expired' | 'revoked';
  } = {},
): PublishAccountPublic {
  const row = accountRow(accountId, userId);
  if (!row) throw new Error('发布账号不存在');
  const clean = Object.fromEntries(
    Object.entries(credentials || {})
      .map(([k, v]) => [String(k), String(v ?? '').trim()])
      .filter(([, v]) => v),
  );
  if (!Object.keys(clean).length) throw new Error('credentials 不能为空');
  const metadata = patch.metadata || parseJson<Record<string, unknown>>(row.metadata_json, {});
  const now = Date.now();
  db.prepare(`
    UPDATE publish_account SET
      label = ?, credential_enc = ?, metadata_json = ?, status = ?,
      expires_at = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
    String(patch.label || row.label || row.platform).trim().slice(0, 80),
    encrypt(JSON.stringify(clean)),
    JSON.stringify({ ...metadata, credentialFields: Object.keys(clean) }),
    patch.status || 'active',
    patch.expiresAt === undefined ? row.expires_at : patch.expiresAt,
    now,
    accountId,
    userId,
  );
  return rowToAccount(accountRow(accountId, userId));
}

export function upsertOAuthPublishAccount(input: {
  userId: string;
  platform: string;
  label?: string | null;
  externalUserId?: string | null;
  clientId: string;
  credentials: Record<string, string>;
  metadata?: Record<string, unknown>;
  expiresAt?: number | null;
}): PublishAccountPublic {
  const platform = String(input.platform).trim().toLowerCase();
  const rows = db.prepare(
    'SELECT * FROM publish_account WHERE user_id = ? AND platform = ? ORDER BY updated_at DESC',
  ).all(input.userId, platform) as any[];
  const existing = input.externalUserId
    ? rows.find((row) => {
      const meta = parseJson<Record<string, unknown>>(row.metadata_json, {});
      return String(meta.openId || '') === String(input.externalUserId)
        && String(meta.clientId || '') === String(input.clientId || '');
    })
    : undefined;
  const metadata = {
    ...(input.metadata || {}),
    clientId: input.clientId,
    openId: input.externalUserId || null,
  };
  if (existing) {
    return updatePublishAccountCredentials(input.userId, String(existing.id), input.credentials, {
      label: input.label || String(existing.label || platform),
      metadata,
      expiresAt: input.expiresAt ?? null,
      status: 'active',
    });
  }
  return createPublishAccount(input.userId, {
    platform,
    label: input.label || `${platform} 账号`,
    credentials: input.credentials,
    metadata,
    expiresAt: input.expiresAt ?? null,
  });
}

export function listPublishAttempts(userId: string, targetId: string): PublishAttemptRecord[] {
  const own = targetRow(targetId, userId);
  if (!own) return [];
  return (db.prepare(
    'SELECT * FROM publish_attempt WHERE target_id = ? ORDER BY started_at DESC LIMIT 200',
  ).all(targetId) as any[]).map(rowToAttempt);
}

export function listPublishMetrics(userId: string, targetId: string): PublishMetricRecord[] {
  const own = targetRow(targetId, userId);
  if (!own) return [];
  return (db.prepare(
    'SELECT * FROM publish_metric WHERE target_id = ? ORDER BY captured_at DESC LIMIT 200',
  ).all(targetId) as any[]).map(rowToMetric);
}

export function recordPublishAttempt(input: {
  userId: string;
  targetId: string;
  action: string;
  status: 'success' | 'failed';
  requestId?: string | null;
  platformCode?: string | null;
  message?: string | null;
  evidence?: Record<string, unknown>;
  startedAt?: number;
  finishedAt?: number | null;
}): PublishAttemptRecord {
  const id = uuid();
  const startedAt = Number(input.startedAt) || Date.now();
  const finishedAt = input.finishedAt === undefined ? Date.now() : input.finishedAt;
  db.prepare(`
    INSERT INTO publish_attempt (
      id, target_id, user_id, action, status, request_id, platform_code,
      message, evidence_json, started_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.targetId,
    input.userId,
    input.action,
    input.status,
    input.requestId || null,
    input.platformCode || null,
    input.message ? String(input.message).slice(0, 1000) : null,
    JSON.stringify(input.evidence || {}),
    startedAt,
    finishedAt,
  );
  return rowToAttempt(db.prepare('SELECT * FROM publish_attempt WHERE id = ?').get(id));
}

export function recordPublishMetric(input: {
  userId: string;
  targetId: string;
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  favorites?: number | null;
  raw?: Record<string, unknown>;
  capturedAt?: number;
}): PublishMetricRecord {
  const id = uuid();
  const capturedAt = Number(input.capturedAt) || Date.now();
  const clean = (v: unknown) => {
    const n = finiteInt(v);
    return n === null ? null : Math.max(0, n);
  };
  db.prepare(`
    INSERT INTO publish_metric (
      id, target_id, user_id, views, likes, comments, shares, favorites, raw_json, captured_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.targetId,
    input.userId,
    clean(input.views),
    clean(input.likes),
    clean(input.comments),
    clean(input.shares),
    clean(input.favorites),
    JSON.stringify(input.raw || {}),
    capturedAt,
  );
  return rowToMetric(db.prepare('SELECT * FROM publish_metric WHERE id = ?').get(id));
}

function targetRowsForContent(contentId: string): PublishTargetRecord[] {
  return (db.prepare(
    'SELECT * FROM publish_target WHERE content_id = ? ORDER BY created_at ASC',
  ).all(contentId) as any[]).map(rowToTarget);
}

export function getPublishContent(userId: string, contentId: string): PublishContentWithTargets | null {
  ensurePublishingForLegacyQueueId(userId, contentId);
  const row = contentRow(contentId, userId);
  if (!row) return null;
  return {
    ...rowToContent(row),
    targets: targetRowsForContent(contentId),
  };
}

/** 更新内容包正文/标题/标签（媒体转存回写或链接采集编辑器保存）；同步重算内容哈希 */
export function updatePublishContentBody(
  userId: string,
  contentId: string,
  patch: { title?: string; content?: string; tags?: string; mediaPaths?: string[]; collection?: string | null },
): PublishContentWithTargets {
  const row = contentRow(contentId, userId);
  if (!row) throw new Error('发布内容不存在');
  const current = rowToContent(row);
  const title = patch.title !== undefined ? String(patch.title).trim() : current.title;
  if (!title) throw new Error('title 不能为空');
  const content = patch.content !== undefined ? String(patch.content) : current.content;
  const tags = patch.tags !== undefined ? String(patch.tags) : current.tags;
  const mediaPaths = patch.mediaPaths !== undefined ? patch.mediaPaths.map(String).filter(Boolean) : current.mediaPaths;
  const collection = patch.collection !== undefined ? patch.collection : current.collection;
  const hash = contentHash({ title, content, tags, mediaPaths, collection });
  const now = Date.now();
  db.prepare(
    `UPDATE publish_content SET title = ?, content = ?, tags = ?, media_paths_json = ?,
       collection = ?, content_hash = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
  ).run(title, content, tags, JSON.stringify(mediaPaths), collection, hash, now, contentId, userId);
  return getPublishContent(userId, contentId)!;
}

/** 失败单项重试：把 failed / needs_user_action / retry_wait 重置为 approved（保留远端草稿关联） */
export function resetPublishTargetForRetry(userId: string, targetId: string): PublishTargetRecord {
  const row = targetRow(targetId, userId);
  if (!row) throw new Error('发布目标不存在');
  const status = String(row.status || '');
  if (!['failed', 'needs_user_action', 'retry_wait'].includes(status)) {
    throw new Error(`当前状态 ${status} 不能重试（只重放失败项）`);
  }
  const now = Date.now();
  db.prepare(
    `UPDATE publish_target SET status = 'approved', last_error_code = NULL, last_error_message = NULL, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(now, targetId, userId);
  syncLegacyFromTarget(targetId);
  return rowToTarget(targetRow(targetId, userId));
}

export function listPublishContents(userId: string, limit = 200): PublishContentWithTargets[] {
  syncAllLegacyRows(userId);
  const rows = db.prepare(
    'SELECT * FROM publish_content WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?',
  ).all(userId, Math.max(1, Math.min(500, Math.floor(limit) || 200))) as any[];
  return rows.map((row) => ({
    ...rowToContent(row),
    targets: targetRowsForContent(String(row.id)),
  }));
}

export function getPublishTarget(userId: string, targetId: string): PublishTargetRecord | null {
  const row = targetRow(targetId, userId);
  return row ? rowToTarget(row) : null;
}

export function getPublishTargetContext(
  userId: string,
  targetId: string,
): { content: PublishContentRecord; target: PublishTargetRecord } | null {
  const target = getPublishTarget(userId, targetId);
  if (!target) return null;
  const content = contentRow(target.contentId, userId);
  if (!content) return null;
  return { content: rowToContent(content), target };
}

export function createPublishContent(
  userId: string,
  input: {
    conversationId?: string | null;
    title: string;
    content?: string | null;
    tags?: string | null;
    mediaPaths?: string[] | null;
    collection?: string | null;
    sourceType?: string | null;
    sourceUrl?: string | null;
    targets?: Array<{
      platform: string;
      accountId?: string | null;
      format?: PublishFormat;
      channel?: PublishChannel;
      variant?: Record<string, unknown>;
      scheduledAt?: number | null;
    }>;
  },
): PublishContentWithTargets {
  const title = String(input.title || '').trim();
  if (!title) throw new Error('title 不能为空');
  const targets = Array.isArray(input.targets) ? input.targets : [];
  if (!targets.length) throw new Error('至少需要一个平台目标');
  const id = uuid();
  const now = Date.now();
  const mediaPaths = Array.isArray(input.mediaPaths) ? input.mediaPaths.map(String).filter(Boolean) : [];
  const hash = contentHash({
    title,
    content: input.content,
    tags: input.tags,
    mediaPaths,
    collection: input.collection,
  });
  db.prepare(`
    INSERT INTO publish_content (
      id, user_id, conversation_id, title, content, tags, media_paths_json,
      collection, content_hash, source_type, source_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    userId,
    input.conversationId || null,
    title,
    String(input.content || ''),
    String(input.tags || ''),
    JSON.stringify(mediaPaths),
    input.collection || null,
    hash,
    input.sourceType || null,
    input.sourceUrl || null,
    now,
    now,
  );
  for (const target of targets) {
    const platform = String(target.platform || '').trim().toLowerCase();
    if (!platform) throw new Error('target.platform 不能为空');
    const accountId = target.accountId ? String(target.accountId) : null;
    if (accountId) {
      const account = getPublishAccountWithCredentials(userId, accountId);
      if (!account) throw new Error(`发布账号不存在：${accountId}`);
      if (account.platform !== platform) throw new Error(`账号 ${account.label} 不属于 ${platform}`);
    }
    const channel = target.channel || platformDefaultChannel(platform);
    const variant = target.variant && typeof target.variant === 'object' ? target.variant : {};
    insertPublishTarget({
      contentId: id,
      userId,
      platform,
      accountId,
      format: target.format || platformDefaultFormat(platform),
      channel,
      variant,
      status: 'pending_confirm',
      legacySource: false,
      scheduledAt: target.scheduledAt ?? null,
      snapshotHash: sha256Text(stableJson({
        contentHash: hash,
        platform,
        accountId,
        variant,
      })),
      now,
    });
  }
  return getPublishContent(userId, id)!;
}

function insertPublishTarget(input: {
  contentId: string;
  userId: string;
  platform: string;
  accountId: string | null;
  format: PublishFormat;
  channel: PublishChannel;
  variant: Record<string, unknown>;
  status: PublishTargetStatus;
  legacySource: boolean;
  scheduledAt?: number | null;
  snapshotHash: string;
  now: number;
}): PublishTargetRecord {
  const id = `pt_${uuid()}`;
  db.prepare(`
    INSERT INTO publish_target (
      id, content_id, user_id, platform, account_id, format, channel, variant_json,
      snapshot_hash, status, idempotency_key, scheduled_at, attempt_count,
      submitted_at, published_at, platform_content_id, platform_url,
      last_error_code, last_error_message, legacy_source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, ?)
  `).run(
    id,
    input.contentId,
    input.userId,
    input.platform,
    input.accountId,
    input.format,
    input.channel,
    JSON.stringify(input.variant || {}),
    input.snapshotHash,
    input.status,
    input.scheduledAt ?? null,
    input.legacySource ? 1 : 0,
    input.now,
    input.now,
  );
  return rowToTarget(targetRow(id));
}

export function updatePublishTargetAccount(
  userId: string,
  targetId: string,
  accountId: string | null,
): PublishTargetRecord {
  const row = targetRow(targetId, userId);
  if (!row) throw new Error('发布目标不存在');
  if (accountId) {
    const account = getPublishAccountWithCredentials(userId, accountId);
    if (!account) throw new Error('发布账号不存在');
    if (account.platform !== String(row.platform)) throw new Error('账号平台与发布目标不一致');
  }
  const now = Date.now();
  db.prepare(`
    UPDATE publish_target
    SET account_id = ?, status = 'pending_confirm', snapshot_hash = ?,
        last_error_code = NULL, last_error_message = NULL, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
    accountId,
    targetSnapshotHash(rowToContent(contentRow(String(row.content_id), userId)), {
      platform: String(row.platform),
      accountId,
      variant: parseJson<Record<string, unknown>>(row.variant_json, {}),
    }),
    now,
    targetId,
    userId,
  );
  syncLegacyFromTarget(targetId);
  return rowToTarget(targetRow(targetId, userId));
}

export function updatePublishTargetVariant(
  userId: string,
  targetId: string,
  variantPatch: Record<string, unknown>,
): PublishTargetRecord {
  const row = targetRow(targetId, userId);
  if (!row) throw new Error('发布目标不存在');
  const content = contentRow(String(row.content_id), userId);
  if (!content) throw new Error('发布内容不存在');
  const variant = {
    ...parseJson<Record<string, unknown>>(row.variant_json, {}),
    ...(variantPatch || {}),
  };
  const now = Date.now();
  db.prepare(`
    UPDATE publish_target
    SET variant_json = ?, snapshot_hash = ?, status = 'pending_confirm',
        last_error_code = NULL, last_error_message = NULL, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
    JSON.stringify(variant),
    targetSnapshotHash(rowToContent(content), {
      platform: String(row.platform),
      accountId: row.account_id ? String(row.account_id) : null,
      variant,
    }),
    now,
    targetId,
    userId,
  );
  syncLegacyFromTarget(targetId);
  return rowToTarget(targetRow(targetId, userId));
}

const TARGET_TRANSITIONS: Record<PublishTargetStatus, PublishTargetStatus[]> = {
  draft: ['pending_confirm', 'canceled'],
  pending_confirm: ['approved', 'canceled'],
  approved: ['queued', 'pending_confirm', 'needs_user_action', 'failed', 'canceled'],
  queued: ['uploading', 'failed', 'unknown', 'canceled'],
  uploading: ['submitted', 'under_review', 'published', 'failed', 'unknown', 'needs_user_action'],
  submitted: ['under_review', 'published', 'failed', 'unknown'],
  under_review: ['published', 'failed', 'unknown', 'needs_user_action'],
  needs_user_action: ['pending_confirm', 'queued', 'failed', 'canceled'],
  retry_wait: ['queued', 'pending_confirm', 'failed', 'canceled'],
  failed: ['pending_confirm', 'queued', 'canceled'],
  unknown: ['under_review', 'published', 'failed', 'pending_confirm', 'canceled'],
  published: [],
  canceled: ['pending_confirm'],
};

export function canTransitionTarget(from: PublishTargetStatus, to: PublishTargetStatus): boolean {
  return from === to || TARGET_TRANSITIONS[from]?.includes(to) === true;
}

export function transitionPublishTarget(
  userId: string,
  targetId: string,
  nextStatus: PublishTargetStatus,
  patch: {
    platformContentId?: string | null;
    platformUrl?: string | null;
    remoteRef?: string | null;
    remoteContentSha?: string | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    submittedAt?: number | null;
    publishedAt?: number | null;
    incrementAttempt?: boolean;
  } = {},
): PublishTargetRecord {
  const row = targetRow(targetId, userId);
  if (!row) throw new Error('发布目标不存在');
  const current = String(row.status || 'pending_confirm') as PublishTargetStatus;
  if (!canTransitionTarget(current, nextStatus)) {
    throw new Error(`发布状态不能从 ${current} 迁移到 ${nextStatus}`);
  }
  const now = Date.now();
  const nextAttempt = (Number(row.attempt_count) || 0) + (patch.incrementAttempt ? 1 : 0);
  db.prepare(`
    UPDATE publish_target SET
      status = ?, attempt_count = ?,
      platform_content_id = COALESCE(?, platform_content_id),
      platform_url = COALESCE(?, platform_url),
      remote_ref = COALESCE(?, remote_ref),
      remote_content_sha = COALESCE(?, remote_content_sha),
      last_error_code = ?, last_error_message = ?,
      submitted_at = COALESCE(?, submitted_at),
      published_at = COALESCE(?, published_at),
      updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
    nextStatus,
    nextAttempt,
    patch.platformContentId ?? null,
    patch.platformUrl ?? null,
    patch.remoteRef ?? null,
    patch.remoteContentSha ?? null,
    patch.errorCode ?? null,
    patch.errorMessage ? String(patch.errorMessage).slice(0, 1000) : null,
    patch.submittedAt ?? null,
    patch.publishedAt ?? null,
    now,
    targetId,
    userId,
  );
  syncLegacyFromTarget(targetId);
  return rowToTarget(targetRow(targetId, userId));
}

export function approvePublishTarget(userId: string, targetId: string): PublishTargetRecord {
  const row = targetRow(targetId, userId);
  if (!row) throw new Error('发布目标不存在');
  if (String(row.status) !== 'pending_confirm') {
    throw new Error(`当前状态是 ${row.status}，只有待确认目标可以批准`);
  }
  if (String(row.channel) === 'official_api' && !row.account_id) {
    throw new Error('官方发布通道必须先选择账号');
  }
  const content = contentRow(String(row.content_id), userId);
  if (!content) throw new Error('发布内容不存在');
  const snapshot = targetSnapshotHash(rowToContent(content), {
    platform: String(row.platform),
    accountId: row.account_id ? String(row.account_id) : null,
    variant: parseJson<Record<string, unknown>>(row.variant_json, {}),
  });
  const now = Date.now();
  db.prepare(`
    UPDATE publish_target SET status = 'approved', snapshot_hash = ?,
      last_error_code = NULL, last_error_message = NULL, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(snapshot, now, targetId, userId);
  syncLegacyFromTarget(targetId);
  return rowToTarget(targetRow(targetId, userId));
}

export function setPublishTargetBackToPending(userId: string, targetId: string): PublishTargetRecord {
  const row = targetRow(targetId, userId);
  if (!row) throw new Error('发布目标不存在');
  const from = String(row.status || '') as PublishTargetStatus;
  if (from === 'published') throw new Error('已发布目标不能直接撤回；如需重发请新建目标');
  if (!canTransitionTarget(from, 'pending_confirm')) {
    throw new Error(`当前状态 ${from} 不能回到待确认`);
  }
  return transitionPublishTarget(userId, targetId, 'pending_confirm', {
    errorCode: null,
    errorMessage: null,
  });
}

function legacyStatusFromTarget(status: PublishTargetStatus): {
  queueStatus: string | null;
  published: boolean;
} {
  if (status === 'pending_confirm' || status === 'draft') return { queueStatus: 'pending', published: false };
  if (status === 'published') return { queueStatus: 'published', published: true };
  if (status === 'canceled') return { queueStatus: 'rejected', published: false };
  return { queueStatus: 'approved', published: false };
}

export function syncLegacyFromTarget(targetId: string): void {
  const target = targetRow(targetId);
  if (!target || Number(target.legacy_source) !== 1) return;
  const queue = db.prepare('SELECT * FROM publish_queue WHERE id = ?').get(String(target.content_id)) as any;
  if (!queue) return;
  const mapped = legacyStatusFromTarget(String(target.status) as PublishTargetStatus);
  const now = Date.now();
  const note = target.last_error_message
    ? `发布中心 · ${target.status} · ${target.last_error_message}`
    : target.platform_content_id
      ? `发布中心 · ${target.status} · ${target.platform_content_id}${target.platform_url ? ` · ${target.platform_url}` : ''}`
      : `发布中心 · ${target.status}`;
  db.prepare(`
    UPDATE publish_queue SET
      status = COALESCE(?, status),
      published_at = CASE WHEN ? = 1 THEN COALESCE(published_at, ?) ELSE published_at END,
      note = ?, updated_at = ?
    WHERE id = ?
  `).run(
    mapped.queueStatus,
    mapped.published ? 1 : 0,
    mapped.published ? (finiteInt(target.published_at) || now) : null,
    note,
    now,
    String(target.content_id),
  );
}

function ensureLegacyContent(row: any): PublishContentRecord {
  const mediaPaths = parseJson<string[]>(row.media_paths_json, []).map(String).filter(Boolean);
  const hash = contentHash({
    title: row.title,
    content: row.content,
    tags: row.tags,
    mediaPaths,
    collection: row.collection,
  });
  db.prepare(`
    INSERT INTO publish_content (
      id, user_id, conversation_id, title, content, tags, media_paths_json,
      collection, content_hash, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      conversation_id = excluded.conversation_id,
      title = excluded.title,
      content = excluded.content,
      tags = excluded.tags,
      media_paths_json = excluded.media_paths_json,
      collection = excluded.collection,
      content_hash = excluded.content_hash,
      updated_at = excluded.updated_at
  `).run(
    String(row.id),
    String(row.user_id),
    row.conversation_id || null,
    String(row.title || ''),
    String(row.content || ''),
    String(row.tags || ''),
    JSON.stringify(mediaPaths),
    row.collection || null,
    hash,
    Number(row.created_at) || Date.now(),
    Number(row.updated_at) || Date.now(),
  );
  return rowToContent(contentRow(String(row.id))!);
}

export function ensurePublishingForLegacyQueueRow(row: any): PublishContentWithTargets | null {
  if (!row?.id || !row?.user_id) return null;
  const content = ensureLegacyContent(row);
  const existingTargets = targetRowsForContent(content.id);
  let target = db.prepare(
    'SELECT * FROM publish_target WHERE content_id = ? AND legacy_source = 1 LIMIT 1',
  ).get(content.id) as any;
  if (!target && existingTargets.length) {
    const now = Date.now();
    for (const item of existingTargets) {
      let next: PublishTargetStatus | null = null;
      if (row.status === 'pending' && item.status !== 'pending_confirm') next = 'pending_confirm';
      if (row.status === 'approved' && item.status === 'pending_confirm'
        && (item.channel !== 'official_api' || item.accountId)) next = 'approved';
      if (row.status === 'published' && item.status !== 'published') next = 'published';
      if (row.status === 'rejected' && item.status !== 'canceled') next = 'canceled';
      if (!next) continue;
      db.prepare('UPDATE publish_target SET status = ?, updated_at = ? WHERE id = ?')
        .run(next, now, item.id);
      if (next === 'published') {
        db.prepare('UPDATE publish_target SET published_at = COALESCE(published_at, ?) WHERE id = ?')
          .run(Number(row.published_at) || now, item.id);
      }
    }
    return {
      ...content,
      targets: targetRowsForContent(content.id),
    };
  }
  if (!target) {
    const platform = String(row.platform || 'unknown').trim().toLowerCase();
    const initialStatus: PublishTargetStatus = row.status === 'approved'
      ? 'approved'
      : row.status === 'published'
        ? 'published'
        : row.status === 'rejected'
          ? 'canceled'
          : 'pending_confirm';
    const variant = {};
    target = insertPublishTarget({
      contentId: content.id,
      userId: String(row.user_id),
      platform,
      accountId: null,
      format: platformDefaultFormat(platform),
      channel: platformDefaultChannel(platform),
      variant,
      status: initialStatus,
      legacySource: true,
      snapshotHash: targetSnapshotHash(content, {
        platform,
        accountId: null,
        variant,
      }),
      now: Number(row.updated_at) || Date.now(),
    });
    if (initialStatus === 'published') {
      db.prepare('UPDATE publish_target SET published_at = ?, updated_at = ? WHERE id = ?')
        .run(Number(row.published_at) || Date.now(), Date.now(), target.id);
    }
  } else {
    const current = String(target.status || '') as PublishTargetStatus;
    if (row.status === 'pending' && current !== 'pending_confirm') {
      db.prepare("UPDATE publish_target SET status = 'pending_confirm', updated_at = ? WHERE id = ?")
        .run(Date.now(), target.id);
    } else if (row.status === 'approved' && current === 'pending_confirm') {
      if (target.channel !== 'official_api' || target.account_id) {
        db.prepare("UPDATE publish_target SET status = 'approved', updated_at = ? WHERE id = ?")
          .run(Date.now(), target.id);
      }
    } else if (row.status === 'published' && current !== 'published') {
      db.prepare(
        "UPDATE publish_target SET status = 'published', published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ?",
      ).run(Number(row.published_at) || Date.now(), Date.now(), target.id);
    } else if (row.status === 'rejected' && current !== 'canceled') {
      db.prepare("UPDATE publish_target SET status = 'canceled', updated_at = ? WHERE id = ?")
        .run(Date.now(), target.id);
    }
  }
  return {
    ...content,
    targets: targetRowsForContent(content.id),
  };
}

export function ensurePublishingForLegacyQueueId(userId: string, queueId: string): PublishContentWithTargets | null {
  const row = db.prepare('SELECT * FROM publish_queue WHERE id = ? AND user_id = ?').get(queueId, userId);
  return row ? ensurePublishingForLegacyQueueRow(row) : null;
}

function syncAllLegacyRows(userId: string): void {
  const rows = db.prepare(
    'SELECT * FROM publish_queue WHERE user_id = ? ORDER BY updated_at DESC LIMIT 500',
  ).all(userId) as any[];
  for (const row of rows) ensurePublishingForLegacyQueueRow(row);
}

export function markLegacyPublishedInPublishing(userId: string, queueId: string, note?: string | null): void {
  const content = ensurePublishingForLegacyQueueId(userId, queueId);
  const target = content?.targets[0];
  if (!target) return;
  const now = Date.now();
  if (!['published', 'failed', 'canceled', 'unknown'].includes(target.status)) {
    db.prepare(`
      UPDATE publish_target SET status = 'published', published_at = COALESCE(published_at, ?),
        platform_url = COALESCE(?, platform_url), last_error_code = NULL, last_error_message = NULL,
        updated_at = ? WHERE id = ?
    `).run(now, note || null, now, target.id);
  }
}

export function recordLegacyStatsInPublishing(
  userId: string,
  queueId: string,
  stats: {
    views?: number;
    likes?: number;
    comments?: number;
    shares?: number;
    note?: string;
    recordedAt?: number;
  },
): void {
  const content = ensurePublishingForLegacyQueueId(userId, queueId);
  const target = content?.targets[0];
  if (!target) return;
  recordPublishMetric({
    userId,
    targetId: target.id,
    views: stats.views,
    likes: stats.likes,
    comments: stats.comments,
    shares: stats.shares,
    raw: { note: stats.note || null, source: 'legacy_tool' },
    capturedAt: stats.recordedAt,
  });
}

export function deleteLegacyPublishingRecord(userId: string, contentId: string): void {
  const targets = db.prepare(
    'SELECT id FROM publish_target WHERE user_id = ? AND content_id = ?',
  ).all(userId, contentId) as any[];
  for (const target of targets) {
    db.prepare('DELETE FROM publish_metric WHERE target_id = ? AND user_id = ?').run(String(target.id), userId);
    db.prepare('DELETE FROM publish_attempt WHERE target_id = ? AND user_id = ?').run(String(target.id), userId);
    db.prepare('DELETE FROM publish_target WHERE id = ? AND user_id = ?').run(String(target.id), userId);
  }
  db.prepare('DELETE FROM publish_content WHERE id = ? AND user_id = ?').run(contentId, userId);
}

export function recoverInterruptedPublishTargets(): number {
  const rows = db.prepare(
    "SELECT * FROM publish_target WHERE status IN ('queued', 'uploading')",
  ).all() as any[];
  const now = Date.now();
  for (const row of rows) {
    db.prepare(`
      UPDATE publish_target SET status = 'failed', last_error_code = 'SERVER_RESTARTED',
        last_error_message = '服务重启导致发布中断，请确认现场后重试；系统不会自动重复发布',
        updated_at = ? WHERE id = ?
    `).run(now, String(row.id));
    syncLegacyFromTarget(String(row.id));
  }
  return rows.length;
}

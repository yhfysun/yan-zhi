/**
 * 个人 MCP 连接器的 OAuth 2.1 授权闭环（每用户独立授权 + 动态客户端注册）。
 *
 * 与企业集中式 MCP（enterprise/mcp-oauth.ts）的区别：
 * - 企业侧由管理员配置 Provider（clientId / clientSecret 手工录入）；
 * - 个人连接器（如 LibTV）走 RFC 7591 动态客户端注册，用户**不需要**填写 client ID / secret，
 *   授权服务器元数据与受保护资源元数据都从 well-known 端点实时发现。
 *
 * 安全约束（docs/LibTV-HappyWan视频创作融合方案-2026-12-08.md §11）：
 * 1. state 只存 sha256；PKCE verifier 加密存；一次性消费 + TTL + redirect_uri 绑定。
 * 2. 回调不依赖登录态（第三方重定向带不了 JWT），认证完全靠 state 与 redirect_uri 校验。
 * 3. token / client_secret 只以 AES-GCM 密文落库；API、错误与日志一律不回显。
 * 4. 刷新失败或上游 401 一律转成「需要重新授权」，绝不退化成无认证继续请求。
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  buildAuthorizationUrl,
  createOAuthState,
  createPkcePair,
  discoverAuthorizationServerMetadata,
  discoverProtectedResourceMetadata,
  exchangeAuthorizationCode,
  refreshOAuthToken,
  registerOAuthClient,
  type OAuthAuthorizationServerMetadata,
  type OAuthClientRegistration,
} from '@yan-zhi/core';
import { db } from '../db.js';
import { decrypt, encrypt } from '../utils/crypto.js';
import { safeOAuthErrorPreview } from '../enterprise/mcp-oauth.js';

export const PERSONAL_MCP_OAUTH_CALLBACK_PATH = '/api/mcp-servers/oauth/callback';
const SESSION_TTL_MS = 10 * 60 * 1000;
const EXPIRY_SKEW_MS = 60 * 1000;

export class PersonalMcpOAuthError extends Error {
  readonly code: string;
  readonly status: number;
  readonly serverId?: string;
  constructor(code: string, message: string, status = 400, serverId?: string) {
    super(message);
    this.name = 'PersonalMcpOAuthError';
    this.code = code;
    this.status = status;
    this.serverId = serverId;
  }
}

interface StoredToken {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  expiresAt: number;
  scopes: string[];
  obtainedAt: number;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** 解密失败（密钥不匹配 / 密文损坏）一律按「没有可用凭证」处理，绝不抛原始错误。 */
function safeDecrypt(payload: unknown): string {
  if (typeof payload !== 'string' || !payload) return '';
  try { return decrypt(payload); } catch { return ''; }
}

function serverRow(serverId: string, userId?: string): any {
  const row = db.prepare('SELECT * FROM mcp_server WHERE id = ?').get(serverId) as any;
  if (!row) throw new PersonalMcpOAuthError('MCP_SERVER_NOT_FOUND', 'MCP 服务不存在', 404, serverId);
  if (userId && row.user_id !== userId) {
    throw new PersonalMcpOAuthError('MCP_SERVER_NOT_FOUND', 'MCP 服务不存在', 404, serverId);
  }
  if (!row.url) {
    throw new PersonalMcpOAuthError('MCP_OAUTH_UNSUPPORTED', '该 MCP 服务没有远程地址，无法发起 OAuth 授权', 400, serverId);
  }
  return row;
}

function oauthRow(serverId: string): any {
  return db.prepare('SELECT * FROM mcp_server_oauth WHERE mcp_server_id = ?').get(serverId) as any;
}

/** 该连接器是否走 OAuth（没记录就保持原有静态凭证 / 无认证行为）。 */
export function hasPersonalMcpOAuth(serverId: string): boolean {
  return !!oauthRow(serverId);
}

interface OAuthRowPatch {
  resource?: string;
  clientId?: string;
  clientSecret?: string | null;
  clientInfo?: OAuthClientRegistration | null;
  asMetadata?: OAuthAuthorizationServerMetadata | null;
  token?: StoredToken | null;
  status?: string;
  scopes?: string[] | null;
  expiresAt?: number | null;
  error?: string | null;
}

/** 写入 / 更新 OAuth 行。未提供的字段保持原值（token 不会被意外清空）。 */
function saveOAuthRow(serverId: string, userId: string, patch: OAuthRowPatch): void {
  const existing = oauthRow(serverId);
  const now = Date.now();
  const merged = {
    resource: patch.resource ?? existing?.resource ?? '',
    clientId: patch.clientId ?? existing?.client_id ?? null,
    clientSecretEnc: patch.clientSecret === undefined
      ? existing?.client_secret_enc ?? null
      : (patch.clientSecret ? encrypt(patch.clientSecret) : null),
    clientInfoJson: patch.clientInfo === undefined
      ? existing?.client_info_json ?? null
      : (patch.clientInfo ? JSON.stringify(patch.clientInfo) : null),
    asMetadataJson: patch.asMetadata === undefined
      ? existing?.as_metadata_json ?? null
      : (patch.asMetadata ? JSON.stringify(patch.asMetadata) : null),
    tokenEnc: patch.token === undefined
      ? existing?.token_enc ?? null
      : (patch.token ? encrypt(JSON.stringify(patch.token)) : null),
    status: patch.status ?? existing?.status ?? 'not_authorized',
    scopesJson: patch.scopes === undefined
      ? existing?.scopes_json ?? null
      : (patch.scopes ? JSON.stringify(patch.scopes) : null),
    expiresAt: patch.expiresAt === undefined ? existing?.expires_at ?? null : patch.expiresAt,
    error: patch.error === undefined ? existing?.error ?? null : patch.error,
  };
  db.prepare(
    `INSERT INTO mcp_server_oauth
       (mcp_server_id, user_id, resource, client_id, client_secret_enc, client_info_json, as_metadata_json,
        token_enc, status, scopes_json, expires_at, error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(mcp_server_id) DO UPDATE SET
       resource = excluded.resource,
       client_id = excluded.client_id,
       client_secret_enc = excluded.client_secret_enc,
       client_info_json = excluded.client_info_json,
       as_metadata_json = excluded.as_metadata_json,
       token_enc = excluded.token_enc,
       status = excluded.status,
       scopes_json = excluded.scopes_json,
       expires_at = excluded.expires_at,
       error = excluded.error,
       updated_at = excluded.updated_at`,
  ).run(
    serverId, userId, merged.resource, merged.clientId, merged.clientSecretEnc, merged.clientInfoJson,
    merged.asMetadataJson, merged.tokenEnc, merged.status, merged.scopesJson, merged.expiresAt,
    merged.error, existing?.created_at ?? now, now,
  );
}

function markReauthorization(serverId: string, reason: string): void {
  const existing = oauthRow(serverId);
  if (!existing) return;
  saveOAuthRow(serverId, existing.user_id, {
    status: 'reauthorization_required',
    expiresAt: null,
    error: reason.slice(0, 160),
  });
}

/** 上游返回 401 或刷新失败时调用：把连接器置为「需要重新授权」。 */
export function markPersonalMcpReauthorizationRequired(serverId: string, reason: string): void {
  markReauthorization(serverId, reason);
}

function buildStoredToken(json: { access_token: string; refresh_token?: string; token_type?: string; expires_in?: number; scope?: string }, previous?: StoredToken): StoredToken {
  const expiresIn = Number(json.expires_in);
  return {
    accessToken: String(json.access_token),
    // 部分授权服务器刷新时不返回新 refresh_token，必须沿用旧值。
    refreshToken: json.refresh_token ? String(json.refresh_token) : previous?.refreshToken,
    tokenType: String(json.token_type || 'Bearer'),
    expiresAt: Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 3600 * 1000),
    scopes: String(json.scope || '').split(/\s+/).filter(Boolean),
    obtainedAt: Date.now(),
  };
}

function readStoredToken(row: any): StoredToken | null {
  if (!row?.token_enc) return null;
  const raw = safeDecrypt(row.token_enc);
  if (!raw) return null;
  const parsed = parseJson<StoredToken | null>(raw, null);
  return parsed?.accessToken ? parsed : null;
}

/**
 * 发起授权：发现元数据 →（必要时）动态注册客户端 → 落一次性会话 → 返回授权 URL。
 * 返回体不含 client_secret、verifier 或任何 token。
 */
export async function startPersonalMcpOAuth(
  serverId: string,
  userId: string,
  options: { publicOrigin?: string } = {},
): Promise<{ authorizationUrl: string; expiresAt: number; status: 'pending'; dynamicRegistration: boolean }> {
  const server = serverRow(serverId, userId);
  const resource = String(server.url).replace(/\/+$/, '');
  const origin = String(options.publicOrigin || process.env.YZ_PUBLIC_BASE_URL || 'http://localhost:3001')
    .trim().replace(/\/+$/, '');
  const redirectUri = `${origin}${PERSONAL_MCP_OAUTH_CALLBACK_PATH}`;

  const resourceMetadata = await discoverProtectedResourceMetadata(resource);
  const issuer = resourceMetadata.authorization_servers?.[0] || new URL(resource).origin;
  const asMetadata = await discoverAuthorizationServerMetadata(issuer);
  const scopes = resourceMetadata.scopes_supported?.length ? resourceMetadata.scopes_supported : undefined;

  const existing = oauthRow(serverId);
  let clientId = String(existing?.client_id || '');
  let clientSecret = safeDecrypt(existing?.client_secret_enc);
  let clientInfo = parseJson<OAuthClientRegistration | null>(existing?.client_info_json, null);
  let dynamicRegistration = false;
  if (!clientId) {
    const registration = await registerOAuthClient(asMetadata, {
      clientName: '言智',
      redirectUris: [redirectUri],
      ...(scopes ? { scopes } : {}),
    });
    clientId = registration.clientId;
    clientSecret = registration.clientSecret || '';
    clientInfo = registration;
    dynamicRegistration = true;
  }

  const state = createOAuthState();
  const pkce = await createPkcePair();
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const now = Date.now();

  const tx = db.transaction(() => {
    // 同一连接只保留一个 pending 会话，避免重复点击留下多个可用 state。
    db.prepare("UPDATE mcp_server_oauth_session SET status = 'expired' WHERE mcp_server_id = ? AND status = 'pending'")
      .run(serverId);
    db.prepare(
      `INSERT INTO mcp_server_oauth_session
         (id, mcp_server_id, user_id, state_hash, code_verifier_enc, redirect_uri, resource, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    ).run(
      randomBytes(16).toString('hex'), serverId, userId, sha256Hex(state),
      encrypt(pkce.verifier), redirectUri, resource, expiresAt, now,
    );
    saveOAuthRow(serverId, userId, {
      resource,
      clientId,
      ...(clientSecret ? { clientSecret } : {}),
      clientInfo,
      asMetadata,
      status: existing?.status === 'authorized' ? 'authorized' : 'pending',
      error: null,
    });
  });
  tx();

  const authorizationUrl = buildAuthorizationUrl({
    metadata: asMetadata,
    clientId,
    redirectUri,
    state,
    codeChallenge: pkce.challenge,
    ...(scopes ? { scopes } : {}),
    resource,
  });
  return { authorizationUrl, expiresAt, status: 'pending', dynamicRegistration };
}

export interface CompletePersonalMcpOAuthInput {
  state?: string;
  code?: string;
  error?: string;
  /** 由路由按当前请求重建的 redirect_uri，用于校验回调来源。 */
  currentRedirectUri: string;
}

/**
 * 处理回调。校验顺序：state → 过期 → redirect_uri → 一次性消费 → PKCE 换 token。
 * 任何失败都抛 PersonalMcpOAuthError，绝不把上游响应体写进日志或错误文案。
 */
export async function completePersonalMcpOAuth(
  input: CompletePersonalMcpOAuthInput,
): Promise<{ serverId: string; status: 'authorized' | 'denied'; reason?: string }> {
  const state = String(input.state || '');
  if (!state) throw new PersonalMcpOAuthError('INVALID_OAUTH_STATE', '缺少 state 参数');
  const session = db.prepare(
    "SELECT * FROM mcp_server_oauth_session WHERE state_hash = ? AND status = 'pending'",
  ).get(sha256Hex(state)) as any;
  if (!session) throw new PersonalMcpOAuthError('INVALID_OAUTH_STATE', 'state 无效或已被使用');
  if (Number(session.expires_at) <= Date.now()) {
    db.prepare("UPDATE mcp_server_oauth_session SET status = 'expired' WHERE id = ?").run(session.id);
    throw new PersonalMcpOAuthError('EXPIRED_OAUTH_STATE', '授权会话已过期，请重新发起授权', 400, session.mcp_server_id);
  }
  // 回调必须打到发起时登记的 redirect_uri（含 origin），换 Host / 反代前缀都拒绝。
  if (input.currentRedirectUri !== session.redirect_uri) {
    throw new PersonalMcpOAuthError('INVALID_OAUTH_REDIRECT', '回调地址与授权会话不匹配', 400, session.mcp_server_id);
  }

  // ★ 原子消费：并发重放只有一个能进入 token 交换。
  const claimed = db.prepare(
    "UPDATE mcp_server_oauth_session SET status = 'exchanging', consumed_at = ? WHERE id = ? AND status = 'pending'",
  ).run(Date.now(), session.id);
  if (claimed.changes !== 1) {
    throw new PersonalMcpOAuthError('INVALID_OAUTH_STATE', 'state 无效或已被使用', 400, session.mcp_server_id);
  }

  if (input.error) {
    db.prepare("UPDATE mcp_server_oauth_session SET status = 'denied' WHERE id = ?").run(session.id);
    saveOAuthRow(session.mcp_server_id, session.user_id, {
      status: 'not_authorized',
      error: `用户取消或授权被拒绝：${String(input.error).slice(0, 60)}`,
    });
    return { serverId: session.mcp_server_id, status: 'denied', reason: String(input.error).slice(0, 60) };
  }
  if (!input.code) {
    db.prepare("UPDATE mcp_server_oauth_session SET status = 'failed' WHERE id = ?").run(session.id);
    markReauthorization(session.mcp_server_id, '回调缺少授权码');
    throw new PersonalMcpOAuthError('MISSING_OAUTH_CODE', '回调缺少授权码', 400, session.mcp_server_id);
  }

  const verifier = safeDecrypt(session.code_verifier_enc);
  if (!verifier) {
    db.prepare("UPDATE mcp_server_oauth_session SET status = 'failed' WHERE id = ?").run(session.id);
    markReauthorization(session.mcp_server_id, 'PKCE verifier 不可用');
    throw new PersonalMcpOAuthError('INVALID_PKCE_VERIFIER', 'PKCE 校验失败', 400, session.mcp_server_id);
  }

  const row = oauthRow(session.mcp_server_id);
  const asMetadata = parseJson<OAuthAuthorizationServerMetadata | null>(row?.as_metadata_json, null);
  const clientId = String(row?.client_id || '');
  if (!asMetadata?.token_endpoint || !clientId) {
    db.prepare("UPDATE mcp_server_oauth_session SET status = 'failed' WHERE id = ?").run(session.id);
    markReauthorization(session.mcp_server_id, '授权服务器元数据或客户端信息缺失');
    throw new PersonalMcpOAuthError('MCP_OAUTH_CONFIG_INCOMPLETE', '授权配置不完整，请重新发起授权', 400, session.mcp_server_id);
  }

  try {
    const json = await exchangeAuthorizationCode({
      metadata: asMetadata,
      clientId,
      ...(safeDecrypt(row.client_secret_enc) ? { clientSecret: safeDecrypt(row.client_secret_enc) } : {}),
      code: String(input.code),
      redirectUri: session.redirect_uri,
      codeVerifier: verifier,
      resource: session.resource,
    });
    const token = buildStoredToken(json);
    saveOAuthRow(session.mcp_server_id, session.user_id, {
      token,
      status: 'authorized',
      scopes: token.scopes,
      expiresAt: token.expiresAt,
      error: null,
    });
    db.prepare("UPDATE mcp_server_oauth_session SET status = 'authorized' WHERE id = ?").run(session.id);
    return { serverId: session.mcp_server_id, status: 'authorized' };
  } catch (e) {
    db.prepare("UPDATE mcp_server_oauth_session SET status = 'failed' WHERE id = ?").run(session.id);
    markReauthorization(session.mcp_server_id, safeOAuthErrorPreview(e));
    throw new PersonalMcpOAuthError('OAUTH_TOKEN_EXCHANGE_FAILED', '换取访问令牌失败，请重新授权', 400, session.mcp_server_id);
  }
}

export interface PersonalMcpOAuthStatus {
  status: string;
  expiresAt: number | null;
  scopes: string[];
  hasToken: boolean;
  dynamicClientRegistration: boolean;
  message: string;
  authorizationPath: string;
}

export function getPersonalMcpOAuthStatus(serverId: string, userId?: string): PersonalMcpOAuthStatus {
  serverRow(serverId, userId);
  const row = oauthRow(serverId);
  const status = String(row?.status || 'not_authorized');
  const expiresAt = row?.expires_at ? Number(row.expires_at) : null;
  const expired = !!expiresAt && expiresAt <= Date.now();
  const effective = status === 'authorized' && expired ? 'expired' : status;
  const messages: Record<string, string> = {
    not_authorized: '尚未完成授权，点击「连接」完成 OAuth 授权。',
    pending: '等待授权回调。',
    authorized: '已授权。',
    expired: '访问令牌已过期，等待自动刷新或重新授权。',
    revoked: '授权已撤销，请重新授权。',
    reauthorization_required: '令牌不可用，请重新授权。',
  };
  return {
    status: effective,
    expiresAt,
    scopes: parseJson<string[]>(row?.scopes_json, []),
    hasToken: !!row?.token_enc,
    dynamicClientRegistration: !!row?.client_id,
    message: messages[effective] || '请重新授权',
    authorizationPath: `/api/mcp-servers/${serverId}/oauth/start`,
  };
}

export function revokePersonalMcpOAuth(serverId: string, userId?: string): void {
  serverRow(serverId, userId);
  const row = oauthRow(serverId);
  if (!row) return;
  saveOAuthRow(serverId, row.user_id, {
    token: null,
    status: 'revoked',
    expiresAt: null,
    scopes: null,
    error: '用户已撤销授权',
  });
  db.prepare("UPDATE mcp_server_oauth_session SET status = 'expired' WHERE mcp_server_id = ? AND status = 'pending'")
    .run(serverId);
}

function reauthorizationError(serverId: string): PersonalMcpOAuthError {
  return new PersonalMcpOAuthError(
    'MCP_OAUTH_REAUTHORIZATION_REQUIRED',
    '该 MCP 连接的授权已过期或被撤销，请重新授权后再调用。',
    401,
    serverId,
  );
}

/**
 * ★ 唯一出口：所有需要 Bearer 的个人连接器请求都必须经这里取 token。
 * 过期先刷新；无 token / 已撤销 / 刷新失败一律抛可行动错误并置重新授权状态。
 */
export async function resolvePersonalMcpAccessToken(serverId: string, userId?: string): Promise<string> {
  const server = serverRow(serverId, userId);
  const row = oauthRow(serverId);
  if (!row) throw reauthorizationError(serverId);
  const status = String(row.status || 'not_authorized');
  if (status === 'revoked' || status === 'reauthorization_required') throw reauthorizationError(serverId);
  const token = readStoredToken(row);
  if (!token) {
    markReauthorization(serverId, '缺少可用的访问令牌');
    throw reauthorizationError(serverId);
  }
  if (Number(token.expiresAt) > Date.now() + EXPIRY_SKEW_MS) return token.accessToken;
  if (!token.refreshToken) {
    markReauthorization(serverId, '访问令牌已过期且无 refresh_token');
    throw reauthorizationError(serverId);
  }
  const asMetadata = parseJson<OAuthAuthorizationServerMetadata | null>(row.as_metadata_json, null);
  if (!asMetadata?.token_endpoint || !row.client_id) {
    markReauthorization(serverId, '授权服务器元数据缺失，无法刷新');
    throw reauthorizationError(serverId);
  }
  try {
    const json = await refreshOAuthToken({
      metadata: asMetadata,
      clientId: String(row.client_id),
      ...(safeDecrypt(row.client_secret_enc) ? { clientSecret: safeDecrypt(row.client_secret_enc) } : {}),
      refreshToken: token.refreshToken,
      resource: String(row.resource || server.url || ''),
    });
    const refreshed = buildStoredToken(json, token);
    saveOAuthRow(serverId, row.user_id, {
      token: refreshed,
      status: 'authorized',
      scopes: refreshed.scopes,
      expiresAt: refreshed.expiresAt,
      error: null,
    });
    return refreshed.accessToken;
  } catch {
    markReauthorization(serverId, safeOAuthErrorPreview(new Error('refresh_token 交换失败')));
    throw reauthorizationError(serverId);
  }
}

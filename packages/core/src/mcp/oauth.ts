/**
 * MCP OAuth 2.1 协议层：受保护资源元数据、授权服务器元数据、动态客户端注册（DCR）、
 * PKCE 与令牌交换。
 *
 * 只做协议层，不持有任何凭证存储：token 的加密落库、刷新与撤销由服务端实现。
 * 纯 fetch 实现，Node 与浏览器都能跑；所有网络调用都支持注入 fetchImpl 便于测试。
 */
import { parseWwwAuthenticate } from './client';
import { getPlatformAdapter } from '../platform/types';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function defaultMcpFetch(): FetchLike {
  try {
    const outbound = getPlatformAdapter().outboundFetch;
    if (outbound) return (input, init) => outbound(input, init);
  } catch { /* 浏览器或纯测试环境回落 fetch */ }
  return fetch as unknown as FetchLike;
}

export interface OAuthProtectedResourceMetadata {
  resource?: string;
  authorization_servers?: string[];
  scopes_supported?: string[];
  bearer_methods_supported?: string[];
  resource_documentation?: string;
}

export interface OAuthAuthorizationServerMetadata {
  issuer?: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  registration_endpoint?: string;
  scopes_supported?: string[];
  response_types_supported?: string[];
  grant_types_supported?: string[];
  code_challenge_methods_supported?: string[];
  token_endpoint_auth_methods_supported?: string[];
}

export interface OAuthClientRegistrationInput {
  clientName: string;
  redirectUris: string[];
  scopes?: string[];
  clientUri?: string;
  softwareId?: string;
}

export interface OAuthClientRegistration {
  clientId: string;
  clientSecret?: string;
  clientIdIssuedAt?: number;
  clientSecretExpiresAt?: number;
  tokenEndpointAuthMethod?: string;
  registrationAccessToken?: string;
  registrationClientUri?: string;
}

export interface OAuthTokenResponse {
  access_token: string;
  token_type?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
}

export interface PkcePair {
  verifier: string;
  challenge: string;
  method: 'S256';
}

export class McpOAuthProtocolError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'McpOAuthProtocolError';
    this.status = status;
  }
}

export { parseWwwAuthenticate };

function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, '');
}

/** RFC 9728：资源元数据地址 = origin + /.well-known/oauth-protected-resource + 资源路径。 */
export function buildProtectedResourceMetadataUrl(resourceUrl: string): string {
  const u = new URL(resourceUrl);
  return `${u.origin}/.well-known/oauth-protected-resource${normalizePath(u.pathname)}`;
}

/** RFC 8414 授权服务器元数据候选地址，按优先级排列（最后一项是不带路径的兜底）。 */
export function buildAuthorizationServerMetadataUrls(issuerUrl: string): string[] {
  const u = new URL(issuerUrl);
  const path = normalizePath(u.pathname);
  return [
    `${u.origin}/.well-known/oauth-authorization-server${path}`,
    `${u.origin}/.well-known/openid-configuration${path}`,
    `${u.origin}/.well-known/oauth-authorization-server`,
  ];
}

async function fetchJson<T>(url: string, fetchImpl: FetchLike, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      ...init,
      headers: { Accept: 'application/json', ...((init?.headers as Record<string, string>) || {}) },
    });
  } catch (e) {
    throw new McpOAuthProtocolError(`请求 ${url} 失败：${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) throw new McpOAuthProtocolError(`读取 ${url} 失败（HTTP ${res.status}）`, res.status);
  try {
    return await res.json() as T;
  } catch {
    throw new McpOAuthProtocolError(`${url} 返回的不是合法 JSON`, res.status);
  }
}

/** 读取受保护资源元数据（401 挑战里的 resource_metadata 指向它）。 */
export async function discoverProtectedResourceMetadata(
  resourceUrl: string,
  fetchImpl: FetchLike = defaultMcpFetch(),
): Promise<OAuthProtectedResourceMetadata> {
  return await fetchJson<OAuthProtectedResourceMetadata>(
    buildProtectedResourceMetadataUrl(resourceUrl),
    fetchImpl,
  );
}

/**
 * 读取授权服务器元数据。必须同时拿到 authorization_endpoint 与 token_endpoint，
 * 否则视为不可用（避免用残缺元数据发起授权）。
 */
export async function discoverAuthorizationServerMetadata(
  issuerUrl: string,
  fetchImpl: FetchLike = defaultMcpFetch(),
): Promise<OAuthAuthorizationServerMetadata> {
  let lastError: unknown;
  for (const url of buildAuthorizationServerMetadataUrls(issuerUrl)) {
    try {
      const metadata = await fetchJson<OAuthAuthorizationServerMetadata>(url, fetchImpl);
      if (metadata.authorization_endpoint && metadata.token_endpoint) return metadata;
      lastError = new McpOAuthProtocolError(`${url} 缺少 authorization_endpoint 或 token_endpoint`);
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new McpOAuthProtocolError('无法发现授权服务器元数据');
}

/** RFC 7591 动态客户端注册：用户不需要手工填写 client ID / secret。 */
export async function registerOAuthClient(
  metadata: Pick<OAuthAuthorizationServerMetadata, 'registration_endpoint'>,
  input: OAuthClientRegistrationInput,
  fetchImpl: FetchLike = defaultMcpFetch(),
): Promise<OAuthClientRegistration> {
  if (!metadata.registration_endpoint) {
    throw new McpOAuthProtocolError('授权服务器未提供动态客户端注册地址，需要手工配置 client ID。');
  }
  const body: Record<string, unknown> = {
    client_name: input.clientName,
    redirect_uris: input.redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    // 公开客户端 + PKCE，不生成也不依赖 client_secret。
    token_endpoint_auth_method: 'none',
    application_type: 'native',
  };
  if (input.scopes?.length) body.scope = input.scopes.join(' ');
  if (input.clientUri) body.client_uri = input.clientUri;
  if (input.softwareId) body.software_id = input.softwareId;

  const json = await fetchJson<Record<string, unknown>>(metadata.registration_endpoint, fetchImpl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const clientId = String(json.client_id || '').trim();
  if (!clientId) throw new McpOAuthProtocolError('动态客户端注册未返回 client_id。');
  return {
    clientId,
    ...(json.client_secret ? { clientSecret: String(json.client_secret) } : {}),
    ...(Number.isFinite(Number(json.client_id_issued_at)) ? { clientIdIssuedAt: Number(json.client_id_issued_at) } : {}),
    ...(Number.isFinite(Number(json.client_secret_expires_at)) ? { clientSecretExpiresAt: Number(json.client_secret_expires_at) } : {}),
    ...(json.token_endpoint_auth_method ? { tokenEndpointAuthMethod: String(json.token_endpoint_auth_method) } : {}),
    ...(json.registration_access_token ? { registrationAccessToken: String(json.registration_access_token) } : {}),
    ...(json.registration_client_uri ? { registrationClientUri: String(json.registration_client_uri) } : {}),
  };
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBytesBase64Url(length: number): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

/** PKCE S256 对（verifier 只用于换 token，绝不外发到授权 URL）。 */
export async function createPkcePair(): Promise<PkcePair> {
  const verifier = randomBytesBase64Url(32);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)), method: 'S256' };
}

/** 一次性 state，回调时只存哈希用于比对。 */
export function createOAuthState(): string {
  return randomBytesBase64Url(32);
}

/** 授权 URL：Authorization Code + PKCE + RFC 8707 resource 参数。 */
export function buildAuthorizationUrl(input: {
  metadata: Pick<OAuthAuthorizationServerMetadata, 'authorization_endpoint'>;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes?: string[];
  resource?: string;
}): string {
  if (!input.metadata.authorization_endpoint) {
    throw new McpOAuthProtocolError('授权服务器缺少 authorization_endpoint。');
  }
  const url = new URL(input.metadata.authorization_endpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (input.scopes?.length) url.searchParams.set('scope', input.scopes.join(' '));
  // RFC 8707：把目标 MCP Server 作为 resource，防止 token 被挪作他用。
  if (input.resource) url.searchParams.set('resource', input.resource);
  return url.toString();
}

async function postTokenEndpoint(
  tokenEndpoint: string,
  params: Record<string, string>,
  fetchImpl: FetchLike,
): Promise<OAuthTokenResponse> {
  const res = await fetchImpl(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params).toString(),
  });
  if (!res.ok) throw new McpOAuthProtocolError(`令牌端点返回 HTTP ${res.status}`, res.status);
  const json = await res.json() as OAuthTokenResponse;
  if (!json || typeof json.access_token !== 'string' || !json.access_token) {
    throw new McpOAuthProtocolError('令牌响应缺少 access_token', res.status);
  }
  return json;
}

export async function exchangeAuthorizationCode(input: {
  metadata: Pick<OAuthAuthorizationServerMetadata, 'token_endpoint'>;
  clientId: string;
  clientSecret?: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  resource?: string;
  fetchImpl?: FetchLike;
}): Promise<OAuthTokenResponse> {
  if (!input.metadata.token_endpoint) throw new McpOAuthProtocolError('授权服务器缺少 token_endpoint。');
  const params: Record<string, string> = {
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.codeVerifier,
    client_id: input.clientId,
  };
  if (input.clientSecret) params.client_secret = input.clientSecret;
  if (input.resource) params.resource = input.resource;
  return await postTokenEndpoint(input.metadata.token_endpoint, params, input.fetchImpl || defaultMcpFetch());
}

export async function refreshOAuthToken(input: {
  metadata: Pick<OAuthAuthorizationServerMetadata, 'token_endpoint'>;
  clientId: string;
  clientSecret?: string;
  refreshToken: string;
  resource?: string;
  fetchImpl?: FetchLike;
}): Promise<OAuthTokenResponse> {
  if (!input.metadata.token_endpoint) throw new McpOAuthProtocolError('授权服务器缺少 token_endpoint。');
  const params: Record<string, string> = {
    grant_type: 'refresh_token',
    refresh_token: input.refreshToken,
    client_id: input.clientId,
  };
  if (input.clientSecret) params.client_secret = input.clientSecret;
  if (input.resource) params.resource = input.resource;
  return await postTokenEndpoint(input.metadata.token_endpoint, params, input.fetchImpl || defaultMcpFetch());
}

// Codex OAuth 端点、请求字段和模型目录字段参考并适配自
// V1ki/dsh-plugin-subscriptions（MIT）；本实现按言智 ChatChunk / 平台模型契约重写。
import crypto from 'node:crypto';
import type {
  ChatChunk,
  SubscriptionModelView,
  SubscriptionUsageView,
} from '@yan-zhi/shared';
import {
  LlmUpstreamError,
  parseResponsesSSE,
  toResponsesInput,
  toResponsesTools,
  type ToolChoiceOption,
} from '@yan-zhi/core';

export const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
export const CODEX_AUTHORIZE_URL = 'https://auth.openai.com/oauth/authorize';
export const CODEX_TOKEN_URL = 'https://auth.openai.com/oauth/token';
export const CODEX_API_URL = 'https://chatgpt.com/backend-api/codex/responses';
export const CODEX_MODELS_URL = 'https://chatgpt.com/backend-api/codex/models';
export const CODEX_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage';
export const CODEX_SEARCH_URL = 'https://chatgpt.com/backend-api/codex/alpha/search';
export const CODEX_IMAGE_GENERATE_URL = 'https://chatgpt.com/backend-api/codex/images/generations';
// ★ 图生图/参考图编辑走独立端点：有 images 时必须打这里，打 generations 会忽略参考图。
//   协议实测自 dsh-plugin-subscriptions（MIT，mirrors codex-rs codex-api/src/images.rs）：
//   body = { prompt, model:'gpt-image-2', size?, quality?, images:[{image_url:'data:image/...;base64,...'}] }
export const CODEX_IMAGE_EDIT_URL = 'https://chatgpt.com/backend-api/codex/images/edits';
export const CODEX_SEARCH_MODEL = 'gpt-5.6-terra';
export const CODEX_IMAGE_MODEL = 'gpt-image-2';
export const CODEX_CLIENT_VERSION = '0.153.4';
export const CODEX_PREEMPT_MS = 5 * 60_000;

const CODEX_ENDPOINT_ENV = {
  authorize: 'YZ_CODEX_AUTHORIZE_URL',
  token: 'YZ_CODEX_TOKEN_URL',
  api: 'YZ_CODEX_API_URL',
  models: 'YZ_CODEX_MODELS_URL',
  usage: 'YZ_CODEX_USAGE_URL',
  search: 'YZ_CODEX_SEARCH_URL',
  image: 'YZ_CODEX_IMAGE_GENERATE_URL',
  imageEdit: 'YZ_CODEX_IMAGE_EDIT_URL',
} as const;

const CODEX_ENDPOINT_DEFAULTS = {
  authorize: CODEX_AUTHORIZE_URL,
  token: CODEX_TOKEN_URL,
  api: CODEX_API_URL,
  models: CODEX_MODELS_URL,
  usage: CODEX_USAGE_URL,
  search: CODEX_SEARCH_URL,
  image: CODEX_IMAGE_GENERATE_URL,
  imageEdit: CODEX_IMAGE_EDIT_URL,
} as const;

export function codexEndpoint(kind: keyof typeof CODEX_ENDPOINT_DEFAULTS): string {
  const raw = process.env[CODEX_ENDPOINT_ENV[kind]]?.trim();
  if (!raw) return CODEX_ENDPOINT_DEFAULTS[kind];
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${CODEX_ENDPOINT_ENV[kind]} 只支持 HTTP/HTTPS`);
  }
  return url.toString().replace(/\/$/, '');
}

const CODEX_SCOPE = 'openid profile email offline_access api.connectors.read api.connectors.invoke';
const CODEX_CALLBACK_PATH = '/auth/callback';
const DEFAULT_CODEX_INSTRUCTIONS = 'You are Codex, a coding agent based on GPT-5. '
  + 'Help the user with their software engineering tasks.';
const PERMANENT_REFRESH_CODES = new Set([
  'refresh_token_expired',
  'refresh_token_reused',
  'refresh_token_invalidated',
  'invalid_grant',
]);

export interface CodexSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  accountId: string;
  idToken?: string;
  email?: string;
  planType?: string;
}

export interface CodexTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  id_token?: string;
}

export interface CodexOAuthAttempt {
  attemptId: string;
  authorizeUrl: string;
  redirectUri: string;
  state: string;
  codeVerifier: string;
}

export interface CodexStreamOptions {
  tools?: unknown[];
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  reasoningEffort?: string;
  toolChoice?: ToolChoiceOption;
  signal?: AbortSignal;
  sessionId?: string;
  fast?: boolean;
}

export interface CodexWireModel {
  slug?: unknown;
  display_name?: unknown;
  description?: unknown;
  visibility?: unknown;
  priority?: unknown;
  context_window?: unknown;
  max_context_window?: unknown;
  supported_reasoning_levels?: unknown;
  default_reasoning_level?: unknown;
  service_tiers?: unknown;
  additional_speed_tiers?: unknown;
}

export function decodeJwtPayload(token: string | undefined): Record<string, any> | undefined {
  if (!token) return undefined;
  const parts = token.split('.');
  if (parts.length < 2) return undefined;
  try {
    const raw = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const payload = JSON.parse(raw);
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : undefined;
  } catch {
    return undefined;
  }
}

export function codexSessionFromTokenResponse(
  tokens: CodexTokenResponse,
  fallback?: CodexSession,
  now = Date.now(),
): CodexSession {
  if (typeof tokens.access_token !== 'string' || !tokens.access_token) {
    throw new Error('Codex 登录没有返回 access token');
  }
  const refreshToken = tokens.refresh_token ?? fallback?.refreshToken;
  if (!refreshToken) throw new Error('Codex 登录没有返回 refresh token');

  const accessPayload = decodeJwtPayload(tokens.access_token);
  const idPayload = decodeJwtPayload(tokens.id_token ?? fallback?.idToken);
  let expiresAt = 0;
  if (typeof tokens.expires_in === 'number' && tokens.expires_in > 0) {
    expiresAt = now + tokens.expires_in * 1000;
  } else if (typeof accessPayload?.exp === 'number' && accessPayload.exp > 0) {
    expiresAt = accessPayload.exp * 1000;
  }
  if (!expiresAt) throw new Error('Codex 登录没有返回可用的过期时间');

  const auth = idPayload?.['https://api.openai.com/auth'];
  const accountId = typeof auth?.chatgpt_account_id === 'string' ? auth.chatgpt_account_id : fallback?.accountId;
  if (!accountId) throw new Error('Codex 登录没有返回 ChatGPT 账号 ID');

  const profile = idPayload?.['https://api.openai.com/profile'];
  const email = typeof idPayload?.email === 'string'
    ? idPayload.email
    : typeof profile?.email === 'string'
      ? profile.email
      : fallback?.email;
  const planType = typeof auth?.chatgpt_plan_type === 'string'
    ? auth.chatgpt_plan_type
    : fallback?.planType;
  const idToken = tokens.id_token ?? fallback?.idToken;

  return {
    accessToken: tokens.access_token,
    refreshToken,
    expiresAt,
    accountId,
    ...(idToken ? { idToken } : {}),
    ...(email ? { email } : {}),
    ...(planType ? { planType } : {}),
  };
}

function base64Url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function createCodexPkce(): { verifier: string; challenge: string } {
  const verifier = base64Url(crypto.randomBytes(48));
  const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export function buildCodexOAuthAttempt(input: {
  redirectUri: string;
  attemptId?: string;
  state?: string;
  pkce?: { verifier: string; challenge: string };
  authorizeUrl?: string;
}): CodexOAuthAttempt {
  const attemptId = input.attemptId ?? crypto.randomUUID();
  const state = input.state ?? base64Url(crypto.randomBytes(32));
  const pkce = input.pkce ?? createCodexPkce();
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: CODEX_CLIENT_ID,
    redirect_uri: input.redirectUri,
    scope: CODEX_SCOPE,
    code_challenge: pkce.challenge,
    code_challenge_method: 'S256',
    state,
    id_token_add_organizations: 'true',
    codex_cli_simplified_flow: 'true',
    originator: 'codex_cli_rs',
  });
  return {
    attemptId,
    authorizeUrl: `${input.authorizeUrl ?? codexEndpoint('authorize')}?${params.toString()}`,
    redirectUri: input.redirectUri,
    state,
    codeVerifier: pkce.verifier,
  };
}

async function oauthError(response: Response, label: string): Promise<LlmUpstreamError> {
  const text = await response.text().catch(() => '');
  let code = '';
  try {
    const data = JSON.parse(text);
    code = String(data?.error?.code || data?.error || data?.code || '');
  } catch {}
  return new LlmUpstreamError(
    response.status,
    `${label}失败：HTTP ${response.status} ${response.statusText}${text ? ` ${text.slice(0, 300)}` : ''}`,
    code,
  );
}

export function codexRetryAfterMs(response: Response, text: string, now = Date.now()): number | undefined {
  let payload: any;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = undefined;
  }
  const candidates = [
    payload?.resets_in_seconds,
    payload?.reset_after_seconds,
    payload?.resets_at,
    payload?.reset_at,
    payload?.error?.resets_in_seconds,
    payload?.error?.reset_after_seconds,
  ];
  for (const value of candidates) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) continue;
    const timestamp = numeric > 10_000_000_000 ? numeric : numeric > 1_000_000_000 ? numeric * 1000 : now + numeric * 1000;
    return Math.max(1, timestamp - now);
  }
  const retryAfter = response.headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
    const at = Date.parse(retryAfter);
    if (Number.isFinite(at)) return Math.max(1, at - now);
  }
  return undefined;
}

export async function exchangeCodexCode(input: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  fetchFn?: typeof fetch;
  tokenUrl?: string;
}): Promise<CodexSession> {
  const fetchFn = input.fetchFn ?? fetch;
  const response = await fetchFn(input.tokenUrl ?? codexEndpoint('token'), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: CODEX_CLIENT_ID,
      code_verifier: input.codeVerifier,
    }).toString(),
  });
  if (!response.ok) throw await oauthError(response, 'Codex 授权码交换');
  return codexSessionFromTokenResponse(await response.json() as CodexTokenResponse);
}

export async function refreshCodexSession(
  session: CodexSession,
  fetchFn: typeof fetch = fetch,
  tokenUrl?: string,
): Promise<CodexSession> {
  const response = await fetchFn(tokenUrl ?? codexEndpoint('token'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: CODEX_CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: session.refreshToken,
    }),
  });
  if (!response.ok) throw await oauthError(response, 'Codex token 刷新');
  return codexSessionFromTokenResponse(await response.json() as CodexTokenResponse, session);
}

export function isPermanentCodexRefreshError(error: unknown): boolean {
  return error instanceof LlmUpstreamError && PERMANENT_REFRESH_CODES.has(error.code);
}

export function codexAuthHeaders(session: CodexSession, sessionId?: string): Record<string, string> {
  return {
    authorization: `Bearer ${session.accessToken}`,
    'chatgpt-account-id': session.accountId,
    originator: 'codex_cli_rs',
    'user-agent': `codex_cli_rs/${CODEX_CLIENT_VERSION}`,
    ...(sessionId ? { 'session-id': sessionId } : {}),
    ...(session.email ? { 'chatgpt-user-email': session.email } : {}),
  };
}

function normalizeReasoningEffort(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value === 'ultra' ? 'max' : value;
}

export function buildCodexRequestBody(input: {
  model: string;
  messages: unknown[];
  options?: CodexStreamOptions;
}): Record<string, unknown> {
  const options = input.options ?? {};
  const { instructions, input: responseInput } = toResponsesInput(input.messages);
  const tools = options.tools?.length ? toResponsesTools(options.tools) : [];
  const reasoningEffort = normalizeReasoningEffort(options.reasoningEffort);
  return {
    model: input.model,
    instructions: instructions || DEFAULT_CODEX_INSTRUCTIONS,
    input: responseInput,
    ...(tools.length ? {
      tools,
      tool_choice: options.toolChoice === 'none' ? 'none' : 'auto',
      parallel_tool_calls: true,
    } : {}),
    ...(reasoningEffort ? { reasoning: { effort: reasoningEffort, summary: 'auto' } } : {}),
    store: false,
    stream: true,
    include: ['reasoning.encrypted_content'],
    ...(options.sessionId ? { prompt_cache_key: options.sessionId } : {}),
    ...(options.fast ? { service_tier: 'priority' } : {}),
  };
}

function modelReasoning(entry: CodexWireModel): Pick<SubscriptionModelView, 'reasoningEfforts' | 'defaultReasoningEffort'> {
  const levels = Array.isArray(entry.supported_reasoning_levels) ? entry.supported_reasoning_levels : [];
  const efforts = levels.flatMap((level: any) => {
    const effort = typeof level === 'string'
      ? level
      : typeof level?.effort === 'string'
        ? level.effort
        : '';
    return effort && effort !== 'ultra' ? [effort] : [];
  });
  const configuredDefault = typeof entry.default_reasoning_level === 'string'
    ? entry.default_reasoning_level
    : undefined;
  return {
    ...(efforts.length ? { reasoningEfforts: efforts } : {}),
    ...(configuredDefault && efforts.includes(configuredDefault)
      ? { defaultReasoningEffort: configuredDefault }
      : {}),
  };
}

function supportsFastTier(entry: CodexWireModel): boolean {
  const tiers = Array.isArray(entry.service_tiers) ? entry.service_tiers : [];
  const legacy = Array.isArray(entry.additional_speed_tiers) ? entry.additional_speed_tiers : [];
  return tiers.some((tier: any) => tier?.id === 'priority') || legacy.includes('fast');
}

export function mapCodexModels(payload: unknown): SubscriptionModelView[] {
  const models = Array.isArray((payload as any)?.models) ? (payload as any).models as CodexWireModel[] : [];
  const mapped = models.flatMap((entry) => {
    const id = typeof entry.slug === 'string' ? entry.slug : '';
    if (!id || entry.visibility === 'hide' || entry.visibility === 'none') return [];
    return [{
      id,
      name: typeof entry.display_name === 'string' && entry.display_name ? entry.display_name : id,
      ...(typeof entry.description === 'string' && entry.description ? { description: entry.description } : {}),
      ...(typeof entry.context_window === 'number' && entry.context_window > 0
        ? { contextWindow: entry.context_window }
        : {}),
      ...modelReasoning(entry),
      ...(supportsFastTier(entry) ? { fastTier: true } : {}),
    } satisfies SubscriptionModelView];
  });
  mapped.sort((a, b) => a.name.localeCompare(b.name));
  return mapped;
}

export async function listCodexModels(
  session: CodexSession,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
  modelsUrl?: string,
): Promise<SubscriptionModelView[]> {
  const url = `${modelsUrl ?? codexEndpoint('models')}?client_version=${encodeURIComponent(CODEX_CLIENT_VERSION)}`;
  const response = await fetchFn(url, {
    headers: { ...codexAuthHeaders(session), accept: 'application/json' },
    signal,
  });
  if (!response.ok) throw await oauthError(response, '读取 Codex 模型目录');
  const models = mapCodexModels(await response.json());
  if (!models.length) throw new Error('Codex 模型目录为空');
  return models;
}

function usageWindowKind(seconds: unknown, fallback: 'session' | 'weekly' | 'other'): 'session' | 'weekly' | 'other' {
  if (typeof seconds !== 'number' || seconds <= 0) return fallback;
  const near = (expected: number) => seconds >= expected * 0.95 && seconds <= expected * 1.05;
  if (near(5 * 60 * 60)) return 'session';
  if (near(7 * 24 * 60 * 60)) return 'weekly';
  return 'other';
}

function mapUsageWindow(value: any, fallbackKind: 'session' | 'weekly' | 'other', now: number) {
  if (!value || typeof value !== 'object') return undefined;
  const usedPercent = Number(value.used_percent);
  if (!Number.isFinite(usedPercent)) return undefined;
  const resetAt = Number(value.reset_at);
  const resetAfter = Number(value.reset_after_seconds);
  return {
    kind: usageWindowKind(value.limit_window_seconds, fallbackKind),
    usedPercent,
    ...(Number.isFinite(resetAt) && resetAt > 0
      ? { resetsAt: resetAt * 1000 }
      : Number.isFinite(resetAfter) && resetAfter > 0
        ? { resetsAt: now + resetAfter * 1000 }
        : {}),
  };
}

export function mapCodexUsage(payload: any, now = Date.now()): SubscriptionUsageView {
  const limits = payload?.rate_limit ?? payload?.rate_limits ?? payload;
  const windows = [
    mapUsageWindow(limits?.primary_window, 'session', now),
    mapUsageWindow(limits?.secondary_window, 'weekly', now),
  ].filter(Boolean) as SubscriptionUsageView['windows'];
  const credits = payload?.credits;
  return {
    windows,
    ...(credits && typeof credits === 'object' ? {
      credits: {
        ...(Number.isFinite(Number(credits.balance)) ? { balance: Number(credits.balance) } : {}),
        ...(credits.unlimited === true ? { unlimited: true } : {}),
        ...(credits.has_credits === true ? { hasCredits: true } : {}),
      },
    } : {}),
    refreshedAt: now,
  };
}

export async function fetchCodexUsage(
  session: CodexSession,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
  usageUrl?: string,
): Promise<SubscriptionUsageView> {
  const response = await fetchFn(usageUrl ?? codexEndpoint('usage'), {
    headers: { ...codexAuthHeaders(session), accept: 'application/json' },
    signal,
  });
  if (!response.ok) throw await oauthError(response, '读取 Codex 订阅额度');
  return mapCodexUsage(await response.json());
}

export async function* streamCodexChat(input: {
  session: CodexSession;
  model: string;
  messages: unknown[];
  options?: CodexStreamOptions;
  fetchFn?: typeof fetch;
  apiUrl?: string;
}): AsyncIterable<ChatChunk> {
  const fetchFn = input.fetchFn ?? fetch;
  const body = buildCodexRequestBody({
    model: input.model,
    messages: input.messages,
    options: input.options,
  });
  const response = await fetchFn(input.apiUrl ?? codexEndpoint('api'), {
    method: 'POST',
    headers: {
      ...codexAuthHeaders(input.session, input.options?.sessionId),
      accept: 'text/event-stream',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: input.options?.signal,
  });
  if (!response.ok || !response.body) {
    const text = await response.text().catch(() => '');
    let code = '';
    try {
      const parsed = JSON.parse(text);
      code = String(parsed?.error?.code || parsed?.code || '');
    } catch {}
    const error = new LlmUpstreamError(
      response.status,
      `Codex 请求失败：HTTP ${response.status} ${response.statusText}${text ? ` ${text.slice(0, 300)}` : ''}`,
      code,
    );
    const retryAfterMs = codexRetryAfterMs(response, text);
    if (retryAfterMs) (error as any).retryAfterMs = retryAfterMs;
    throw error;
  }
  yield* parseResponsesSSE(response.body, { idleTimeoutMs: 300_000 });
}

export { CODEX_CALLBACK_PATH };

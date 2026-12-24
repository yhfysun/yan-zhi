import crypto from 'node:crypto';
import { defaultPublishHttp, type PublishHttp, type PublishHttpResponse } from './adapters/http.js';
import {
  consumePublishOAuthState,
  createPublishOAuthState,
  getPublishAccountWithCredentials,
  getPublishOAuthAppWithSecret,
  savePublishOAuthApp,
  updatePublishAccountCredentials,
  upsertOAuthPublishAccount,
} from './store.js';
import type { PublishAccountPublic, PublishAccountWithCredentials } from './types.js';

export const OAUTH_PLATFORMS = ['kuaishou', 'bilibili'] as const;
export type OAuthPlatform = typeof OAUTH_PLATFORMS[number];

export interface PublishOAuthRuntimeOptions {
  http?: PublishHttp;
  now?: () => number;
  randomState?: () => string;
}

const DEFAULT_SCOPES: Record<OAuthPlatform, string[]> = {
  kuaishou: ['user_info', 'user_video_publish', 'user_video_info'],
  bilibili: [],
};

function platformLabel(platform: OAuthPlatform): string {
  return platform === 'kuaishou' ? '快手' : 'B站';
}

function isOAuthPlatform(raw: unknown): raw is OAuthPlatform {
  return OAUTH_PLATFORMS.includes(String(raw || '').trim().toLowerCase() as OAuthPlatform);
}

function responseJson(response: PublishHttpResponse, platform: OAuthPlatform, action: string): Record<string, unknown> {
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${platformLabel(platform)}${action}失败（HTTP ${response.status}）：${response.text.slice(0, 300) || '空响应'}`);
  }
  if (!response.json) throw new Error(`${platformLabel(platform)}${action}返回非 JSON 响应`);
  return response.json;
}

function expiryTimestamp(raw: unknown, now: number, platform: OAuthPlatform): number | null {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (platform === 'bilibili' && n > 1_000_000_000) return n * 1000;
  return now + n * 1000;
}

export class PublishOAuthService {
  private readonly http: PublishHttp;
  private readonly now: () => number;
  private readonly randomState: () => string;

  constructor(options: PublishOAuthRuntimeOptions = {}) {
    this.http = options.http || defaultPublishHttp;
    this.now = options.now || (() => Date.now());
    this.randomState = options.randomState || (() => crypto.randomBytes(24).toString('hex'));
  }

  async start(input: {
    userId: string;
    platform: string;
    label?: string | null;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    scopes?: string[];
  }): Promise<{ authorizeUrl: string; state: string; expiresAt: number }> {
    const platform = String(input.platform || '').trim().toLowerCase();
    if (!isOAuthPlatform(platform)) throw new Error(`不支持的 OAuth 平台：${platform || '(空)'}`);
    const scopes = input.scopes?.length ? input.scopes : DEFAULT_SCOPES[platform];
    savePublishOAuthApp(input.userId, {
      platform,
      clientId: input.clientId,
      clientSecret: input.clientSecret,
      redirectUri: input.redirectUri,
      scopes,
    });
    const state = this.randomState();
    const expiresAt = this.now() + 10 * 60 * 1000;
    createPublishOAuthState({
      state,
      userId: input.userId,
      platform,
      label: input.label || null,
      expiresAt,
      now: this.now(),
    });
    const authorizeUrl = platform === 'kuaishou'
      ? this.kuaishouAuthorizeUrl(input.clientId, input.redirectUri, state, scopes)
      : this.bilibiliAuthorizeUrl(input.clientId, input.redirectUri, state);
    return { authorizeUrl, state, expiresAt };
  }

  private kuaishouAuthorizeUrl(
    appId: string,
    redirectUri: string,
    state: string,
    scopes: string[],
  ): string {
    const url = new URL('https://open.kuaishou.com/oauth2/authorize');
    url.searchParams.set('app_id', appId);
    url.searchParams.set('scope', scopes.join(','));
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('ua', 'pc');
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    return url.toString();
  }

  private bilibiliAuthorizeUrl(clientId: string, redirectUri: string, state: string): string {
    const url = new URL('https://account.bilibili.com/pc/account-pc/auth/oauth');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('gourl', redirectUri);
    url.searchParams.set('state', state);
    return url.toString();
  }

  async complete(input: {
    platform: string;
    code: string;
    state: string;
  }): Promise<{ account: PublishAccountPublic; platform: OAuthPlatform }> {
    const platform = String(input.platform || '').trim().toLowerCase();
    if (!isOAuthPlatform(platform)) throw new Error('不支持的 OAuth 平台');
    const code = String(input.code || '').trim();
    if (!code) throw new Error('OAuth 回调缺少 code');
    const state = consumePublishOAuthState(input.state, this.now());
    if (!state) throw new Error('OAuth state 无效或已过期，请重新发起授权');
    if (state.platform !== platform) throw new Error('OAuth state 与平台不一致');
    const app = getPublishOAuthAppWithSecret(state.userId, platform);
    if (!app) throw new Error('OAuth 应用配置不存在');

    const token = platform === 'kuaishou'
      ? await this.exchangeKuaishouCode(app.clientId, app.clientSecret, code)
      : await this.exchangeBilibiliCode(app.clientId, app.clientSecret, code);
    const now = this.now();
    const expiresAt = expiryTimestamp(token.expiresIn, now, platform);
    const credentials: Record<string, string> = platform === 'kuaishou'
      ? {
        appId: app.clientId,
        appSecret: app.clientSecret,
        accessToken: token.accessToken,
        refreshToken: token.refreshToken,
        openId: token.openId || '',
        scopes: token.scopes.join(','),
      }
      : {
        clientId: app.clientId,
        appSecret: app.clientSecret,
        accessToken: token.accessToken,
        refreshToken: token.refreshToken,
        scopes: token.scopes.join(','),
      };
    const account = upsertOAuthPublishAccount({
      userId: state.userId,
      platform,
      label: state.label || `${platformLabel(platform)}授权账号`,
      externalUserId: token.openId || null,
      clientId: app.clientId,
      credentials,
      metadata: { scopes: token.scopes, provider: 'oauth' },
      expiresAt,
    });
    return { account, platform };
  }

  private async exchangeKuaishouCode(
    appId: string,
    appSecret: string,
    code: string,
  ): Promise<OAuthTokenResult> {
    const url = new URL('https://open.kuaishou.com/oauth2/access_token');
    url.searchParams.set('app_id', appId);
    url.searchParams.set('app_secret', appSecret);
    url.searchParams.set('code', code);
    url.searchParams.set('grant_type', 'authorization_code');
    const json = responseJson(await this.http({ url: url.toString(), method: 'GET' }), 'kuaishou', 'OAuth 换取令牌');
    if (Number(json.result) !== 1 || !json.access_token) {
      throw new Error(`快手 OAuth 换取令牌失败：${String(json.error_msg || json.error_description || `返回码 ${json.result}`)}`);
    }
    return {
      accessToken: String(json.access_token),
      refreshToken: String(json.refresh_token || ''),
      expiresIn: json.expires_in,
      openId: json.open_id ? String(json.open_id) : null,
      scopes: Array.isArray(json.scopes) ? json.scopes.map(String) : [],
    };
  }

  private async exchangeBilibiliCode(
    clientId: string,
    clientSecret: string,
    code: string,
  ): Promise<OAuthTokenResult> {
    const form = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
    });
    const json = responseJson(await this.http({
      url: 'https://api.bilibili.com/x/account-oauth2/v1/token',
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    }), 'bilibili', 'OAuth 换取令牌');
    if (Number(json.code) !== 0) {
      throw new Error(`B 站 OAuth 换取令牌失败：${String(json.message || `返回码 ${json.code}`)}`);
    }
    const data = asRecord(json.data);
    if (!data.access_token) throw new Error('B 站 OAuth 返回缺少 access_token');
    return {
      accessToken: String(data.access_token),
      refreshToken: String(data.refresh_token || ''),
      expiresIn: data.expires_in,
      openId: data.open_id ? String(data.open_id) : null,
      scopes: Array.isArray(data.scopes) ? data.scopes.map(String) : [],
    };
  }

  async refreshIfNeeded(
    userId: string,
    account: PublishAccountWithCredentials,
  ): Promise<PublishAccountWithCredentials> {
    if (!account.expiresAt || account.expiresAt - this.now() > 5 * 60 * 1000) return account;
    if (!isOAuthPlatform(account.platform)) return account;
    const platform = account.platform as OAuthPlatform;
    const refreshToken = String(account.credentials.refreshToken || '').trim();
    if (!refreshToken) return account;
    const app = getPublishOAuthAppWithSecret(userId, platform);
    const clientId = app?.clientId
      || String(account.credentials.appId || account.credentials.clientId || '').trim();
    const clientSecret = app?.clientSecret
      || String(account.credentials.appSecret || '').trim();
    if (!clientId || !clientSecret) return account;
    const token = platform === 'kuaishou'
      ? await this.refreshKuaishouToken(clientId, clientSecret, refreshToken)
      : await this.refreshBilibiliToken(clientId, clientSecret, refreshToken);
    const expiresAt = expiryTimestamp(token.expiresIn, this.now(), platform) || this.now() + 60 * 60 * 1000;
    const nextCredentials = {
      ...account.credentials,
      accessToken: token.accessToken,
      refreshToken: token.refreshToken || refreshToken,
      scopes: token.scopes.length ? token.scopes.join(',') : account.credentials.scopes,
    };
    updatePublishAccountCredentials(userId, account.id, nextCredentials, {
      expiresAt,
      status: 'active',
    });
    return getPublishAccountWithCredentials(userId, account.id) || account;
  }

  private async refreshKuaishouToken(
    appId: string,
    appSecret: string,
    refreshToken: string,
  ): Promise<OAuthTokenResult> {
    const url = new URL('https://open.kuaishou.com/oauth2/refresh_token');
    url.searchParams.set('app_id', appId);
    url.searchParams.set('app_secret', appSecret);
    url.searchParams.set('refresh_token', refreshToken);
    url.searchParams.set('grant_type', 'refresh_token');
    const json = responseJson(await this.http({ url: url.toString(), method: 'GET' }), 'kuaishou', 'OAuth 刷新令牌');
    if (Number(json.result) !== 1 || !json.access_token) {
      throw new Error(`快手 OAuth 刷新令牌失败：${String(json.error_msg || `返回码 ${json.result}`)}`);
    }
    return {
      accessToken: String(json.access_token),
      refreshToken: String(json.refresh_token || ''),
      expiresIn: json.expires_in,
      openId: json.open_id ? String(json.open_id) : null,
      scopes: Array.isArray(json.scopes) ? json.scopes.map(String) : [],
    };
  }

  private async refreshBilibiliToken(
    clientId: string,
    clientSecret: string,
    refreshToken: string,
  ): Promise<OAuthTokenResult> {
    const form = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    const json = responseJson(await this.http({
      url: 'https://api.bilibili.com/x/account-oauth2/v1/refresh_token',
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    }), 'bilibili', 'OAuth 刷新令牌');
    if (Number(json.code) !== 0) {
      throw new Error(`B 站 OAuth 刷新令牌失败：${String(json.message || `返回码 ${json.code}`)}`);
    }
    const data = asRecord(json.data);
    if (!data.access_token) throw new Error('B 站 OAuth 刷新令牌返回缺少 access_token');
    return {
      accessToken: String(data.access_token),
      refreshToken: String(data.refresh_token || ''),
      expiresIn: data.expires_in,
      openId: data.open_id ? String(data.open_id) : null,
      scopes: Array.isArray(data.scopes) ? data.scopes.map(String) : [],
    };
  }
}

interface OAuthTokenResult {
  accessToken: string;
  refreshToken: string;
  expiresIn: unknown;
  openId: string | null;
  scopes: string[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

let defaultOAuthService: PublishOAuthService | null = null;

export function defaultPublishOAuthService(): PublishOAuthService {
  if (!defaultOAuthService) defaultOAuthService = new PublishOAuthService();
  return defaultOAuthService;
}

export function setDefaultPublishOAuthService(service: PublishOAuthService | null): void {
  defaultOAuthService = service;
}

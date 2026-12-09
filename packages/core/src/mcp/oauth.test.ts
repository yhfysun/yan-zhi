import { describe, expect, it } from 'vitest';
import {
  buildAuthorizationServerMetadataUrls,
  buildAuthorizationUrl,
  buildProtectedResourceMetadataUrl,
  createOAuthState,
  createPkcePair,
  discoverAuthorizationServerMetadata,
  discoverProtectedResourceMetadata,
  exchangeAuthorizationCode,
  McpOAuthProtocolError,
  refreshOAuthToken,
  registerOAuthClient,
  type FetchLike,
} from './oauth';

function jsonFetch(
  routes: Record<string, { status?: number; body?: unknown; capture?: { url: string; init: RequestInit }[] }>,
): FetchLike {
  return (async (url: string, init: RequestInit = {}) => {
    const route = routes[url];
    if (!route) return new Response('not found', { status: 404 });
    route.capture?.push({ url, init });
    return new Response(JSON.stringify(route.body ?? {}), {
      status: route.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as FetchLike;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('元数据地址构造', () => {
  it('受保护资源元数据带资源路径', () => {
    expect(buildProtectedResourceMetadataUrl('https://mcp.liblib.tv/mcp'))
      .toBe('https://mcp.liblib.tv/.well-known/oauth-protected-resource/mcp');
    expect(buildProtectedResourceMetadataUrl('https://mcp.liblib.tv/'))
      .toBe('https://mcp.liblib.tv/.well-known/oauth-protected-resource');
  });

  it('授权服务器元数据按优先级给出候选地址', () => {
    expect(buildAuthorizationServerMetadataUrls('https://auth.example.com/tenant')).toEqual([
      'https://auth.example.com/.well-known/oauth-authorization-server/tenant',
      'https://auth.example.com/.well-known/openid-configuration/tenant',
      'https://auth.example.com/.well-known/oauth-authorization-server',
    ]);
  });
});

describe('元数据发现', () => {
  it('读取受保护资源元数据', async () => {
    const fetchImpl = jsonFetch({
      'https://host/.well-known/oauth-protected-resource/mcp': {
        body: { resource: 'https://host/mcp', authorization_servers: ['https://auth.host'], scopes_supported: ['openid'] },
      },
    });
    const metadata = await discoverProtectedResourceMetadata('https://host/mcp', fetchImpl);
    expect(metadata.authorization_servers).toEqual(['https://auth.host']);
  });

  it('资源元数据 404 时抛出协议错误', async () => {
    await expect(discoverProtectedResourceMetadata('https://host/mcp', jsonFetch({})))
      .rejects.toBeInstanceOf(McpOAuthProtocolError);
  });

  it('授权服务器元数据回退到 openid-configuration', async () => {
    const fetchImpl = jsonFetch({
      'https://auth.host/.well-known/oauth-authorization-server': { status: 404 },
      'https://auth.host/.well-known/openid-configuration': {
        body: { authorization_endpoint: 'https://auth.host/authorize', token_endpoint: 'https://auth.host/token' },
      },
    });
    const metadata = await discoverAuthorizationServerMetadata('https://auth.host', fetchImpl);
    expect(metadata.token_endpoint).toBe('https://auth.host/token');
  });

  it('残缺元数据（缺 token_endpoint）视为不可用', async () => {
    const fetchImpl = jsonFetch({
      'https://auth.host/.well-known/oauth-authorization-server': { body: { authorization_endpoint: 'https://auth.host/authorize' } },
      'https://auth.host/.well-known/openid-configuration': { status: 404 },
    });
    await expect(discoverAuthorizationServerMetadata('https://auth.host', fetchImpl))
      .rejects.toBeInstanceOf(McpOAuthProtocolError);
  });
});

describe('动态客户端注册', () => {
  it('注册公开客户端并返回 client_id', async () => {
    const capture: { url: string; init: RequestInit }[] = [];
    const fetchImpl = jsonFetch({
      'https://auth.host/register': { body: { client_id: 'cid-1', token_endpoint_auth_method: 'none' }, capture },
    });
    const registration = await registerOAuthClient(
      { registration_endpoint: 'https://auth.host/register' },
      { clientName: '言智', redirectUris: ['http://localhost:3001/api/mcp/oauth/callback'] },
      fetchImpl,
    );
    expect(registration.clientId).toBe('cid-1');
    const body = JSON.parse(String(capture[0].init.body));
    expect(body.token_endpoint_auth_method).toBe('none');
    expect(body.grant_types).toContain('authorization_code');
    expect(body.redirect_uris).toEqual(['http://localhost:3001/api/mcp/oauth/callback']);
  });

  it('授权服务器不支持动态注册时明确报错', async () => {
    await expect(registerOAuthClient({}, { clientName: '言智', redirectUris: [] }))
      .rejects.toThrow(/动态客户端注册/);
  });

  it('注册响应缺 client_id 时报错', async () => {
    const fetchImpl = jsonFetch({ 'https://auth.host/register': { body: { error: 'invalid_client_metadata' } } });
    await expect(registerOAuthClient(
      { registration_endpoint: 'https://auth.host/register' },
      { clientName: '言智', redirectUris: [] },
      fetchImpl,
    )).rejects.toThrow(/client_id/);
  });
});

describe('PKCE 与授权 URL', () => {
  it('challenge 是 verifier 的 SHA-256 base64url，且每次不同', async () => {
    const pair = await createPkcePair();
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(pair.verifier));
    expect(pair.method).toBe('S256');
    expect(pair.challenge).toBe(base64Url(new Uint8Array(digest)));
    expect(pair.challenge).not.toContain('=');
    const other = await createPkcePair();
    expect(other.verifier).not.toBe(pair.verifier);
  });

  it('state 每次不同', () => {
    expect(createOAuthState()).not.toBe(createOAuthState());
  });

  it('授权 URL 带 PKCE 与 resource 参数', () => {
    const url = new URL(buildAuthorizationUrl({
      metadata: { authorization_endpoint: 'https://auth.host/authorize' },
      clientId: 'cid-1',
      redirectUri: 'http://localhost:3001/api/mcp/oauth/callback',
      state: 'st',
      codeChallenge: 'ch',
      scopes: ['openid', 'profile'],
      resource: 'https://mcp.liblib.tv/mcp',
    }));
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toBe('openid profile');
    expect(url.searchParams.get('resource')).toBe('https://mcp.liblib.tv/mcp');
  });
});

describe('令牌交换', () => {
  it('授权码换 token 带 verifier 与 resource，公开客户端不带 client_secret', async () => {
    const capture: { url: string; init: RequestInit }[] = [];
    const fetchImpl = jsonFetch({
      'https://auth.host/token': { body: { access_token: 'at', refresh_token: 'rt', expires_in: 3600 }, capture },
    });
    const token = await exchangeAuthorizationCode({
      metadata: { token_endpoint: 'https://auth.host/token' },
      clientId: 'cid-1',
      code: 'code-1',
      redirectUri: 'http://localhost:3001/api/mcp/oauth/callback',
      codeVerifier: 'verifier-1',
      resource: 'https://mcp.liblib.tv/mcp',
      fetchImpl,
    });
    expect(token.access_token).toBe('at');
    const params = new URLSearchParams(String(capture[0].init.body));
    expect(params.get('grant_type')).toBe('authorization_code');
    expect(params.get('code_verifier')).toBe('verifier-1');
    expect(params.get('resource')).toBe('https://mcp.liblib.tv/mcp');
    expect(params.get('client_secret')).toBeNull();
  });

  it('刷新 token 失败时抛出带状态码的协议错误', async () => {
    const fetchImpl = jsonFetch({ 'https://auth.host/token': { status: 400, body: { error: 'invalid_grant' } } });
    await expect(refreshOAuthToken({
      metadata: { token_endpoint: 'https://auth.host/token' },
      clientId: 'cid-1',
      refreshToken: 'rt',
      fetchImpl,
    })).rejects.toBeInstanceOf(McpOAuthProtocolError);
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildCodexOAuthAttempt,
  buildCodexRequestBody,
  codexSessionFromTokenResponse,
  decodeJwtPayload,
  exchangeCodexCode,
  listCodexModels,
  mapCodexModels,
  mapCodexUsage,
  streamCodexChat,
} from '../src/services/subscription-codex.js';

function jwt(payload: Record<string, unknown>): string {
  return [
    Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url'),
    Buffer.from(JSON.stringify(payload)).toString('base64url'),
    'signature',
  ].join('.');
}

describe('Codex 订阅适配', () => {
  it('从 id token 读取账号、邮箱和套餐', () => {
    const accessToken = jwt({ exp: 2_000_000_000 });
    const idToken = jwt({
      email: 'user@example.com',
      'https://api.openai.com/auth': {
        chatgpt_account_id: 'acct_123',
        chatgpt_plan_type: 'plus',
      },
    });
    const session = codexSessionFromTokenResponse({
      access_token: accessToken,
      refresh_token: 'refresh_123',
      id_token: idToken,
    }, undefined, 1_000_000);
    expect(session).toMatchObject({
      accessToken,
      refreshToken: 'refresh_123',
      accountId: 'acct_123',
      email: 'user@example.com',
      planType: 'plus',
      expiresAt: 2_000_000_000_000,
    });
  });

  it('JWT payload 非法时返回 undefined，不抛异常', () => {
    expect(decodeJwtPayload('not-a-jwt')).toBeUndefined();
  });

  it('授权码交换提交 PKCE 字段并解析会话', async () => {
    let request: Request | undefined;
    const accessToken = jwt({ exp: 2_000_000_000 });
    const idToken = jwt({
      'https://api.openai.com/auth': { chatgpt_account_id: 'acct_exchange' },
    });
    const session = await exchangeCodexCode({
      code: 'code_1',
      codeVerifier: 'verifier_1',
      redirectUri: 'http://localhost:1455/auth/callback',
      fetchFn: (async (input, init) => {
        request = new Request(input, init);
        return new Response(JSON.stringify({
          access_token: accessToken,
          refresh_token: 'refresh_1',
          id_token: idToken,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch,
    });
    const form = new URLSearchParams(await request!.text());
    expect(form.get('code')).toBe('code_1');
    expect(form.get('code_verifier')).toBe('verifier_1');
    expect(form.get('client_id')).toBe('app_EMoamEEZ73f0CkXaXp7hrann');
    expect(session.accountId).toBe('acct_exchange');
  });

  it('OAuth URL 使用 PKCE、state 与 Codex 简化流程', () => {
    const attempt = buildCodexOAuthAttempt({
      redirectUri: 'http://localhost:1455/auth/callback',
      attemptId: 'attempt-1',
      state: 'state-1',
      pkce: { verifier: 'verifier-1', challenge: 'challenge-1' },
    });
    const url = new URL(attempt.authorizeUrl);
    expect(url.searchParams.get('client_id')).toBe('app_EMoamEEZ73f0CkXaXp7hrann');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:1455/auth/callback');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-1');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('codex_cli_simplified_flow')).toBe('true');
  });

  it('请求体固定 store=false、流式、reasoning 与工具形状', () => {
    const body = buildCodexRequestBody({
      model: 'gpt-5.4-codex',
      messages: [
        { role: 'system', content: 'be precise' },
        { role: 'user', content: 'hello' },
      ],
      options: {
        sessionId: 'session-1',
        fast: true,
        reasoningEffort: 'ultra',
        tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }],
      },
    });
    expect(body).toMatchObject({
      model: 'gpt-5.4-codex',
      instructions: 'be precise',
      store: false,
      stream: true,
      include: ['reasoning.encrypted_content'],
      prompt_cache_key: 'session-1',
      service_tier: 'priority',
    });
    expect(body.reasoning).toEqual({ effort: 'max', summary: 'auto' });
    expect((body.tools as any[])[0]).toMatchObject({ type: 'function', name: 'read_file' });
  });

  it('把 Codex Responses SSE 转成统一 ChatChunk', async () => {
    const chunks = [];
    for await (const chunk of streamCodexChat({
      session: {
        accessToken: 'access_stream',
        refreshToken: 'refresh_stream',
        expiresAt: Date.now() + 3600_000,
        accountId: 'acct_stream',
      },
      model: 'gpt-5.4-codex',
      messages: [{ role: 'user', content: '你好' }],
      fetchFn: (async (_input, init) => {
        const body = JSON.parse(String(init?.body || '{}'));
        expect(body).toMatchObject({ model: 'gpt-5.4-codex', stream: true, store: false });
        return new Response([
          'event: response.output_text.delta',
          'data: {"type":"response.output_text.delta","delta":"你好"}',
          '',
          'event: response.completed',
          'data: {"type":"response.completed","response":{"usage":{"input_tokens":2,"output_tokens":1}}}',
          '',
        ].join('\n'), {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }) as typeof fetch,
    })) {
      chunks.push(chunk);
    }
    expect(chunks[0]?.delta?.content).toBe('你好');
    expect(chunks.at(-1)).toMatchObject({
      finishReason: 'stop',
      terminated: true,
      usage: { promptTokens: 2, completionTokens: 1 },
    });
  });

  it('目录过滤隐藏模型并保留推理档位与 fast 标记', () => {
    const models = mapCodexModels({
      models: [
        {
          slug: 'gpt-5.4-codex',
          display_name: 'GPT-5.4 Codex',
          visibility: 'list',
          context_window: 400000,
          supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }, { effort: 'ultra' }],
          default_reasoning_level: 'high',
          service_tiers: [{ id: 'priority' }],
        },
        { slug: 'hidden', visibility: 'hide' },
      ],
    });
    expect(models).toEqual([{
      id: 'gpt-5.4-codex',
      name: 'GPT-5.4 Codex',
      contextWindow: 400000,
      reasoningEfforts: ['low', 'high'],
      defaultReasoningEffort: 'high',
      fastTier: true,
    }]);
  });

  it('模型目录请求携带 ChatGPT 账号头', async () => {
    let headers = new Headers();
    const models = await listCodexModels({
      accessToken: 'access_1',
      refreshToken: 'refresh_1',
      expiresAt: Date.now() + 3600_000,
      accountId: 'acct_headers',
      email: 'user@example.com',
    }, (async (_input, init) => {
      headers = new Headers(init?.headers);
      return new Response(JSON.stringify({
        models: [{ slug: 'gpt-5.4-codex', display_name: 'GPT-5.4 Codex' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch);
    expect(headers.get('authorization')).toBe('Bearer access_1');
    expect(headers.get('chatgpt-account-id')).toBe('acct_headers');
    expect(models[0]?.id).toBe('gpt-5.4-codex');
  });

  it('额度窗口按时长识别 5 小时和周窗口', () => {
    const usage = mapCodexUsage({
      rate_limit: {
        primary_window: { used_percent: 12, limit_window_seconds: 18000, reset_at: 2_000_000_000 },
        secondary_window: { used_percent: 48, limit_window_seconds: 604800, reset_after_seconds: 3600 },
      },
      credits: { balance: 2.5, has_credits: true },
    }, 1_000);
    expect(usage.windows).toEqual([
      { kind: 'session', usedPercent: 12, resetsAt: 2_000_000_000_000 },
      { kind: 'weekly', usedPercent: 48, resetsAt: 1_000 + 3600_000 },
    ]);
    expect(usage.credits).toEqual({ balance: 2.5, hasCredits: true });
  });
});

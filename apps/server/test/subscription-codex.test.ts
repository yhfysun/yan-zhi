import { describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import {
  buildCodexOAuthAttempt,
  buildCodexRequestBody,
  codexSessionFromTokenResponse,
  decodeJwtPayload,
  exchangeCodexCode,
  fetchCodexUsage,
  listCodexModels,
  mapCodexModels,
  mapCodexUsage,
  refreshCodexSession,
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

  it('429 响应会把重置时间挂到错误上供账号池冷却', async () => {
    const session = {
      accessToken: 'access_rate',
      refreshToken: 'refresh_rate',
      expiresAt: Date.now() + 3600_000,
      accountId: 'acct_rate',
    };
    await expect((async () => {
      for await (const _chunk of streamCodexChat({
        session,
        model: 'gpt-5.4-codex',
        messages: [{ role: 'user', content: 'x' }],
        fetchFn: (async () => new Response(JSON.stringify({
          error: { code: 'rate_limit_exceeded', resets_in_seconds: 3600 },
        }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
      })) {
        // consume
      }
    })()).rejects.toMatchObject({ status: 429, retryAfterMs: 3_600_000 });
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

  it('通过本地假 Codex 服务跑通 OAuth、刷新、目录、额度和流式工具调用', async () => {
    const requests: Array<{ method: string; path: string; body: string }> = [];
    const accessToken = jwt({ exp: 2_000_000_000 });
    const refreshedToken = jwt({ exp: 2_000_100_000 });
    const idToken = jwt({
      email: 'fake@example.com',
      'https://api.openai.com/auth': {
        chatgpt_account_id: 'acct_fake_server',
        chatgpt_plan_type: 'plus',
      },
    });
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString('utf8');
      requests.push({ method: req.method || '', path: req.url || '', body });
      if (req.url === '/oauth/token') {
        const contentType = String(req.headers['content-type'] || '');
        const grantType = contentType.includes('application/json')
          ? String(JSON.parse(body)?.grant_type || '')
          : new URLSearchParams(body).get('grant_type');
        const refresh = grantType === 'refresh_token';
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          access_token: refresh ? refreshedToken : accessToken,
          refresh_token: refresh ? 'refresh_fake_2' : 'refresh_fake_1',
          id_token: refresh ? undefined : idToken,
        }));
        return;
      }
      if (req.url?.startsWith('/models')) {
        expect(req.headers['chatgpt-account-id']).toBe('acct_fake_server');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          models: [{
            slug: 'gpt-5.4-codex',
            display_name: 'GPT-5.4 Codex',
            visibility: 'list',
            context_window: 400000,
            supported_reasoning_levels: [{ effort: 'high' }],
          }],
        }));
        return;
      }
      if (req.url === '/usage') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          rate_limit: {
            primary_window: { used_percent: 25, limit_window_seconds: 18000 },
            secondary_window: { used_percent: 50, limit_window_seconds: 604800 },
          },
        }));
        return;
      }
      if (req.url === '/responses') {
        expect(req.headers.authorization).toBe(`Bearer ${accessToken}`);
        const payload = JSON.parse(body);
        expect(payload).toMatchObject({
          model: 'gpt-5.4-codex',
          stream: true,
          store: false,
          tools: [expect.objectContaining({ name: 'read_file' })],
        });
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end([
          'event: response.reasoning_summary_text.delta',
          'data: {"type":"response.reasoning_summary_text.delta","delta":"先检查"}',
          '',
          'event: response.output_item.added',
          'data: {"type":"response.output_item.added","item":{"id":"fc_1","type":"function_call","call_id":"call_1","name":"read_file","arguments":""}}',
          '',
          'event: response.function_call_arguments.delta',
          'data: {"type":"response.function_call_arguments.delta","item_id":"fc_1","delta":"{\\"path\\":\\"a.txt\\"}"}',
          '',
          'event: response.completed',
          'data: {"type":"response.completed","response":{"usage":{"input_tokens":2,"output_tokens":1}}}',
          '',
        ].join('\n'));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('fake server has no port');
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const session = await exchangeCodexCode({
        code: 'code_fake',
        codeVerifier: 'verifier_fake',
        redirectUri: 'http://localhost:1455/auth/callback',
        tokenUrl: `${base}/oauth/token`,
      });
      expect(session.accountId).toBe('acct_fake_server');
      expect(session.planType).toBe('plus');

      const models = await listCodexModels(session, fetch, undefined, `${base}/models`);
      expect(models[0]?.id).toBe('gpt-5.4-codex');

      const usage = await fetchCodexUsage(session, fetch, undefined, `${base}/usage`);
      expect(usage.windows.map((item) => item.kind)).toEqual(['session', 'weekly']);

      const chunks = [];
      for await (const chunk of streamCodexChat({
        session,
        model: 'gpt-5.4-codex',
        messages: [{ role: 'user', content: '读取 a.txt' }],
        apiUrl: `${base}/responses`,
        options: {
          tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }],
        },
      })) {
        chunks.push(chunk);
      }
      expect(chunks.some((chunk) => chunk.delta?.reasoningContent === '先检查')).toBe(true);
      expect(chunks.flatMap((chunk) => chunk.delta?.toolCalls || [])).toContainEqual(
        expect.objectContaining({
          id: 'call_1',
          function: expect.objectContaining({ name: 'read_file' }),
        }),
      );
      expect(chunks.at(-1)?.finishReason).toBe('tool_calls');

      const refreshed = await refreshCodexSession(session, fetch, `${base}/oauth/token`);
      expect(refreshed.accessToken).toBe(refreshedToken);
      expect(refreshed.refreshToken).toBe('refresh_fake_2');

      const form = new URLSearchParams(requests.find((request) => request.path === '/oauth/token')?.body || '');
      expect(form.get('grant_type')).toBe('authorization_code');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });
});

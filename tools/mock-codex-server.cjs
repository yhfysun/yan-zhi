// 本地 Codex 订阅假服务：仅用于开发与无账号冒烟，不连接任何真实账号。
const crypto = require('node:crypto');
const http = require('node:http');

const PORT = Number(process.env.YZ_CODEX_MOCK_PORT || 1456);
const MOCK_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function jwt(payload) {
  return [
    Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify(payload)).toString('base64url'),
    'mock-signature',
  ].join('.');
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

function sendJson(res, value, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

function sse(res, events) {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', connection: 'keep-alive' });
  for (const [event, data] of events) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
  res.end();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/health') {
    sendJson(res, { ok: true, mock: 'codex' });
    return;
  }
  if (url.pathname === '/oauth/authorize') {
    const redirect = new URL(url.searchParams.get('redirect_uri') || '');
    redirect.searchParams.set('code', 'mock-code');
    redirect.searchParams.set('state', url.searchParams.get('state') || '');
    res.writeHead(302, { location: redirect.toString() });
    res.end();
    return;
  }
  if (url.pathname === '/oauth/token') {
    const body = await readBody(req);
    const contentType = String(req.headers['content-type'] || '');
    const grant = contentType.includes('application/json')
      ? JSON.parse(body || '{}')
      : Object.fromEntries(new URLSearchParams(body));
    const access = jwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
    const idToken = jwt({
      email: 'mock-codex@example.invalid',
      'https://api.openai.com/auth': {
        chatgpt_account_id: 'mock-account',
        chatgpt_plan_type: 'plus',
      },
    });
    sendJson(res, {
      access_token: access,
      refresh_token: grant.grant_type === 'refresh_token' ? 'mock-refresh-2' : 'mock-refresh-1',
      expires_in: 3600,
      id_token: idToken,
    });
    return;
  }
  if (url.pathname === '/models') {
    sendJson(res, {
      models: [
        {
          slug: 'mock-codex-fast',
          display_name: 'Mock Codex Fast',
          visibility: 'list',
          context_window: 400000,
          supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }],
          default_reasoning_level: 'high',
          service_tiers: [{ id: 'priority', name: 'Fast' }],
        },
        {
          slug: 'mock-codex-hidden',
          display_name: 'Hidden',
          visibility: 'hide',
        },
      ],
    });
    return;
  }
  if (url.pathname === '/usage') {
    sendJson(res, {
      rate_limit: {
        primary_window: { used_percent: 18, limit_window_seconds: 18000, reset_after_seconds: 3600 },
        secondary_window: { used_percent: 42, limit_window_seconds: 604800, reset_after_seconds: 86400 },
      },
      credits: { balance: 3, has_credits: true },
    });
    return;
  }
  if (url.pathname === '/alpha/search') {
    const body = JSON.parse(await readBody(req) || '{}');
    const query = String(body.input || '').trim();
    sendJson(res, {
      output: `本地假 Codex 搜索完成：${query}`,
      results: [
        {
          title: 'Mock Codex 搜索来源',
          url: 'https://example.com/mock-codex-search',
          snippet: '由 tools/mock-codex-server.cjs 返回，不访问真实网络。',
        },
      ],
    });
    return;
  }
  if (url.pathname === '/images/generations') {
    const body = JSON.parse(await readBody(req) || '{}');
    sendJson(res, {
      data: [{
        b64_json: MOCK_PNG_BASE64,
        revised_prompt: `Mock gpt-image-2: ${String(body.prompt || '')}`,
      }],
    });
    return;
  }
  if (url.pathname === '/responses') {
    const raw = await readBody(req);
    const body = JSON.parse(raw || '{}');
    const hasToolOutput = Array.isArray(body.input)
      && body.input.some((item) => item?.type === 'function_call_output');
    if (!hasToolOutput) {
      sse(res, [
        ['response.reasoning_summary_text.delta', { type: 'response.reasoning_summary_text.delta', delta: '先读取工作区，再回答。' }],
        ['response.output_item.added', {
          type: 'response.output_item.added',
          item: { id: 'fc_mock_1', type: 'function_call', call_id: 'call_mock_1', name: 'file_list', arguments: '' },
        }],
        ['response.function_call_arguments.delta', {
          type: 'response.function_call_arguments.delta',
          item_id: 'fc_mock_1',
          delta: '{"path":"."}',
        }],
        ['response.completed', {
          type: 'response.completed',
          response: { usage: { input_tokens: 12, output_tokens: 5 } },
        }],
      ]);
      return;
    }
    sse(res, [
      ['response.output_text.delta', { type: 'response.output_text.delta', delta: '本地假 Codex 已完成工具调用与最终回答。' }],
      ['response.completed', {
        type: 'response.completed',
        response: { usage: { input_tokens: 20, output_tokens: 12 } },
      }],
    ]);
    return;
  }
  sendJson(res, { error: 'not found', path: url.pathname }, 404);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock-codex] http://127.0.0.1:${PORT}`);
  console.log(`[mock-codex] export YZ_CODEX_AUTHORIZE_URL=http://127.0.0.1:${PORT}/oauth/authorize`);
  console.log(`[mock-codex] export YZ_CODEX_TOKEN_URL=http://127.0.0.1:${PORT}/oauth/token`);
  console.log(`[mock-codex] export YZ_CODEX_MODELS_URL=http://127.0.0.1:${PORT}/models`);
  console.log(`[mock-codex] export YZ_CODEX_USAGE_URL=http://127.0.0.1:${PORT}/usage`);
  console.log(`[mock-codex] export YZ_CODEX_API_URL=http://127.0.0.1:${PORT}/responses`);
  console.log(`[mock-codex] export YZ_CODEX_SEARCH_URL=http://127.0.0.1:${PORT}/alpha/search`);
  console.log(`[mock-codex] export YZ_CODEX_IMAGE_GENERATE_URL=http://127.0.0.1:${PORT}/images/generations`);
});

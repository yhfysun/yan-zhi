import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@yan-zhi/shared';
import {
  DEFAULT_MCP_PROTOCOL_VERSION,
  McpAuthorizationRequiredError,
  McpClient,
  parseWwwAuthenticate,
} from './client';

function makeServer(overrides: Partial<McpServer> = {}): McpServer {
  return {
    id: 's1',
    name: 'test',
    transport: 'http',
    url: 'https://mcp.example.com/mcp',
    headers: {},
    status: 'disconnected',
    autoReconnect: false,
    reconnectInterval: 5000,
    autoConnect: false,
    ...overrides,
  };
}

function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...(init.headers || {}) },
  });
}

function sseResponse(chunks: string[], headers: Record<string, string> = {}) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream', ...headers } });
}

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function stubFetch(handler: (call: RecordedCall) => Response | Promise<Response>): RecordedCall[] {
  const calls: RecordedCall[] = [];
  const mock = vi.fn(async (url: unknown, init: RequestInit = {}) => {
    const call = { url: String(url), init };
    calls.push(call);
    return handler(call);
  });
  vi.stubGlobal('fetch', mock);
  return calls;
}

function bodyOf(call: RecordedCall): any {
  return call.init.body ? JSON.parse(String(call.init.body)) : null;
}

function headersOf(call: RecordedCall): Record<string, string> {
  return (call.init.headers || {}) as Record<string, string>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parseWwwAuthenticate', () => {
  it('解析 resource_metadata 与 scope', () => {
    const parsed = parseWwwAuthenticate(
      'Bearer resource_metadata="https://host/.well-known/oauth-protected-resource", scope="openid profile", error="invalid_token"',
    );
    expect(parsed.scheme).toBe('bearer');
    expect(parsed.params.resource_metadata).toBe('https://host/.well-known/oauth-protected-resource');
    expect(parsed.params.scope).toBe('openid profile');
    expect(parsed.params.error).toBe('invalid_token');
  });

  it('空头返回空参数', () => {
    expect(parseWwwAuthenticate(null)).toEqual({ params: {} });
  });
});

describe('McpClient Streamable HTTP', () => {
  it('协商协议版本并回传会话 ID', async () => {
    const calls = stubFetch((call) => {
      const body = bodyOf(call);
      if (body?.method === 'initialize') {
        return jsonResponse(
          { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26' } },
          { headers: { 'mcp-session-id': 'sess-1' } },
        );
      }
      if (body?.method === 'notifications/initialized') return new Response(null, { status: 202 });
      return jsonResponse({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'search_models', inputSchema: {} }] } });
    });

    const client = new McpClient(makeServer());
    await client.connect();
    const tools = await client.listTools();

    expect(tools[0].name).toBe('search_models');
    expect(bodyOf(calls[0]).params.protocolVersion).toBe(DEFAULT_MCP_PROTOCOL_VERSION);
    const listCall = calls.find((call) => bodyOf(call)?.method === 'tools/list')!;
    expect(headersOf(listCall)['Mcp-Session-Id']).toBe('sess-1');
    expect(headersOf(listCall)['MCP-Protocol-Version']).toBe('2025-03-26');
    expect(client.getSessionId()).toBe('sess-1');
  });

  it('不支持的协商版本回退到客户端最新版', async () => {
    stubFetch((call) => {
      const body = bodyOf(call);
      if (body?.method === 'initialize') {
        return jsonResponse({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '1999-01-01' } });
      }
      return new Response(null, { status: 202 });
    });

    const client = new McpClient(makeServer());
    await client.connect();
    expect(client.getProtocolVersion()).toBe(DEFAULT_MCP_PROTOCOL_VERSION);
  });

  it('401 挑战解析为可行动错误而不是普通网络错误', async () => {
    stubFetch(() => new Response('unauthorized', {
      status: 401,
      headers: {
        'www-authenticate': 'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource", scope="openid profile"',
      },
    }));

    const client = new McpClient(makeServer());
    const error = await client.connect().catch((e) => e);
    expect(error).toBeInstanceOf(McpAuthorizationRequiredError);
    expect(error.challenge.resourceMetadataUrl).toBe('https://mcp.example.com/.well-known/oauth-protected-resource');
    expect(error.challenge.scope).toBe('openid profile');
  });

  it('会话失效时重新初始化一次再重试', async () => {
    let initCount = 0;
    let listCount = 0;
    stubFetch((call) => {
      const body = bodyOf(call);
      if (body?.method === 'initialize') {
        initCount += 1;
        return jsonResponse(
          { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18' } },
          { headers: { 'mcp-session-id': `sess-${initCount}` } },
        );
      }
      if (body?.method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (body?.method === 'tools/list') {
        listCount += 1;
        if (listCount === 1) return new Response('gone', { status: 404 });
        return jsonResponse({ jsonrpc: '2.0', id: body.id, result: { tools: [] } });
      }
      return new Response(null, { status: 202 });
    });

    const client = new McpClient(makeServer());
    await client.connect();
    await client.listTools();

    expect(initCount).toBe(2);
    expect(listCount).toBe(2);
    expect(client.getSessionId()).toBe('sess-2');
  });

  it('结果流中断时按 Last-Event-ID 走 GET 恢复', async () => {
    let listRequestId = 0;
    const calls = stubFetch((call) => {
      if (call.init.method === 'GET') {
        return sseResponse([`data: ${JSON.stringify({ jsonrpc: '2.0', id: listRequestId, result: { tools: [{ name: 'doctor' }] } })}\n\n`]);
      }
      const body = bodyOf(call);
      if (body?.method === 'initialize') {
        return jsonResponse(
          { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18' } },
          { headers: { 'mcp-session-id': 'sess-1' } },
        );
      }
      if (body?.method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (body?.method === 'tools/list') {
        listRequestId = body.id;
        // 只给事件 ID 与通知，不给结果：模拟流中断。
        return sseResponse([
          'id: evt-7\n',
          'event: message\n',
          'data: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n',
        ]);
      }
      return new Response(null, { status: 202 });
    });

    const client = new McpClient(makeServer());
    await client.connect();
    const tools = await client.listTools();

    expect(tools[0].name).toBe('doctor');
    const resumeCall = calls.find((call) => call.init.method === 'GET');
    expect(resumeCall).toBeTruthy();
    expect(headersOf(resumeCall!)['Last-Event-ID']).toBe('evt-7');
  });

  it('断开时显式结束服务端会话', async () => {
    const calls = stubFetch((call) => {
      const body = bodyOf(call);
      if (body?.method === 'initialize') {
        return jsonResponse(
          { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18' } },
          { headers: { 'mcp-session-id': 'sess-1' } },
        );
      }
      return new Response(null, { status: 202 });
    });

    const client = new McpClient(makeServer());
    await client.connect();
    await client.disconnect();

    const deleteCall = calls.find((call) => call.init.method === 'DELETE');
    expect(deleteCall).toBeTruthy();
    expect(headersOf(deleteCall!)['Mcp-Session-Id']).toBe('sess-1');
    expect(client.getSessionId()).toBeNull();
  });
});

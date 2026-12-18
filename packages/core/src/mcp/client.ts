// MCP 客户端 - 完整 SSE + Streamable HTTP 实现
import type { McpServer, McpTool } from '@yan-zhi/shared';
import { getPlatformAdapter } from '../platform/types';

export interface McpCallResult {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
  /** 工具执行元数据（非标准 MCP 字段，用于内置工具透传分类等信息给执行循环） */
  _meta?: Record<string, unknown>;
}

interface PendingEvent {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

const SSE_CONNECT_TIMEOUT = 30000;
const MCP_RPC_TIMEOUT = 60000;

/** 客户端支持的协议版本（由新到旧）。initialize 发送最新版，服务端可协商降级。 */
export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const DEFAULT_MCP_PROTOCOL_VERSION: string = MCP_PROTOCOL_VERSIONS[0];

export interface McpAuthChallenge {
  status: number;
  scheme?: string;
  /** RFC 9728 资源元数据地址：OAuth 2.1 动态注册与授权的发现入口。 */
  resourceMetadataUrl?: string;
  scope?: string;
  error?: string;
  errorDescription?: string;
}

/**
 * 解析 `WWW-Authenticate` 头，例如：
 * Bearer resource_metadata="https://host/.well-known/oauth-protected-resource", scope="a b"
 * 只做协议层解析，不做任何网络请求。
 */
export function parseWwwAuthenticate(header: string | null | undefined): {
  scheme?: string;
  params: Record<string, string>;
} {
  const raw = String(header || '').trim();
  if (!raw) return { params: {} };
  const spaceIdx = raw.indexOf(' ');
  const scheme = (spaceIdx > 0 ? raw.slice(0, spaceIdx) : raw).toLowerCase();
  const rest = spaceIdx > 0 ? raw.slice(spaceIdx + 1) : '';
  const params: Record<string, string> = {};
  const re = /([A-Za-z0-9_.-]+)\s*=\s*(?:"([^"]*)"|([^,\s]+))/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(rest))) {
    params[match[1].toLowerCase()] = match[2] !== undefined ? match[2] : match[3];
  }
  return { scheme, params };
}

/** 401 / 403 授权挑战：调用方据此进入「重新授权」而不是把它当成普通网络错误。 */
export class McpAuthorizationRequiredError extends Error {
  readonly challenge: McpAuthChallenge;
  constructor(challenge: McpAuthChallenge) {
    super(`MCP 服务需要授权（HTTP ${challenge.status}），请完成 OAuth 授权后重试。`);
    this.name = 'McpAuthorizationRequiredError';
    this.challenge = challenge;
  }
}

/** 服务端会话失效（HTTP 404 且此前持有 Mcp-Session-Id）。 */
export class McpSessionExpiredError extends Error {
  constructor() {
    super('MCP 会话已失效，需要重新初始化。');
    this.name = 'McpSessionExpiredError';
  }
}

/** SSE 结果流提前结束：可按 Last-Event-ID 走 GET 恢复。 */
export class McpStreamInterruptedError extends Error {
  readonly expectedId: number;
  constructor(expectedId: number) {
    super('MCP 事件流未返回结果。');
    this.name = 'McpStreamInterruptedError';
    this.expectedId = expectedId;
  }
}

/** MCP 标准协议客户端 */
export class McpClient {
  private connected = false;
  private sseUrl: string | null = null;
  private postUrl: string | null = null;
  private eventId = 0;
  private pending = new Map<string | number, PendingEvent>();
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private decoder = new TextDecoder();
  private abortController: AbortController | null = null;
  /** 协商后的协议版本，initialize 之后写入请求头。 */
  private protocolVersion: string = DEFAULT_MCP_PROTOCOL_VERSION;
  private initialized = false;
  /** Streamable HTTP 会话 ID（initialize 响应头返回，后续请求必须回传）。 */
  private sessionId: string | null = null;
  /** 最近一次收到的事件 ID，用于流中断后的恢复。 */
  private lastEventId: string | null = null;

  constructor(private server: McpServer) {}

  /** 服务端通过宿主适配器做 SSRF/重定向校验；浏览器端回落全局 fetch。 */
  private httpFetch(input: string | URL, init?: RequestInit): Promise<Response> {
    try {
      const outbound = getPlatformAdapter().outboundFetch;
      if (outbound) return outbound(input, init);
    } catch { /* 纯浏览器/测试环境 */ }
    return fetch(input, init);
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    switch (this.server.transport) {
      case 'stdio': await this.connectStdio(); break;
      case 'sse':   await this.connectSse();   break;
      case 'http':  await this.connectHttp();  break;
    }
    this.connected = true;
  }

  private async connectStdio(): Promise<void> {
    const adapter = getPlatformAdapter();
    if (!adapter.mcp) throw new Error('stdio 仅桌面端');
    if (adapter.mcp.supportsStdio === false) throw new Error('当前桌面端未实现 stdio JSON-RPC，请改用 SSE/HTTP');
    if (!this.server.command) throw new Error('stdio 需要 command');
    await adapter.mcp.start(this.server.command, this.server.args || [], this.server.env || {});
  }

  // ---- SSE ----
  private async connectSse(): Promise<void> {
    this.sseUrl = this.server.url!.replace(/\/$/, '');
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    const fetchHeaders: Record<string, string> = {
      Accept: 'text/event-stream',
      ...(this.server.headers || {}),
    };

    const res = await this.httpFetch(this.sseUrl, { headers: fetchHeaders, signal, mode: 'cors' });
    this.throwIfAuthRequired(res);
    if (!res.ok) throw new Error(`SSE GET ${this.sseUrl} 返回 HTTP ${res.status}`);
    if (!res.body) throw new Error('SSE 无响应体（可能被 CORS 拦截）');

    this.reader = res.body.getReader();

    // 读取 endpoint 事件，最多等 10 秒；没有就用 SSE URL
    let endpoint: string;
    try {
      endpoint = await this.waitForEndpoint(10000);
    } catch {
      endpoint = this.sseUrl;
    }

    // 标准化 POST URL
    if (endpoint.startsWith('http://') || endpoint.startsWith('https://')) {
      this.postUrl = endpoint;
    } else if (endpoint.startsWith('/')) {
      const u = new URL(this.sseUrl);
      this.postUrl = `${u.origin}${endpoint}`;
    } else {
      this.postUrl = `${this.sseUrl}/${endpoint}`;
    }

    // 先启动 SSE 后台读取，再发 initialize
    // 因为服务器通过 SSE 流返回 JSON-RPC 响应，必须先开始读
    this.loopReadSse();

    const result = await this.sendJsonRpc('initialize', {
      protocolVersion: DEFAULT_MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'yan-zhi', version: '0.1.0' },
    }, 15000);
    this.applyNegotiatedProtocolVersion(result);
    this.initialized = true;
    await this.sendJsonRpcNotification('notifications/initialized', {});
  }

  /** 服务端返回的协议版本受支持则采用，否则保持客户端最新版。 */
  private applyNegotiatedProtocolVersion(result: unknown): void {
    const negotiated = (result as { protocolVersion?: unknown } | null | undefined)?.protocolVersion;
    this.protocolVersion = typeof negotiated === 'string'
      && (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(negotiated)
      ? negotiated
      : DEFAULT_MCP_PROTOCOL_VERSION;
  }

  /** 等待 endpoint 事件，超时则抛出 */
  private waitForEndpoint(timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`等待 endpoint 超时（${timeoutMs}ms），使用 SSE URL 作为 POST 地址`));
      }, timeoutMs);

      const doRead = () => {
        if (this.abortController?.signal.aborted) {
          clearTimeout(timer);
          reject(new Error('连接已取消'));
          return;
        }
        this.reader!.read().then(({ done, value }) => {
          if (done) {
            clearTimeout(timer);
            return;
          }
          const text = this.decoder.decode(value, { stream: true });
          const endpoint = this.extractEndpoint(text);
          if (endpoint !== null) {
            clearTimeout(timer);
            resolve(endpoint);
          } else {
            doRead();
          }
        }).catch((e) => {
          clearTimeout(timer);
          reject(e);
        });
      };
      doRead();
    });
  }

  /** 从 SSE 文本中提取 endpoint，没有则返回 null */
  private extractEndpoint(text: string): string | null {
    const lines = text.split('\n');
    let eventType = '';
    for (const line of lines) {
      const t = line.trim();
      if (!t || t.startsWith(':')) continue;
      if (t.startsWith('event:')) {
        eventType = t.slice(6).trim();
      } else if (t.startsWith('data:')) {
        const data = t.slice(5).trim();
        if (eventType === 'endpoint') return data;
        eventType = '';
      }
    }
    return null;
  }

  /** 后台循环读取 SSE 流，将 JSON-RPC 响应路由到对应 Promise */
  private async loopReadSse() {
    let buf = '';
    let eventType = '';
    try {
      while (this.reader) {
        const { done, value } = await this.reader.read();
        if (done) break;
        buf += this.decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          const t = line.trim();
          if (!t || t.startsWith(':')) continue;
          if (t.startsWith('event:')) {
            eventType = t.slice(6).trim();
          } else if (t.startsWith('id:')) {
            this.lastEventId = t.slice(3).trim();
          } else if (t.startsWith('data:')) {
            const raw = t.slice(5).trim();
            eventType = '';
            try {
              const json = JSON.parse(raw);
              const pending = this.pending.get(json.id);
              if (pending) {
                this.pending.delete(json.id);
                if (json.error) pending.reject(new Error(json.error.message || 'JSON-RPC error'));
                else pending.resolve(json.result);
              }
            } catch { /* 非 JSON */ }
          }
        }
      }
    } catch { /* 流中断 */ }
  }

  /** 通过 POST 发送 JSON-RPC，结果通过 SSE 流返回 */
  private sendJsonRpc(method: string, params: unknown, timeoutMs = MCP_RPC_TIMEOUT): Promise<unknown> {
    const id = ++this.eventId;
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`MCP 调用超时(${timeoutMs / 1000}s): ${method}`));
        }
      }, timeoutMs);

      this.httpFetch(this.postUrl!, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.server.headers || {}),
          ...(this.initialized ? { 'MCP-Protocol-Version': this.protocolVersion } : {}),
        },
        body,
        mode: 'cors',
      }).then((res) => {
        this.throwIfAuthRequired(res);
        if (!res.ok && res.status !== 202) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(new Error(`MCP POST ${this.postUrl} 返回 HTTP ${res.status}`));
        }
      }).catch((e) => {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      });
    });
  }

  private async sendJsonRpcNotification(method: string, params: unknown) {
    try {
      await this.httpFetch(this.postUrl!, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.server.headers || {}),
          ...(this.initialized ? { 'MCP-Protocol-Version': this.protocolVersion } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', method, params }),
        mode: 'cors',
      });
    } catch {}
  }

  // ---- Streamable HTTP ----

  private async connectHttp(): Promise<void> {
    this.postUrl = this.server.url!.replace(/\/$/, '');
    const result = await this.rpcCallHttp('initialize', {
      protocolVersion: DEFAULT_MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'yan-zhi', version: '0.1.0' },
    });
    this.applyNegotiatedProtocolVersion(result);
    this.initialized = true;
    await this.sendHttpNotification('notifications/initialized', {});
  }

  /** Streamable HTTP 请求头：协议版本 + 会话 ID + 事件恢复 ID。 */
  private httpHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(this.server.headers || {}),
    };
    if (this.initialized) headers['MCP-Protocol-Version'] = this.protocolVersion;
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
    return headers;
  }

  private captureSession(res: Response): void {
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.sessionId = sid;
  }

  private authErrorFromResponse(res: Response): McpAuthorizationRequiredError {
    const { scheme, params } = parseWwwAuthenticate(res.headers.get('www-authenticate'));
    return new McpAuthorizationRequiredError({
      status: res.status,
      ...(scheme ? { scheme } : {}),
      ...(params.resource_metadata ? { resourceMetadataUrl: params.resource_metadata } : {}),
      ...(params.scope ? { scope: params.scope } : {}),
      ...(params.error ? { error: params.error } : {}),
      ...(params.error_description ? { errorDescription: params.error_description } : {}),
    });
  }

  /** 401 一律视为需要授权；403 只有带挑战头才视为授权问题（否则按普通错误处理）。 */
  private throwIfAuthRequired(res: Response): void {
    if (res.status === 401) throw this.authErrorFromResponse(res);
    if (res.status === 403 && res.headers.get('www-authenticate')) throw this.authErrorFromResponse(res);
  }

  private async rpcCallHttp(method: string, params: unknown): Promise<unknown> {
    const id = ++this.eventId;
    const res = await this.httpFetch(this.postUrl!, {
      method: 'POST',
      headers: this.httpHeaders(),
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      mode: 'cors',
    });
    this.captureSession(res);
    this.throwIfAuthRequired(res);
    // 会话失效：清掉会话与初始化标记，让上层重新 initialize。
    if (res.status === 404 && this.sessionId) {
      this.sessionId = null;
      this.initialized = false;
      throw new McpSessionExpiredError();
    }
    if (res.status === 202 && res.body) return this.readHttpResult(res, id);
    if (!res.ok) throw new Error(`MCP HTTP ${res.status}`);
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/event-stream') && res.body) return this.readHttpResult(res, id);
    const json = await res.json();
    if (json.error) throw new Error(json.error.message || 'JSON-RPC error');
    return json.result;
  }

  /** 读取一次 HTTP 结果；流中断时按 Last-Event-ID 走 GET 恢复一次。 */
  private async readHttpResult(res: Response, id: number): Promise<unknown> {
    try {
      return await this.parseHttpSse(res.body!, id);
    } catch (e) {
      if (e instanceof McpStreamInterruptedError && this.lastEventId) {
        return this.resumeHttpStream(id);
      }
      throw e;
    }
  }

  private async resumeHttpStream(expectedId: number): Promise<unknown> {
    const headers = this.httpHeaders();
    delete headers['Content-Type'];
    // 事件恢复：带上最后收到的事件 ID，让服务端续传而不是重放整个流。
    if (this.lastEventId) headers['Last-Event-ID'] = this.lastEventId;
    const res = await this.httpFetch(this.postUrl!, { method: 'GET', headers, mode: 'cors' });
    this.throwIfAuthRequired(res);
    if (!res.ok || !res.body) throw new Error(`MCP 事件恢复失败（HTTP ${res.status}）`);
    return this.parseHttpSse(res.body, expectedId);
  }

  private async parseHttpSse(stream: ReadableStream<Uint8Array>, expectedId: number): Promise<unknown> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          const t = line.trim();
          if (!t || t.startsWith(':')) continue;
          if (t.startsWith('id:')) {
            this.lastEventId = t.slice(3).trim();
            continue;
          }
          if (!t.startsWith('data:')) continue;
          const raw = t.slice(5).trim();
          if (!raw) continue;
          let json: any;
          try { json = JSON.parse(raw); } catch { continue; }
          if (json.id === expectedId) {
            if (json.error) throw new Error(json.error.message || 'JSON-RPC error');
            return json.result;
          }
        }
      }
    } finally { reader.releaseLock(); }
    throw new McpStreamInterruptedError(expectedId);
  }

  private async sendHttpNotification(method: string, params: unknown): Promise<void> {
    try {
      const res = await this.httpFetch(this.postUrl!, {
        method: 'POST',
        headers: this.httpHeaders(),
        body: JSON.stringify({ jsonrpc: '2.0', method, params }),
        mode: 'cors',
      });
      this.captureSession(res);
    } catch {}
  }

  /** 会话失效时重新 initialize 一次再重试；只重试一次，避免在付费任务上重复提交。 */
  private async httpCall<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof McpSessionExpiredError) {
        await this.connectHttp();
        return await fn();
      }
      throw e;
    }
  }

  private async request(method: string, params: unknown): Promise<unknown> {
    if (this.server.transport === 'stdio') {
      const a = getPlatformAdapter();
      if (!a.mcp) throw new Error('stdio 仅桌面端');
      return await a.mcp.call(this.server.id, method, params);
    }
    return this.server.transport === 'sse'
      ? await this.sendJsonRpc(method, params)
      : await this.httpCall(() => this.rpcCallHttp(method, params));
  }

  // ---- 公共 API ----

  /** 当前会话 ID（Streamable HTTP）。 */
  getSessionId(): string | null {
    return this.sessionId;
  }

  /** 协商后的协议版本。 */
  getProtocolVersion(): string {
    return this.protocolVersion;
  }

  async listTools(): Promise<McpTool[]> {
    const r = await this.request('tools/list', {}) as { tools?: any[] };
    return (r.tools || []).map((t) => ({ id: `${this.server.id}:${t.name}`, mcpServerId: this.server.id, name: t.name, description: t.description, inputSchema: t.inputSchema }));
  }

  async callTool(name: string, args: unknown): Promise<McpCallResult> {
    return await this.request('tools/call', { name, arguments: args }) as McpCallResult;
  }

  async listResources() {
    const r = await this.request('resources/list', {}) as any;
    return r.resources || [];
  }

  async readResource(uri: string) {
    const r = await this.request('resources/read', { uri }) as any;
    return r.contents || [];
  }

  async listPrompts() {
    const r = await this.request('prompts/list', {}) as any;
    return r.prompts || [];
  }

  async getPrompt(name: string, args?: Record<string, string>) {
    return await this.request('prompts/get', { name, arguments: args || {} });
  }

  abort() { this.abortController?.abort(); }

  async disconnect() {
    this.abort();
    if (this.server.transport === 'stdio') {
      const a = getPlatformAdapter();
      if (a.mcp) { try { await a.mcp.kill(this.server.id); } catch {} }
    } else {
      // Streamable HTTP：显式结束服务端会话，避免会话在服务端长期悬挂。
      if (this.server.transport === 'http' && this.sessionId) {
        try {
          await this.httpFetch(this.postUrl!, { method: 'DELETE', headers: this.httpHeaders(), mode: 'cors' });
        } catch {}
      }
      try { this.reader?.cancel(); } catch {}
      this.reader = null;
    }
    this.pending.clear();
    this.sessionId = null;
    this.lastEventId = null;
    this.initialized = false;
    this.connected = false;
  }
}

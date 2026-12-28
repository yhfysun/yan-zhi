/**
 * SSRF 固定 IP 代理防护（2026-12-27，Muse 融入 P2 / OpenMuse 式出网防护）。
 *
 * 规则（面向不可信外部 URL 的抓取/请求）：
 * 1. 只允许 http/https，且端口只能是 80/443；
 * 2. 拦截 localhost / .localhost / .local / .internal / .home / .lan 等本机/内网域名；
 * 3. DNS 解析出的**任一** IP 属于私网/保留/云元数据地址即整单拒绝；
 * 4. 防 DNS 重绑定：校验时解析出的 IP 被固定下来，真正建连只连这个 IP（自定义 lookup），
 *    绝不在连接阶段做第二次 DNS 查询；
 * 5. 重定向逐跳重新校验并重新固定 IP。
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { isPrivateOrReservedAddress } from './outbound-url.js';

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export interface PinnedTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

export type LookupAll = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<Array<{ address: string; family: number }>>;

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'host.docker.internal',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
]);

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home', '.lan', '.home.arpa', '.corp'];

export function isBlockedHostname(rawHost: string): boolean {
  const host = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (BLOCKED_HOSTS.has(host)) return true;
  return BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export interface ResolvePinnedOptions {
  /** 测试注入用；默认 node:dns/promises lookup。 */
  lookupImpl?: LookupAll;
}

/**
 * 校验 URL 并解析出唯一固定 IP（不做连接）。
 * 返回的 address 就是后续建连唯一允许使用的地址。
 */
export async function resolvePinnedTarget(raw: string, opts: ResolvePinnedOptions = {}): Promise<PinnedTarget> {
  let url: URL;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    throw new SsrfBlockedError('URL 不合法');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SsrfBlockedError('只允许 http/https 协议');
  }
  if (url.username || url.password) {
    throw new SsrfBlockedError('URL 不能包含用户名或密码');
  }
  if (url.port && url.port !== '80' && url.port !== '443') {
    throw new SsrfBlockedError(`只允许 80/443 端口，已拒绝端口 ${url.port}`);
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isBlockedHostname(host)) {
    throw new SsrfBlockedError(`禁止访问本机/内网域名：${host}`);
  }
  const literalFamily = isIP(host);
  if (literalFamily) {
    if (isPrivateOrReservedAddress(host)) {
      throw new SsrfBlockedError(`禁止访问私网/保留地址：${host}`);
    }
    return { url, address: host, family: literalFamily === 6 ? 6 : 4 };
  }
  const lookupImpl: LookupAll = opts.lookupImpl || (dnsLookup as unknown as LookupAll);
  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupImpl(host, { all: true, verbatim: true });
  } catch {
    throw new SsrfBlockedError(`域名无法解析：${host}`);
  }
  if (!records?.length) throw new SsrfBlockedError(`域名无法解析：${host}`);
  const bad = records.find((row) => isPrivateOrReservedAddress(row.address));
  if (bad) {
    throw new SsrfBlockedError(`域名解析到受限地址（${bad.address}），已拒绝`);
  }
  const picked = records[0];
  return { url, address: picked.address, family: picked.family === 6 ? 6 : 4 };
}

/**
 * 固定 IP 的 lookup：无论被调用多少次，都只返回校验阶段固定的那个地址，
 * 连接阶段不会再发起第二次 DNS 查询（防 DNS 重绑定）。
 */
export function createPinnedLookup(address: string, family: 4 | 6) {
  return (
    _hostname: string,
    options: unknown,
    callback?: (...args: unknown[]) => void,
  ): void => {
    let cb = callback;
    let opts = options;
    if (typeof opts === 'function') {
      cb = opts as (...args: unknown[]) => void;
      opts = {};
    }
    const all = !!(opts && typeof opts === 'object' && (opts as { all?: boolean }).all);
    if (!cb) return;
    if (all) cb(null, [{ address, family }]);
    else cb(null, address, family);
  };
}

export interface PinnedRequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
  maxRedirects?: number;
}

export interface PinnedFetchOptions {
  lookupImpl?: LookupAll;
  timeoutMs?: number;
}

interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

function rawRequest(
  target: PinnedTarget,
  init: PinnedRequestInit,
  timeoutMs: number,
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const isHttps = target.url.protocol === 'https:';
    const mod = isHttps ? https : http;
    const req = mod.request({
      protocol: target.url.protocol,
      hostname: target.url.hostname.replace(/^\[|\]$/g, ''),
      port: target.url.port || (isHttps ? 443 : 80),
      path: `${target.url.pathname}${target.url.search}`,
      method: (init.method || 'GET').toUpperCase(),
      headers: init.headers,
      // ★ 固定 IP：连接阶段不查 DNS，直接连校验时解析出的地址。
      lookup: createPinnedLookup(target.address, target.family) as never,
      servername: isHttps ? target.url.hostname : undefined,
      timeout: timeoutMs,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve({
        status: res.statusCode || 0,
        headers: res.headers as Record<string, string | string[] | undefined>,
        body: Buffer.concat(chunks),
      }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    if (init.signal) {
      if (init.signal.aborted) {
        req.destroy(new Error('请求已中止'));
        return;
      }
      init.signal.addEventListener('abort', () => req.destroy(new Error('请求已中止')), { once: true });
    }
    if (init.body != null) req.write(init.body);
    req.end();
  });
}

/**
 * 带固定 IP 防护的出站请求（SSRF 安全）。
 * 返回标准 Response；重定向逐跳重新校验、重新固定 IP。
 */
export async function fetchOutboundPinned(
  raw: string,
  init: PinnedRequestInit = {},
  opts: PinnedFetchOptions = {},
): Promise<Response> {
  let current = String(raw || '').trim();
  let method = (init.method || 'GET').toUpperCase();
  let body = init.body;
  const rawMaxRedirects = Number(init.maxRedirects);
  const maxRedirects = Number.isFinite(rawMaxRedirects) ? Math.max(0, Math.min(rawMaxRedirects, 10)) : 5;
  const timeoutMs = Math.max(1_000, Number(opts.timeoutMs) || 15_000);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const target = await resolvePinnedTarget(current, { lookupImpl: opts.lookupImpl });
    const res = await rawRequest(target, { ...init, method, body }, timeoutMs);
    const location = res.headers.location;
    if ([301, 302, 303, 307, 308].includes(res.status) && location) {
      const next = new URL(Array.isArray(location) ? location[0] : location, target.url).toString();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      current = next;
      continue;
    }
    const headers = new Headers();
    for (const [key, value] of Object.entries(res.headers)) {
      if (value == null) continue;
      headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
    }
    return new Response(new Uint8Array(res.body), { status: res.status, headers });
  }
  throw new SsrfBlockedError('重定向次数过多');
}

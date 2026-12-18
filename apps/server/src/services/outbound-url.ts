import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import {
  getExecutionProfile,
  hostedRemoteTargetDeniedReason,
  isHostedNetworkProfile,
  type ExecutionProfile,
} from '../execution-profile.js';
import { currentRequestExecutionProfile } from './request-provenance.js';

export class OutboundUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OutboundUrlError';
  }
}

/** IPv4 / IPv6 地址是否属于本机、私网、链路本地、云元数据或保留地址。 */
export function isPrivateOrReservedAddress(raw: string): boolean {
  const ip = String(raw || '').trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0
      || a === 10
      || a === 127
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19))
      || a >= 224;
  }
  if (isIP(ip) === 6) {
    if (ip === '::' || ip === '::1' || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip) || /^ff/.test(ip)) {
      return true;
    }
    if (ip.startsWith('2001:db8:')) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
    if (mapped) return isPrivateOrReservedAddress(mapped[1]);
  }
  return false;
}

function isLocalHostname(host: string): boolean {
  return host === 'localhost'
    || host === 'localhost.localdomain'
    || host === 'host.docker.internal'
    || host === 'metadata.google.internal'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal');
}

function effectiveProfile(profile?: ExecutionProfile): ExecutionProfile {
  return profile || currentRequestExecutionProfile() || getExecutionProfile();
}

async function assertHostedHostAllowed(
  rawHost: string,
  profile: ExecutionProfile,
  label: string,
  allowPrivate: boolean,
): Promise<void> {
  const host = String(rawHost || '').trim().toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (!host) throw new OutboundUrlError(`${label} 缺少主机名`);
  if (isLocalHostname(host)) {
    throw new OutboundUrlError(`${label} 指向本机/内网地址，已拒绝`);
  }
  const directDenied = hostedRemoteTargetDeniedReason(host, profile);
  if (directDenied) throw new OutboundUrlError(`${label}：${directDenied}`);
  if (!allowPrivate && isPrivateOrReservedAddress(host)) {
    throw new OutboundUrlError(`${label} 指向私网/保留地址，已拒绝`);
  }
  if (isIP(host)) return;

  let resolved: Array<{ address: string }>;
  try {
    resolved = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new OutboundUrlError(`${label} 域名无法解析：${host}`);
  }
  if (!resolved.length) throw new OutboundUrlError(`${label} 域名无法解析：${host}`);
  const bad = resolved.find((row) => (
    !!hostedRemoteTargetDeniedReason(row.address, profile)
    || (!allowPrivate && isPrivateOrReservedAddress(row.address))
  ));
  if (bad) {
    throw new OutboundUrlError(`${label} 域名解析到受限地址（${bad.address}），已拒绝`);
  }
}

/**
 * 校验用户可控的服务器出站 URL。
 * 本地完整桌面保持原行为；hosted_network 在请求前和每次重定向后都校验 DNS 与地址。
 */
export async function assertSafeOutboundUrl(
  raw: string,
  profile: ExecutionProfile = effectiveProfile(),
  label = 'URL',
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    throw new OutboundUrlError(`${label} 不是合法地址`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new OutboundUrlError(`${label} 只支持 http/https`);
  }
  if (url.username || url.password) {
    throw new OutboundUrlError(`${label} 不能包含用户名或密码`);
  }
  if (!isHostedNetworkProfile(profile)) return url;
  await assertHostedHostAllowed(url.hostname, profile, label, false);
  return url;
}

/**
 * 远程运维/数据库连接允许 RFC1918 私网目标，但仍拒绝回环、链路本地、云元数据、
 * 本机域名与广播/组播地址；DNS 解析结果同样逐项检查。
 */
export async function assertHostedRemoteTargetAllowed(
  rawHost: string,
  profile: ExecutionProfile = effectiveProfile(),
  label = '远程目标',
): Promise<void> {
  if (!isHostedNetworkProfile(profile)) return;
  await assertHostedHostAllowed(rawHost, profile, label, true);
}

function stripBodyHeaders(headers: HeadersInit | undefined): HeadersInit | undefined {
  if (!headers) return headers;
  const next = new Headers(headers);
  next.delete('content-type');
  next.delete('content-length');
  return next;
}

/** hosted 下人工跟随并逐跳校验重定向；非 hosted 保持普通 fetch 行为。 */
export async function fetchOutbound(
  input: string | URL,
  init: RequestInit = {},
  opts: {
    profile?: ExecutionProfile;
    label?: string;
    maxRedirects?: number;
    /** 远程运维/私网服务允许私网 IP，但仍禁止回环、链路本地与元数据地址。 */
    allowPrivate?: boolean;
  } = {},
): Promise<Response> {
  const profile = effectiveProfile(opts.profile);
  const label = opts.label || '出站地址';
  const rawInput = String(input);
  let url: URL;
  try {
    url = new URL(rawInput);
  } catch {
    throw new OutboundUrlError(`${label} 不是合法地址`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new OutboundUrlError(`${label} 只支持 http/https`);
  }
  if (url.username || url.password) {
    throw new OutboundUrlError(`${label} 不能包含用户名或密码`);
  }
  if (isHostedNetworkProfile(profile)) {
    await assertHostedHostAllowed(url.hostname, profile, label, opts.allowPrivate === true);
  }
  // 本地桌面保持原始入参（字符串/URL），避免影响调用方测试桩与既有请求语义。
  if (!isHostedNetworkProfile(profile)) return fetch(input, init);

  // 调用方显式声明 error/manual 时必须保留原语义；只有 follow/缺省才人工逐跳跟随。
  const redirectMode = init.redirect || 'follow';
  let requestInit: RequestInit = {
    ...init,
    redirect: redirectMode === 'follow' ? 'manual' : redirectMode,
  };
  if (redirectMode !== 'follow') return await fetch(url, requestInit);

  const maxRedirects = Math.max(0, Math.min(Number(opts.maxRedirects) || 5, 10));
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await fetch(url, requestInit);
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    const nextRaw = new URL(location, url);
    if (nextRaw.protocol !== 'http:' && nextRaw.protocol !== 'https:') {
      throw new OutboundUrlError(`${label} 只支持 http/https`);
    }
    if (nextRaw.username || nextRaw.password) {
      throw new OutboundUrlError(`${label} 不能包含用户名或密码`);
    }
    await assertHostedHostAllowed(nextRaw.hostname, profile, label, opts.allowPrivate === true);
    const next = nextRaw;
    const method = String(requestInit.method || 'GET').toUpperCase();
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
      requestInit = {
        ...requestInit,
        method: 'GET',
        body: undefined,
        headers: stripBodyHeaders(requestInit.headers),
      };
    }
    url = next;
  }
  throw new OutboundUrlError(`${label} 重定向次数过多`);
}

/** 读取响应体并设硬上限，避免开放代理/远程源把服务端内存打满。 */
export async function readResponseBytesLimited(response: Response, maxBytes: number): Promise<Buffer> {
  const announced = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(announced) && announced > maxBytes) {
    try { await response.body?.cancel(); } catch { /* ignore */ }
    throw new Error(`响应超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`);
  }
  if (!response.body) return Buffer.from(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new Error(`响应超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`);
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), total);
}

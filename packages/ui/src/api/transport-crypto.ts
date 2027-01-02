/**
 * 前端接口参数传输加密（2027-01-02）
 *
 * 统一在 fetch 层加一层信封：所有发往 /api 的 JSON 请求体用一次性 AES-256-GCM 密钥加密，
 * AES 密钥再用服务端 RSA-OAEP 公钥包裹；后端在业务路由前统一解密还原 req.body。
 * DevTools / 抓包只能看到 __yzEnc 信封，看不到用户名、密码或业务参数明文。
 *
 * 约束：
 * - 只在安全上下文（https / localhost / Electron / Capacitor，WebCrypto 可用）启用；
 *   老服务端无公钥接口或加密失败时自动回落明文，避免影响可用性。
 * - 文件上传/超大 JSON（>4MB 的 base64 附件）与 multipart/FormData 不走此层，
 *   避免信封 base64 膨胀撞到 body 上限；普通业务参数全部加密。
 * - 这是应用层加固，不替代 HTTPS。
 */
const ENVELOPE_VERSION = 'v1';
const TRANSPORT_AAD = 'yz-api-transport-v1';
const MAX_PLAINTEXT_CHARS = 4 * 1024 * 1024;
const KEY_ENDPOINT = '/security/transport-key';

interface CachedKey {
  kid: string;
  wrappedKey: string;
  aesKey: CryptoKey;
}

let cachedKey: CachedKey | null = null;
let cachedBase = '';
let pendingKey: Promise<CachedKey> | null = null;
let installedCleanup: (() => void) | null = null;
let warnedFallback = false;

export function isTransportEncryptionSupported(): boolean {
  try {
    return typeof globalThis.crypto !== 'undefined'
      && !!globalThis.crypto.subtle
      && typeof globalThis.crypto.subtle.importKey === 'function'
      && typeof globalThis.crypto.subtle.encrypt === 'function'
      && typeof globalThis.crypto.getRandomValues === 'function';
  } catch {
    return false;
  }
}

export function resetTransportEncryptionCache(): void {
  cachedKey = null;
  cachedBase = '';
  pendingKey = null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function warnFallbackOnce(err?: unknown): void {
  if (warnedFallback) return;
  warnedFallback = true;
  if (err) console.warn('[transport] 接口参数加密不可用，本次回落明文请求：', err instanceof Error ? err.message : String(err));
}

function extractUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  if (typeof Request !== 'undefined' && input instanceof Request) return input.url;
  return '';
}

/** 判断请求地址是否属于本应用 API 基址（兼容相对/绝对基址与同源绝对地址） */
export function isTransportApiUrl(rawUrl: string, apiBase: string): boolean {
  if (!rawUrl || !apiBase) return false;
  const base = apiBase.replace(/\/+$/, '');
  if (/^https?:\/\//i.test(rawUrl)) {
    if (/^https?:\/\//i.test(base)) {
      return rawUrl === base || rawUrl.startsWith(`${base}/`) || rawUrl.startsWith(`${base}?`);
    }
    try {
      const u = new URL(rawUrl);
      if (typeof location !== 'undefined' && u.origin !== location.origin) return false;
      const pathBase = base.startsWith('/') ? base : `/${base}`;
      return u.pathname === pathBase || u.pathname.startsWith(`${pathBase}/`);
    } catch {
      return false;
    }
  }
  if (base.startsWith('/')) {
    return rawUrl === base || rawUrl.startsWith(`${base}/`) || rawUrl.startsWith(`${base}?`);
  }
  return rawUrl.startsWith(base);
}

function looksLikeJsonObject(body: string): boolean {
  const t = body.trim();
  return t.startsWith('{') || t.startsWith('[');
}

function headerValue(headers: HeadersInit | undefined, name: string): string {
  try {
    return new Headers(headers || undefined).get(name) || '';
  } catch {
    return '';
  }
}

export function shouldEncryptTransportRequest(url: string, init: RequestInit | undefined, apiBase: string): boolean {
  if (!init || typeof init.body !== 'string') return false;
  const body = init.body;
  if (!body || body.length > MAX_PLAINTEXT_CHARS) return false;
  if (!isTransportApiUrl(url, apiBase)) return false;
  if (url.includes(KEY_ENDPOINT)) return false;
  if (!looksLikeJsonObject(body)) return false;
  if (body.includes('"__yzEnc"')) return false;
  const contentType = headerValue(init.headers, 'content-type').toLowerCase();
  if (contentType && !contentType.includes('json')) return false;
  return true;
}

async function ensureSessionKey(apiBase: string, originalFetch: typeof fetch): Promise<CachedKey> {
  if (cachedKey && cachedBase === apiBase) return cachedKey;
  if (pendingKey && cachedBase === apiBase) return pendingKey;
  cachedBase = apiBase;
  const base = apiBase.replace(/\/+$/, '');
  pendingKey = (async () => {
    const res = await originalFetch(`${base}${KEY_ENDPOINT}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`transport-key ${res.status}`);
    const info = await res.json() as { kid?: string; publicKeyJwk?: JsonWebKey };
    if (!info?.kid || !info?.publicKeyJwk) throw new Error('transport-key invalid');
    const subtle = globalThis.crypto.subtle;
    const publicKey = await subtle.importKey(
      'jwk',
      info.publicKeyJwk,
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['encrypt'],
    );
    const rawAes = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const aesKey = await subtle.importKey('raw', rawAes, { name: 'AES-GCM' }, false, ['encrypt']);
    const wrapped = await subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, rawAes);
    const entry: CachedKey = {
      kid: info.kid,
      wrappedKey: bytesToBase64(new Uint8Array(wrapped)),
      aesKey,
    };
    cachedKey = entry;
    return entry;
  })();
  try {
    return await pendingKey;
  } finally {
    pendingKey = null;
  }
}

/**
 * 把明文 JSON 字符串加密成 __yzEnc 信封 JSON 字符串。
 * 加密不可用 / 公钥拉取失败时返回 null（调用方回落明文并告警一次）。
 */
export async function encryptTransportJson(
  plaintext: string,
  apiBase: string,
  originalFetch: typeof fetch,
): Promise<string | null> {
  if (!isTransportEncryptionSupported()) return null;
  try {
    const key = await ensureSessionKey(apiBase, originalFetch);
    const subtle = globalThis.crypto.subtle;
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const data = new TextEncoder().encode(plaintext);
    const encrypted = new Uint8Array(await subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: new TextEncoder().encode(TRANSPORT_AAD),
        tagLength: 128,
      },
      key.aesKey,
      data,
    ));
    // WebCrypto AES-GCM 输出为 ciphertext || 16 字节 tag，这里拆开便于服务端显式校验
    const tag = encrypted.slice(encrypted.length - 16);
    const cipher = encrypted.slice(0, encrypted.length - 16);
    return JSON.stringify({
      __yzEnc: ENVELOPE_VERSION,
      kid: key.kid,
      key: key.wrappedKey,
      iv: bytesToBase64(iv),
      tag: bytesToBase64(tag),
      data: bytesToBase64(cipher),
      ts: Date.now(),
    });
  } catch (err) {
    resetTransportEncryptionCache();
    warnFallbackOnce(err);
    return null;
  }
}

/**
 * 安装全局 fetch 传输加密层：覆盖 apiFetch 以及所有直接用 fetch 请求 /api 的 JSON 参数。
 * 返回卸载函数（测试/热更新用）。
 */
export function installTransportEncryption(options: { apiBase: string }): () => void {
  if (installedCleanup) return installedCleanup;
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return () => {};
  const apiBase = options.apiBase;
  if (!isTransportEncryptionSupported()) {
    warnFallbackOnce();
    return () => {};
  }
  const originalFetch = window.fetch.bind(window);
  const wrapped = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const url = extractUrl(input);
      if (url && shouldEncryptTransportRequest(url, init, apiBase)) {
        const plaintext = String(init?.body ?? '');
        const envelope = await encryptTransportJson(plaintext, apiBase, originalFetch);
        if (envelope) {
          const headers = new Headers(init?.headers || undefined);
          headers.set('Content-Type', 'application/json');
          headers.set('x-yz-encrypted', ENVELOPE_VERSION);
          const encryptedInit: RequestInit = { ...init, headers, body: envelope };
          let res = await originalFetch(input, encryptedInit);
          if (res.status === 400) {
            // 服务端重启导致密钥轮换：清缓存重新握手后重试一次（解密失败时业务路由未执行，重试安全）
            const data = await res.clone().json().catch(() => null) as { code?: string } | null;
            if (data?.code === 'TRANSPORT_DECRYPT_FAILED') {
              resetTransportEncryptionCache();
              const retryEnvelope = await encryptTransportJson(plaintext, apiBase, originalFetch);
              if (retryEnvelope) res = await originalFetch(input, { ...encryptedInit, body: retryEnvelope });
            }
          }
          return res;
        }
      }
    } catch (err) {
      warnFallbackOnce(err);
    }
    return originalFetch(input, init);
  };
  window.fetch = wrapped as typeof window.fetch;
  installedCleanup = () => {
    if (window.fetch === (wrapped as typeof window.fetch)) window.fetch = originalFetch;
    installedCleanup = null;
  };
  return installedCleanup;
}

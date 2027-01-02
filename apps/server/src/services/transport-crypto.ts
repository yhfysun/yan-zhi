/**
 * 接口参数传输加密（应用层统一加解密，2027-01-02）
 *
 * 背景：HTTPS 只能保护域名部署的链路；本地/局域网 HTTP 下，浏览器 DevTools、代理、
 * 抓包工具都能直接看到登录密码与业务参数。本模块提供一套与路由无关的统一信封：
 *   前端：随机生成一次性 AES-256-GCM 会话密钥 → 用服务端 RSA-OAEP 公钥包一层 →
 *         每次请求随机 IV 加密 JSON 请求体，发送 { __yzEnc: 'v1', kid, key, iv, tag, data, ts }。
 *   后端：统一在路由前解信封，校验时间窗与 IV 防重放，还原 req.body 后走原有业务逻辑。
 *
 * 兼容：只有带 `__yzEnc: 'v1'` 信封的请求才解密；老客户端、脚本、回调、测试仍可明文访问。
 * 说明：这是"请求参数加密"，不是替代 HTTPS —— 生产仍应启用 HTTPS。
 */
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const ENVELOPE_VERSION = 'v1';
/** AES-GCM 附加认证数据（前后端必须一致，绑定协议版本） */
export const TRANSPORT_AAD = 'yz-api-transport-v1';
const MAX_CLOCK_SKEW_MS = 10 * 60 * 1000;
const REPLAY_TTL_MS = MAX_CLOCK_SKEW_MS;
const REPLAY_MAX_ENTRIES = 5000;

interface TransportKeyState {
  kid: string;
  publicJwk: Record<string, unknown>;
  privateKey: crypto.KeyObject;
}

let keyState: TransportKeyState | null = null;
const seenIv = new Map<string, number>();

function pruneReplay(now: number): void {
  if (seenIv.size < REPLAY_MAX_ENTRIES) {
    // 仍然清理过期项，避免长时间运行后只增不减
    for (const [k, exp] of seenIv) {
      if (exp <= now) seenIv.delete(k);
    }
    return;
  }
  for (const [k, exp] of seenIv) {
    if (exp <= now) seenIv.delete(k);
  }
  while (seenIv.size >= REPLAY_MAX_ENTRIES) {
    const first = seenIv.keys().next().value;
    if (first === undefined) break;
    seenIv.delete(first);
  }
}

function ensureKeys(): TransportKeyState {
  if (keyState) return keyState;
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = crypto.randomBytes(8).toString('hex');
  const publicJwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  keyState = { kid, publicJwk, privateKey };
  return keyState;
}

/** 供前端拉取的公钥信息（每次服务进程启动生成一对新密钥） */
export function getTransportKeyInfo(): {
  kid: string;
  alg: string;
  publicKeyJwk: Record<string, unknown>;
  expiresAt: number;
} {
  const keys = ensureKeys();
  return {
    kid: keys.kid,
    alg: 'RSA-OAEP-256+A256GCM',
    publicKeyJwk: keys.publicJwk,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
  };
}

export function isTransportEnvelope(body: unknown): body is Record<string, unknown> {
  return !!body
    && typeof body === 'object'
    && !Array.isArray(body)
    && (body as Record<string, unknown>).__yzEnc === ENVELOPE_VERSION;
}

export type TransportDecryptResult =
  | { ok: true; value: unknown }
  | { ok: false; reason: string };

function readB64(v: unknown): Buffer | null {
  if (typeof v !== 'string' || !v) return null;
  try {
    return Buffer.from(v, 'base64');
  } catch {
    return null;
  }
}

/**
 * 解开一个加密信封。
 * 独立导出便于单元测试与后续复用（例如响应加密）。
 */
export function decryptTransportEnvelope(envelope: Record<string, unknown>, now = Date.now()): TransportDecryptResult {
  const keys = ensureKeys();
  if (envelope.__yzEnc !== ENVELOPE_VERSION) return { ok: false, reason: 'bad_version' };
  if (envelope.kid !== keys.kid) return { ok: false, reason: 'key_rotated' };
  const ts = Number(envelope.ts);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > MAX_CLOCK_SKEW_MS) return { ok: false, reason: 'expired' };
  const wrappedKey = readB64(envelope.key);
  const iv = readB64(envelope.iv);
  const tag = readB64(envelope.tag);
  const data = readB64(envelope.data);
  if (!wrappedKey || !iv || iv.length !== 12 || !tag || tag.length !== 16 || !data) {
    return { ok: false, reason: 'bad_shape' };
  }
  pruneReplay(now);
  const replayKey = `${keys.kid}:${iv.toString('base64')}`;
  if (seenIv.has(replayKey)) return { ok: false, reason: 'replay' };

  let aesKey: Buffer;
  try {
    aesKey = crypto.privateDecrypt(
      { key: keys.privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      wrappedKey,
    );
  } catch {
    return { ok: false, reason: 'unwrap_failed' };
  }
  if (aesKey.length !== 32) return { ok: false, reason: 'bad_key' };
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
    decipher.setAAD(Buffer.from(TRANSPORT_AAD));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    const value = JSON.parse(plain);
    seenIv.set(replayKey, now + REPLAY_TTL_MS);
    return { ok: true, value };
  } catch {
    return { ok: false, reason: 'decrypt_failed' };
  }
}

/** GET /api/security/transport-key */
export function transportKeyHandler(_req: Request, res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getTransportKeyInfo());
}

/**
 * 统一解密中间件：挂载在全局 express.json 之后、所有业务路由之前。
 * 解密失败必须 400 且不进入业务路由（避免把密文当明文对象继续处理）。
 */
export function transportDecryptMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!isTransportEnvelope(req.body)) {
    next();
    return;
  }
  const result = decryptTransportEnvelope(req.body as Record<string, unknown>);
  if (!result.ok) {
    res.status(400).json({
      error: '加密请求校验失败，请刷新页面后重试',
      code: 'TRANSPORT_DECRYPT_FAILED',
    });
    return;
  }
  req.body = result.value;
  (req as Request & { __yzDecrypted?: boolean }).__yzDecrypted = true;
  next();
}

/** 仅供测试：重置服务端密钥与重放缓存 */
export function __resetTransportCryptoForTest(): void {
  keyState = null;
  seenIv.clear();
}

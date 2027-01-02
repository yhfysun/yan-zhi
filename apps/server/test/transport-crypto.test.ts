import { describe, expect, it, beforeEach } from 'vitest';
import crypto from 'node:crypto';
import {
  TRANSPORT_AAD,
  __resetTransportCryptoForTest,
  decryptTransportEnvelope,
  getTransportKeyInfo,
  isTransportEnvelope,
  transportDecryptMiddleware,
} from '../src/services/transport-crypto.js';

function encryptForTest(payload: unknown, opts: { ts?: number; kid?: string } = {}): Record<string, unknown> {
  const info = getTransportKeyInfo();
  const publicKey = crypto.createPublicKey({ key: info.publicKeyJwk as crypto.JsonWebKey, format: 'jwk' });
  const aesKey = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const wrapped = crypto.publicEncrypt(
    { key: publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    aesKey,
  );
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
  cipher.setAAD(Buffer.from(TRANSPORT_AAD));
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    __yzEnc: 'v1',
    kid: opts.kid ?? info.kid,
    key: wrapped.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: data.toString('base64'),
    ts: opts.ts ?? Date.now(),
  };
}

describe('接口参数传输加密', () => {
  beforeEach(() => { __resetTransportCryptoForTest(); });

  it('下发 RSA 公钥信息（不含私钥）', () => {
    const info = getTransportKeyInfo();
    expect(info.kid).toMatch(/^[0-9a-f]{16}$/);
    expect(info.alg).toBe('RSA-OAEP-256+A256GCM');
    expect(info.publicKeyJwk.kty).toBe('RSA');
    expect((info.publicKeyJwk as any).d).toBeUndefined();
  });

  it('合法信封可还原原始 JSON 参数（含中文与嵌套对象）', () => {
    const payload = { username: 'yanZhiPower', password: 'yy_12138', nested: { ok: true }, zh: '你好' };
    const env = encryptForTest(payload);
    expect(JSON.stringify(env)).not.toContain('yy_12138');
    expect(isTransportEnvelope(env)).toBe(true);
    const result = decryptTransportEnvelope(env);
    expect(result).toEqual({ ok: true, value: payload });
  });

  it('明文请求不当作信封（兼容旧客户端/回调）', () => {
    expect(isTransportEnvelope({ username: 'a', password: 'b' })).toBe(false);
    expect(isTransportEnvelope([1, 2])).toBe(false);
    expect(isTransportEnvelope(null)).toBe(false);
    const req: any = { body: { hello: 'world' } };
    let called = false;
    transportDecryptMiddleware(req, {} as any, () => { called = true; });
    expect(called).toBe(true);
    expect(req.body).toEqual({ hello: 'world' });
  });

  it('中间件把信封解密回 req.body；失败返回 400 且不进业务路由', () => {
    const env = encryptForTest({ token: 'secret-value' });
    const req: any = { body: env };
    let called = false;
    transportDecryptMiddleware(req, {} as any, () => { called = true; });
    expect(called).toBe(true);
    expect(req.body).toEqual({ token: 'secret-value' });

    const bad: any = { body: { ...env, data: Buffer.from('tampered').toString('base64') } };
    let next2 = false;
    let statusCode = 0;
    let jsonBody: any = null;
    const res: any = {
      status(code: number) { statusCode = code; return this; },
      json(body: any) { jsonBody = body; return this; },
    };
    transportDecryptMiddleware(bad, res, () => { next2 = true; });
    expect(next2).toBe(false);
    expect(statusCode).toBe(400);
    expect(jsonBody.code).toBe('TRANSPORT_DECRYPT_FAILED');
  });

  it('防篡改 / 防重放 / 过期 / 密钥不匹配都会拒绝', () => {
    const env = encryptForTest({ a: 1 });
    expect(decryptTransportEnvelope(env).ok).toBe(true);
    // 同一 IV 二次提交 → 重放拒绝
    expect(decryptTransportEnvelope(env)).toEqual({ ok: false, reason: 'replay' });

    const tampered = encryptForTest({ a: 1 });
    tampered.data = Buffer.from('x'.repeat(16)).toString('base64');
    expect(decryptTransportEnvelope(tampered).ok).toBe(false);

    const expired = encryptForTest({ a: 1 }, { ts: Date.now() - 11 * 60 * 1000 });
    expect(decryptTransportEnvelope(expired)).toEqual({ ok: false, reason: 'expired' });

    const wrongKid = encryptForTest({ a: 1 }, { kid: 'deadbeefdeadbeef' });
    expect(decryptTransportEnvelope(wrongKid)).toEqual({ ok: false, reason: 'key_rotated' });

    const missing = { __yzEnc: 'v1' };
    expect(decryptTransportEnvelope(missing).ok).toBe(false);
  });
});

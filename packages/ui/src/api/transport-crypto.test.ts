import { afterEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import {
  isTransportApiUrl,
  isTransportEncryptionSupported,
  resetTransportEncryptionCache,
  shouldEncryptTransportRequest,
  encryptTransportJson,
} from './transport-crypto';

describe('前端接口参数传输加密', () => {
  afterEach(() => { resetTransportEncryptionCache(); vi.unstubAllGlobals(); });

  it('只拦截本应用 API 的 JSON 参数请求', () => {
    expect(isTransportApiUrl('/api/auth/login', '/api')).toBe(true);
    expect(isTransportApiUrl('/api?x=1', '/api')).toBe(true);
    expect(isTransportApiUrl('/apiary/x', '/api')).toBe(false);
    expect(isTransportApiUrl('https://rigor.example/api/auth/login', 'https://rigor.example/api')).toBe(true);
    expect(isTransportApiUrl('https://other.example/api/auth/login', 'https://rigor.example/api')).toBe(false);

    const jsonInit: RequestInit = { method: 'POST', body: JSON.stringify({ username: 'u', password: 'p' }) };
    expect(shouldEncryptTransportRequest('/api/auth/login', jsonInit, '/api')).toBe(true);
    expect(shouldEncryptTransportRequest('/api/auth/login', { method: 'GET' }, '/api')).toBe(false);
    expect(shouldEncryptTransportRequest('/api/upload', { method: 'POST', body: 'plain-text' }, '/api')).toBe(false);
    expect(shouldEncryptTransportRequest('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data' },
      body: JSON.stringify({ a: 1 }),
    }, '/api')).toBe(false);
    expect(shouldEncryptTransportRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ __yzEnc: 'v1' }),
    }, '/api')).toBe(false);
    expect(shouldEncryptTransportRequest('/api/security/transport-key', jsonInit, '/api')).toBe(false);
    expect(shouldEncryptTransportRequest('/api/big', { method: 'POST', body: JSON.stringify({ blob: 'x'.repeat(4 * 1024 * 1024 + 10) }) }, '/api')).toBe(false);
  });

  it('可用时生成 __yzEnc 信封，信封里不出现明文密码，且服务端可还原', async () => {
    if (!isTransportEncryptionSupported()) {
      vi.stubGlobal('crypto', crypto.webcrypto);
    }
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = publicKey.export({ format: 'jwk' }) as JsonWebKey;
    const mockFetch = vi.fn(async () => new Response(JSON.stringify({
      kid: 'k1234567890abcdef',
      alg: 'RSA-OAEP-256+A256GCM',
      publicKeyJwk: jwk,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

    const plaintext = JSON.stringify({ username: 'yanZhiPower', password: 'yy_12138' });
    const envelopeText = await encryptTransportJson(plaintext, '/api', mockFetch as unknown as typeof fetch);
    expect(envelopeText).toBeTruthy();
    expect(envelopeText).not.toContain('yy_12138');
    expect(envelopeText).not.toContain('yanZhiPower');
    expect(mockFetch).toHaveBeenCalledWith('/api/security/transport-key', expect.any(Object));

    const env = JSON.parse(envelopeText!) as Record<string, string>;
    expect(env.__yzEnc).toBe('v1');
    expect(env.kid).toBe('k1234567890abcdef');
    const aesKey = crypto.privateDecrypt(
      { key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(env.key, 'base64'),
    );
    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(env.iv, 'base64'));
    decipher.setAAD(Buffer.from('yz-api-transport-v1'));
    decipher.setAuthTag(Buffer.from(env.tag, 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(env.data, 'base64')), decipher.final()]).toString('utf8');
    expect(JSON.parse(plain)).toEqual({ username: 'yanZhiPower', password: 'yy_12138' });
  });
});

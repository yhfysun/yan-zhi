import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { verifyJwtForgery } from '../src/plugins/sec-lab-tools/jwt-verify.js';

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function sign(input: string, secret: string): string {
  return createHmac('sha256', secret).update(input).digest('base64url');
}

function makeToken(secret: string, alg = 'HS256'): string {
  const input = `${encode({ alg, typ: 'JWT' })}.${encode({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${input}.${sign(input, secret)}`;
}

function bearer(req: http.IncomingMessage): string {
  return String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
}

function parts(token: string): [Record<string, any>, Record<string, any>, string] {
  const [head, body, signature] = token.split('.');
  return [
    JSON.parse(Buffer.from(head, 'base64url').toString('utf8')),
    JSON.parse(Buffer.from(body, 'base64url').toString('utf8')),
    signature || '',
  ];
}

const strongSecret = 'yan-zhi-test-key-8Pm4vQ2xL9sN6kT3zR7w';
const strongToken = makeToken(strongSecret);
const strongSignature = strongToken.split('.')[2];
let server: http.Server;
let base = '';

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const token = bearer(req);
    const path = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (path === '/strict') {
      return token === strongToken ? json(200, { ok: true }) : json(401, { error: 'unauthorized' });
    }
    if (path === '/cookie-strict') {
      return String(req.headers.cookie || '') === `session=${strongToken}`
        ? json(200, { ok: true })
        : json(401, { error: 'unauthorized' });
    }
    if (path === '/none') {
      try {
        const [header] = parts(token);
        if (token === strongToken || /^none$/i.test(String(header.alg || ''))) return json(200, { ok: true });
      } catch { /* fall through */ }
      return json(401, { error: 'unauthorized' });
    }
    if (path === '/tampered') {
      try {
        const [header, , signature] = parts(token);
        if (token === strongToken || (!/^none$/i.test(String(header.alg || '')) && signature === strongSignature)) {
          return json(200, { ok: true });
        }
      } catch { /* fall through */ }
      return json(401, { error: 'unauthorized' });
    }
    if (path === '/weak') {
      try {
        const [header, , signature] = parts(token);
        const [head, body] = token.split('.');
        const expected = sign(`${head}.${body}`, 'secret');
        if (header.alg === 'HS256' && signature === expected) return json(200, { ok: true });
      } catch { /* fall through */ }
      return json(401, { error: 'unauthorized' });
    }
    return json(404, { error: 'not found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('JWT 伪造验证', () => {
  it('识别 alg=none 与篡改 payload 仍被接口接受的缺陷', async () => {
    const result = await verifyJwtForgery({
      targets: [base + '/strict', base + '/none', base + '/tampered'],
      token: strongToken,
    });
    const titles = result.findings.map((item) => item.title);
    expect(titles).toContain('JWT 接受 alg=none 无签名令牌');
    expect(titles).toContain('JWT 签名未被校验：篡改 payload 后仍可访问');
    expect(JSON.stringify(result)).not.toContain(strongToken);
  });

  it('命中常见弱密钥并通过在线重新签名确认可伪造', async () => {
    const weakToken = makeToken('secret');
    const result = await verifyJwtForgery({
      targets: [base + '/weak'],
      token: weakToken,
    });
    const titles = result.findings.map((item) => item.title);
    expect(result.raw).toMatchObject({ weakSecretMatched: true });
    expect(titles).toContain('JWT 使用常见弱密钥签名');
    expect(titles).toContain('JWT 弱密钥可在线伪造有效令牌');
    expect(JSON.stringify(result)).not.toContain(weakToken);
    expect(JSON.stringify(result)).not.toContain('=secret');
  });

  it('JWT 位于 Cookie 时替换同一个 Cookie 令牌，不产生误报', async () => {
    const result = await verifyJwtForgery({
      targets: [base + '/cookie-strict'],
      token: strongToken,
      credential: `session=${strongToken}`,
    });
    const titles = result.findings.map((item) => item.title);
    expect(titles).not.toContain('JWT 接受 alg=none 无签名令牌');
    expect(titles).not.toContain('JWT 签名未被校验：篡改 payload 后仍可访问');
    expect(JSON.stringify(result)).not.toContain(strongToken);
  });
});

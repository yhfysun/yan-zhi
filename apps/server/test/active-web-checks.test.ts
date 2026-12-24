import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { runActiveWebChecks } from '../src/plugins/sec-lab-tools/scan/active/engine.js';

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function sign(input: string, secret: string): string {
  return createHmac('sha256', secret).update(input).digest('base64url');
}

function makeJwt(secret: string): string {
  const input = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${input}.${sign(input, secret)}`;
}

let server: http.Server;
let base = '';
const jwt = makeJwt('secret');

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const origin = String(req.headers.origin || '');
    const commonHeaders: Record<string, string> = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
    };
    if (url.pathname === '/search') {
      const next = url.searchParams.get('next') || '';
      if (/^https:\/\/yanzhi-open-redirect\.invalid\//.test(next)) {
        res.writeHead(302, { ...commonHeaders, Location: next });
        res.end();
        return;
      }
      const q = url.searchParams.get('q') || '';
      if (q.includes("'")) {
        res.writeHead(500, { ...commonHeaders, 'Content-Type': 'text/plain' });
        res.end('You have an error in your SQL syntax near input');
        return;
      }
      res.writeHead(200, { ...commonHeaders, 'Content-Type': 'text/html' });
      res.end(`<!doctype html><main>${q}</main>`);
      return;
    }
    if (url.pathname === '/protected') {
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      try {
        const [head, body, signature] = token.split('.');
        const expected = sign(`${head}.${body}`, 'secret');
        if (signature === expected) {
          res.writeHead(200, { ...commonHeaders, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
      } catch { /* unauthorized */ }
      res.writeHead(401, { ...commonHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    res.writeHead(404, commonHeaders);
    res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('主动 Web 漏洞验证套件', () => {
  it('自动确认 SQLi、反射型 XSS、JWT 弱密钥、CORS 与开放重定向', async () => {
    const result = await runActiveWebChecks({
      target: base + '/search?q=1&next=/home',
      urls: [base + '/protected'],
      jwt,
      timeoutMs: 1500,
      maxParameterUrls: 2,
    });
    const titles = result.findings.map((item) => item.title);
    expect(titles.some((title) => /参数 q 疑似 SQL 注入/.test(title))).toBe(true);
    expect(titles.some((title) => /参数 q 存在反射型 XSS/.test(title))).toBe(true);
    expect(titles).toContain('CORS 反射任意 Origin 且允许携带凭据');
    expect(titles).toContain('JWT 使用常见弱密钥签名');
    expect(titles).toContain('JWT 弱密钥可在线伪造有效令牌');
    expect(titles).toContain('参数 next 疑似开放重定向');
    expect(result.risk).toBe('intrusive');
    expect(result.raw).toMatchObject({ sqlHits: 1, xssHits: 1, jwtProvided: true });
  });
});

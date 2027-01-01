/**
 * 空密码账号直达「设置新密码」且不自动登录（2027-01-01）。
 *
 * 用户实报：登录页填了账号和密码点登录，旧版 401「该账号尚未设置密码：请把密码留空直接登录」；
 * 第一版改成签发 token0 自动登录后又出现「登录验证 ✓」半程态，用户明确要求
 * 「跳过来就不需要自动登录」。现约定：
 *   1. /auth/login 对空密码账号返回 200 + mustChangePassword + passwordUnset，**不签发 token**；
 *   2. 前端把登录框密码预填到「设置新密码」，用户只需填确认密码；
 *   3. 提交走 /auth/set-initial-password（仅允许 password_hash 为空的账号），成功后才签发正式 token。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.YZ_TEST_FORCE_SQLJS = '1';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'yz-empty-pwd-'));
process.env.YZ_AUTH_MODE = 'multi';
process.env.JWT_SECRET = 'empty-pwd-first-login-secret';

let server: Server;
let baseUrl = '';

const UNSET_USER = 'u_first_login_unset';
const UNSET_NAME = 'first_login_unset';
const NORMAL_USER = 'u_first_login_normal';
const NORMAL_NAME = 'first_login_normal';

beforeAll(async () => {
  const { db } = await import('../src/db.js');
  const { default: authRoutes } = await import('../src/auth.js');
  const now = Date.now();
  db.prepare(
    `INSERT INTO user (id, username, password_hash, must_change_password, created_at)
     VALUES (?, ?, '', 1, ?)`,
  ).run(UNSET_USER, UNSET_NAME, now);
  db.prepare(
    `INSERT INTO user (id, username, password_hash, must_change_password, created_at)
     VALUES (?, ?, 'x', 1, ?)`,
  ).run(NORMAL_USER, NORMAL_NAME, now);

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/auth', authRoutes);
  server = await new Promise<Server>((resolve) => {
    const s = createServer(app).listen(0, '127.0.0.1', () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('空密码账号直达设置密码页（不自动登录）', () => {
  it('登录框填了密码也返回 200 + mustChangePassword + passwordUnset，且无 token、不落库', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: UNSET_NAME, password: 'MyNewPass123' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.token).toBeUndefined();
    expect(body.user.username).toBe(UNSET_NAME);
    expect(body.mustChangePassword).toBe(true);
    expect(body.passwordUnset).toBe(true);

    const { db } = await import('../src/db.js');
    const row = db.prepare('SELECT password_hash, must_change_password FROM user WHERE id = ?').get(UNSET_USER) as any;
    expect(row.password_hash).toBe('');
    expect(row.must_change_password).toBe(1);
  });

  it('设置初始密码后签发正式 token，即可用新密码正常登录', async () => {
    const setup = await fetch(`${baseUrl}/api/auth/set-initial-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: UNSET_NAME, newPassword: 'MyNewPass123' }),
    });
    expect(setup.status).toBe(200);
    const setupBody = await setup.json() as any;
    expect(setupBody.token).toBeTruthy();
    expect(setupBody.user.username).toBe(UNSET_NAME);

    const relogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: UNSET_NAME, password: 'MyNewPass123' }),
    });
    expect(relogin.status).toBe(200);
    const body = await relogin.json() as any;
    expect(body.token).toBeTruthy();
    expect(body.mustChangePassword).toBeUndefined();
    expect(body.passwordUnset).toBeUndefined();
  });

  it('已设密码账号不能通过 set-initial-password 绕过旧密码校验', async () => {
    const res = await fetch(`${baseUrl}/api/auth/set-initial-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: NORMAL_NAME, newPassword: 'HijackPass123' }),
    });
    expect(res.status).toBe(403);
    expect((await res.json() as any).code).toBe('PASSWORD_ALREADY_SET');
  });

  it('新密码不足 6 位被拒绝', async () => {
    const res = await fetch(`${baseUrl}/api/auth/set-initial-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: UNSET_NAME, newPassword: '123' }),
    });
    expect(res.status).toBe(400);
  });

  it('密码留空登录仍可用（向后兼容），/me 返回 passwordUnset', async () => {
    const { db } = await import('../src/db.js');
    db.prepare("UPDATE user SET password_hash = '', must_change_password = 1 WHERE id = ?").run(UNSET_USER);
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: UNSET_NAME, password: '' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.token).toBeUndefined();
    expect(body.mustChangePassword).toBe(true);
    expect(body.passwordUnset).toBe(true);
  });

  it('已设密码账号的错误密码仍按原口径 401，不会误标记 passwordUnset', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: NORMAL_NAME, password: 'wrong-password' }),
    });
    expect(res.status).toBe(401);
    expect((await res.json() as any).error).toBe('用户名或密码错误');
  });
});

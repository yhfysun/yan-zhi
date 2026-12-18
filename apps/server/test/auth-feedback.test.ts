import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { v4 as uuid } from 'uuid';

let server: Server;
let baseUrl = '';
let token = '';
let userId = '';
let tenantAdminToken = '';
let superToken = '';

beforeAll(async () => {
  process.env.YZ_AUTH_MODE = 'multi';
  process.env.JWT_SECRET = 'auth-feedback-test-secret';
  const { db } = await import('../src/db.js');
  const { issueAuthToken } = await import('../src/auth.js');
  const { default: feedbackRoutes } = await import('../src/routes/feedback.js');
  userId = uuid();
  db.prepare(
    'INSERT INTO user (id, username, display_name, email, password_hash, email_verified, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
  ).run(userId, 'feedback_tester', '反馈测试用户', 'tester@example.com', 'x', Date.now());
  token = issueAuthToken(userId, 'feedback_tester');
  const tenantAdminId = uuid();
  db.prepare(
    "INSERT INTO user (id, username, display_name, email, password_hash, email_verified, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)",
  ).run(tenantAdminId, 'tenant_admin_feedback', '企业管理员', 'tenant-admin@example.com', 'x', Date.now());
  tenantAdminToken = issueAuthToken(tenantAdminId, 'tenant_admin_feedback');
  const superId = uuid();
  db.prepare(
    "INSERT INTO user (id, username, display_name, email, password_hash, email_verified, created_at, platform_role) VALUES (?, ?, ?, ?, ?, 1, ?, 'super_admin')",
  ).run(superId, 'platform_feedback_admin', '平台超级管理员', 'platform@example.com', 'x', Date.now());
  superToken = issueAuthToken(superId, 'platform_feedback_admin');
  const app = express();
  app.use(express.json({ limit: '28mb' }));
  app.use('/api/feedback', feedbackRoutes);
  server = await new Promise<Server>((resolve) => {
    const s = createServer(app).listen(0, '127.0.0.1', () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('反向代理鉴权与问题反馈', () => {
  it('带真实公网 IP 的代理请求不能无令牌回落 guest', async () => {
    const res = await fetch(`${baseUrl}/api/feedback/mine`, {
      headers: { 'x-real-ip': '203.0.113.8' },
    });
    expect(res.status).toBe(401);
  });

  it('普通用户不能读取后台反馈列表', async () => {
    const res = await fetch(`${baseUrl}/api/feedback/admin/list`, {
      headers: {
        authorization: `Bearer ${token}`,
        'x-real-ip': '203.0.113.8',
      },
    });
    expect(res.status).toBe(403);
  });

  it('企业管理员不能读取平台反馈列表，只有超级管理员可以', async () => {
    const denied = await fetch(`${baseUrl}/api/feedback/admin/list`, {
      headers: {
        authorization: `Bearer ${tenantAdminToken}`,
        'x-real-ip': '203.0.113.8',
      },
    });
    expect(denied.status).toBe(403);
    const allowed = await fetch(`${baseUrl}/api/feedback/admin/list`, {
      headers: {
        authorization: `Bearer ${superToken}`,
        'x-real-ip': '203.0.113.8',
      },
    });
    expect(allowed.status).toBe(200);
  });

  it('可提交带图片的反馈，并携带令牌读回原图', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const created = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        'x-real-ip': '203.0.113.8',
      },
      body: JSON.stringify({
        category: 'bug',
        title: '图片反馈测试',
        content: '提交问题时可以附带一张截图。',
        images: [{ name: 'shot.png', mime: 'image/png', data: `data:image/png;base64,${png.toString('base64')}` }],
      }),
    });
    expect(created.status).toBe(200);
    const payload = await created.json() as any;
    const item = payload.item;
    expect(item.images).toHaveLength(1);

    const imageRes = await fetch(`${baseUrl}${item.images[0].url}?token=${encodeURIComponent(token)}`, {
      headers: { 'x-real-ip': '203.0.113.8' },
    });
    expect(imageRes.status).toBe(200);
    expect(imageRes.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await imageRes.arrayBuffer()).equals(png)).toBe(true);

    const mine = await fetch(`${baseUrl}/api/feedback/mine`, {
      headers: {
        authorization: `Bearer ${token}`,
        'x-real-ip': '203.0.113.8',
      },
    });
    expect(mine.status).toBe(200);
    const mineJson = await mine.json() as any;
    expect(mineJson.feedback.some((x: any) => x.id === item.id && x.images.length === 1)).toBe(true);
  });

  it('验证码服务会复用邮件模块中已配置的 Gmail 账号', async () => {
    const { mailService } = await import('../src/mail/service.js');
    const { readSmtpConfig } = await import('../src/services/email-verification.js');
    const savedUser = process.env.YZ_SMTP_USER;
    const savedPass = process.env.YZ_SMTP_PASS;
    delete process.env.YZ_SMTP_USER;
    delete process.env.YZ_SMTP_PASS;
    try {
      const added = mailService.addAccount(userId, {
        email: 'sender@gmail.com',
        label: 'Gmail',
        imapHost: 'imap.gmail.com',
        imapPort: 993,
        imapTls: true,
        user: 'sender@gmail.com',
        password: 'abcd efgh ijkl mnop',
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        smtpTls: true,
      });
      expect(added.ok).toBe(true);
      const cfg = readSmtpConfig();
      expect(cfg?.user).toBe('sender@gmail.com');
      expect(cfg?.pass).toBe('abcdefghijklmnop');
      expect(cfg?.host).toBe('smtp.gmail.com');
    } finally {
      if (savedUser === undefined) delete process.env.YZ_SMTP_USER;
      else process.env.YZ_SMTP_USER = savedUser;
      if (savedPass === undefined) delete process.env.YZ_SMTP_PASS;
      else process.env.YZ_SMTP_PASS = savedPass;
    }
  });
});

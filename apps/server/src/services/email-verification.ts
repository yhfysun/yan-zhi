import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { decrypt } from '../utils/crypto.js';

const PURPOSE = 'register';
const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const HOURLY_LIMIT = 5;
const MAX_ATTEMPTS = 5;

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export type SendCodeResult =
  | { ok: true; expiresInSec: number; retryAfterSec: number }
  | { ok: false; status: number; code: string; error: string };

export type VerifyCodeResult =
  | { ok: true }
  | { ok: false; status: number; code: string; error: string };

export function normalizeEmail(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  if (!value || value.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

export function readSmtpConfig(): SmtpConfig | null {
  const user = String(process.env.YZ_SMTP_USER || process.env.YZ_GMAIL_USER || '').trim();
  const rawPass = String(process.env.YZ_SMTP_PASS || process.env.YZ_GMAIL_APP_PASSWORD || '').trim();
  if (!user || !rawPass) {
    // 复用“邮件”模块已配置的发信账号；优先选择 Gmail，便于新部署无需再维护第二套邮箱配置。
    try {
      const row = db.prepare(
        `SELECT email, user, smtp_host, smtp_port, smtp_tls, secret_enc
         FROM mail_account
         WHERE smtp_host <> '' AND secret_enc <> ''
         ORDER BY CASE WHEN lower(smtp_host) LIKE '%gmail.com%' THEN 0 ELSE 1 END, updated DESC
         LIMIT 1`,
      ).get() as {
        email?: string;
        user?: string;
        smtp_host?: string;
        smtp_port?: number;
        smtp_tls?: number;
        secret_enc?: string;
      } | undefined;
      if (!row?.secret_enc) return null;
      const accountUser = String(row.user || row.email || '').trim();
      const accountPass = decrypt(row.secret_enc).trim();
      if (!accountUser || !accountPass) return null;
      const port = Number(row.smtp_port) || 465;
      return {
        host: String(row.smtp_host || 'smtp.gmail.com').trim(),
        port,
        secure: row.smtp_tls == null ? port === 465 : !!row.smtp_tls,
        user: accountUser,
        pass: accountPass.replace(/\s+/g, ''),
        from: String(process.env.YZ_SMTP_FROM || `言智 <${row.email || accountUser}>`).trim(),
      };
    } catch {
      return null;
    }
  }
  const host = String(process.env.YZ_SMTP_HOST || 'smtp.gmail.com').trim();
  const parsedPort = Number(process.env.YZ_SMTP_PORT || 465);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort < 65536 ? parsedPort : 465;
  const secureRaw = String(process.env.YZ_SMTP_SECURE || '').trim().toLowerCase();
  const secure = secureRaw ? secureRaw !== '0' && secureRaw !== 'false' : port === 465;
  const from = String(process.env.YZ_SMTP_FROM || `言智 <${user}>`).trim();
  return {
    host,
    port,
    secure,
    user,
    pass: rawPass.replace(/\s+/g, ''),
    from,
  };
}

export function isSmtpConfigured(): boolean {
  return !!readSmtpConfig();
}

function codeSecret(): string {
  return String(
    process.env.YZ_EMAIL_CODE_SECRET
    || process.env.JWT_SECRET
    || 'yan-zhi-email-code-dev-secret',
  );
}

function hashCode(email: string, code: string): string {
  return createHmac('sha256', codeSecret()).update(`${PURPOSE}\n${email}\n${code}`).digest('hex');
}

function sameHash(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendMailViaSmtp(cfg: SmtpConfig, to: string, code: string): Promise<void> {
  const nodemailer: any = await import('nodemailer');
  const createTransport = nodemailer.createTransport || nodemailer.default?.createTransport;
  if (typeof createTransport !== 'function') throw new Error('nodemailer createTransport unavailable');
  const transporter = createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
    socketTimeout: 20_000,
  });
  const safeCode = escapeHtml(code);
  await transporter.sendMail({
    from: cfg.from,
    to,
    subject: `[言智] 注册验证码 ${code}`,
    text: `你的言智注册验证码是 ${code}，10 分钟内有效。请勿转发给他人。`,
    html: `
      <div style="font-family:Arial,'Microsoft YaHei',sans-serif;line-height:1.7;color:#1f2937;max-width:520px">
        <h2 style="margin:0 0 16px;font-size:20px">言智注册验证</h2>
        <p>你的注册验证码是：</p>
        <div style="display:inline-block;padding:10px 18px;border-radius:10px;background:#f3f4f6;font-size:28px;font-weight:700;letter-spacing:6px;color:#111827">${safeCode}</div>
        <p style="margin-top:16px">验证码 10 分钟内有效，请勿转发给他人。</p>
        <p style="color:#6b7280;font-size:12px">如果不是你本人操作，忽略这封邮件即可。</p>
      </div>
    `,
  });
}

export async function sendRegistrationCode(emailInput: unknown, requestIp = ''): Promise<SendCodeResult> {
  const email = normalizeEmail(emailInput);
  if (!isValidEmail(email)) {
    return { ok: false, status: 400, code: 'INVALID_EMAIL', error: '请输入正确的邮箱地址' };
  }
  const cfg = readSmtpConfig();
  if (!cfg) {
    return {
      ok: false,
      status: 503,
      code: 'EMAIL_NOT_CONFIGURED',
      error: '邮箱验证服务尚未配置，请联系管理员',
    };
  }

  const now = Date.now();
  const latest = db.prepare(
    'SELECT created_at FROM email_verification_code WHERE email = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1',
  ).get(email, PURPOSE) as { created_at: number } | undefined;
  if (latest && now - latest.created_at < RESEND_COOLDOWN_MS) {
    const wait = Math.ceil((RESEND_COOLDOWN_MS - (now - latest.created_at)) / 1000);
    return { ok: false, status: 429, code: 'CODE_TOO_FREQUENT', error: `发送过于频繁，请 ${wait} 秒后再试` };
  }
  const hourly = db.prepare(
    'SELECT COUNT(*) AS n FROM email_verification_code WHERE email = ? AND purpose = ? AND created_at > ?',
  ).get(email, PURPOSE, now - 60 * 60 * 1000) as { n: number };
  if (hourly.n >= HOURLY_LIMIT) {
    return { ok: false, status: 429, code: 'CODE_HOURLY_LIMIT', error: '该邮箱验证码发送次数过多，请稍后再试' };
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  try {
    await sendMailViaSmtp(cfg, email, code);
  } catch (err) {
    console.error('[email-code] SMTP send failed:', err instanceof Error ? err.message : String(err));
    return { ok: false, status: 502, code: 'EMAIL_SEND_FAILED', error: '验证码邮件发送失败，请稍后重试' };
  }

  const id = uuid();
  const createdAt = Date.now();
  const skip = db.transaction(() => {
    db.prepare(
      'UPDATE email_verification_code SET consumed_at = ? WHERE email = ? AND purpose = ? AND consumed_at IS NULL',
    ).run(createdAt, email, PURPOSE);
    db.prepare(
      `INSERT INTO email_verification_code
       (id, email, purpose, code_hash, expires_at, attempts, request_ip, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(id, email, PURPOSE, hashCode(email, code), createdAt + CODE_TTL_MS, requestIp || null, createdAt);
  });
  skip();
  return {
    ok: true,
    expiresInSec: Math.floor(CODE_TTL_MS / 1000),
    retryAfterSec: Math.floor(RESEND_COOLDOWN_MS / 1000),
  };
}

export function verifyRegistrationCode(emailInput: unknown, codeInput: unknown): VerifyCodeResult {
  const email = normalizeEmail(emailInput);
  const code = String(codeInput || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, status: 400, code: 'INVALID_CODE_FORMAT', error: '请输入 6 位邮箱验证码' };
  }
  const now = Date.now();
  const row = db.prepare(
    `SELECT id, code_hash, expires_at, attempts
     FROM email_verification_code
     WHERE email = ? AND purpose = ? AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
  ).get(email, PURPOSE) as { id: string; code_hash: string; expires_at: number; attempts: number } | undefined;
  if (!row || row.expires_at <= now) {
    return { ok: false, status: 400, code: 'CODE_EXPIRED', error: '验证码不存在或已过期，请重新获取' };
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    return { ok: false, status: 429, code: 'CODE_ATTEMPTS_EXCEEDED', error: '验证码尝试次数过多，请重新获取' };
  }
  if (!sameHash(row.code_hash, hashCode(email, code))) {
    db.prepare('UPDATE email_verification_code SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    return { ok: false, status: 400, code: 'CODE_INCORRECT', error: '邮箱验证码错误' };
  }
  db.prepare('UPDATE email_verification_code SET consumed_at = ? WHERE id = ?').run(now, row.id);
  return { ok: true };
}

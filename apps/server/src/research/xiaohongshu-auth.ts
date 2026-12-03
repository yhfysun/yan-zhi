import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import { decrypt, encrypt } from '../utils/crypto.js';

const MAX_COOKIE_CHARS = 64 * 1024;

export interface XiaohongshuAuthStatus {
  connected: boolean;
  label: string;
  status: 'saved' | 'verified' | 'expired';
  updatedAt: number;
  lastVerifiedAt: number;
}

function ensureTable(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS research_xiaohongshu_auth (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL DEFAULT '',
      cookies_enc TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'saved',
      last_verified_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}

function normalizeCookie(value: unknown): string {
  const raw = String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!raw) throw new Error('Cookie 不能为空。');
  if (raw.length > MAX_COOKIE_CHARS) throw new Error('Cookie 内容过长。');
  const pairs = raw.split(';').map((part) => part.trim()).filter(Boolean);
  if (!pairs.length || pairs.some((part) => !part.includes('='))) {
    throw new Error('Cookie 格式不正确，请粘贴浏览器中的完整 Cookie。');
  }
  return pairs.join('; ');
}

function rowOf(userId: string): any | null {
  ensureTable();
  return db.prepare('SELECT * FROM research_xiaohongshu_auth WHERE user_id = ?').get(userId) || null;
}

export function getXiaohongshuAuthStatus(userId: string): XiaohongshuAuthStatus {
  const row = rowOf(userId);
  return row ? {
    connected: true,
    label: String(row.label || ''),
    status: ['saved', 'verified', 'expired'].includes(String(row.status))
      ? String(row.status) as XiaohongshuAuthStatus['status']
      : 'saved',
    updatedAt: Number(row.updated_at) || 0,
    lastVerifiedAt: Number(row.last_verified_at) || 0,
  } : {
    connected: false,
    label: '',
    status: 'saved',
    updatedAt: 0,
    lastVerifiedAt: 0,
  };
}

export function saveXiaohongshuAuth(
  userId: string,
  input: { label?: unknown; cookie?: unknown },
): XiaohongshuAuthStatus {
  if (!userId) throw new Error('用户身份缺失。');
  ensureTable();
  const cookie = normalizeCookie(input.cookie);
  const label = String(input.label || '').trim().slice(0, 120) || '小红书账号';
  const now = Date.now();
  const existing = rowOf(userId);
  const encrypted = encrypt(cookie);
  if (existing) {
    db.prepare(`
      UPDATE research_xiaohongshu_auth
      SET label = ?, cookies_enc = ?, status = 'saved', last_verified_at = 0, updated_at = ?
      WHERE user_id = ?
    `).run(label, encrypted, now, userId);
  } else {
    db.prepare(`
      INSERT INTO research_xiaohongshu_auth
        (id, user_id, label, cookies_enc, status, last_verified_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'saved', 0, ?, ?)
    `).run(randomUUID(), userId, label, encrypted, now, now);
  }
  return getXiaohongshuAuthStatus(userId);
}

export function getXiaohongshuCookie(userId: string): string {
  if (!userId) return '';
  const row = rowOf(userId);
  if (!row?.cookies_enc) return '';
  return decrypt(String(row.cookies_enc));
}

export function markXiaohongshuAuthVerified(userId: string): XiaohongshuAuthStatus {
  const row = rowOf(userId);
  if (!row) return getXiaohongshuAuthStatus(userId);
  const now = Date.now();
  db.prepare(`
    UPDATE research_xiaohongshu_auth
    SET status = 'verified', last_verified_at = ?, updated_at = ?
    WHERE user_id = ?
  `).run(now, now, userId);
  return getXiaohongshuAuthStatus(userId);
}

export function markXiaohongshuAuthExpired(userId: string): void {
  const row = rowOf(userId);
  if (!row) return;
  db.prepare(`
    UPDATE research_xiaohongshu_auth
    SET status = 'expired', updated_at = ?
    WHERE user_id = ?
  `).run(Date.now(), userId);
}

export function deleteXiaohongshuAuth(userId: string): void {
  ensureTable();
  db.prepare('DELETE FROM research_xiaohongshu_auth WHERE user_id = ?').run(userId);
}

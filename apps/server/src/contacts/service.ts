// 通讯录核心服务：contact 关系表（按 uid 隔离）；识别逻辑复用 ./parse.js（已单测）。
import { db } from '../db.js';
import { runOcr } from '../services/ocr.js';
import { scanText, candidates, parseAny } from './parse.js';

const MAX = 5000;
let ready = false;
function ensure(): void {
  if (ready) return;
  db.exec(`CREATE TABLE IF NOT EXISTS contact (
    id TEXT PRIMARY KEY, uid TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
    phones TEXT NOT NULL DEFAULT '[]', emails TEXT NOT NULL DEFAULT '[]',
    wechat TEXT NOT NULL DEFAULT '', qq TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]', note TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual', created INTEGER NOT NULL, updated INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_contact_uid ON contact(uid)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_contact_name ON contact(uid, name)');
  ready = true;
}
function genId(): string { return 'ct' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function j<T>(v: unknown, d: T): T { try { const x = JSON.parse(String(v)); return Array.isArray(x) ? (x as T) : d; } catch { return d; } }
function toContact(r: any) {
  return { id: r.id, name: r.name, phones: j(r.phones, []), emails: j(r.emails, []), wechat: r.wechat, qq: r.qq, company: r.company, title: r.title, tags: j(r.tags, []), note: r.note, source: r.source, createdAt: r.created, updatedAt: r.updated };
}
function norm(raw: any, uid: string) {
  const name = String(raw?.name || '').trim().slice(0, 60);
  const phones = Array.isArray(raw?.phones) ? raw.phones.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 8) : (raw?.phone ? [String(raw.phone).trim()] : []);
  const emails = Array.isArray(raw?.emails) ? raw.emails.map((x: any) => String(x).trim().toLowerCase()).filter(Boolean).slice(0, 8) : (raw?.email ? [String(raw.email).trim().toLowerCase()] : []);
  if (!name && !phones.length && !emails.length && !raw?.wechat && !raw?.qq) return { ok: false, error: '至少要有姓名、电话、邮箱、微信或 QQ 之一' };
  const now = Date.now();
  return {
    ok: true,
    contact: {
      id: String(raw?.id || genId()), uid, name: name || phones[0] || emails[0] || raw?.wechat || raw?.qq || '未命名',
      phones, emails, wechat: String(raw?.wechat || '').slice(0, 40), qq: String(raw?.qq || '').replace(/\D/g, '').slice(0, 12),
      company: String(raw?.company || '').slice(0, 60), title: String(raw?.title || '').slice(0, 40),
      tags: (Array.isArray(raw?.tags) ? raw.tags.map((x: any) => String(x).trim().slice(0, 16)).filter(Boolean).slice(0, 10) : []),
      note: String(raw?.note || '').slice(0, 2000), source: String(raw?.source || 'manual').slice(0, 20),
      created: Number(raw?.created) || now, updated: now,
    },
  };
}
function save(uid: string, c: any) {
  ensure();
  db.prepare(`INSERT INTO contact (id, uid, name, phones, emails, wechat, qq, company, title, tags, note, source, created, updated)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, phones=excluded.phones, emails=excluded.emails,
      wechat=excluded.wechat, qq=excluded.qq, company=excluded.company, title=excluded.title,
      tags=excluded.tags, note=excluded.note, updated=excluded.updated`)
    .run(c.id, uid, c.name, JSON.stringify(c.phones), JSON.stringify(c.emails), c.wechat, c.qq, c.company, c.title, JSON.stringify(c.tags), c.note, c.source, c.created, c.updated);
}

export const contactsService = {
  list(uid: string, q = '') {
    ensure();
    const rows = db.prepare('SELECT * FROM contact WHERE uid=? ORDER BY updated DESC LIMIT ?').all(uid, MAX) as any[];
    let items = rows.map(toContact);
    if (q) { const k = q.toLowerCase(); items = items.filter((x) => [x.name, x.company, x.title, x.wechat, x.qq, x.note, ...x.phones, ...x.emails].join(' ').toLowerCase().includes(k)); }
    return { items, count: items.length };
  },
  get(uid: string, id: string) { ensure(); const r = db.prepare('SELECT * FROM contact WHERE uid=? AND id=?').get(uid, id) as any; return r ? toContact(r) : null; },
  add(uid: string, raw: any) {
    const v = norm(raw, uid); if (!v.ok) return v;
    ensure();
    const n = (db.prepare('SELECT COUNT(*) c FROM contact WHERE uid=?').get(uid) as any).c;
    if (n >= MAX) return { ok: false, error: `联系人已达 ${MAX} 上限` };
    save(uid, v.contact);
    return { ok: true, contact: v.contact };
  },
  patch(uid: string, id: string, raw: any) {
    const cur = contactsService.get(uid, id); if (!cur) return { ok: false, error: '联系人不存在' };
    const v = norm({ ...cur, ...raw, id: cur.id, created: cur.createdAt }, uid); if (!v.ok) return v;
    save(uid, v.contact);
    return { ok: true, contact: v.contact };
  },
  remove(uid: string, id: string) { ensure(); const r = db.prepare('DELETE FROM contact WHERE uid=? AND id=?').run(uid, id); return { ok: r.changes > 0 }; },
  // 识别：把一段自由文本/名片/vCard/二维码文本解析成候选（不落库）
  recognize(text: string) { const any = parseAny(text); return { ok: true, ...any, candidates: candidates(text) }; },
  // 从文本直接建联系人（取姓名，缺则用首个标识）
  fromText(uid: string, text: string) { return contactsService.add(uid, { ...scanText(text), source: 'text' }); },
  // 图片识别（代码兜底层：本地 RapidOCR 优先）——二维码优先取 qr，否则取 OCR 文字，再走 parseAny 结构化。
  // 「大模型优先」的精炼可在前端拿到本候选后再交给 image_analyze（联网时）覆盖；此处保证离线可用。
  async scanImage(base64: string) {
    const b64 = String(base64 || '').replace(/^data:[^,]+,/, '');
    if (!b64) return { ok: false, error: '无图片数据' };
    let buf: Buffer;
    try { buf = Buffer.from(b64, 'base64'); } catch { return { ok: false, error: '图片解码失败' }; }
    if (!buf || !buf.length) return { ok: false, error: '图片为空' };
    let ocr: Awaited<ReturnType<typeof runOcr>>;
    try { ocr = await runOcr(buf); } catch (e: any) { return { ok: false, error: 'OCR 失败：' + String(e?.message || e).slice(0, 120) }; }
    const qrText = (ocr.qr && ocr.qr[0] && ocr.qr[0].text) ? String(ocr.qr[0].text) : '';
    const text = qrText || String(ocr.text || '');
    const candidate = text ? parseAny(text) : { type: 'empty' };
    return { ok: true, provider: ocr.provider, confidence: ocr.confidence, qrCount: (ocr.qr || []).length, usedQr: !!qrText, text: text.slice(0, 1500), candidate };
  },
};

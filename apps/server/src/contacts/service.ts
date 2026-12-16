// 通讯录核心服务：contact 关系表（按 uid 隔离）；识别逻辑复用 ./parse.js（已单测）。
import { db } from '../db.js';
import { runOcr } from '../services/ocr.js';
import { scanText, candidates, parseAny, buildExtractPrompt, sanitizeLlmContact } from './parse.js';

const MAX = 5000;
let ready = false;

// 大模型抽取：按候选网关依次试（'auto' 命中的可能正是不可达的那个），每个 8s 护栏、最多试 3 个；
// 全部失败返回 null，由调用方降级规则 —— 不因某个网关坏了就一直走兜底。
async function llmExtractContact(uid: string, text: string): Promise<{ data: any; model: string } | null> {
  try {
    const { resolveGatewayModel, listGatewayModels } = await import('../services/gateway-model-resolver.js');
    const ids: string[] = [];
    const first: any = resolveGatewayModel(db as any, uid, 'auto', ['*'], 'chat');
    if (first && !first.error) ids.push(String(first.model?.id || first.model?.name || ''));
    try {
      for (const m of listGatewayModels(db as any, uid, ['*'])) {
        for (const v of [String(m.yanzhi_id || ''), String(m.id || '')]) if (v && v !== 'auto' && !ids.includes(v)) ids.push(v);
      }
    } catch { /* 取不到候选就只试首选 */ }
    const { LlmClient } = await import('@yan-zhi/core');
    const jobs: Array<{ label: string; run: () => Promise<any> }> = [];
    const seen = new Set<string>();
    const platSeen = new Set<string>();
    for (const id of ids) {
      if (!id) continue;
      const r: any = resolveGatewayModel(db as any, uid, id, ['*'], 'chat');
      if (!r || r.error || !r.platform || !r.model) continue;
      const label = String(r.model.name || r.model.modelId || r.model.model_id || r.model.id || id);
      // 同一平台只留一个候选：否则不可达的平台会用它名下多个模型把预算全耗光
      const platKey = String(r.platform.id || r.platform.name || label);
      if (seen.has(label) || platSeen.has(platKey)) continue;
      seen.add(label); platSeen.add(platKey);
      const msgs = buildExtractPrompt(text);
      jobs.push({ label, run: () => new LlmClient(r.platform, r.model).chat(msgs as any, {}) });
      if (jobs.length >= 3) break;
    }
    if (!jobs.length) return null;
    // 并发竞速：任一候选先解析出字段即胜出；坏网关不会拖住总时长；总预算硬上限 10s
    const BUDGET = 10000;
    const tasks = jobs.map((j) => j.run().then((resp: any) => {
      // 推理模型常把正文放 reasoningContent、content 为空，两者都试
      const raw = String(resp?.delta?.content || '') || String(resp?.delta?.reasoningContent || '');
      const data = sanitizeLlmContact(raw);
      return data ? { data, model: j.label } : null;
    }).catch(() => null));
    return await new Promise<{ data: any; model: string } | null>((resolve) => {
      let left = tasks.length; let done = false; let timer: any;
      const finish = (v: { data: any; model: string } | null) => { if (done) return; done = true; clearTimeout(timer); resolve(v); };
      timer = setTimeout(() => finish(null), BUDGET);
      for (const p of tasks) p.then((v) => { if (v) finish(v); else if (--left === 0) finish(null); });
    });
  } catch { /* 整体异常 → 降级规则 */ }
  return null;
}
function ensure(): void {
  if (ready) return;
  db.exec(`CREATE TABLE IF NOT EXISTS contact (
    id TEXT PRIMARY KEY, uid TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
    phones TEXT NOT NULL DEFAULT '[]', emails TEXT NOT NULL DEFAULT '[]',
    wechat TEXT NOT NULL DEFAULT '', qq TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]', note TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual', created INTEGER NOT NULL, updated INTEGER NOT NULL
  )`);
  try { db.exec("ALTER TABLE contact ADD COLUMN address TEXT NOT NULL DEFAULT ''"); } catch { /* 旧库补列，已存在则忽略 */ }
  db.exec('CREATE INDEX IF NOT EXISTS idx_contact_uid ON contact(uid)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_contact_name ON contact(uid, name)');
  ready = true;
}
function genId(): string { return 'ct' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function j<T>(v: unknown, d: T): T { try { const x = JSON.parse(String(v)); return Array.isArray(x) ? (x as T) : d; } catch { return d; } }
function toContact(r: any) {
  return { id: r.id, name: r.name, phones: j(r.phones, []), emails: j(r.emails, []), wechat: r.wechat, qq: r.qq, company: r.company, title: r.title, address: r.address || '', tags: j(r.tags, []), note: r.note, source: r.source, createdAt: r.created, updatedAt: r.updated };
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
      address: String(raw?.address || '').slice(0, 120),
      tags: (Array.isArray(raw?.tags) ? raw.tags.map((x: any) => String(x).trim().slice(0, 16)).filter(Boolean).slice(0, 10) : []),
      note: String(raw?.note || '').slice(0, 2000), source: String(raw?.source || 'manual').slice(0, 20),
      created: Number(raw?.created) || now, updated: now,
    },
  };
}
function save(uid: string, c: any) {
  ensure();
  db.prepare(`INSERT INTO contact (id, uid, name, phones, emails, wechat, qq, company, title, address, tags, note, source, created, updated)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, phones=excluded.phones, emails=excluded.emails,
      wechat=excluded.wechat, qq=excluded.qq, company=excluded.company, title=excluded.title,
      address=excluded.address, tags=excluded.tags, note=excluded.note, updated=excluded.updated`)
    .run(c.id, uid, c.name, JSON.stringify(c.phones), JSON.stringify(c.emails), c.wechat, c.qq, c.company, c.title, c.address || '', JSON.stringify(c.tags), c.note, c.source, c.created, c.updated);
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

  // 与该联系人的往来时间线（来自 mail_message 收发记录）+ 最近联系时间
  timeline(uid: string, id: string, limit = 20) {
    ensure();
    const c = db.prepare('SELECT * FROM contact WHERE uid=? AND id=?').get(uid, id) as any;
    if (!c) return { ok: false, error: '联系人不存在' };
    const emails: string[] = j(c.emails, []);
    const items: any[] = [];
    if (emails.length) {
      const ph = emails.map(() => '?').join(',');
      const rows = db.prepare(`SELECT id, subject, from_email, from_name, date_ts, category FROM mail_message WHERE uid=? AND (from_email IN (${ph}) OR ${emails.map(() => "to_emails LIKE ?").join(' OR ')}) ORDER BY date_ts DESC LIMIT ?`).all(uid, ...emails, ...emails.map((e) => '%' + e + '%'), Math.min(50, Math.max(1, limit))) as any[];
      for (const m of rows) items.push({ id: m.id, subject: m.subject, direction: emails.includes(String(m.from_email).toLowerCase()) ? 'in' : 'out', from: m.from_name || m.from_email, dateTs: m.date_ts, category: m.category });
    }
    const lastTouch = items.length ? items[0].dateTs : 0;
    return { ok: true, contact: { id: c.id, name: c.name }, items, lastTouch, staleDays: lastTouch ? Math.floor((Date.now() - lastTouch) / 86400000) : null };
  },
  // 久未联系的重要人（有往来但超过 days 天没联系）
  stale(uid: string, days = 30) {
    ensure();
    const contacts = (db.prepare('SELECT * FROM contact WHERE uid=?').all(uid) as any[]).map(toContact);
    const out: any[] = [];
    for (const c of contacts) {
      if (!c.emails || !c.emails.length) continue;
      const t = this.timeline(uid, c.id, 1);
      if (t.ok && t.lastTouch && t.staleDays != null && t.staleDays >= days) out.push({ id: c.id, name: c.name, company: c.company, lastTouch: t.lastTouch, staleDays: t.staleDays });
    }
    out.sort((a, b) => b.staleDays - a.staleDays);
    return { ok: true, days, items: out };
  },
  add(uid: string, raw: any) {
    const v = norm(raw, uid); if (!v.ok) return v;
    const nc: any = v.contact;
    ensure();
    const n = (db.prepare('SELECT COUNT(*) c FROM contact WHERE uid=?').get(uid) as any).c;
    if (n >= MAX) return { ok: false, error: `联系人已达 ${MAX} 上限` };
    save(uid, nc);
    // 回读复用 get()：保证 add/patch 与 get/list 同形状（createdAt/updatedAt，不含 uid 等内部列）
    return { ok: true, contact: contactsService.get(uid, nc.id) };
  },
  patch(uid: string, id: string, raw: any) {
    const cur = contactsService.get(uid, id); if (!cur) return { ok: false, error: '联系人不存在' };
    const v = norm({ ...cur, ...raw, id: cur.id, created: cur.createdAt }, uid); if (!v.ok) return v;
    save(uid, v.contact);
    return { ok: true, contact: contactsService.get(uid, id) };
  },
  remove(uid: string, id: string) { ensure(); const r = db.prepare('DELETE FROM contact WHERE uid=? AND id=?').run(uid, id); return { ok: r.changes > 0 }; },
  // 识别（大模型优先）：vCard/MECARD 自带标签、规则更准，直接走规则；
  // 自由文本（名片/签名/邮件正文）先让模型抽取，再用规则补模型漏掉的字段；模型不可用/超时 → 纯规则兜底，绝不卡死。
  // source: 'llm' 模型为主 | 'llm+rules' 模型+规则补全 | 'rules' 仅规则（离线可用）
  async recognizeSmart(uid: string, text: string) {
    const rules: any = parseAny(text || '');
    const flat: any = {
      name: rules.name || '', phones: rules.phones || [], emails: rules.emails || [],
      wechat: rules.wechat || '', qq: rules.qq || '', company: rules.company || '',
      title: rules.title || '', address: rules.address || '', tags: rules.tags || [], note: '',
    };
    if (rules.type === 'vcard' || rules.type === 'mecard') {
      return { ok: true, source: 'rules', via: rules.type, candidates: candidates(text), ...flat };
    }
    const hit = await llmExtractContact(uid, String(text || ''));
    const llm = hit ? hit.data : null;
    if (!llm) return { ok: true, source: 'rules', via: 'text', candidates: candidates(text), ...flat };
    const merged: any = { ...llm }; const filled: string[] = [];
    for (const k of ['name', 'wechat', 'qq', 'company', 'title', 'address']) { if (!merged[k] && flat[k]) { merged[k] = flat[k]; filled.push(k); } }
    for (const k of ['phones', 'emails', 'tags']) { if (!merged[k]?.length && flat[k]?.length) { merged[k] = flat[k]; filled.push(k); } }
    return { ok: true, source: filled.length ? 'llm+rules' : 'llm', via: 'text', model: hit?.model || '', filledByRules: filled, candidates: candidates(text), ...merged };
  },
  // 识别：把一段自由文本/名片/vCard/二维码文本解析成候选（不落库）
  recognize(text: string) { const any = parseAny(text); return { ok: true, ...any, candidates: candidates(text) }; },
  // 从文本直接建联系人（取姓名，缺则用首个标识）
  fromText(uid: string, text: string) { return contactsService.add(uid, { ...scanText(text), source: 'text' }); },
  // 图片识别（代码兜底层：本地 RapidOCR 优先）——二维码优先取 qr，否则取 OCR 文字，再走 parseAny 结构化。
  // 「大模型优先」的精炼可在前端拿到本候选后再交给 image_analyze（联网时）覆盖；此处保证离线可用。
  async scanImage(base64: string, uid = '') {
    const b64 = String(base64 || '').replace(/^data:[^,]+,/, '');
    if (!b64) return { ok: false, error: '无图片数据' };
    let buf: Buffer;
    try { buf = Buffer.from(b64, 'base64'); } catch { return { ok: false, error: '图片解码失败' }; }
    if (!buf || !buf.length) return { ok: false, error: '图片为空' };
    let ocr: Awaited<ReturnType<typeof runOcr>>;
    try { ocr = await runOcr(buf); } catch (e: any) { return { ok: false, error: 'OCR 失败：' + String(e?.message || e).slice(0, 120) }; }
    const qrText = (ocr.qr && ocr.qr[0] && ocr.qr[0].text) ? String(ocr.qr[0].text) : '';
    const text = qrText || String(ocr.text || '');
    // OCR 出的文字再结构化：有 uid 时走「大模型优先 + 规则补全」，否则纯规则（离线）
    const candidate = text ? (uid ? await contactsService.recognizeSmart(uid, text) : parseAny(text)) : { type: 'empty' };
    return { ok: true, provider: ocr.provider, confidence: ocr.confidence, qrCount: (ocr.qr || []).length, usedQr: !!qrText, text: text.slice(0, 1500), candidate };
  },
};

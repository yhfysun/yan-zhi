// 邮件核心服务：mail_account / mail_message 关系表（按 uid 隔离）；密码加密落库；IMAP 同步 + 解析复用 ./model.js
import { db } from '../db.js';
import { encrypt, decrypt } from '../utils/crypto.js';
import { parseMessage, quickRepliesFor, detectNeedsReply, classifySyncError, bucketOf, buildDigest } from './model.js';

const MAX_ACCT = 20;
const MAX_MSG = 5000;

let ready = false;
function ensure(): void {
  if (ready) return;
  db.exec(`CREATE TABLE IF NOT EXISTS mail_account (
    id TEXT PRIMARY KEY, uid TEXT NOT NULL, label TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL, imap_host TEXT NOT NULL, imap_port INTEGER NOT NULL DEFAULT 993,
    imap_tls INTEGER NOT NULL DEFAULT 1, user TEXT NOT NULL,
    smtp_host TEXT NOT NULL DEFAULT '', smtp_port INTEGER NOT NULL DEFAULT 465, smtp_tls INTEGER NOT NULL DEFAULT 1,
    secret_enc TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'unknown',
    last_sync INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_mail_acct_uid ON mail_account(uid)');
  db.exec(`CREATE TABLE IF NOT EXISTS mail_message (
    id TEXT PRIMARY KEY, uid TEXT NOT NULL, account_id TEXT NOT NULL,
    message_id TEXT NOT NULL DEFAULT '', seen INTEGER NOT NULL DEFAULT 0, flag_unsub INTEGER NOT NULL DEFAULT 0,
    oneclick INTEGER NOT NULL DEFAULT 0, unsub_url TEXT NOT NULL DEFAULT '', unsub_mailto TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'personal', verify_code TEXT NOT NULL DEFAULT '',
    from_email TEXT NOT NULL DEFAULT '', from_name TEXT NOT NULL DEFAULT '', to_emails TEXT NOT NULL DEFAULT '[]',
    subject TEXT NOT NULL DEFAULT '', snippet TEXT NOT NULL DEFAULT '', date_ts INTEGER NOT NULL DEFAULT 0,
    in_reply_to TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_mail_msg_uid ON mail_message(uid, date_ts DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_mail_msg_acct ON mail_message(account_id, date_ts DESC)');
  ready = true;
}
// dedup 列（在建表后补列 + 建唯一索引，兼容旧库；不能放在 ensure 里否则引用未建列）
function ensureDedup(): void {
  ensure();
  const cols = (db.prepare(`PRAGMA table_info(mail_message)`).all() as any[]).map((c) => c.name);
  if (!cols.includes('dedup')) db.exec(`ALTER TABLE mail_message ADD COLUMN dedup TEXT NOT NULL DEFAULT ''`);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uq_mail_msg ON mail_message(account_id, dedup)');
  if (!cols.includes('needs_reply')) {
    db.exec(`ALTER TABLE mail_message ADD COLUMN needs_reply INTEGER NOT NULL DEFAULT 0`);
    // 一次性回填：对已入库的个人往来邮件按规则补算 needs_reply（无需重新同步）
    const rows = db.prepare(`SELECT id, from_email, subject, snippet, body, in_reply_to FROM mail_message WHERE category='personal'`).all() as any[];
    const up = db.prepare('UPDATE mail_message SET needs_reply=? WHERE id=?');
    for (const r of rows) {
      if (detectNeedsReply({ category: 'personal', fromEmail: r.from_email, subject: r.subject, body: String(r.body || r.snippet || ''), inReplyTo: r.in_reply_to, listId: '' })) up.run(1, r.id);
    }
  }
  if (!cols.includes('unsub_done')) db.exec(`ALTER TABLE mail_message ADD COLUMN unsub_done INTEGER NOT NULL DEFAULT 0`);
  if (!cols.includes('bucket')) {
    db.exec(`ALTER TABLE mail_message ADD COLUMN bucket TEXT NOT NULL DEFAULT ''`);
    // 一次性回填决策桶（用已算好的 needs_reply + 现有字段，无需重新同步）
    const rows = db.prepare(`SELECT id, category, needs_reply, flag_unsub, date_ts, from_email, subject, snippet, body FROM mail_message`).all() as any[];
    const up = db.prepare('UPDATE mail_message SET bucket=? WHERE id=?');
    const now = Date.now();
    for (const r of rows) {
      const b = bucketOf({ category: r.category, needsReply: !!r.needs_reply, unsub: { has: !!r.flag_unsub }, dateTs: r.date_ts, fromEmail: r.from_email, subject: r.subject, body: String(r.body || r.snippet || '') }, now);
      up.run(b, r.id);
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_mail_msg_bucket ON mail_message(uid, bucket)');
}

function genId(p: string): string { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function j<T>(v: unknown, d: T): T { try { const x = JSON.parse(String(v)); return x as T; } catch { return d; } }
function acctPub(r: any) {
  return { id: r.id, label: r.label, email: r.email, imapHost: r.imap_host, imapPort: r.imap_port, imapTls: !!r.imap_tls, user: r.user, smtpHost: r.smtp_host, smtpPort: r.smtp_port, smtpTls: !!r.smtp_tls, status: r.status, lastSync: r.last_sync, createdAt: r.created };
}
function msgPub(r: any, full = false) {
  const o: any = { id: r.id, accountId: r.account_id, messageId: r.message_id, seen: !!r.seen, unsub: { has: !!r.flag_unsub, oneClick: !!r.oneclick, http: r.unsub_url, mailto: r.unsub_mailto, done: !!r.unsub_done }, category: r.category, verifyCode: r.verify_code, fromEmail: r.from_email, fromName: r.from_name, to: j(r.to_emails, []), subject: r.subject, snippet: r.snippet, dateTs: r.date_ts, inReplyTo: r.in_reply_to, needsReply: !!r.needs_reply, bucket: r.bucket || '' };
  if (full) o.body = r.body;
  return o;
}
function dedupKey(accountId: string, m: any): string {
  if (m.messageId) return 'mid:' + m.messageId;
  return 'fp:' + (m.fromEmail + '|' + m.subject + '|' + m.dateTs);
}

// 把 mailparser 的 headers(Map) 转成 model 需要的普通对象（键小写）
function normalizeHeaders(parsed: any): Record<string, string | string[]> {
  const h: Record<string, string | string[]> = {};
  const hd = parsed && parsed.headers;
  if (hd && typeof hd.forEach === 'function') {
    hd.forEach((value: any, key: any) => {
      const k = String(key).toLowerCase();
      const v = Array.isArray(value) ? value.map((x) => String(x)) : String(value);
      h[k] = v;
    });
  }
  if (parsed && parsed.messageId && !h['message-id']) h['message-id'] = String(parsed.messageId);
  return h;
}

export const mailService = {
  listAccounts(uid: string) {
    ensure(); ensureDedup();
    const rows = db.prepare('SELECT * FROM mail_account WHERE uid=? ORDER BY created DESC').all(uid) as any[];
    return { items: rows.map(acctPub), count: rows.length };
  },
  getAccountRaw(uid: string, id: string) {
    ensure();
    return db.prepare('SELECT * FROM mail_account WHERE uid=? AND id=?').get(uid, id) as any || null;
  },
  addAccount(uid: string, raw: any) {
    ensure(); ensureDedup();
    const email = String(raw?.email || '').trim().toLowerCase();
    const imapHost = String(raw?.imapHost || '').trim();
    const user = String(raw?.user || email).trim();
    const pass = String(raw?.password || '');
    if (!email || !imapHost || !user || !pass) return { ok: false, error: '邮箱、IMAP 服务器、账号、密码/授权码都要填' };
    const n = (db.prepare('SELECT COUNT(*) c FROM mail_account WHERE uid=?').get(uid) as any).c;
    if (n >= MAX_ACCT) return { ok: false, error: `账号数已达上限 ${MAX_ACCT}` };
    const now = Date.now();
    const id = genId('ma');
    db.prepare(`INSERT INTO mail_account (id,uid,label,email,imap_host,imap_port,imap_tls,user,smtp_host,smtp_port,smtp_tls,secret_enc,status,created,updated)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, uid, String(raw?.label || email).slice(0, 40), email, imapHost,
      Number(raw?.imapPort) || 993, raw?.imapTls === false ? 0 : 1, user,
      String(raw?.smtpHost || '').trim(), Number(raw?.smtpPort) || 465, raw?.smtpTls === false ? 0 : 1,
      encrypt(pass), 'unknown', now, now,
    );
    return { ok: true, account: acctPub(db.prepare('SELECT * FROM mail_account WHERE id=?').get(id) as any) };
  },
  removeAccount(uid: string, id: string) {
    ensure(); ensureDedup();
    const r = db.prepare('DELETE FROM mail_account WHERE uid=? AND id=?').run(uid, id);
    db.prepare('DELETE FROM mail_message WHERE uid=? AND account_id=?').run(uid, id);
    return { ok: r.changes > 0 };
  },

  // 连接 IMAP 拉取最近 N 封并解析入库；返回新增条数。需要真实账号 + 网络。
  async sync(uid: string, accountId: string, limit = 40) {
    ensure(); ensureDedup();
    const acct = this.getAccountRaw(uid, accountId);
    if (!acct) return { ok: false, error: '账号不存在' };
    let pass = '';
    try { pass = decrypt(acct.secret_enc); } catch { return { ok: false, error: '密码解密失败，请重新授权该账号' }; }
    const { ImapFlow } = await import('imapflow');
    const { simpleParser } = await import('mailparser');
    const client = new ImapFlow({
      host: acct.imap_host, port: acct.imap_port, secure: !!acct.imap_tls,
      auth: { user: acct.user, pass },
      logger: false as any,
    });
    let added = 0;
    try {
      await client.connect();
      await client.mailboxOpen('INBOX');
      const exists = Number((client.mailbox as any)?.exists || 0);
      const from = Math.max(1, exists - Math.min(limit, 200) + 1);
      if (exists > 0) {
        for await (const msg of client.fetch(`${from}:${exists}`, { source: true })) {
          if (!msg || !(msg as any).source) continue;
          let parsed: any;
          try { parsed = await simpleParser((msg as any).source); } catch { continue; }
          const norm = parseMessage({ from: parsed.from, to: parsed.to, subject: parsed.subject, date: parsed.date, text: parsed.text, html: parsed.html, headers: normalizeHeaders(parsed) });
          const dk = dedupKey(accountId, norm);
          const seen = db.prepare('SELECT id FROM mail_message WHERE account_id=? AND dedup=?').get(accountId, dk);
          if (seen) continue;
          const now = Date.now();
          const bucket = bucketOf({ category: norm.category, needsReply: norm.needsReply, unsub: norm.unsub, dateTs: norm.dateTs, fromEmail: norm.fromEmail, subject: norm.subject, body: String(parsed.text || '') }, now);
          db.prepare(`INSERT INTO mail_message (id,uid,account_id,message_id,seen,flag_unsub,oneclick,unsub_url,unsub_mailto,category,verify_code,from_email,from_name,to_emails,subject,snippet,date_ts,in_reply_to,body,dedup,needs_reply,bucket,created)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
            genId('mm'), uid, accountId, norm.messageId, 0, norm.unsub.has ? 1 : 0, norm.unsub.oneClick ? 1 : 0,
            norm.unsub.http, norm.unsub.mailto, norm.category, norm.verifyCode, norm.fromEmail, norm.fromName,
            JSON.stringify(norm.to), norm.subject, norm.snippet, norm.dateTs, norm.inReplyTo,
            String(parsed.text || '').slice(0, 20000), dk, norm.needsReply ? 1 : 0, bucket, now,
          );
          added++;
          if (added >= MAX_MSG) break;
        }
      }
      db.prepare('UPDATE mail_account SET status=?, last_sync=?, updated=? WHERE id=?').run('ok', Date.now(), Date.now(), accountId);
      return { ok: true, added };
    } catch (e: any) {
      db.prepare('UPDATE mail_account SET status=? WHERE id=?').run('error', accountId);
      const cls = classifySyncError(acct.imap_host, String(e?.message || e));
      return { ok: false, error: '同步失败：' + String(e?.message || e).slice(0, 180), reason: cls.kind, provider: cls.provider, needsCode: cls.needsCode, likelyWrongPassword: cls.likelyWrongPassword };
    } finally {
      try { await client.logout(); } catch { /* ignore */ }
    }
  },

  listMessages(uid: string, f: { accountIds?: string[]; category?: string; seen?: string; q?: string } = {}) {
    ensure(); ensureDedup();
    const where: string[] = ['uid=?'];
    const args: any[] = [uid];
    if (f.accountIds && f.accountIds.length) { where.push(`account_id IN (${f.accountIds.map(() => '?').join(',')})`); args.push(...f.accountIds); }
    if (f.category && f.category !== 'all') {
      if (f.category === 'needsReply') where.push('needs_reply=1');
      else if (f.category === 'unsubable') where.push('flag_unsub=1');
      else if (['reply', 'followup', 'suspicious', 'clean', 'fyi'].includes(f.category)) { where.push('bucket=?'); args.push(f.category); }
      else { where.push('category=?'); args.push(f.category); }
    }
    if (f.seen === '0') where.push('seen=0');
    if (f.seen === '1') where.push('seen=1');
    let sql = `SELECT * FROM mail_message WHERE ${where.join(' AND ')} ORDER BY date_ts DESC, created DESC LIMIT 500`;
    let rows = db.prepare(sql).all(...args) as any[];
    if (f.q) { const k = f.q.toLowerCase(); rows = rows.filter((r) => [r.from_name, r.from_email, r.subject, r.snippet].join(' ').toLowerCase().includes(k)); }
    const items = rows.map((r) => msgPub(r));
    return { items, count: items.length };
  },
  getMessage(uid: string, id: string) {
    ensure(); ensureDedup();
    const r = db.prepare('SELECT * FROM mail_message WHERE uid=? AND id=?').get(uid, id) as any;
    if (!r) return null;
    const m = msgPub(r, true);
    m.quickReplies = quickRepliesFor(r.category, { name: r.from_name, email: r.from_email });
    return m;
  },
  setSeen(uid: string, id: string, seen: boolean) {
    ensure(); ensureDedup();
    const r = db.prepare('UPDATE mail_message SET seen=? WHERE uid=? AND id=?').run(seen ? 1 : 0, uid, id);
    return { ok: r.changes > 0 };
  },
  stats(uid: string) {
    ensure(); ensureDedup();
    const total = (db.prepare('SELECT COUNT(*) c FROM mail_message WHERE uid=?').get(uid) as any).c;
    const unread = (db.prepare('SELECT COUNT(*) c FROM mail_message WHERE uid=? AND seen=0').get(uid) as any).c;
    const unsubable = (db.prepare('SELECT COUNT(*) c FROM mail_message WHERE uid=? AND flag_unsub=1').get(uid) as any).c;
    const needsReply = (db.prepare('SELECT COUNT(*) c FROM mail_message WHERE uid=? AND needs_reply=1').get(uid) as any).c;
    const accounts = (db.prepare('SELECT COUNT(*) c FROM mail_account WHERE uid=?').get(uid) as any).c;
    return { total, unread, unsubable, needsReply, accounts };
  },

  // 今日简报 + 决策队列计数（Copilot 工作台首屏）
  digest(uid: string) {
    ensure(); ensureDedup();
    const q = (b: string) => (db.prepare('SELECT COUNT(*) c FROM mail_message WHERE uid=? AND bucket=?').get(uid, b) as any).c;
    const counts = {
      total: (db.prepare('SELECT COUNT(*) c FROM mail_message WHERE uid=?').get(uid) as any).c,
      reply: q('reply'), followup: q('followup'), suspicious: q('suspicious'), clean: q('clean'), fyi: q('fyi'),
    };
    const top = (b: string, n = 3) => (db.prepare('SELECT * FROM mail_message WHERE uid=? AND bucket=? ORDER BY date_ts DESC LIMIT ' + n).all(uid, b) as any[]).map((r) => msgPub(r));
    const d = buildDigest(counts);
    return { ok: true, sentence: d.sentence, counts, buckets: { reply: top('reply'), followup: top('followup'), suspicious: top('suspicious', 5), clean: top('clean', 3) } };
  },

  // 快捷回复：走该账号的 SMTP 发送 Re: 回复（需真实 SMTP 配置 + 网络）。
  async sendReply(uid: string, messageId: string, text: string, toAll = false) {
    ensure(); ensureDedup();
    const msg = db.prepare('SELECT * FROM mail_message WHERE uid=? AND id=?').get(uid, messageId) as any;
    if (!msg) return { ok: false, error: '邮件不存在' };
    const acct = this.getAccountRaw(uid, msg.account_id);
    if (!acct) return { ok: false, error: '原账号已删除' };
    if (!acct.smtp_host) return { ok: false, error: '该账号未配置 SMTP 服务器，无法发送' };
    let pass = '';
    try { pass = decrypt(acct.secret_enc); } catch { return { ok: false, error: '密码解密失败，请重新授权该账号' }; }
    try {
      const nodemailer = await import('nodemailer');
      const transporter = (nodemailer.createTransport || (nodemailer as any).default?.createTransport)({
        host: acct.smtp_host, port: acct.smtp_port, secure: !!acct.smtp_tls,
        auth: { user: acct.user, pass },
      });
      const subject = msg.subject.startsWith('Re:') ? msg.subject : 'Re: ' + msg.subject;
      const info = await transporter.sendMail({
        from: acct.email, to: toAll && msg.to_emails ? `${msg.from_email},${JSON.parse(msg.to_emails || '[]').join(',')}` : msg.from_email,
        subject, text: String(text || ''),
        headers: msg.message_id ? { 'In-Reply-To': `<${msg.message_id}>`, References: `<${msg.message_id}>` } : undefined,
      });
      return { ok: true, messageId: (info && info.messageId) || '' };
    } catch (e: any) {
      return { ok: false, error: '发送失败：' + String(e?.message || e).slice(0, 160) };
    }
  },

  // RFC 8058 一键退订：对 List-Unsubscribe 的 https 链接发 POST（回退 GET）。需网络。
  async oneClickUnsub(uid: string, messageId: string) {
    ensure(); ensureDedup();
    const r = db.prepare('SELECT * FROM mail_message WHERE uid=? AND id=?').get(uid, messageId) as any;
    if (!r) return { ok: false, error: '邮件不存在' };
    if (!r.oneclick || !r.unsub_url) return { ok: false, error: '该邮件不支持一键退订', mode: r.unsub_mailto ? 'mailto' : r.unsub_url ? 'manual' : 'none', url: r.unsub_url, mailto: r.unsub_mailto };
    try {
      let res = await fetch(r.unsub_url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
      if (!res.ok) res = await fetch(r.unsub_url, { method: 'GET' });
      return { ok: res.ok, status: res.status, mode: 'one-click' };
    } catch (e: any) {
      return { ok: false, error: '退订请求失败：' + String(e?.message || e).slice(0, 120), mode: 'one-click' };
    }
  },

  // 批量退订：一键(RFC8058)自动 POST；mailto 走该账号 SMTP 发退订信；普通 http 汇总链接交你手动。
  async unsubscribeBatch(uid: string, ids: string[]) {
    ensure(); ensureDedup();
    const list = Array.isArray(ids) ? ids.filter(Boolean).slice(0, 200) : [];
    const results: any[] = [];
    const summary = { oneclick: 0, mailto: 0, manual: 0, none: 0, already: 0 };
    const tpCache: Record<string, any> = {};
    let nodemailer: any;
    const getTransport = async (acct: any) => {
      if (!acct || !acct.smtp_host) return null;
      if (tpCache[acct.id]) return tpCache[acct.id];
      if (!nodemailer) nodemailer = await import('nodemailer');
      let pass = ''; try { pass = decrypt(acct.secret_enc); } catch { return null; }
      const t = (nodemailer.createTransport || nodemailer.default?.createTransport)({ host: acct.smtp_host, port: acct.smtp_port, secure: !!acct.smtp_tls, auth: { user: acct.user, pass } });
      tpCache[acct.id] = t; return t;
    };
    for (const id of list) {
      const m = db.prepare('SELECT * FROM mail_message WHERE uid=? AND id=?').get(uid, id) as any;
      if (!m) { results.push({ id, mode: 'none', ok: false }); summary.none++; continue; }
      if (m.unsub_done) { results.push({ id, subject: m.subject, mode: 'done', ok: true }); summary.already++; continue; }
      if (m.oneclick && m.unsub_url) {
        summary.oneclick++;
        try {
          let res = await fetch(m.unsub_url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
          if (!res.ok) res = await fetch(m.unsub_url, { method: 'GET' });
          if (res.ok) db.prepare('UPDATE mail_message SET unsub_done=1 WHERE id=?').run(id);
          results.push({ id, subject: m.subject, mode: 'oneclick', ok: res.ok });
        } catch (e: any) { results.push({ id, subject: m.subject, mode: 'oneclick', ok: false, error: String(e?.message || e).slice(0, 80) }); }
        continue;
      }
      if (m.unsub_mailto) {
        summary.mailto++;
        const acct = this.getAccountRaw(uid, m.account_id);
        const t = await getTransport(acct);
        const mm = String(m.unsub_mailto).replace(/^mailto:/i, '');
        const addr = mm.split('?')[0].trim();
        const params = new URLSearchParams(mm.includes('?') ? mm.slice(mm.indexOf('?') + 1) : '');
        if (t && addr) {
          try { await t.sendMail({ from: acct.email, to: addr, subject: params.get('subject') || 'Unsubscribe', text: params.get('body') || '请把我从你们的邮件列表中移除，谢谢。' }); db.prepare('UPDATE mail_message SET unsub_done=1 WHERE id=?').run(id); results.push({ id, subject: m.subject, mode: 'mailto', ok: true }); }
          catch (e: any) { results.push({ id, subject: m.subject, mode: 'mailto', ok: false, error: String(e?.message || e).slice(0, 80) }); }
        } else results.push({ id, subject: m.subject, mode: 'mailto', ok: false, error: '该账号无 SMTP 或未授权' });
        continue;
      }
      if (m.unsub_url) { results.push({ id, subject: m.subject, mode: 'manual', ok: true, url: m.unsub_url }); summary.manual++; continue; }
      results.push({ id, subject: m.subject, mode: 'none', ok: false }); summary.none++;
    }
    return { ok: true, results, summary };
  },
};

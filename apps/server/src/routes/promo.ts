import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { authMiddleware, getAuthMode } from '../auth.js';
import { db } from '../db.js';
import { isPersonalProduct } from '../product-mode.js';
import { userIsSuperAdmin } from '../rbac.js';
import { DEMO_ACCOUNTS, demoAccountsEnabled } from '../demo-accounts.js';
import { firstForwardedAddress } from '../services/request-provenance.js';
import {
  generatePromoAgentReply,
  routePromoSupportAgent,
  type PromoAgentType,
  type PromoSalesHistoryMessage,
} from '../services/promo-sales-agent.js';
import {
  isPromoSupportAgentType,
  promoSupportAgentMeta,
} from '../builtin-promo-agents.js';

const router = Router();

const IDENTITIES = new Set(['creator', 'team', 'enterprise', 'developer', 'other']);
const REQUEST_TYPES = new Set(['skill', 'tool', 'mcp', 'agent', 'consulting']);
const PREFERRED_CONTACTS = new Set(['email', 'phone', 'wechat']);
const BUDGETS = new Set(['undecided', 'under_5k', '5k_20k', '20k_50k', '50k_plus']);
const TIMELINES = new Set(['flexible', 'asap', 'one_month', 'three_months']);
const STATUSES = new Set(['new', 'contacted', 'proposal', 'closed']);
const SUPPORT_STATUSES = new Set(['open', 'contacted', 'qualified', 'closed']);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
const PHONE_RE = /^\+?\d{7,20}$/;
const WECHAT_RE = /^[a-zA-Z][a-zA-Z0-9_-]{5,19}$/;

const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_SUBMISSIONS = 5;
const rateBuckets = new Map<string, number[]>();
const PROMO_SUPPORT_GREETING = '我可以帮你：① 选版本 ② 评估定制需求 ③ 演示某个模式——直接说，或点一个。';

router.get('/demo-accounts', (_req: Request, res: Response) => {
  const enabled = demoAccountsEnabled()
    && getAuthMode() === 'multi'
    && !isPersonalProduct();
  res.json({
    ok: true,
    accounts: enabled
      ? DEMO_ACCOUNTS.map((account) => ({
          key: account.key,
          label: account.label,
          username: account.username,
          password: account.password,
          workspaceName: account.workspaceName,
        }))
      : [],
  });
});

type SubmissionInput = {
  name: string;
  identity: string;
  email: string;
  phone: string | null;
  wechat: string | null;
  website: string | null;
  preferredContact: string;
  requestTypes: string[];
  description: string;
  currentFlow: string | null;
  budget: string;
  timeline: string;
};

function actorOf(req: Request) {
  return (req as any).realUser || req.user;
}

function isPlatformAdmin(req: Request): boolean {
  const actor = actorOf(req);
  return !!actor?.userId && userIsSuperAdmin(actor.userId);
}

function requirePlatformAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!isPlatformAdmin(req)) {
    res.status(403).json({ error: '定制需求记录仅平台超级管理员可见', code: 'SUPER_ADMIN_REQUIRED' });
    return;
  }
  next();
}

function clientIp(req: Request): string {
  return (
    firstForwardedAddress(req.headers['x-real-ip'])
    || firstForwardedAddress(req.headers['x-forwarded-for'])
    || req.ip
    || req.socket.remoteAddress
    || 'unknown'
  ).slice(0, 120);
}

function consumeRateLimit(
  key: string,
  maxSubmissions = RATE_MAX_SUBMISSIONS,
  windowMs = RATE_WINDOW_MS,
): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  const entries = (rateBuckets.get(key) || []).filter((time) => now - time < windowMs);
  if (entries.length >= maxSubmissions) {
    rateBuckets.set(key, entries);
    return { ok: false, retryAfter: Math.max(1, Math.ceil((windowMs - (now - entries[0])) / 1000)) };
  }
  entries.push(now);
  rateBuckets.set(key, entries);
  if (rateBuckets.size > 5000) {
    for (const [bucketKey, bucket] of rateBuckets) {
      if (!bucket.some((time) => now - time < RATE_WINDOW_MS)) rateBuckets.delete(bucketKey);
    }
  }
  return { ok: true, retryAfter: 0 };
}

function readString(value: unknown): string {
  return String(value ?? '').trim();
}

function parseHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function validateSubmission(body: any):
  | { ok: true; value: SubmissionInput }
  | { ok: false; error: string; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = readString(body?.name);
  const identity = readString(body?.identity);
  const email = readString(body?.email).toLowerCase();
  const rawPhone = readString(body?.phone);
  const phone = rawPhone ? rawPhone.replace(/[\s\-()]/g, '') : null;
  const wechat = readString(body?.wechat) || null;
  const rawWebsite = readString(body?.website);
  const preferredContact = readString(body?.preferredContact) || 'email';
  const rawTypes = body?.requestTypes;
  const requestTypes = Array.isArray(rawTypes)
    ? Array.from(new Set(rawTypes.map((item: unknown) => readString(item)).filter(Boolean)))
    : [];
  const description = readString(body?.description).replace(/\r\n/g, '\n');
  const currentFlow = readString(body?.currentFlow).replace(/\r\n/g, '\n') || null;
  const budget = readString(body?.budget) || 'undecided';
  const timeline = readString(body?.timeline) || 'flexible';
  const consent = body?.consent === true || body?.consent === 1 || body?.consent === '1';

  if (name.length < 2 || name.length > 40) errors.name = '称呼需为 2-40 个字符';
  if (!IDENTITIES.has(identity)) errors.identity = '请选择有效的身份类型';
  if (!email || email.length > 120 || !EMAIL_RE.test(email)) errors.email = '请输入有效的邮箱地址';
  if (phone && !PHONE_RE.test(phone)) errors.phone = '请输入有效的手机号（7-20 位数字，可带国家区号）';
  if (wechat && !WECHAT_RE.test(wechat)) errors.wechat = '微信号需为 6-20 位字母、数字、下划线或短横线，并以字母开头';
  if (!PREFERRED_CONTACTS.has(preferredContact)) errors.preferredContact = '请选择有效的优先联系方式';
  if (preferredContact === 'phone' && !phone) errors.preferredContact = '选择手机联系时，请填写手机号';
  if (preferredContact === 'wechat' && !wechat) errors.preferredContact = '选择微信联系时，请填写微信号';
  if (rawWebsite) {
    if (rawWebsite.length > 300) errors.website = '链接不能超过 300 个字符';
    else if (!parseHttpUrl(rawWebsite)) errors.website = '请输入以 http:// 或 https:// 开头的有效链接';
  }
  if (!requestTypes.length) errors.requestTypes = '请至少选择一项定制内容';
  else if (requestTypes.length > REQUEST_TYPES.size || requestTypes.some((item) => !REQUEST_TYPES.has(item))) {
    errors.requestTypes = '定制内容包含无效选项';
  }
  if (description.length < 10 || description.length > 1500) errors.description = '业务场景和目标需为 10-1500 个字符';
  if (currentFlow && currentFlow.length > 1000) errors.currentFlow = '现有流程说明不能超过 1000 个字符';
  if (!BUDGETS.has(budget)) errors.budget = '预算范围不正确';
  if (!TIMELINES.has(timeline)) errors.timeline = '上线时间选项不正确';
  if (!consent) errors.consent = '请确认同意仅将信息用于本次需求沟通';

  const keys = Object.keys(errors);
  if (keys.length) {
    return { ok: false, error: errors[keys[0]], errors };
  }

  return {
    ok: true,
    value: {
      name,
      identity,
      email,
      phone,
      wechat,
      website: rawWebsite ? parseHttpUrl(rawWebsite) : null,
      preferredContact,
      requestTypes,
      description,
      currentFlow,
      budget,
      timeline,
    },
  };
}

function dateStampShanghai(timestamp: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(timestamp)).replace(/-/g, '');
}

function createReferenceNo(timestamp: number): string {
  const stamp = dateStampShanghai(timestamp);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = `YZ-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const exists = db.prepare('SELECT 1 FROM promo_custom_request WHERE reference_no = ?').get(candidate);
    if (!exists) return candidate;
  }
  return `YZ-${stamp}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

function parseRequestTypes(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function rowToItem(row: any) {
  return {
    id: row.id,
    referenceNo: row.reference_no,
    name: row.name,
    identity: row.identity,
    email: row.email,
    phone: row.phone || '',
    wechat: row.wechat || '',
    website: row.website || '',
    preferredContact: row.preferred_contact || 'email',
    requestTypes: parseRequestTypes(row.request_types_json),
    description: row.description,
    currentFlow: row.current_flow || '',
    budget: row.budget || 'undecided',
    timeline: row.timeline || 'flexible',
    status: row.status || 'new',
    adminNote: row.admin_note || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    contactedAt: row.contacted_at || null,
    closedAt: row.closed_at || null,
  };
}

router.post('/custom-requests', (req: Request, res: Response) => {
  const body = req.body || {};
  if (readString(body.hpField)) {
    res.json({
      ok: true,
      item: {
        id: '',
        referenceNo: 'YZ-IGNORED',
        status: 'new',
        createdAt: Date.now(),
      },
    });
    return;
  }

  const limit = consumeRateLimit(clientIp(req));
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfter));
    res.status(429).json({ error: `提交过于频繁，请在 ${Math.ceil(limit.retryAfter / 60)} 分钟后再试` });
    return;
  }

  const validated = validateSubmission(body);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error, errors: validated.errors });
    return;
  }

  const input = validated.value;
  const id = crypto.randomUUID();
  const now = Date.now();
  const referenceNo = createReferenceNo(now);
  const ip = clientIp(req);
  const userAgent = readString(req.headers['user-agent']).slice(0, 500) || null;

  try {
    db.prepare(
      `INSERT INTO promo_custom_request
       (id, reference_no, name, identity, email, phone, wechat, website, preferred_contact,
        request_types_json, description, current_flow, budget, timeline, status, ip_address,
        user_agent, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?)`,
    ).run(
      id,
      referenceNo,
      input.name,
      input.identity,
      input.email,
      input.phone,
      input.wechat,
      input.website,
      input.preferredContact,
      JSON.stringify(input.requestTypes),
      input.description,
      input.currentFlow,
      input.budget,
      input.timeline,
      ip,
      userAgent,
      now,
      now,
    );
  } catch (error) {
    console.error('[promo] 保存定制需求失败:', error instanceof Error ? error.message : String(error));
    res.status(500).json({ error: '提交失败，请稍后重试或直接发送邮件至 yhfysun@gmail.com' });
    return;
  }

  const row = db.prepare('SELECT * FROM promo_custom_request WHERE id = ?').get(id);
  res.json({ ok: true, item: rowToItem(row) });
});

router.get('/custom-requests/admin/list', authMiddleware, requirePlatformAdmin, (req: Request, res: Response) => {
  const status = readString(req.query.status);
  const rows = status && STATUSES.has(status)
    ? db.prepare('SELECT * FROM promo_custom_request WHERE status = ? ORDER BY created_at DESC LIMIT 500').all(status)
    : db.prepare('SELECT * FROM promo_custom_request ORDER BY created_at DESC LIMIT 500').all();
  const countRows = db.prepare(
    'SELECT status, COUNT(*) AS count FROM promo_custom_request GROUP BY status',
  ).all() as Array<{ status: string; count: number }>;
  const counts: Record<string, number> = {
    total: 0,
    new: 0,
    contacted: 0,
    proposal: 0,
    closed: 0,
  };
  for (const row of countRows) {
    const count = Number(row.count || 0);
    counts.total += count;
    if (row.status in counts) counts[row.status] = count;
  }
  res.json({ requests: (rows as any[]).map(rowToItem), counts });
});

router.patch('/custom-requests/admin/:id', authMiddleware, requirePlatformAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id || '');
  const existing = db.prepare('SELECT * FROM promo_custom_request WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '定制需求不存在' });
    return;
  }

  const body = req.body || {};
  const updates: string[] = [];
  const values: unknown[] = [];
  const now = Date.now();

  if (body.status !== undefined) {
    const status = readString(body.status);
    if (!STATUSES.has(status)) {
      res.status(400).json({ error: '处理状态不正确' });
      return;
    }
    let contactedAt = existing.contacted_at || null;
    let closedAt = existing.closed_at || null;
    if (status === 'new') {
      contactedAt = null;
      closedAt = null;
    } else if (status === 'closed') {
      contactedAt = contactedAt || now;
      closedAt = now;
    } else {
      contactedAt = contactedAt || now;
      closedAt = null;
    }
    updates.push('status = ?', 'contacted_at = ?', 'closed_at = ?');
    values.push(status, contactedAt, closedAt);
  }

  if (body.adminNote !== undefined) {
    const note = readString(body.adminNote);
    if (note.length > 2000) {
      res.status(400).json({ error: '内部备注不能超过 2000 个字符' });
      return;
    }
    updates.push('admin_note = ?');
    values.push(note || null);
  }

  if (!updates.length) {
    res.status(400).json({ error: '没有可更新的内容' });
    return;
  }

  updates.push('updated_at = ?');
  values.push(now, id);
  db.prepare(`UPDATE promo_custom_request SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  res.json({ item: rowToItem(db.prepare('SELECT * FROM promo_custom_request WHERE id = ?').get(id)) });
});

function hashVisitorToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function visitorTokenMatches(storedHash: string, token: string): boolean {
  if (!storedHash || !token) return false;
  const candidate = hashVisitorToken(token);
  if (candidate.length !== storedHash.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(storedHash));
  } catch {
    return false;
  }
}

function visitorTokenFromRequest(req: Request): string {
  const raw = req.headers['x-promo-session-token'];
  if (Array.isArray(raw)) return String(raw[0] || '').trim();
  return String(raw || '').trim();
}

function rowToSupportMessage(row: any) {
  const agentType: PromoAgentType | '' = isPromoSupportAgentType(row.agent_type)
    ? row.agent_type
    : '';
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    agentType,
    agentName: agentType ? promoSupportAgentMeta(agentType).name : '',
    content: row.content,
    model: row.model || '',
    tokens: Number(row.tokens || 0),
    createdAt: row.created_at,
  };
}

function rowToSupportSession(row: any) {
  const agentType: PromoAgentType | 'auto' = isPromoSupportAgentType(row.agent_type)
    ? row.agent_type
    : 'auto';
  return {
    id: row.id,
    agentType,
    agentName: agentType === 'auto' ? '' : promoSupportAgentMeta(agentType).name,
    title: row.title || '在线咨询',
    pageUrl: row.page_url || '',
    status: row.status || 'open',
    adminNote: row.admin_note || '',
    model: row.model || '',
    summary: row.summary || '',
    intentLevel: row.intent_level || 'unknown',
    intentReason: row.intent_reason || '',
    nextAction: row.next_action || '',
    recommendedServices: parseRequestTypes(row.recommended_services_json),
    visitorIp: row.visitor_ip || '',
    userAgent: row.user_agent || '',
    messageCount: Number(row.message_count || 0),
    lastMessage: row.last_message || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    contactedAt: row.contacted_at || null,
    closedAt: row.closed_at || null,
  };
}

function supportMessages(sessionId: string, limit = 5000) {
  return (db.prepare(
    `SELECT * FROM promo_support_message
     WHERE session_id = ?
     ORDER BY created_at ASC, rowid ASC
     LIMIT ?`,
  ).all(sessionId, limit) as any[]).map(rowToSupportMessage);
}

router.post('/support/sessions', (req: Request, res: Response) => {
  const ip = clientIp(req);
  const limit = consumeRateLimit(`promo-support-session:${ip}`, 12, RATE_WINDOW_MS);
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfter));
    res.status(429).json({ error: '创建咨询会话过于频繁，请稍后再试或直接发送邮件至 yhfysun@gmail.com' });
    return;
  }
  const id = crypto.randomUUID();
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const pageUrl = readString(req.body?.pageUrl).slice(0, 500) || null;
  const userAgent = readString(req.headers['user-agent']).slice(0, 500) || null;
  const greetingId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO promo_support_session
     (id, visitor_token_hash, agent_type, title, page_url, status, visitor_ip, user_agent, created_at, updated_at)
     VALUES (?, ?, 'auto', '', ?, 'open', ?, ?, ?, ?)`,
  ).run(id, hashVisitorToken(token), pageUrl, ip, userAgent, now, now);
  db.prepare(
    `INSERT INTO promo_support_message (id, session_id, role, agent_type, content, model, tokens, created_at)
     VALUES (?, ?, 'assistant', '', ?, '', 0, ?)`,
  ).run(greetingId, id, PROMO_SUPPORT_GREETING, now);
  const session = db.prepare('SELECT * FROM promo_support_session WHERE id = ?').get(id) as any;
  res.json({
    ok: true,
    session: rowToSupportSession(session),
    token,
    messages: supportMessages(id),
  });
});

router.get('/support/sessions/:id', (req: Request, res: Response) => {
  const session = db.prepare('SELECT * FROM promo_support_session WHERE id = ?').get(req.params.id) as any;
  if (!session) {
    res.status(404).json({ error: '咨询会话不存在' });
    return;
  }
  if (!visitorTokenMatches(session.visitor_token_hash, visitorTokenFromRequest(req))) {
    res.status(403).json({ error: '无权查看该咨询会话' });
    return;
  }
  res.json({
    ok: true,
    session: rowToSupportSession(session),
    messages: supportMessages(session.id),
  });
});

router.post('/support/sessions/:id/messages', async (req: Request, res: Response) => {
  const session = db.prepare('SELECT * FROM promo_support_session WHERE id = ?').get(req.params.id) as any;
  if (!session) {
    res.status(404).json({ error: '咨询会话不存在' });
    return;
  }
  if (!visitorTokenMatches(session.visitor_token_hash, visitorTokenFromRequest(req))) {
    res.status(403).json({ error: '无权向该咨询会话发送消息' });
    return;
  }
  if (session.status === 'closed') {
    res.status(409).json({ error: '该咨询会话已结束，请重新发起咨询或发送邮件至 yhfysun@gmail.com' });
    return;
  }
  const content = readString(req.body?.content);
  if (!content) {
    res.status(400).json({ error: '请先输入需求内容' });
    return;
  }
  if (content.length > 1000) {
    res.status(400).json({ error: '单条消息不能超过 1000 个字符' });
    return;
  }
  const ip = clientIp(req);
  const limit = consumeRateLimit(`promo-support-message:${session.id}:${ip}`, 24, RATE_WINDOW_MS);
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfter));
    res.status(429).json({ error: '消息发送过于频繁，请稍后再试' });
    return;
  }

  const now = Date.now();
  const userMessageId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO promo_support_message (id, session_id, role, agent_type, content, model, tokens, created_at)
     VALUES (?, ?, 'user', '', ?, '', 0, ?)`,
  ).run(userMessageId, session.id, content, now);

  const recentRows = db.prepare(
    `SELECT role, agent_type, content FROM promo_support_message
     WHERE session_id = ?
     ORDER BY created_at DESC, rowid DESC
     LIMIT 18`,
  ).all(session.id) as Array<{ role: 'user' | 'assistant'; agent_type?: string; content: string }>;
  const history: PromoSalesHistoryMessage[] = recentRows
    .reverse()
    .filter((row) => row.role === 'user' || row.role === 'assistant')
    .map((row) => ({
      role: row.role,
      content: row.content,
      ...(isPromoSupportAgentType(row.agent_type) ? { agentType: row.agent_type } : {}),
    }));

  const agentType = routePromoSupportAgent(content, history);
  const reply = await generatePromoAgentReply(agentType, history);
  const assistantAt = Math.max(Date.now(), now + 1);
  const assistantMessageId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO promo_support_message (id, session_id, role, agent_type, content, model, tokens, created_at)
     VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?)`,
  ).run(
    assistantMessageId,
    session.id,
    agentType,
    reply.content,
    reply.model || null,
    reply.tokens || 0,
    assistantAt,
  );
  db.prepare(
    `UPDATE promo_support_session
     SET updated_at = ?, agent_type = ?, model = ?, title = CASE WHEN title = '' THEN ? ELSE title END,
         summary = ?, intent_level = ?, intent_reason = ?, next_action = ?, recommended_services_json = ?
     WHERE id = ?`,
  ).run(
    assistantAt,
    agentType,
    reply.model || null,
    content.slice(0, 80),
    reply.summary,
    reply.intentLevel,
    reply.intentReason,
    reply.nextAction,
    JSON.stringify(reply.recommendedServices || []),
    session.id,
  );

  const userMessage = db.prepare('SELECT * FROM promo_support_message WHERE id = ?').get(userMessageId);
  const assistantMessage = db.prepare('SELECT * FROM promo_support_message WHERE id = ?').get(assistantMessageId);
  res.json({
    ok: true,
    userMessage: rowToSupportMessage(userMessage),
    assistantMessage: rowToSupportMessage(assistantMessage),
    routedAgentType: agentType,
    routedAgentName: promoSupportAgentMeta(agentType).name,
    fallback: reply.fallback,
  });
});

router.get('/support/admin/list', authMiddleware, requirePlatformAdmin, (req: Request, res: Response) => {
  const status = readString(req.query.status);
  const rawAgentType = readString(req.query.agentType);
  const agentType = isPromoSupportAgentType(rawAgentType) ? rawAgentType : '';
  const clauses = [
    "EXISTS (SELECT 1 FROM promo_support_message um WHERE um.session_id = s.id AND um.role = 'user')",
  ];
  const params: unknown[] = [];
  if (status && SUPPORT_STATUSES.has(status)) {
    clauses.push('s.status = ?');
    params.push(status);
  }
  if (agentType) {
    clauses.push('s.agent_type = ?');
    params.push(agentType);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(
    `SELECT s.*,
       (SELECT COUNT(*) FROM promo_support_message m WHERE m.session_id = s.id) AS message_count,
       (SELECT m.content FROM promo_support_message m WHERE m.session_id = s.id
          ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_message
     FROM promo_support_session s
     ${where}
     ORDER BY s.updated_at DESC
     LIMIT 300`,
  ).all(...params) as any[];
  const countClauses = [
    "EXISTS (SELECT 1 FROM promo_support_message um WHERE um.session_id = s.id AND um.role = 'user')",
  ];
  const countParams: unknown[] = [];
  if (agentType) {
    countClauses.push('s.agent_type = ?');
    countParams.push(agentType);
  }
  const countRows = db.prepare(
    `SELECT s.status, COUNT(*) AS count
     FROM promo_support_session s
     WHERE ${countClauses.join(' AND ')}
     GROUP BY s.status`,
  ).all(...countParams) as Array<{ status: string; count: number }>;
  const counts: Record<string, number> = { total: 0, open: 0, contacted: 0, qualified: 0, closed: 0 };
  for (const row of countRows) {
    const count = Number(row.count || 0);
    counts.total += count;
    if (row.status in counts) counts[row.status] = count;
  }
  const agentCountRows = db.prepare(
    `SELECT s.agent_type, COUNT(*) AS count
     FROM promo_support_session s
     WHERE EXISTS (SELECT 1 FROM promo_support_message um WHERE um.session_id = s.id AND um.role = 'user')
     GROUP BY s.agent_type`,
  ).all() as Array<{ agent_type: string | null; count: number }>;
  const agentCounts: Record<PromoAgentType | 'auto' | 'total', number> = {
    total: 0,
    service: 0,
    sales: 0,
    auto: 0,
  };
  for (const row of agentCountRows) {
    const count = Number(row.count || 0);
    agentCounts.total += count;
    const key: PromoAgentType | 'auto' = row.agent_type === 'service'
      ? 'service'
      : row.agent_type === 'sales'
        ? 'sales'
        : 'auto';
    agentCounts[key] += count;
  }
  res.json({ sessions: rows.map(rowToSupportSession), counts, agentCounts });
});

router.get('/support/admin/:id', authMiddleware, requirePlatformAdmin, (req: Request, res: Response) => {
  const session = db.prepare('SELECT * FROM promo_support_session WHERE id = ?').get(req.params.id) as any;
  if (!session) {
    res.status(404).json({ error: '咨询会话不存在' });
    return;
  }
  const messageRow = db.prepare(
    'SELECT COUNT(*) AS message_count FROM promo_support_message WHERE session_id = ?',
  ).get(session.id) as { message_count: number } | undefined;
  res.json({
    session: rowToSupportSession({ ...session, message_count: messageRow?.message_count || 0 }),
    messages: supportMessages(session.id),
  });
});

router.patch('/support/admin/:id', authMiddleware, requirePlatformAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id || '');
  const existing = db.prepare('SELECT * FROM promo_support_session WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '咨询会话不存在' });
    return;
  }
  const body = req.body || {};
  const updates: string[] = [];
  const values: unknown[] = [];
  const now = Date.now();
  if (body.status !== undefined) {
    const status = readString(body.status);
    if (!SUPPORT_STATUSES.has(status)) {
      res.status(400).json({ error: '处理状态不正确' });
      return;
    }
    let contactedAt = existing.contacted_at || null;
    let closedAt = existing.closed_at || null;
    if (status === 'open') {
      contactedAt = null;
      closedAt = null;
    } else if (status === 'closed') {
      contactedAt = contactedAt || now;
      closedAt = now;
    } else {
      contactedAt = contactedAt || now;
      closedAt = null;
    }
    updates.push('status = ?', 'contacted_at = ?', 'closed_at = ?');
    values.push(status, contactedAt, closedAt);
  }
  if (body.adminNote !== undefined) {
    const note = readString(body.adminNote);
    if (note.length > 2000) {
      res.status(400).json({ error: '内部备注不能超过 2000 个字符' });
      return;
    }
    updates.push('admin_note = ?');
    values.push(note || null);
  }
  if (!updates.length) {
    res.status(400).json({ error: '没有可更新的内容' });
    return;
  }
  updates.push('updated_at = ?');
  values.push(now, id);
  db.prepare(`UPDATE promo_support_session SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  const row = db.prepare(
    `SELECT s.*,
       (SELECT COUNT(*) FROM promo_support_message m WHERE m.session_id = s.id) AS message_count,
       (SELECT m.content FROM promo_support_message m WHERE m.session_id = s.id
          ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_message
     FROM promo_support_session s WHERE s.id = ?`,
  ).get(id);
  res.json({ session: rowToSupportSession(row) });
});

export default router;

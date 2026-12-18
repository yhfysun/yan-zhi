/**
 * browser-assist.ts — P1b 手机接力票据 + WS 帧
 *
 * 能力：
 * 1. POST /tickets — 创建接力票据（一次性、TTL、scope、绑定 tabId）
 * 2. GET  /t/:token — 手机页入口（返回 HTML 或重定向到 /assist/:token）
 * 3. WS   /ws?token= — 双向通道（下行截图帧，上行 code/done）
 *
 * 票据语义参照 sec-lab-tools/approvals.ts（一次性 nonce + 过期即焚）。
 */
import { Router, Request, Response } from 'express';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { createLogger } from '../services/logger.js';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';

const logger = createLogger('assist');
const router = Router();

// ── Ticket Store (in-memory, production could back with SQLite) ─────────────

interface AssistTicket {
  token: string;
  convId: string;
  tabId: string;
  scope: 'view' | 'code' | 'confirm';
  ttlMs: number;
  createdAt: number;
  expiresAt: number;
  consumed: boolean;
  ws: WebSocket | null;
  codeValue: string | null;
  done: boolean;
}

const tickets = new Map<string, AssistTicket>();
const MAX_TTL_MS = 60 * 60 * 1000; // 1 hour

function createTicket(params: { convId: string; tabId: string; scope: string; ttl?: number }): AssistTicket {
  const token = crypto.randomBytes(24).toString('hex');
  const ttlMs = Math.min(params.ttl || 10 * 60 * 1000, MAX_TTL_MS);
  const now = Date.now();
  const ticket: AssistTicket = {
    token,
    convId: params.convId,
    tabId: params.tabId,
    scope: (params.scope === 'view' || params.scope === 'code' || params.scope === 'confirm') ? params.scope as any : 'confirm',
    ttlMs,
    createdAt: now,
    expiresAt: now + ttlMs,
    consumed: false,
    ws: null,
    codeValue: null,
    done: false,
  };
  tickets.set(token, ticket);
  // Auto-cleanup on expiry
  setTimeout(() => { if (tickets.has(token)) expireTicket(token); }, ttlMs);
  return ticket;
}

function expireTicket(token: string) {
  const t = tickets.get(token);
  if (t) {
    if (t.ws) { try { t.ws.close(); } catch { /* ignore */ } }
    tickets.delete(token);
  }
}

// ── Routes ──────────────────────────────────────────────────────────────────

// Create ticket (called by pageAgent / task manager)
router.post('/tickets', authMiddleware, (req: Request, res: Response) => {
  const { convId, tabId, scope = 'confirm', ttl } = req.body || {};
  if (!convId || !tabId) { res.status(400).json({ error: 'convId and tabId required' }); return; }
  const owned = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?')
    .get(String(convId), req.user!.userId);
  if (!owned) { res.status(404).json({ error: '会话不存在或不属于当前用户' }); return; }
  const ticket = createTicket({ convId, tabId, scope, ttl: Number(ttl) });
  // Return the URL the user can open on their phone (LAN-based)
  const host = req.headers.host || '127.0.0.1:3001';
  const url = `http://${host}/api/browser/assist/t/${ticket.token}`;
  res.json({ data: { token: ticket.token, url, expiresAt: ticket.expiresAt, scope: ticket.scope } });
});

// Check ticket status (agent polls this for code/done signal)
router.get('/tickets/:token/status', (req: Request, res: Response) => {
  const t = tickets.get(req.params.token);
  if (!t) { res.status(404).json({ error: 'ticket not found or expired' }); return; }
  if (Date.now() > t.expiresAt) { res.status(410).json({ error: 'expired' }); return; }
  res.json({ data: { scope: t.scope, codeValue: t.codeValue, done: t.done, wsConnected: !!t.ws } });
});

// Receive frame from desktop capture loop and forward to phone
router.post('/tickets/:token/frame', (req: Request, res: Response) => {
  const t = tickets.get(req.params.token);
  if (!t) { res.status(404).json({ error: 'ticket not found or expired' }); return; }
  const { jpegBase64 } = req.body || {};
  if (jpegBase64 && t.ws && t.ws.readyState === 1) {
    try { t.ws.send(JSON.stringify({ type: 'frame', data: jpegBase64 })); } catch { /* ignore */ }
  }
  res.json({ ok: true, sent: !!(t.ws && t.ws.readyState === 1) });
});

// Consume ticket (one-time: mark done, return signal, invalidate)
router.post('/tickets/:token/consume', (req: Request, res: Response) => {
  const t = tickets.get(req.params.token);
  if (!t) { res.status(404).json({ error: 'ticket not found or expired' }); return; }
  if (t.consumed) { res.status(409).json({ error: 'ticket already consumed' }); return; }
  t.consumed = true;
  const result = { codeValue: t.codeValue, done: t.done };
  expireTicket(req.params.token);
  res.json({ data: result });
});

// Mobile page entry (serves a minimal HTML shell or redirects)
router.get('/t/:token', (req: Request, res: Response) => {
  const t = tickets.get(req.params.token);
  if (!t) { res.status(404).send('<h2>链接无效或已过期</h2>'); return; }
  if (Date.now() > t.expiresAt) { res.status(410).send('<h2>链接已过期</h2>'); return; }
  // Serve the SPA route (browser handles /assist/:token)
  res.redirect(`/assist/${req.params.token}`);
});

// ── WebSocket for frame streaming + user input ──────────────────────────────

let wss: WebSocketServer | null = null;

/**
 * 由 index.ts 的唯一 upgrade 分发器调用，本模块不再自行注册 httpServer.on('upgrade')。
 * 返回 false 表示不是本模块路径；返回 true 表示已认领（成功升级或已拒绝并销毁）。
 */
function handleAssistUpgrade(req: any, socket: any, head: Buffer): boolean {
  const url = new URL(req.url || '', `http://${req.headers?.host || 'localhost'}`);
  if (url.pathname !== '/api/browser/assist/ws') return false;
  const token = url.searchParams.get('token');
  const t = token ? tickets.get(token) : null;
  if (!t || t.consumed || Date.now() > t.expiresAt) {
    try { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); } catch { /* 对端已断 */ }
    socket.destroy();
    return true;
  }
  if (!wss) wss = new WebSocketServer({ noServer: true });
  wss.handleUpgrade(req, socket, head, (ws) => {
    onAssistConnected(ws, t);
  });
  return true;
}

function onAssistConnected(ws: WebSocket, ticket: AssistTicket) {
  ticket.ws = ws;
  logger.info(`[assist] Phone connected for ticket ${ticket.token.slice(0, 8)}... scope=${ticket.scope}`);

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'code' && ticket.scope === 'code') {
        ticket.codeValue = String(msg.value || '').slice(0, 12);
        logger.info(`[assist] Code received: ${ticket.codeValue?.length} chars`);
      } else if (msg.type === 'done') {
        ticket.done = true;
        logger.info('[assist] User confirmed done');
      }
    } catch { /* ignore */ }
  });

  ws.on('close', () => { ticket.ws = null; });
  ws.on('error', () => { ticket.ws = null; });
}

// Send a screenshot frame to the connected phone
function sendFrame(ticketToken: string, jpegBase64: string) {
  const t = tickets.get(ticketToken);
  if (!t || !t.ws || t.ws.readyState !== 1) return;
  try { t.ws.send(JSON.stringify({ type: 'frame', data: jpegBase64 })); } catch { /* ignore */ }
}

function close() {
  if (wss) { try { wss.close(); } catch { /* ignore */ } }
  for (const token of tickets.keys()) expireTicket(token);
}

export { router, router as default, handleAssistUpgrade, sendFrame, tickets };

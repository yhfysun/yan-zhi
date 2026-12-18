import express, { Router, Request, Response } from 'express';
import { createHmac, createHash, createDecipheriv, timingSafeEqual } from 'node:crypto';
import { v4 as uuid } from 'uuid';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import {
  listImConnectors,
  createImConnector,
  updateImConnector,
  deleteImConnector,
  sendImMessage,
  queueImFileMessage,
  testImConnector,
  listImEvents,
  handleImInbound,
  parseWechatInbound,
  handleWechatInbound,
  handleWechatPersonalInbound,
  runWechatPersonalBridge,
  startFeishuOAuth,
  completeFeishuOAuthCallback,
  getFeishuOAuthStatus,
  disconnectFeishuOAuth,
} from '../services/im.js';
import {
  getImBotProfile,
  ImBotProfileError,
  updateImBotProfile,
} from '../services/im-bot-profile.js';
import {
  readImConnectorConfig,
} from '../services/im-credentials.js';
import {
  ensureImAccessPolicy,
  listImAccessAttempts,
  updateImAccessPolicy,
} from '../services/im-access.js';
import {
  flushImOutboxOnce,
  listImOutbox,
  markImOutboxUncertainSent,
  retryFailedImOutbox,
  retryUncertainImOutbox,
} from '../services/im-outbox.js';
import { listImApprovals } from '../services/im-approval.js';
import {
  createImPairingCode,
  listImPairingCodes,
  revokeImPairingCode,
} from '../services/im-pairing.js';
import { syncDingtalkStreamClients } from '../services/dingtalk-stream.js';
import { syncFeishuStreamClients } from '../services/feishu-stream.js';
import {
  detectOpenclawEnv,
  startInstallJob,
  getInstallJob,
  startLoginSession,
  getLoginStatus,
  sendVerifyCode,
  cancelLoginSession,
  assembleBridge,
  startGateway,
  resolveOpenclawCmd,
} from '../services/openclaw-manager.js';
import { createLogger } from '../services/logger.js';

const logger = createLogger('im');
const router = Router();

// GET /api/im/connectors
router.get('/connectors', authMiddleware, (req: Request, res: Response) => {
  res.json({ data: listImConnectors(req.user!.userId) });
});

// POST /api/im/connectors
router.post('/connectors', authMiddleware, (req: Request, res: Response) => {
  try {
    res.json({ data: createImConnector(req.user!.userId, req.body || {}) });
    void syncDingtalkStreamClients();
    void syncFeishuStreamClients();
  } catch (e: unknown) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// PATCH /api/im/connectors/:id
router.patch('/connectors/:id', authMiddleware, (req: Request, res: Response) => {
  try {
    res.json({ data: updateImConnector(req.user!.userId, req.params.id, req.body || {}) });
    void syncDingtalkStreamClients();
    void syncFeishuStreamClients();
  } catch (e: unknown) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// DELETE /api/im/connectors/:id
router.delete('/connectors/:id', authMiddleware, (req: Request, res: Response) => {
  try {
    deleteImConnector(req.user!.userId, req.params.id);
    void syncDingtalkStreamClients();
    void syncFeishuStreamClients();
    res.json({ ok: true });
  } catch (e: unknown) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/im/connectors/:id/send
router.post('/connectors/:id/send', authMiddleware, async (req: Request, res: Response) => {
  try {
    const result = req.body?.queue === true && req.body?.file
      ? await queueImFileMessage(req.user!.userId, req.params.id, req.body || {})
      : await sendImMessage(req.user!.userId, req.params.id, req.body || {});
    res.json({ data: result });
  } catch (e: unknown) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/im/connectors/:id/test  连通性测试
router.post('/connectors/:id/test', authMiddleware, async (req: Request, res: Response) => {
  try {
    const result = await testImConnector(req.user!.userId, req.params.id);
    res.json({ data: result });
  } catch (e: unknown) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/im/connectors/:id/export —— 显式导出完整配置（含密钥），仅连接器所有者可调用
router.post('/connectors/:id/export', authMiddleware, (req: Request, res: Response) => {
  const row = db.prepare('SELECT * FROM im_connector WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.userId) as any;
  if (!row) { res.status(404).json({ error: '连接器不存在' }); return; }
  res.json({ data: { provider: row.provider, name: row.name, config: readImConnectorConfig(row) } });
});

router.get('/connectors/:id/access', authMiddleware, (req: Request, res: Response) => {
  try {
    res.json({
      data: {
        policy: ensureImAccessPolicy(req.user!.userId, req.params.id),
        attempts: listImAccessAttempts(req.user!.userId, req.params.id),
      },
    });
  } catch (e: unknown) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.patch('/connectors/:id/access', authMiddleware, (req: Request, res: Response) => {
  try {
    res.json({
      data: updateImAccessPolicy(req.user!.userId, req.params.id, req.body || {}),
    });
  } catch (e: unknown) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get('/connectors/:id/pairing-codes', authMiddleware, (req: Request, res: Response) => {
  try {
    res.json({ data: listImPairingCodes(req.user!.userId, req.params.id) });
  } catch (e: unknown) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post('/connectors/:id/pairing-codes', authMiddleware, (req: Request, res: Response) => {
  try {
    const ttlMinutes = Number(req.body?.ttlMinutes) || 10;
    res.json({
      data: createImPairingCode(req.user!.userId, req.params.id, {
        targetKind: req.body?.targetKind === 'group' ? 'group' : 'user',
        targetId: String(req.body?.targetId || ''),
        ttlMs: Math.min(Math.max(ttlMinutes, 1), 60) * 60_000,
        maxAttempts: Number(req.body?.maxAttempts) || 5,
      }),
    });
  } catch (e: unknown) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post(
  '/connectors/:id/pairing-codes/:pairId/revoke',
  authMiddleware,
  (req: Request, res: Response) => {
    try {
      const revoked = revokeImPairingCode(req.user!.userId, req.params.id, req.params.pairId);
      if (!revoked) {
        res.status(404).json({ error: '配对码不存在或已失效' });
        return;
      }
      res.json({ ok: true });
    } catch (e: unknown) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  },
);

router.get('/connectors/:id/outbox', authMiddleware, (req: Request, res: Response) => {
  const connector = db.prepare('SELECT id FROM im_connector WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.userId);
  if (!connector) { res.status(404).json({ error: '连接器不存在' }); return; }
  res.json({
    data: listImOutbox(
      req.user!.userId,
      req.params.id,
      Number(req.query.limit) || 100,
    ),
  });
});

router.post('/outbox/:id/resolve', authMiddleware, (req: Request, res: Response) => {
  const action = String(req.body?.action || '');
  try {
    if (action !== 'mark_sent' && action !== 'retry') {
      res.status(400).json({ error: '操作无效，只支持 mark_sent 或 retry' });
      return;
    }
    const row = action === 'mark_sent'
      ? markImOutboxUncertainSent(
        req.user!.userId,
        req.params.id,
        req.body?.externalMessageId ? String(req.body.externalMessageId) : null,
      )
      : action === 'retry'
        ? retryUncertainImOutbox(req.user!.userId, req.params.id, {
          confirmDuplicate: req.body?.confirmDuplicate === true,
        })
        : null;
    if (!row) {
      res.status(404).json({ error: '待确认消息不存在或已处理' });
      return;
    }
    res.json({ data: row });
  } catch (e: unknown) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post('/outbox/flush', authMiddleware, async (req: Request, res: Response) => {
  try {
    const processed = await flushImOutboxOnce(Number(req.body?.limit) || 20, req.user!.userId);
    res.json({ data: { processed } });
  } catch {
    res.status(500).json({ error: '消息投递失败，请稍后重试' });
  }
});

router.post('/outbox/retry', authMiddleware, async (req: Request, res: Response) => {
  const connectorId = String(req.body?.connectorId || '');
  const connector = db.prepare('SELECT id FROM im_connector WHERE id = ? AND user_id = ?')
    .get(connectorId, req.user!.userId);
  if (!connector) {
    res.status(404).json({ error: '连接器不存在' });
    return;
  }
  try {
    const retried = retryFailedImOutbox(req.user!.userId, connectorId);
    const processed = await flushImOutboxOnce(Number(req.body?.limit) || 20, req.user!.userId);
    res.json({ data: { retried, processed } });
  } catch {
    res.status(500).json({ error: '消息重试失败，请稍后重试' });
  }
});

router.get('/approvals', authMiddleware, (req: Request, res: Response) => {
  res.json({
    data: listImApprovals(req.user!.userId, {
      connectorId: typeof req.query.connectorId === 'string' ? req.query.connectorId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      limit: Number(req.query.limit) || 100,
    }),
  });
});

// GET /api/im/connectors/:id/profile —— 机器人执行配置
router.get('/connectors/:id/profile', authMiddleware, (req: Request, res: Response) => {
  try {
    res.json({ data: getImBotProfile(req.user!.userId, req.params.id) });
  } catch (e: unknown) {
    const status = e instanceof ImBotProfileError && e.code === 'connector_not_found' ? 404 : 400;
    res.status(status).json({
      error: e instanceof Error ? e.message : String(e),
      code: e instanceof ImBotProfileError ? e.code : 'PROFILE_READ_FAILED',
    });
  }
});

// PATCH /api/im/connectors/:id/profile —— 执行配置只影响之后新建的 IM 会话
router.patch('/connectors/:id/profile', authMiddleware, (req: Request, res: Response) => {
  try {
    res.json({ data: updateImBotProfile(req.user!.userId, req.params.id, req.body || {}) });
  } catch (e: unknown) {
    const status = e instanceof ImBotProfileError && e.code === 'connector_not_found' ? 404 : 400;
    res.status(status).json({
      error: e instanceof Error ? e.message : String(e),
      code: e instanceof ImBotProfileError ? e.code : 'PROFILE_UPDATE_FAILED',
    });
  }
});

// ───────── 飞书用户态授权（找人策略对比用） ─────────

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c,
  );
}

function oauthPage(title: string, message: string): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;background:#f6f7f9}
main{background:#fff;padding:32px 40px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.08);max-width:520px}
h1{font-size:18px;margin:0 0 12px}p{margin:0;color:#444;line-height:1.6}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body></html>`;
}

// POST /api/im/connectors/:id/feishu/oauth/start → 返回授权 URL
router.post(
  '/connectors/:id/feishu/oauth/start',
  authMiddleware,
  (req: Request, res: Response) => {
    try {
      const fallback = `${req.protocol}://${req.get('host')}/api/im/feishu/oauth/callback`;
      const redirectUri = String(req.body?.redirectUri || fallback);
      res.json({ data: startFeishuOAuth(req.user!.userId, req.params.id, redirectUri) });
    } catch (e: unknown) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  },
);

// GET /api/im/feishu/oauth/callback?code=&state=  浏览器跳转回来（无登录态，靠 state 绑定）
router.get('/feishu/oauth/callback', async (req: Request, res: Response) => {
  const state = String(req.query.state || '');
  const code = String(req.query.code || '');
  const denied = String(req.query.error_description || req.query.error || '');
  try {
    if (denied) throw new Error(denied);
    if (!state || !code) throw new Error('缺少 state 或 code');
    const data = await completeFeishuOAuthCallback(state, code);
    res.type('html').send(
      oauthPage(
        '飞书授权成功',
        `${data.name ? `${data.name}，` : ''}已获得用户身份凭据，可以关闭此页回到应用。`,
      ),
    );
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(400).type('html').send(oauthPage('飞书授权失败', message));
  }
});

// GET /api/im/connectors/:id/feishu/oauth/status
router.get(
  '/connectors/:id/feishu/oauth/status',
  authMiddleware,
  (req: Request, res: Response) => {
    try {
      res.json({ data: getFeishuOAuthStatus(req.user!.userId, req.params.id) });
    } catch (e: unknown) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  },
);

// POST /api/im/connectors/:id/feishu/oauth/disconnect
router.post(
  '/connectors/:id/feishu/oauth/disconnect',
  authMiddleware,
  (req: Request, res: Response) => {
    try {
      res.json({ data: disconnectFeishuOAuth(req.user!.userId, req.params.id) });
    } catch (e: unknown) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  },
);

// GET /api/im/events  查询入站消息（会话页用）
router.get('/events', authMiddleware, (req: Request, res: Response) => {
  const connectorId = (req.query.connectorId as string) || undefined;
  const since = Number(req.query.since) || 0;
  const limit = Number(req.query.limit) || 200;
  res.json({ data: listImEvents(req.user!.userId, { connectorId, since, limit }) });
});

// POST /api/im/inbound/feishu
router.post('/inbound/feishu', async (req: Request, res: Response) => {
  const body = req.body || {};
  const timestamp = String(req.headers['x-lark-request-timestamp'] || '');
  const nonce = String(req.headers['x-lark-request-nonce'] || '');
  const signature = String(req.headers['x-lark-signature'] || '');
  const encrypt = body.encrypt ? String(body.encrypt) : '';
  const connectors = db.prepare(
    "SELECT * FROM im_connector WHERE provider = 'feishu' AND enabled = 1",
  ).all() as any[];
  if (!connectors.length) {
    res.status(503).json({ error: '尚未启用飞书连接器' });
    return;
  }
  const bodyToken = String(body.token || body.header?.token || '').trim();
  let target: any = null;
  for (const connector of connectors) {
    const config = readImConnectorConfig(connector);
    const token = String(config.verificationToken || config.verification_token || '');
    if (!token) continue;
    const headerMatches = !!timestamp && !!nonce && !!signature
      && safeEqual(feishuSignature(token, timestamp, nonce, encrypt, JSON.stringify(body)), signature);
    const tokenMatches = !!bodyToken && safeEqual(token, bodyToken);
    if (headerMatches || tokenMatches) {
      target = connector;
      break;
    }
  }
  if (!target) {
    res.status(401).json({ error: '飞书签名或 verification token 校验失败' });
    return;
  }
  if (body.type === 'url_verification') {
    res.json({ challenge: body.challenge });
    return;
  }
  void handleImInbound(target.id, target.user_id, 'feishu', body).catch((error) => {
    logger.error('[im] 飞书入站处理异常:', error);
  });
  res.json({ code: 0, msg: 'success' });
});

// GET /api/im/inbound/wechat  企业微信 URL 验证（明文 / 加密两种模式）
router.get('/inbound/wechat', (req: Request, res: Response) => {
  const { msg_signature, timestamp, nonce, echostr } = req.query as Record<string, string>;
  const connectors = findWechatConnectors();
  if (!connectors.length) {
    res.status(503).type('text/plain').send('connector disabled');
    return;
  }
  if (!msg_signature || !timestamp || !nonce || !echostr) {
    res.status(401).send('signature required');
    return;
  }
  for (const connector of connectors) {
    const config = connector.config || {};
    const token = String(config.token || '');
    if (!token) continue;
    const aesKey = String(config.encodingAesKey || config.encodingAESKey || '');
    if (aesKey) {
      if (!safeEqual(wechatMsgSignature(token, timestamp, nonce, echostr), msg_signature)) continue;
      try {
        res.type('text/plain').send(wechatDecrypt(aesKey, echostr));
      } catch {
        res.status(400).send('decrypt failed');
      }
      return;
    }
    if (safeEqual(wechatSignature(token, timestamp, nonce), msg_signature)) {
      res.type('text/plain').send(echostr);
      return;
    }
  }
  res.status(401).send('signature mismatch');
});

// POST /api/im/inbound/wechat  企业微信回调（XML，可能加密），原始 body 读取
router.post(
  '/inbound/wechat',
  express.raw({ type: () => true, limit: '2mb' }),
  (req: Request, res: Response) => {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body || '');
    const connectors = findWechatConnectors();
    if (!connectors.length) {
      res.status(503).type('text/plain').send('connector disabled');
      return;
    }
    const q = req.query as Record<string, string>;
    const timestamp = q.timestamp || xmlTag(raw, 'TimeStamp');
    const nonce = q.nonce || xmlTag(raw, 'Nonce');
    const msgSignature = q.msg_signature || xmlTag(raw, 'MsgSignature');

    // 加密模式：先校验签名（含 Encrypt），再 AES 解密得到内层 XML
    const encrypt = xmlTag(raw, 'Encrypt');
    if (encrypt) {
      if (!timestamp || !nonce || !msgSignature) {
        res.status(401).send('signature required');
        return;
      }
      for (const connector of connectors) {
        const config = connector.config || {};
        const token = String(config.token || '');
        const aesKey = String(config.encodingAesKey || config.encodingAESKey || '');
        if (!token || !aesKey) continue;
        if (!safeEqual(wechatMsgSignature(token, timestamp, nonce, encrypt), msgSignature)) continue;
        try {
          const xml = wechatDecrypt(aesKey, encrypt);
          const parsed = parseWechatInbound(xml);
          void handleWechatInbound(connector.id, connector.user_id, parsed).catch((error) => {
            logger.error('[im] 企业微信入站处理异常:', error);
          });
          saveInboundEvent(connector.id, 'wechat', parsed);
        } catch {
          res.status(400).send('decrypt failed');
          return;
        }
        res.type('text/plain').send('success');
        return;
      }
      res.status(401).send('signature mismatch');
      return;
    }

    // 明文模式：body 即内层 XML
    if (!timestamp || !nonce || !msgSignature) {
      res.status(401).send('signature required');
      return;
    }
    for (const connector of connectors) {
      const config = connector.config || {};
      const token = String(config.token || '');
      if (!token || !safeEqual(wechatSignature(token, timestamp, nonce), msgSignature)) continue;
      if (raw && raw.includes('<xml>')) {
        const parsed = parseWechatInbound(raw);
        void handleWechatInbound(connector.id, connector.user_id, parsed).catch((error) => {
          logger.error('[im] 企业微信入站处理异常:', error);
        });
        saveInboundEvent(connector.id, 'wechat', parsed);
      } else {
        saveInboundEvent(connector.id, 'wechat', {});
      }
      res.type('text/plain').send('success');
      return;
    }
    res.status(401).send('signature mismatch');
  },
);

function findWechatConnectors(): Array<{ id: string; user_id: string; config: Record<string, any> }> {
  const rows = db.prepare(
    "SELECT * FROM im_connector WHERE provider = 'wechat' AND enabled = 1 ORDER BY created_at ASC",
  ).all() as any[];
  return rows.map((row) => ({
    id: row.id,
    user_id: row.user_id,
    config: readImConnectorConfig(row),
  }));
}

function findWechatPersonalByBridgeToken(token: string): any | null {
  const rows = db.prepare(
    "SELECT * FROM im_connector WHERE provider = 'wechat-personal' AND enabled = 1",
  ).all() as any[];
  return rows.find((row) => {
    try {
      return readImConnectorConfig(row)?.bridgeToken === token;
    } catch {
      return false;
    }
  }) || null;
}

// POST /api/im/inbound/wechat-personal  个人微信 ClawBot webhook（JSON）
router.post('/inbound/wechat-personal', (req: Request, res: Response) => {
  const token = String(req.headers['x-bridge-token'] || '');
  if (!token) {
    res.status(401).json({ error: 'missing_bridge_token' });
    return;
  }
  const row = findWechatPersonalByBridgeToken(token);
  if (!row) {
    res.status(401).json({ error: 'invalid_bridge_token' });
    return;
  }
  void handleWechatPersonalInbound(row.id, row.user_id, req.body || {}).catch((error) => {
    logger.error('[im] 个人微信入站处理异常:', error);
  });
  res.json({ code: 0, msg: 'success' });
});

function saveInboundEvent(connectorId: string | undefined, provider: string, body: unknown) {
  db.prepare(
    `INSERT INTO im_inbound_event
      (id, connector_id, provider, external_id, from_user, to_user, content, file_json, raw_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    uuid(),
    connectorId || null,
    provider,
    body && typeof body === 'object' ? String((body as any).event_id || (body as any).MsgId || '') : '',
    body && typeof body === 'object' ? String((body as any).sender?.sender_id?.open_id || (body as any).FromUserName || '') : '',
    body && typeof body === 'object' ? String((body as any).ToUserName || '') : '',
    body && typeof body === 'object' ? extractText(body) : null,
    null,
    JSON.stringify(body || {}),
    Date.now(),
  );
}

function extractText(body: any): string {
  try {
    if (body?.event?.message?.content) return JSON.stringify(body.event.message.content);
    if (body?.Content) return String(body.Content);
    return JSON.stringify(body);
  } catch {
    return String(body);
  }
}

function feishuSignature(token: string, timestamp: string, nonce: string, encrypt: string, body: string) {
  const raw = encrypt ? `${timestamp}\n${nonce}\n${encrypt}\n${body}` : `${timestamp}\n${nonce}\n${body}`;
  return createHmac('sha256', token).update(raw).digest('base64');
}

function wechatSignature(token: string, timestamp: string, nonce: string) {
  return createHash('sha1')
    .update([token, timestamp, nonce].sort().join(''))
    .digest('hex');
}

/** 企业微信加密模式签名：SHA1(sort([token, timestamp, nonce, encrypt])) */
function wechatMsgSignature(token: string, timestamp: string, nonce: string, encrypt: string) {
  return createHash('sha1')
    .update([token, timestamp, nonce, encrypt].sort().join(''))
    .digest('hex');
}

/**
 * 企业微信 AES-256-CBC 解密（官方算法）。
 * EncodingAESKey(43) base64 解码 → 32 字节密钥；IV 取密钥前 16 字节；PKCS7。
 * 明文结构：random(16) + msg_len(4, 大端) + msg + receiveid。
 */
function wechatDecrypt(encodingAesKey: string, encrypt: string): string {
  const key = Buffer.from(encodingAesKey + '=', 'base64');
  const iv = key.subarray(0, 16);
  const decipher = createDecipheriv('aes-256-cbc', key, iv);
  const decrypted = Buffer.concat([decipher.update(Buffer.from(encrypt, 'base64')), decipher.final()]);
  const msgLen = decrypted.readUInt32BE(16);
  return decrypted.toString('utf8', 20, 20 + msgLen);
}

/** 简易 XML 取值（兼容 CDATA） */
function xmlTag(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`);
  const m = xml.match(re);
  return m ? m[1] : '';
}

function safeEqual(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

// ============================================================
// 个人微信（OpenClaw 桥接）同步回调：插件 before_dispatch → 本路由 → AI 回复
// 鉴权走连接器 config.bridgeToken（x-bridge-token 头），不走登录态——
// 调用方是本机 OpenClaw Gateway 进程，不是浏览器。
// ============================================================
router.post('/bridge/wechat-personal', express.json({ limit: '1mb' }), async (req: Request, res: Response) => {
  const token = String(req.headers['x-bridge-token'] || '');
  if (!token) {
    res.status(401).json({ ok: false, error: 'missing_bridge_token' });
    return;
  }
  const row = findWechatPersonalByBridgeToken(token);
  if (!row) {
    res.status(401).json({ ok: false, error: 'invalid_bridge_token' });
    return;
  }
  try {
    const r = await runWechatPersonalBridge(row.id, row.user_id, req.body || {});
    if (r.ok) {
      res.json({ ok: true, reply: r.reply });
    } else {
      res.json({ ok: false, error: r.error, reason: r.reason });
    }
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

// ============================================================
// OpenClaw 托管（个人微信一键化）：环境检测 / 安装 / 扫码 / 桥接装配
// 长任务统一 job 轮询模式，不做 SSE（与现有管理面一致）。
// ============================================================
router.get('/openclaw/status', authMiddleware, async (_req: Request, res: Response) => {
  try {
    res.json({ data: await detectOpenclawEnv() });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post('/openclaw/install', authMiddleware, (_req: Request, res: Response) => {
  res.json({ data: { jobId: startInstallJob() } });
});

router.get('/openclaw/install-job', authMiddleware, (_req: Request, res: Response) => {
  res.json({ data: getInstallJob() });
});

router.post('/openclaw/login/start', authMiddleware, async (_req: Request, res: Response) => {
  try {
    // 复用安装编排得出的 openclaw 命令（未安装则明确报错）
    const env = await detectOpenclawEnv();
    if (!env.openclawVersion) {
      res.status(400).json({ error: 'openclaw 未安装，请先执行一键安装' });
      return;
    }
    res.json(startLoginSession(await resolveOpenclawCmd()));
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get('/openclaw/login/status', authMiddleware, (_req: Request, res: Response) => {
  res.json({ data: getLoginStatus() });
});

router.post('/openclaw/login/verify', authMiddleware, (req: Request, res: Response) => {
  const code = String((req.body || {}).code || '').trim();
  if (!code) {
    res.status(400).json({ error: '缺少验证码' });
    return;
  }
  res.json(sendVerifyCode(code));
});

router.post('/openclaw/login/cancel', authMiddleware, (_req: Request, res: Response) => {
  cancelLoginSession();
  res.json({ ok: true });
});

// 装配桥接：connectorId 必传（读取 bridgeToken），endpoint 由本请求的实际监听端口推导
router.post('/openclaw/bridge/assemble', authMiddleware, async (req: Request, res: Response) => {
  const connectorId = String((req.body || {}).connectorId || '');
  const row = db.prepare('SELECT * FROM im_connector WHERE id = ?').get(connectorId) as any;
  if (!row || row.provider !== 'wechat-personal') {
    res.status(400).json({ error: '连接器不存在或不是个人微信类型' });
    return;
  }
  let bridgeToken = '';
  try {
    bridgeToken = String(readImConnectorConfig(row)?.bridgeToken || '');
  } catch {
    bridgeToken = '';
  }
  if (!bridgeToken) {
    res.status(400).json({ error: '连接器缺少桥接令牌，请先保存连接器' });
    return;
  }
  const logs: string[] = [];
  const log = (l: string) => logs.push(l);
  try {
    const endpoint = `http://127.0.0.1:${req.socket.localPort}/api/im/bridge/wechat-personal`;
    await assembleBridge({ endpoint, token: bridgeToken }, log);
    await startGateway(log);
    res.json({ ok: true, endpoint, logs });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e), logs });
  }
});

export default router;


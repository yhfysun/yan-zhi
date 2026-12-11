// 跨设备剪贴板同步路由（2026-12-10，P0）。
// ------------------------------------------------------------------
// 两类调用方，认证方式与验证码中继同构：
//   · 桌面端主进程 / UI（同源回环）→ authMiddleware（loopback 自动 guest）；
//   · 移动端（跨设备、无登录态）→ 配对令牌（x-pair-token 头 或 ?pairToken= 或 body.pairToken）。
//     令牌与验证码中继共用同一份（getOrCreatePairToken），移动端只需填一次。
// 公开面控制：push 拉取走令牌即可；查看/重置令牌与清空历史只允许本机（authMiddleware）。
import { Router, Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { authMiddleware, optionalAuth } from '../auth.js';
import { getOrCreatePairToken, resetPairToken, verifyPairToken } from '../services/verification-codes.js';
import {
  pushClipboardItem,
  pullClipboardItems,
  latestCursor,
  clearClipboardSync,
  readClipSyncAssetPath,
  onClipboardSyncItem,
  clipSyncAssetsDir,
  type ClipboardSyncPushInput,
} from '../services/clipboard-sync.js';
import { upsertDevice, registerLocalCapability } from '../services/devices.js';

const router = Router();

// 能力登记：设备身份 hello / 局域网发现据此声明本节点支持剪贴板同步
registerLocalCapability('clipboard');

/**
 * 双通道鉴权：配对令牌命中（移动端）或 authMiddleware 通过（本机回环 / 已登录）即放行。
 * 令牌命中时身份恒 guest（本地单用户，与全库 user_id 口径一致）。
 */
function pairOrAuth(req: Request, res: Response, next: NextFunction): void {
  const b = (req.body || {}) as Record<string, unknown>;
  const token = String(req.headers['x-pair-token'] || (req.query as any).pairToken || b.pairToken || '');
  if (token && verifyPairToken(token)) {
    (req as any).user = { userId: 'guest', username: 'guest' };
    next();
    return;
  }
  // 令牌给了但不匹配：明确报错（不静默回落 auth，否则移动端填错令牌会被误判成登录问题）
  if (token) {
    res.status(401).json({ error: '配对令牌无效，请在桌面端「剪贴板 → 跨设备同步」查看令牌' });
    return;
  }
  authMiddleware(req, res, next);
}

/** push 速率限制：同 IP 每分钟 120 次（正常复制频率远低于此，防脚本灌库）。 */
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 120;
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 500) {
    for (const [k, v] of hits) if (!v.some((t) => now - t < RATE_WINDOW_MS)) hits.delete(k);
  }
  return arr.length > RATE_MAX;
}

/** push 前登记设备身份（hello 缺席时 push 也能把设备带上线）。 */
function touchDeviceFromBody(userId: string, body: Record<string, unknown>): void {
  const deviceId = String(body.deviceId || '').trim();
  if (!deviceId) return;
  try {
    upsertDevice(userId, {
      deviceId,
      name: String(body.deviceName || '') || undefined,
      platform: String(body.platform || '') || undefined,
    });
  } catch { /* 设备登记失败不拦推送 */ }
}

/**
 * POST /api/clipboard-sync/push —— 推送一条剪贴板内容。
 * body: { deviceId, deviceName?, platform?, kind: 'text'|'html'|'image',
 *         text?, html?, imageBase64?, sourceApp? }
 */
router.post('/push', pairOrAuth, (req: Request, res: Response) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (rateLimited(ip)) {
    res.status(429).json({ error: '推送过于频繁，请稍后再试' });
    return;
  }
  const b = (req.body || {}) as Record<string, unknown>;
  const userId = (req as any).user?.userId || 'guest';
  try {
    const result = pushClipboardItem(userId, b as unknown as ClipboardSyncPushInput);
    touchDeviceFromBody(userId, b);
    res.json({ ok: true, data: result });
  } catch (e: any) {
    if (e?.sensitive) {
      res.status(403).json({ error: e.message, code: 'SENSITIVE' });
      return;
    }
    res.status(400).json({ error: e?.message || '推送失败' });
  }
});

/**
 * GET /api/clipboard-sync —— 增量拉取（?since=毫秒游标 &limit=，缺省 since=0 拉最近 50 条）。
 * 配对首次接入建议先取 GET /cursor 再拉，避免把整池旧条目灌进本地历史。
 */
router.get('/', pairOrAuth, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  const since = Number((req.query as any).since) || 0;
  const limit = Number((req.query as any).limit) || 50;
  res.json({ data: pullClipboardItems(userId, since, limit) });
});

/** GET /api/clipboard-sync/cursor —— 当前游标（最新一条的 created_at；空池返回 0）。 */
router.get('/cursor', pairOrAuth, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  res.json({ data: { cursor: latestCursor(userId) } });
});

/** GET /api/clipboard-sync/stream —— SSE 实时订阅（心跳 25s 防中间设备断空闲连接）。 */
router.get('/stream', pairOrAuth, (req: Request, res: Response) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  const since = Number((req.query as any).since) || 0;
  const userId = (req as any).user?.userId || 'guest';
  // 订阅前先把 since 之后的存量补一遍（SSE 断线重连不丢条目；since=0 表示只听新条目）
  if (since > 0) {
    try {
      for (const item of pullClipboardItems(userId, since, 200)) {
        res.write(`data: ${JSON.stringify(item)}\n\n`);
      }
    } catch { /* 补发失败只影响这一批 */ }
  }
  const off = onClipboardSyncItem((item) => {
    try { res.write(`data: ${JSON.stringify(item)}\n\n`); } catch { /* 连接已断 */ }
  });
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { /* ignore */ }
  }, 25_000);
  req.on('close', () => {
    clearInterval(heartbeat);
    off();
  });
});

/** GET /api/clipboard-sync/asset/:id —— 同步图片（PNG/JPEG 原字节）。 */
router.get('/asset/:id', pairOrAuth, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  const full = readClipSyncAssetPath(userId, String(req.params.id || ''));
  if (!full) {
    res.status(404).json({ error: '资产不存在或已被清理' });
    return;
  }
  res.setHeader('Content-Type', path.extname(full) === '.png' ? 'image/png' : 'image/jpeg');
  fs.createReadStream(full).pipe(res);
});

/** GET /api/clipboard-sync/pair —— 桌面端查看配对令牌与上报地址（只允许本机/已登录）。 */
router.get('/pair', authMiddleware, (_req: Request, res: Response) => {
  res.json({ data: { token: getOrCreatePairToken(), upstreamPath: '/api/clipboard-sync/push' } });
});

/** POST /api/clipboard-sync/pair/reset —— 重新生成令牌（旧令牌立即失效；验证码中继同步失效）。 */
router.post('/pair/reset', authMiddleware, (_req: Request, res: Response) => {
  res.json({ ok: true, data: { token: resetPairToken() } });
});

/** DELETE /api/clipboard-sync —— 清空同步池与资产（只允许本机/已登录）。 */
router.delete('/', authMiddleware, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  res.json({ ok: true, removed: clearClipboardSync(userId) });
});

/** GET /api/clipboard-sync/health —— 采集端探测同步服务是否可用（顺带看资产目录可写）。 */
router.get('/health', optionalAuth, (_req: Request, res: Response) => {
  let assetsOk = false;
  try {
    fs.accessSync(clipSyncAssetsDir());
    assetsOk = true;
  } catch { assetsOk = false; }
  res.json({ ok: true, assetsOk });
});

export default router;

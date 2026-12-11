// 手机通知进 AI · 路由（2026-12-11，P1）。
// ------------------------------------------------------------------
// 两类调用方，认证与剪贴板同步同构：
//   · 移动端（跨设备、无登录态）→ 配对令牌（x-pair-token / ?pairToken= / body.pairToken）；
//   · 桌面端 / UI（同源回环）→ authMiddleware。
// 公开面控制：ingest 与读取走令牌即可；改过滤配置与清空只允许本机（通知正文是隐私面
// 最大的数据，配置被改就等于绕过白名单）。
import { Router, Request, Response, NextFunction } from 'express';
import { authMiddleware, optionalAuth } from '../auth.js';
import { verifyPairToken } from '../services/verification-codes.js';
import { upsertDevice } from '../services/devices.js';
import {
  ingestNotifications,
  listNotifications,
  clearNotifications,
  getNotificationFilter,
  setNotificationFilter,
  DEFAULT_IM_PACKAGES,
  type NotificationInput,
} from '../services/notifications.js';

const router = Router();

/** 与 clipboard-sync / devices 的 pairOrAuth 同语义（复制一份小中间件，路由文件互不依赖内部实现）。 */
function pairOrAuth(req: Request, res: Response, next: NextFunction): void {
  const b = (req.body || {}) as Record<string, unknown>;
  const token = String(req.headers['x-pair-token'] || (req.query as any).pairToken || b.pairToken || '');
  if (token && verifyPairToken(token)) {
    (req as any).user = { userId: 'guest', username: 'guest' };
    next();
    return;
  }
  if (token) {
    res.status(401).json({ error: '配对令牌无效，请在桌面端「剪贴板 → 跨设备同步」查看令牌' });
    return;
  }
  authMiddleware(req, res, next);
}

/** ingest 速率限制：同 IP 每分钟 60 批（正常通知频率远低于此，防脚本灌库）。 */
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 60;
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

/**
 * POST /api/notifications/ingest —— 批量上报通知（移动端入口）。
 * body: { deviceId, deviceName?, platform?, items: [{ packageName, appName?, title?, body?, postedAt?, replyable? }] }
 */
router.post('/ingest', pairOrAuth, (req: Request, res: Response) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (rateLimited(ip)) {
    res.status(429).json({ error: '上报过于频繁，请稍后再试' });
    return;
  }
  const b = (req.body || {}) as Record<string, unknown>;
  const userId = (req as any).user?.userId || 'guest';
  const deviceId = String(b.deviceId || '').trim();
  if (!deviceId) {
    res.status(400).json({ error: '缺少 deviceId' });
    return;
  }
  const deviceName = String(b.deviceName || deviceId).slice(0, 64);
  try {
    const result = ingestNotifications(userId, deviceId, deviceName, (b.items || []) as NotificationInput[]);
    try {
      upsertDevice(userId, {
        deviceId,
        name: deviceName,
        platform: String(b.platform || '') || undefined,
        capabilities: ['notifications'],
      });
    } catch { /* 设备登记失败不拦上报 */ }
    res.json({ ok: true, data: result });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || '上报失败' });
  }
});

/** GET /api/notifications —— 增量读取（?since=毫秒 &limit=）。 */
router.get('/', pairOrAuth, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  const since = Number((req.query as any).since) || 0;
  const limit = Number((req.query as any).limit) || 50;
  res.json({ data: listNotifications(userId, limit, since) });
});

/** GET /api/notifications/filter —— 过滤配置 + 默认白名单（设置页展示用，只允许本机）。 */
router.get('/filter', authMiddleware, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  res.json({ data: { ...getNotificationFilter(userId), defaults: DEFAULT_IM_PACKAGES } });
});

/** PUT /api/notifications/filter —— 改过滤配置（只允许本机）。 */
router.put('/filter', authMiddleware, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  const b = (req.body || {}) as Record<string, unknown>;
  const next = setNotificationFilter(userId, {
    mode: b.mode as never,
    packages: Array.isArray(b.packages) ? (b.packages as unknown[]).map(String) : undefined,
    enabled: b.enabled !== undefined ? !!b.enabled : undefined,
    aiSummary: b.aiSummary !== undefined ? !!b.aiSummary : undefined,
  });
  res.json({ ok: true, data: next });
});

/** DELETE /api/notifications —— 清空通知镜像（只允许本机）。 */
router.delete('/', authMiddleware, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  res.json({ ok: true, removed: clearNotifications(userId) });
});

/** GET /api/notifications/health —— 采集端探测服务是否可用。 */
router.get('/health', optionalAuth, (_req: Request, res: Response) => {
  res.json({ ok: true });
});

export default router;

// 键鼠边缘穿越（KVM）· 路由（2026-12-11，P2）。
// ------------------------------------------------------------------
// 鉴权与剪贴板 / 通知 / 互传同构：配对令牌或本机 authMiddleware。
// 公开面：input 走令牌即可（设备间互发输入）；改布局只允许本机（布局被改等于把输入引到错设备）。
import { Router, Request, Response, NextFunction } from 'express';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { verifyPairToken } from '../services/verification-codes.js';
import { executionProfileForRequest, isHostedNetworkProfile } from '../execution-profile.js';
import {
  getKvmLayout,
  setKvmLayout,
  routeKvmInput,
  kvmStatus,
  releaseKvm,
} from '../services/kvm.js';
import { startKvmSession, stopKvmSession, kvmSessionState } from '../services/kvm-session.js';

const router = Router();

/** 与其它协同路由的 pairOrAuth 同语义。 */
function pairOrAuth(req: Request, res: Response, next: NextFunction): void {
  const b = (req.body || {}) as Record<string, unknown>;
  const token = String(req.headers['x-pair-token'] || (req.query as any).pairToken || (b && b.pairToken) || '');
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

function localSessionOnly(req: Request, res: Response, next: NextFunction): void {
  const profile = executionProfileForRequest(isLoopbackRequest(req));
  if (!isHostedNetworkProfile(profile)) { next(); return; }
  res.status(403).json({
    error: '网络版禁止在 Web 后端宿主机启动 KVM 捕获/注入代理；请在本机桌面端执行。',
    code: 'HOSTED_LOCAL_SURFACE_DISABLED',
  });
}

/** GET /api/kvm/layout —— 设备布局（设置页「多设备」画布渲染用）。 */
router.get('/layout', pairOrAuth, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  res.json({ data: getKvmLayout(userId) });
});

/** PUT /api/kvm/layout —— 保存布局（只允许本机）。 */
router.put('/layout', authMiddleware, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  const b = (req.body || {}) as Record<string, unknown>;
  const layout = setKvmLayout(userId, (b.devices || []) as any[]);
  res.json({ ok: true, data: layout });
});

/**
 * POST /api/kvm/input —— 转发一条输入事件（捕获端 → 目标设备）。
 * body: { deviceId, deviceName?, event: { t:'move'|'click'|'key', ... } }
 */
router.post('/input', pairOrAuth, (req: Request, res: Response) => {
  const b = (req.body || {}) as Record<string, unknown>;
  const userId = (req as any).user?.userId || 'guest';
  const deviceId = String(b.deviceId || '').trim();
  if (!deviceId) {
    res.status(400).json({ error: '缺少 deviceId' });
    return;
  }
  const r = routeKvmInput(userId, { deviceId, deviceName: String(b.deviceName || '') || undefined }, b.event);
  res.json({ ok: true, data: r });
});

/** GET /api/kvm/status —— 当前穿越状态。 */
router.get('/status', pairOrAuth, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  res.json({ data: kvmStatus(userId) });
});

/** POST /api/kvm/release —— 收回键鼠（取消穿越）。 */
router.post('/release', pairOrAuth, (req: Request, res: Response) => {
  const b = (req.body || {}) as Record<string, unknown>;
  const userId = (req as any).user?.userId || 'guest';
  releaseKvm(userId, String(b.deviceId || ''));
  res.json({ ok: true });
});

/** POST /api/kvm/session/start —— 启动本机 KVM 会话（装低层钩子 + 接收注入）。 */
router.post('/session/start', pairOrAuth, localSessionOnly, async (req: Request, res: Response) => {
  const b = (req.body || {}) as Record<string, unknown>;
  const userId = (req as any).user?.userId || 'guest';
  const deviceId = String(b.deviceId || '').trim();
  if (!deviceId) {
    res.status(400).json({ error: '缺少 deviceId' });
    return;
  }
  const r = await startKvmSession(userId, deviceId, String(b.deviceName || deviceId));
  res.json({ ok: r.ok, data: r });
});

/** POST /api/kvm/session/stop —— 停止会话并收回键鼠。 */
router.post('/session/stop', pairOrAuth, localSessionOnly, async (_req: Request, res: Response) => {
  await stopKvmSession();
  res.json({ ok: true });
});

/** GET /api/kvm/session —— 会话状态。 */
router.get('/session', pairOrAuth, (_req: Request, res: Response) => {
  res.json({ data: kvmSessionState() });
});

export default router;

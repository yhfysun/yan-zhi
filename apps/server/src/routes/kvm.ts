// 键鼠边缘穿越（KVM）· 路由（2026-12-11，P2；2026-12-12 分级鉴权）。
// ------------------------------------------------------------------
// **分级鉴权**（用户决策 2026-12-12）：
//   · KVM 键鼠注入能直接操作被控端桌面 → 高敏感，走 remote-control 已验证的
//     「授权码 → 被控端弹窗确认 → 信任此设备」模型：跨设备调用必须携带
//     remote-control 信任白名单里的 deviceToken（x-device-token 头或 ?deviceToken=）。
//   · 本机回环（桌面端主人自己启用 / 操作）→ 放行，零改动。
//   · 剪贴板 / 通知 / 互传是低敏感高频能力 → 仍用配对令牌（见各自路由的 pairOrAuth）。
// ★ 为什么不能只靠 authMiddleware：guest 模式下它恒放行，配对令牌一旦泄露，
//   任何人都能借 /api/kvm/input 往别的设备注入输入 —— 分级正是为了堵这个面。
import { Router, Request, Response, NextFunction } from 'express';
import { authMiddleware } from '../auth.js';
import { verifyRcDeviceToken, isRemoteControlReady } from '../plugins/remote-control.js';
import {
  getKvmLayout,
  setKvmLayout,
  routeKvmInput,
  kvmStatus,
  releaseKvm,
} from '../services/kvm.js';
import { startKvmSession, stopKvmSession, kvmSessionState } from '../services/kvm-session.js';

const router = Router();

function isLoopback(req: Request): boolean {
  const ip = String(req.ip || req.socket?.remoteAddress || '');
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

/**
 * KVM 高敏感鉴权：
 *   带 deviceToken → 校验 remote-control 信任白名单（命中放行，未命中 401）
 *   无 deviceToken → 仅本机回环放行；跨设备一律 403（不静默回落成 guest）
 */
function kvmAuth(req: Request, res: Response, next: NextFunction): void {
  const token = String(req.headers['x-device-token'] || (req.query as any).deviceToken || '');
  if (token) {
    const entry = verifyRcDeviceToken(token);
    if (!entry) {
      res.status(401).json({
        error: '设备令牌无效或该设备未被信任 —— 请在桌面端「远控 → 信任设备」用授权码完成配对',
        code: 'KVM_UNTRUSTED',
      });
      return;
    }
    (req as any).user = { userId: 'guest', username: 'guest' };
    (req as any).kvmDevice = entry;
    next();
    return;
  }
  if (!isLoopback(req)) {
    res.status(403).json({
      error: '跨设备 KVM 操作必须携带受信任的设备令牌（remote-control 授权码配对后签发）',
      code: 'KVM_TOKEN_REQUIRED',
      remoteControlReady: isRemoteControlReady(),
    });
    return;
  }
  authMiddleware(req, res, next);
}

/** GET /api/kvm/layout —— 设备布局（设置页「多设备」画布渲染用；仅本机）。 */
router.get('/layout', authMiddleware, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  res.json({ data: getKvmLayout(userId) });
});

/** PUT /api/kvm/layout —— 保存布局（仅本机：布局被改等于把输入引到错设备）。 */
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
router.post('/input', kvmAuth, (req: Request, res: Response) => {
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
router.get('/status', kvmAuth, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  res.json({ data: kvmStatus(userId) });
});

/** POST /api/kvm/release —— 收回键鼠（取消穿越）。 */
router.post('/release', kvmAuth, (req: Request, res: Response) => {
  const b = (req.body || {}) as Record<string, unknown>;
  const userId = (req as any).user?.userId || 'guest';
  releaseKvm(userId, String(b.deviceId || ''));
  res.json({ ok: true });
});

/** POST /api/kvm/session/start —— 启动本机 KVM 会话（装低层钩子 + 接收注入）。 */
router.post('/session/start', kvmAuth, async (req: Request, res: Response) => {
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
router.post('/session/stop', kvmAuth, async (_req: Request, res: Response) => {
  await stopKvmSession();
  res.json({ ok: true });
});

/** GET /api/kvm/session —— 会话状态。 */
router.get('/session', kvmAuth, (_req: Request, res: Response) => {
  res.json({ data: kvmSessionState() });
});

export default router;

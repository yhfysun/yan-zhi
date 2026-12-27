// 跨设备协同 · 设备路由（2026-12-10）。
// hello 登记（移动端/桌面端自报身份）+ 设备列表（设置页「多设备」展示）。
// 鉴权与剪贴板同步同构：hello 走双通道（令牌/本机），列表只允许本机（令牌持有者
// 能推数据已经够用，看设备清单是本机主人视角的能力）。
import { Router, Request, Response, NextFunction } from 'express';
import { authMiddleware } from '../auth.js';
import { verifyPairToken } from '../services/verification-codes.js';
import { upsertDevice, listDevices, localIdentity } from '../services/devices.js';
import { shellBridgeCoverage } from '../services/device-execution.js';

const router = Router();

/** 与 clipboard-sync 的 pairOrAuth 同语义（复制一份小中间件，两个路由文件不互相依赖内部实现）。 */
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

/**
 * GET /api/devices/hello —— 本机身份（**免鉴权**，局域网发现用）。
 * 只回本机身份，不含任何用户数据：暴露面 = 主机名 + 随机 deviceId + 能力集，
 * 这正是 lan-nodes 需要的判据；敏感信息一律不在这里。
 */
router.get('/hello', (_req: Request, res: Response) => {
  res.json({ ok: true, data: localIdentity() });
});

/**
 * POST /api/devices/hello —— 设备身份登记/心跳。
 * body: { deviceId, name?, platform?, capabilities?, pairToken? }
 */
router.post('/hello', pairOrAuth, (req: Request, res: Response) => {
  const b = (req.body || {}) as Record<string, unknown>;
  const userId = (req as any).user?.userId || 'guest';
  try {
    const device = upsertDevice(userId, {
      deviceId: String(b.deviceId || ''),
      name: String(b.name || '') || undefined,
      platform: String(b.platform || '') || undefined,
      capabilities: Array.isArray(b.capabilities) ? b.capabilities.map(String) : undefined,
    });
    res.json({ ok: true, data: device });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || '设备登记失败' });
  }
});

/** GET /api/devices/shell-bridge —— 壳端能力桥覆盖矩阵（模式 × 能力 × 工具）。 */
router.get('/shell-bridge', authMiddleware, (_req: Request, res: Response) => {
  res.json({ data: shellBridgeCoverage() });
});

/** GET /api/devices —— 设备列表（本机视角）。 */
router.get('/', authMiddleware, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  res.json({ data: listDevices(userId) });
});

export default router;

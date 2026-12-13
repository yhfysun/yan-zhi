// 跨设备文件互传 · 路由（2026-12-11，P1）。
// ------------------------------------------------------------------
// 鉴权与剪贴板 / 通知同构：配对令牌（移动端）或 authMiddleware（本机）。
// 分片走 raw body（不是 JSON）—— 全局 express.json 只解析 application/json，
// 二进制分片在路由级用 express.raw 读取。
import { Router, Request, Response, NextFunction } from 'express';
import express from 'express';
import { authMiddleware } from '../auth.js';
import { verifyPairToken } from '../services/verification-codes.js';
import {
  createOffer,
  writeChunk,
  readChunk,
  acceptTransfer,
  cancelTransfer,
  listTransfers,
  TRANSFER_CHUNK_SIZE,
  TRANSFER_MAX_SIZE,
} from '../services/transfer.js';

const router = Router();

/** 与 clipboard-sync / notifications 的 pairOrAuth 同语义。 */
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

/** POST /api/transfer/offer —— 声明一次传输（发送端）。 */
router.post('/offer', pairOrAuth, (req: Request, res: Response) => {
  const b = (req.body || {}) as Record<string, unknown>;
  const userId = (req as any).user?.userId || 'guest';
  try {
    const session = createOffer(userId, {
      deviceId: String(b.deviceId || ''),
      deviceName: String(b.deviceName || '') || undefined,
      fileName: String(b.fileName || ''),
      size: Number(b.size),
      hash: String(b.hash || ''),
    });
    res.json({ ok: true, data: { session, chunkSize: TRANSFER_CHUNK_SIZE, maxSize: TRANSFER_MAX_SIZE } });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || '创建传输失败' });
  }
});

/** PUT /api/transfer/:id/chunk/:i —— 上传一个分片（发送端，raw body）。 */
router.put('/:id/chunk/:i', pairOrAuth, express.raw({ limit: '8mb', type: '*/*' }), (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  try {
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
    const r = writeChunk(userId, String(req.params.id || ''), Number(req.params.i), buf);
    res.json({ ok: true, data: r });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || '写分片失败' });
  }
});

/** GET /api/transfer/:id/chunk?i= —— 拉取一个分片（接收端；可并行拉）。 */
router.get('/:id/chunk', pairOrAuth, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  const buf = readChunk(userId, String(req.params.id || ''), Number((req.query as any).i));
  if (!buf) {
    res.status(404).json({ error: '分片不存在或会话已过期' });
    return;
  }
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Length', String(buf.length));
  res.end(buf);
});

/** POST /api/transfer/:id/accept —— 接收端确认完成（服务端流式算 hash 并比对）。 */
router.post('/:id/accept', pairOrAuth, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  try {
    const r = acceptTransfer(userId, String(req.params.id || ''));
    res.json({ ok: true, data: r });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || '确认失败' });
  }
});

/** DELETE /api/transfer/:id —— 取消 / 清理一次传输。 */
router.delete('/:id', pairOrAuth, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  const ok = cancelTransfer(userId, String(req.params.id || ''));
  res.json({ ok, removed: ok ? 1 : 0 });
});

/** GET /api/transfer —— 会话列表。 */
router.get('/', pairOrAuth, (req: Request, res: Response) => {
  const userId = (req as any).user?.userId || 'guest';
  res.json({ data: listTransfers(userId) });
});

export default router;

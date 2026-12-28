import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  createVaultCredential, listVaultCredentials, rotateVaultCredential, deleteVaultCredential,
} from '../services/credential-vault.js';

const router = Router();
router.use(authMiddleware);

// GET /api/vault/credentials —— 列出凭证句柄与元数据（永不返回明文）
router.get('/credentials', (req: Request, res: Response) => {
  res.json({ data: listVaultCredentials(req.user!.userId) });
});

// POST /api/vault/credentials —— 新建凭证（明文提交后立即加密存储，不回显）
router.post('/credentials', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { name, kind, secret, meta } = req.body || {};
  if (!name || !secret) { res.status(400).json({ error: '名称和密钥为必填项' }); return; }
  try {
    const created = createVaultCredential(userId, {
      name: String(name),
      kind: kind ? String(kind) : 'generic',
      secret: String(secret),
      meta: meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {},
    });
    res.json({ data: created });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || String(e) });
  }
});

// POST /api/vault/credentials/:id/rotate —— 轮换密钥（只更新密文）
router.post('/credentials/:id/rotate', (req: Request, res: Response) => {
  const secret = String(req.body?.secret || '');
  if (!secret) { res.status(400).json({ error: '缺少新密钥' }); return; }
  try {
    const updated = rotateVaultCredential(req.user!.userId, req.params.id, secret);
    if (!updated) { res.status(404).json({ error: '凭证不存在' }); return; }
    res.json({ data: updated });
  } catch (e: any) {
    res.status(400).json({ error: e?.message || String(e) });
  }
});

// DELETE /api/vault/credentials/:id —— 删除即「忘掉」
router.delete('/credentials/:id', (req: Request, res: Response) => {
  const ok = deleteVaultCredential(req.user!.userId, req.params.id);
  if (!ok) { res.status(404).json({ error: '凭证不存在' }); return; }
  res.json({ ok: true });
});

export default router;

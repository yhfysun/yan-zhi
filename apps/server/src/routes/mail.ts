// 邮件 · 核心 HTTP 路由（/api/mail）——薄编排层，业务在 mailService / model.js
import { Router } from 'express';
import { authMiddleware } from '../auth.js';
import { mailService } from '../mail/service.js';

const router = Router();
router.use(authMiddleware);
function uid(req: { user?: { userId?: string } }): string { return req.user?.userId || 'local'; }

router.get('/stats', (req, res) => res.json({ ok: true, data: mailService.stats(uid(req)) }));
router.get('/digest', (req, res) => res.json({ ok: true, data: mailService.digest(uid(req)) }));

// 账号
router.get('/accounts', (req, res) => res.json({ ok: true, data: mailService.listAccounts(uid(req)) }));
router.post('/accounts', (req, res) => { const r = mailService.addAccount(uid(req), req.body || {}); res.status(r.ok ? 200 : 400).json(r); });
router.delete('/accounts/:id', (req, res) => res.json(mailService.removeAccount(uid(req), req.params.id)));
router.post('/accounts/:id/sync', async (req, res) => {
  try { const r = await mailService.sync(uid(req), req.params.id, Number(req.body?.limit) || 40); res.status(r.ok ? 200 : 400).json(r); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});

// 消息
router.get('/messages', (req, res) => { const ids = String(req.query.accountIds || '').split(',').map((x) => x.trim()).filter(Boolean); res.json({ ok: true, data: mailService.listMessages(uid(req), { accountIds: ids, category: req.query.category as string, seen: req.query.seen as string, q: req.query.q as string }) }); });
router.get('/messages/:id', (req, res) => res.json({ ok: true, data: mailService.getMessage(uid(req), req.params.id) }));
router.post('/messages/:id/read', (req, res) => res.json(mailService.setSeen(uid(req), req.params.id, !!req.body?.seen)));
router.post('/messages/:id/unsubscribe', async (req, res) => {
  try { const r = await mailService.oneClickUnsub(uid(req), req.params.id); res.json({ ok: !!r.ok, data: r }); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});
router.post('/messages/:id/reply', async (req, res) => {
  try { const r = await mailService.sendReply(uid(req), req.params.id, String(req.body?.text || ''), !!req.body?.toAll); res.json({ ok: !!r.ok, data: r }); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});
router.post('/messages/unsubscribe-batch', async (req, res) => {
  try { const r = await mailService.unsubscribeBatch(uid(req), Array.isArray(req.body?.ids) ? req.body.ids : []); res.json({ ok: !!r.ok, data: r }); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});

export default router;

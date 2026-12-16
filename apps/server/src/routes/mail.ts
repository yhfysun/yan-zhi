// 邮件 · 核心 HTTP 路由（/api/mail）——薄编排层，业务在 mailService / model.js
import { Router } from 'express';
import { authMiddleware } from '../auth.js';
import { mailService } from '../mail/service.js';
import { contactsService } from '../contacts/service.js';

const router = Router();
router.use(authMiddleware);
function uid(req: { user?: { userId?: string } }): string { return req.user?.userId || 'local'; }

router.get('/stats', (req, res) => res.json({ ok: true, data: mailService.stats(uid(req)) }));
router.get('/digest', (req, res) => res.json({ ok: true, data: mailService.digest(uid(req)) }));

// 收件人目录：通讯录 + 邮件历史往来地址 合并（同邮箱以通讯录姓名为准，标注来源与往来次数）
router.get('/recipients', (req, res) => {
  const u = uid(req);
  const hist = mailService.recipientHistory(u);
  const histMap = new Map(hist.map((h) => [h.email, h]));
  const out: { email: string; name: string; count: number; lastTs: number; contact: boolean }[] = [];
  const seen = new Set<string>();
  for (const c of contactsService.list(u).items) {
    for (const e of (c.emails || [])) {
      const k = String(e).toLowerCase();
      if (seen.has(k) || !k.includes('@')) continue;
      seen.add(k);
      const h = histMap.get(k);
      out.push({ email: k, name: c.name || '', count: h ? h.count : 0, lastTs: h ? h.lastTs : 0, contact: true });
    }
  }
  for (const h of hist) { if (seen.has(h.email)) continue; seen.add(h.email); out.push({ email: h.email, name: h.name, count: h.count, lastTs: h.lastTs, contact: false }); }
  out.sort((a, b) => (Number(b.contact) - Number(a.contact)) || (b.count - a.count) || (b.lastTs - a.lastTs));
  res.json({ ok: true, data: { items: out.slice(0, 400) } });
});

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
router.post('/messages/:id/draft', async (req, res) => {
  try { const r = await mailService.composeDraft(uid(req), req.params.id, String(req.body?.tone || '')); res.json({ ok: !!r.ok, data: r }); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});
router.post('/messages/:id/unsubscribe', async (req, res) => {
  try { const r = await mailService.oneClickUnsub(uid(req), req.params.id); res.json({ ok: !!r.ok, data: r }); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});
router.post('/messages/:id/reply', async (req, res) => {
  try { const r = await mailService.sendReply(uid(req), req.params.id, String(req.body?.text || ''), !!req.body?.toAll, String(req.body?.html || '')); res.json({ ok: !!r.ok, data: r }); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});
router.get('/recipients', async (req, res) => {
  try { const r = await mailService.recipients(uid(req), String(req.query?.q || '')); res.json({ ok: !!r.ok, data: r }); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});
router.post('/compose-style', async (req, res) => {
  try { const r = await mailService.composeNewStyle(uid(req), req.body || {}); res.json({ ok: !!r.ok, data: r }); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});
router.post('/send', async (req, res) => {
  try { const r = await mailService.send(uid(req), req.body || {}); res.json({ ok: !!r.ok, data: r }); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});
router.post('/accounts/:id/templates/import', async (req, res) => {
  try { const r = await mailService.syncTemplates(uid(req), req.params.id, String(req.body?.folder || 'Drafts'), Number(req.body?.limit) || 30); res.json({ ok: !!r.ok, data: r }); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});
router.post('/messages/unsubscribe-batch', async (req, res) => {
  try { const r = await mailService.unsubscribeBatch(uid(req), Array.isArray(req.body?.ids) ? req.body.ids : []); res.json({ ok: !!r.ok, data: r }); }
  catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) }); }
});

export default router;

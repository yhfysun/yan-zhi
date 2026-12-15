// 随手记 · 核心 HTTP 路由（/api/ledger）——薄编排层，业务全在 ledgerService
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { ledgerService } from '../ledger/service.js';

const router = Router();
router.use(authMiddleware);

function uid(req: Request): string {
  return (req as { user?: { userId?: string } }).user?.userId || 'local';
}

router.get('/state', (req, res) => res.json({ ok: true, data: ledgerService.getState(uid(req)) }));
router.get('/report', (req, res) => res.json({ ok: true, data: ledgerService.report(uid(req), { month: req.query.month as string }) }));
router.get('/records', (req, res) => res.json({ ok: true, data: ledgerService.records(uid(req), { month: req.query.month, type: req.query.type, category: req.query.category, account: req.query.account, q: req.query.q, order: req.query.order }) }));
router.get('/records/trash', (req, res) => res.json({ ok: true, data: ledgerService.trash(uid(req)) }));
router.get('/balances', (req, res) => res.json({ ok: true, data: ledgerService.balances(uid(req)) }));

router.post('/records', (req, res) => {
  const r = ledgerService.add(uid(req), req.body || {});
  res.status(r.ok ? 200 : 400).json(r);
});
router.post('/records/bulk', (req, res) => {
  const r = ledgerService.addMany(uid(req), Array.isArray(req.body?.items) ? req.body.items : []);
  res.json(r);
});
router.patch('/records/:id', (req, res) => {
  const r = ledgerService.patch(uid(req), req.params.id, req.body || {});
  res.status(r.ok ? 200 : 400).json(r);
});
router.delete('/records/:id', (req, res) => res.json(ledgerService.remove(uid(req), req.params.id)));
router.post('/records/restore', (req, res) => res.json(ledgerService.restore(uid(req), String(req.body?.id || ''))));
router.post('/records/purge', (req, res) => res.json(ledgerService.purge(uid(req))));

router.put('/categories', (req, res) => res.json(ledgerService.setCategories(uid(req), req.body?.items)));
router.put('/accounts', (req, res) => res.json(ledgerService.setAccounts(uid(req), req.body?.items)));
router.put('/budgets', (req, res) => res.json(ledgerService.setBudgets(uid(req), req.body)));
router.put('/settings', (req, res) => res.json(ledgerService.setSettings(uid(req), req.body)));

router.post('/parse', (req, res) => res.json({ ok: true, data: ledgerService.parse(uid(req), String(req.body?.text || '')) }));

export default router;

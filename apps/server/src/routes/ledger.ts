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

// 账单导入：先解析预览（不落库），确认后再提交。text 由前端解码（utf-8→gbk 兜底）后传入。
// 统一包成 {ok,data}，避免解析失败的 error 字段被客户端 apiFetch 当成 HTTP 错误吞掉 headers/needsMapping。
router.post('/import/preview', (req, res) => res.json({ ok: true, data: ledgerService.importPreview(uid(req), { text: req.body?.text, platform: req.body?.platform, columnMap: req.body?.columnMap }) }));
router.post('/import/commit', (req, res) => res.json({ ok: true, data: ledgerService.importCommit(uid(req), Array.isArray(req.body?.items) ? req.body.items : []) }));

// 支付宝官方商家账单同步：配置（私钥只存不回传）+ 拉取导入。
router.get('/alipay/config', (req, res) => res.json(ledgerService.getAlipayConfig(uid(req))));
router.put('/alipay/config', (req, res) => res.json(ledgerService.setAlipayConfig(uid(req), req.body || {})));
router.post('/alipay/sync', async (req, res) => {
  try { res.json(await ledgerService.alipaySync(uid(req), { billType: req.body?.billType, billDate: req.body?.billDate })); }
  catch (e: any) { res.status(500).json({ ok: false, error: e?.message || String(e) }); }
});

// 微信支付官方商户账单同步（资金账单/交易账单）。API私钥只存不回传。
router.get('/wechat/config', (req, res) => res.json(ledgerService.getWechatConfig(uid(req))));
router.put('/wechat/config', (req, res) => res.json(ledgerService.setWechatConfig(uid(req), req.body || {})));
router.post('/wechat/sync', async (req, res) => {
  try { res.json(await ledgerService.wechatSync(uid(req), { kind: req.body?.kind, billDate: req.body?.billDate })); }
  catch (e: any) { res.status(500).json({ ok: false, error: e?.message || String(e) }); }
});

// 淘宝开放平台店铺订单同步（卖家已卖出=收入）。app_secret/session 只存不回传。
router.get('/taobao/config', (req, res) => res.json(ledgerService.getTaobaoConfig(uid(req))));
router.put('/taobao/config', (req, res) => res.json(ledgerService.setTaobaoConfig(uid(req), req.body || {})));
router.post('/taobao/sync', async (req, res) => {
  try { res.json(await ledgerService.taobaoSync(uid(req), { from: req.body?.from, to: req.body?.to, max: req.body?.max })); }
  catch (e: any) { res.status(500).json({ ok: false, error: e?.message || String(e) }); }
});

export default router;

import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import { getAuthMode, userIsSuperAdmin } from '../rbac.js';
import {
  GatewayAccountError,
  adjustGatewayAccount,
  createGatewayAccount,
  deleteGatewayAccount,
  gatewayAccountUsage,
  getGatewayAccount,
  listGatewayAccountEntries,
  listGatewayAccounts,
  updateGatewayAccount,
} from '../services/gateway-accounts.js';
import {
  createGatewayClientKey,
  deleteGatewayClientKeyByAccount,
  gatewayUsageToday,
  listGatewayClientKeys,
  updateGatewayClientKeyByAccount,
} from '../services/gateway-client-keys.js';
import {
  GatewayPricingError,
  deleteGatewayModelPrice,
  listGatewayModelPrices,
  upsertGatewayModelPrice,
} from '../services/gateway-pricing.js';
import {
  applyModelsDevPriceSync,
  previewModelsDevPriceSync,
} from '../services/gateway-price-sync.js';
import { computeContractorSavings } from '../services/contractor-savings.js';

const router = Router();
router.use(authMiddleware);
router.use((req: Request, res: Response, next: () => void) => {
  if (getAuthMode() === 'guest') { next(); return; }
  const actor = (req as any).realUser || req.user;
  if (!actor || !userIsSuperAdmin(actor.userId)) {
    res.status(403).json({ error: '仅内置超级管理员可管理 API 客户与网关税价', code: 'SUPER_ADMIN_REQUIRED' });
    return;
  }
  next();
});

function fail(res: Response, error: unknown, fallback = '操作失败'): void {
  if (error instanceof GatewayAccountError || error instanceof GatewayPricingError) {
    res.status((error as any).status || 400).json({ error: error.message, code: error.code });
    return;
  }
  res.status(500).json({ error: error instanceof Error ? error.message : fallback });
}

// GET /api/admin/gateway/contractor-savings —— 分包节省估算（cheap-ag 分级分包账单视图）
router.get('/contractor-savings', (req: Request, res: Response) => {
  try {
    const since = Number(req.query.since) || undefined;
    const until = Number(req.query.until) || undefined;
    res.json({ data: computeContractorSavings({ since, until }) });
  } catch (error) {
    fail(res, error, '计算分包节省失败');
  }
});

router.get('/accounts', (_req: Request, res: Response) => {
  const accounts = listGatewayAccounts(db).map((account) => ({
    ...account,
    usage: gatewayAccountUsage(db, account.id),
    keyCount: Number((db.prepare('SELECT COUNT(*) AS n FROM gateway_client_key WHERE account_id = ?').get(account.id) as any)?.n || 0),
  }));
  res.json({ data: accounts });
});

router.post('/accounts', (req: Request, res: Response) => {
  try {
    const owner = req.user!.userId;
    const account = createGatewayAccount(db, owner, req.body || {});
    res.status(201).json({ data: { ...account, usage: gatewayAccountUsage(db, account.id), keyCount: 0 } });
  } catch (error) { fail(res, error); }
});

router.patch('/accounts/:id', (req: Request, res: Response) => {
  try {
    const account = updateGatewayAccount(db, req.params.id, req.body || {});
    if (!account) { res.status(404).json({ error: 'API 客户不存在' }); return; }
    res.json({ data: { ...account, usage: gatewayAccountUsage(db, account.id) } });
  } catch (error) { fail(res, error); }
});

router.delete('/accounts/:id', (req: Request, res: Response) => {
  try {
    if (!deleteGatewayAccount(db, req.params.id)) { res.status(404).json({ error: 'API 客户不存在' }); return; }
    res.json({ ok: true });
  } catch (error) { fail(res, error); }
});

router.post('/accounts/:id/adjustments', (req: Request, res: Response) => {
  try {
    const result = adjustGatewayAccount(db, req.params.id, req.body || {});
    res.json({ data: result });
  } catch (error) { fail(res, error); }
});

router.get('/accounts/:id/entries', (req: Request, res: Response) => {
  if (!getGatewayAccount(db, req.params.id)) { res.status(404).json({ error: 'API 客户不存在' }); return; }
  res.json({ data: listGatewayAccountEntries(db, req.params.id, Number(req.query.limit) || 100) });
});

router.get('/keys', (req: Request, res: Response) => {
  const accountId = String(req.query.accountId || '').trim();
  const accounts = accountId
    ? [getGatewayAccount(db, accountId)].filter(Boolean)
    : listGatewayAccounts(db);
  const data = accounts.flatMap((account: any) => {
    const keys = listGatewayClientKeys(db, account.ownerUserId, account.id);
    return keys.map((key) => ({
      ...key,
      accountName: account.name,
      usageToday: gatewayUsageToday(db, key.id),
    }));
  });
  res.json({ data });
});

router.post('/keys', (req: Request, res: Response) => {
  try {
    const accountId = String(req.body?.accountId || '').trim();
    const account = getGatewayAccount(db, accountId);
    if (!account) { res.status(404).json({ error: 'API 客户不存在' }); return; }
    if (account.status !== 'active') { res.status(409).json({ error: 'API 客户已停用，不能签发新密钥' }); return; }
    const created = createGatewayClientKey(db, account.ownerUserId, {
      ...(req.body || {}),
      accountId: account.id,
    });
    res.status(201).json({
      data: { ...created.view, key: created.key, usageToday: gatewayUsageToday(db, created.view.id) },
    });
  } catch (error) { fail(res, error); }
});

router.patch('/keys/:id', (req: Request, res: Response) => {
  try {
    const row = db.prepare('SELECT account_id FROM gateway_client_key WHERE id = ?').get(req.params.id) as any;
    if (!row?.account_id) { res.status(404).json({ error: '密钥不存在' }); return; }
    const updated = updateGatewayClientKeyByAccount(db, String(row.account_id), req.params.id, req.body || {});
    if (!updated) { res.status(404).json({ error: '密钥不存在' }); return; }
    res.json({ data: { ...updated, usageToday: gatewayUsageToday(db, updated.id) } });
  } catch (error) { fail(res, error); }
});

router.delete('/keys/:id', (req: Request, res: Response) => {
  const row = db.prepare('SELECT account_id FROM gateway_client_key WHERE id = ?').get(req.params.id) as any;
  if (!row?.account_id || !deleteGatewayClientKeyByAccount(db, String(row.account_id), req.params.id)) {
    res.status(404).json({ error: '密钥不存在' });
    return;
  }
  res.json({ ok: true });
});

router.get('/models', (_req: Request, res: Response) => {
  const rows = db.prepare(`
    SELECT m.id, m.platform_id, m.model_id, m.alias, m.type, m.pricing_json,
           p.name AS platform_name, p.protocol, p.is_public, p.llm_enabled
      FROM model m
      JOIN platform p ON p.id = m.platform_id
     WHERE m.enabled = 1 AND p.llm_enabled = 1
     ORDER BY p.name, m.model_id
  `).all() as any[];
  res.json({
    data: rows.map((row) => ({
      id: String(row.id),
      platformId: String(row.platform_id),
      platformName: String(row.platform_name || ''),
      protocol: String(row.protocol || ''),
      modelId: String(row.model_id || ''),
      alias: row.alias ? String(row.alias) : null,
      type: String(row.type || 'llm'),
      isPublic: Number(row.is_public) === 1,
      pricing: (() => { try { return row.pricing_json ? JSON.parse(row.pricing_json) : null; } catch { return null; } })(),
    })),
  });
});

router.get('/prices', (req: Request, res: Response) => {
  res.json({
    data: listGatewayModelPrices(db, {
      platformId: typeof req.query.platformId === 'string' ? req.query.platformId : undefined,
      modelId: typeof req.query.modelId === 'string' ? req.query.modelId : undefined,
    }),
  });
});

router.get('/prices/sync/sources', (_req: Request, res: Response) => {
  res.json({
    data: [{
      id: 'models.dev',
      name: 'models.dev 厂商价目源',
      description: '自动匹配 DeepSeek、阿里云百炼、火山、智谱、MiniMax、Moonshot、SiliconFlow、OpenRouter 等厂商价格。',
      url: 'https://models.dev',
    }],
  });
});

router.post('/prices/sync/preview', async (req: Request, res: Response) => {
  try {
    const data = await previewModelsDevPriceSync(db, {
      platformId: req.body?.platformId ? String(req.body.platformId) : undefined,
      providerKey: req.body?.providerKey ? String(req.body.providerKey) : undefined,
      markupPercent: Number(req.body?.markupPercent) || 0,
    });
    res.json({ data });
  } catch (error) { fail(res, error, '拉取价格源失败'); }
});

router.post('/prices/sync/apply', async (req: Request, res: Response) => {
  try {
    const data = await applyModelsDevPriceSync(db, {
      platformId: req.body?.platformId ? String(req.body.platformId) : undefined,
      providerKey: req.body?.providerKey ? String(req.body.providerKey) : undefined,
      markupPercent: Number(req.body?.markupPercent) || 0,
      overwriteSale: !!req.body?.overwriteSale,
      selectedKeys: Array.isArray(req.body?.selectedKeys)
        ? req.body.selectedKeys.map(String).slice(0, 10_000)
        : undefined,
    });
    res.json({ data });
  } catch (error) { fail(res, error, '同步价格失败'); }
});

router.put('/prices', (req: Request, res: Response) => {
  try {
    res.json({ data: upsertGatewayModelPrice(db, req.body || {}) });
  } catch (error) { fail(res, error); }
});

router.delete('/prices/:id', (req: Request, res: Response) => {
  if (!deleteGatewayModelPrice(db, req.params.id)) {
    res.status(404).json({ error: '价格不存在' });
    return;
  }
  res.json({ ok: true });
});

export default router;

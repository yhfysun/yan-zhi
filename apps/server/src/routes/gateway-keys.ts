import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import {
  createGatewayClientKey,
  deleteGatewayClientKeyByAccount,
  gatewayUsageToday,
  listGatewayClientKeys,
  updateGatewayClientKeyByAccount,
} from '../services/gateway-client-keys.js';
import {
  ensurePersonalGatewayAccount,
  gatewayAccountUsage,
} from '../services/gateway-accounts.js';

const router = Router();
router.use(authMiddleware);

function userId(req: Request): string {
  return req.user!.userId;
}

function gatewayEndpoint(req: Request): string {
  const host = req.get('host') || '127.0.0.1:3001';
  return `${req.protocol}://${host}/gateway/v1`;
}

router.get('/', (req: Request, res: Response) => {
  const uid = userId(req);
  const account = ensurePersonalGatewayAccount(db, uid, req.user?.username);
  db.prepare('UPDATE gateway_client_key SET account_id = ? WHERE user_id = ? AND (account_id IS NULL OR account_id = \'\')')
    .run(account.id, uid);
  const data = listGatewayClientKeys(db, uid, account.id).map((key) => ({
    ...key,
    usageToday: gatewayUsageToday(db, key.id),
  }));
  res.json({
    data,
    meta: {
      endpoint: gatewayEndpoint(req),
      account,
      usage: gatewayAccountUsage(db, account.id),
    },
  });
});

router.post('/', (req: Request, res: Response) => {
  const uid = userId(req);
  const account = ensurePersonalGatewayAccount(db, uid, req.user?.username);
  const created = createGatewayClientKey(db, uid, {
    ...(req.body || {}),
    accountId: account.id,
  });
  res.status(201).json({
    data: {
      ...created.view,
      key: created.key,
      usageToday: gatewayUsageToday(db, created.view.id),
    },
  });
});

router.patch('/:id', (req: Request, res: Response) => {
  const uid = userId(req);
  const account = ensurePersonalGatewayAccount(db, uid, req.user?.username);
  db.prepare('UPDATE gateway_client_key SET account_id = ? WHERE id = ? AND user_id = ? AND (account_id IS NULL OR account_id = \'\')')
    .run(account.id, req.params.id, uid);
  const updated = updateGatewayClientKeyByAccount(db, account.id, req.params.id, req.body || {});
  if (!updated) {
    res.status(404).json({ error: '网关密钥不存在' });
    return;
  }
  res.json({ data: { ...updated, usageToday: gatewayUsageToday(db, updated.id) } });
});

router.delete('/:id', (req: Request, res: Response) => {
  const uid = userId(req);
  const account = ensurePersonalGatewayAccount(db, uid, req.user?.username);
  db.prepare('UPDATE gateway_client_key SET account_id = ? WHERE id = ? AND user_id = ? AND (account_id IS NULL OR account_id = \'\')')
    .run(account.id, req.params.id, uid);
  if (!deleteGatewayClientKeyByAccount(db, account.id, req.params.id)) {
    res.status(404).json({ error: '网关密钥不存在' });
    return;
  }
  res.json({ ok: true });
});

export default router;

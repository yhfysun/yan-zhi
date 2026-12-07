import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  cancelCodexLogin,
  completeCodexLoginManually,
  getCodexLoginStatus,
  startCodexLogin,
} from '../services/subscription-codex-oauth.js';
import {
  codexPlatformId,
  getSubscriptionPlatformStatus,
  listCodexAccounts,
  refreshCodexAccount,
  removeCodexAccount,
} from '../services/subscription-store.js';

const router = Router();
router.use(authMiddleware);
router.use((_req: Request, res: Response, next: () => void) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

function userId(req: Request): string {
  return req.user!.userId;
}

router.post('/codex/login/start', async (req: Request, res: Response) => {
  try {
    res.status(201).json({ data: await startCodexLogin(userId(req)) });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || '发起 ChatGPT 登录失败' });
  }
});

router.get('/codex/login/:attemptId', (req: Request, res: Response) => {
  res.json({ data: getCodexLoginStatus(userId(req), req.params.attemptId) });
});

router.post('/codex/login/:attemptId/complete', async (req: Request, res: Response) => {
  const callback = String(req.body?.callback || '').trim();
  if (!callback) {
    res.status(400).json({ error: 'callback 为必填项' });
    return;
  }
  if (callback.length > 8_192) {
    res.status(413).json({ error: 'callback 超过允许长度' });
    return;
  }
  const status = await completeCodexLoginManually({
    userId: userId(req),
    attemptId: req.params.attemptId,
    callback,
  });
  res.status(status.status === 'error' ? 400 : 200).json({ data: status });
});

router.delete('/codex/login/:attemptId', (req: Request, res: Response) => {
  if (!cancelCodexLogin(userId(req), req.params.attemptId)) {
    res.status(404).json({ error: '登录尝试不存在或已过期' });
    return;
  }
  res.json({ ok: true });
});

router.get('/codex/status', (req: Request, res: Response) => {
  const platformId = String(req.query.platformId || codexPlatformId(userId(req)));
  const accounts = listCodexAccounts(userId(req), platformId);
  if (!accounts.length && req.query.platformId) {
    res.status(404).json({ error: '订阅平台不存在或尚未登录' });
    return;
  }
  res.json({ data: getSubscriptionPlatformStatus(userId(req), platformId) });
});

router.post('/codex/refresh', async (req: Request, res: Response) => {
  const accountId = String(req.body?.accountId || '');
  if (!accountId) {
    res.status(400).json({ error: 'accountId 为必填项' });
    return;
  }
  try {
    const result = await refreshCodexAccount(userId(req), accountId);
    res.json({ data: result });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || '刷新 Codex 订阅失败' });
  }
});

router.delete('/codex/accounts/:accountId', (req: Request, res: Response) => {
  if (!removeCodexAccount(userId(req), req.params.accountId)) {
    res.status(404).json({ error: '订阅账号不存在' });
    return;
  }
  res.json({ ok: true });
});

export default router;

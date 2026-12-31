import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import {
  GENERIC_SUBSCRIPTION_PROVIDERS,
  ensureGenericPlatform,
  findGenericAccount,
  findGenericPlatform,
  isGenericSubscriptionPresetKey,
} from '../services/subscription-generic-adapter.js';
import { listSubscriptionAdapterPresetKeys } from '../services/subscription-adapters.js';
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

/* ── 通用 OpenAI 兼容订阅渠道（CodeBuddy / Trae / QCode / 千问办公 / WorkBuddy）──
 * ★ 端点/凭据由用户显式提供（方案 §3.1：真实协议摸底前不内置任何猜测端点）；
 *   保存凭据并同步模型后才 llm_enabled=1，进入模型选择器与候选池。 */

router.get('/generic/providers', (req: Request, res: Response) => {
  const uid = userId(req);
  res.json({
    data: {
      adapterPresetKeys: listSubscriptionAdapterPresetKeys(),
      providers: GENERIC_SUBSCRIPTION_PROVIDERS.map((p) => {
        const platform = findGenericPlatform(uid, p.presetKey);
        const account = platform ? findGenericAccount(uid, platform.id) : undefined;
        return {
          ...p,
          platformId: platform?.id || null,
          configured: !!account && account.status === 'connected',
          enabled: !!platform?.llm_enabled,
          baseUrl: platform?.api_url || null,
        };
      }),
    },
  });
});

router.post('/generic/platform', async (req: Request, res: Response) => {
  const { presetKey, baseUrl, apiKey, modelIds, displayName } = req.body || {};
  if (!isGenericSubscriptionPresetKey(String(presetKey))) {
    res.status(400).json({ error: `未知的通用订阅 provider：${presetKey}` });
    return;
  }
  try {
    const result = await ensureGenericPlatform(userId(req), String(presetKey), {
      baseUrl: String(baseUrl || ''),
      apiKey: String(apiKey || ''),
      ...(Array.isArray(modelIds) ? { modelIds: modelIds.map((m: unknown) => String(m)) } : {}),
      ...(typeof displayName === 'string' && displayName.trim() ? { displayName: displayName.trim() } : {}),
    });
    res.json({ data: { ...result, apiKey: undefined } });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || '保存订阅渠道失败' });
  }
});

router.delete('/generic/platform/:presetKey', (req: Request, res: Response) => {
  const uid = userId(req);
  const presetKey = String(req.params.presetKey);
  if (!isGenericSubscriptionPresetKey(presetKey)) {
    res.status(400).json({ error: '未知的通用订阅 provider' });
    return;
  }
  const platform = findGenericPlatform(uid, presetKey);
  if (!platform) {
    res.status(404).json({ error: '订阅平台不存在' });
    return;
  }
  db.prepare('DELETE FROM subscription_account WHERE user_id = ? AND platform_id = ? AND provider = ?')
    .run(uid, platform.id, 'generic');
  db.prepare('DELETE FROM model WHERE platform_id = ? AND user_id = ?').run(platform.id, uid);
  db.prepare('DELETE FROM platform WHERE id = ? AND user_id = ?').run(platform.id, uid);
  res.json({ ok: true });
});

export default router;

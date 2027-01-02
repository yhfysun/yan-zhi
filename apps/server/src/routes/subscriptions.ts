import { Router, type Request, type Response } from 'express';
import * as http from 'node:http';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import {
  GENERIC_SUBSCRIPTION_PROVIDERS,
  ensureGenericPlatform,
  findGenericAccount,
  findGenericPlatform,
  isGenericSubscriptionPresetKey,
} from '../services/subscription-generic-adapter.js';
import {
  ensureTencentFromAuth,
  ensureTencentFromLocal,
  inspectLocalTencentAuth,
  pollTencentDeviceLogin,
  readLocalTencentAuth,
  startTencentDeviceLogin,
} from '../services/subscription-tencent-local.js';
import { syncTraeModels } from '../services/subscription-trae.js';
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

/* ── 腾讯系（CodeBuddy / WorkBuddy）本机登录态接入 ──
 * ★ 只读本机桌面客户端自己的登录文件（*.info），不做登录、不碰密码；
 *   临期自动用 refreshToken 刷新并原子写回原文件（与桌面端自身行为一致）。 */

router.get('/generic/tencent/local-status', async (req: Request, res: Response) => {
  try {
    const inspect = await inspectLocalTencentAuth();
    if (inspect.encrypted || !inspect.found) {
      res.json({ data: { found: false, ...(inspect.encrypted ? { encrypted: true } : {}), ...(inspect.reason ? { reason: inspect.reason } : {}) } });
      return;
    }
    const auth = await readLocalTencentAuth();
    if (!auth) {
      res.json({ data: { found: false } });
      return;
    }
    res.json({
      data: {
        found: true,
        account: auth.nickname || auth.uid || 'local',
        uid: auth.uid,
        enterpriseId: auth.enterpriseId,
        expiresAt: auth.expiresAt,
        nearExpiry: Date.now() + 60_000 >= auth.expiresAt,
        file: auth.file,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || '读取本机登录态失败' });
  }
});

router.post('/generic/tencent/import-local', async (req: Request, res: Response) => {
  const presetKey = String(req.body?.presetKey || 'codebuddy-subscription');
  if (presetKey !== 'codebuddy-subscription' && presetKey !== 'workbuddy-subscription') {
    res.status(400).json({ error: '腾讯系仅支持 codebuddy-subscription / workbuddy-subscription' });
    return;
  }
  try {
    const result = await ensureTencentFromLocal(userId(req), presetKey, {
      ...(Array.isArray(req.body?.modelIds) ? { modelIds: req.body.modelIds.map((m: unknown) => String(m)) } : {}),
    });
    res.json({ data: result });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || '导入腾讯本机登录态失败' });
  }
});

/* ── 腾讯系官方设备码授权（WorkBuddy / CodeBuddy 新版登录态加密后的正规接入路径）──
 * 由用户在浏览器打开官方登录页人工扫码/登录，轮询官方 token 端点拿自己账号的凭据；
 * 不解密 WorkBuddy 本机加密文件、不逆向客户端密钥、不绕过风控。 */

const tencentDeviceAttempts = new Map<string, {
  userId: string;
  state: string;
  platform: 'workbuddy' | 'codebuddy';
  presetKey: 'workbuddy-subscription' | 'codebuddy-subscription';
  cookie?: string;
  timer: NodeJS.Timeout;
}>();

router.post('/generic/tencent/auth/start', async (req: Request, res: Response) => {
  const platform = req.body?.platform === 'codebuddy' ? 'codebuddy' : 'workbuddy';
  const presetKey = platform === 'codebuddy' ? 'codebuddy-subscription' : 'workbuddy-subscription';
  try {
    const started = await startTencentDeviceLogin(platform);
    const timer = setTimeout(() => tencentDeviceAttempts.delete(started.state), 10 * 60_000);
    timer.unref?.();
    tencentDeviceAttempts.set(started.state, {
      userId: userId(req), state: started.state, platform, presetKey, cookie: started.cookie, timer,
    });
    res.status(201).json({ data: { attemptId: started.state, authUrl: started.authUrl, platform } });
  } catch (error: any) {
    res.status(502).json({ error: error?.message || '发起腾讯官方授权失败' });
  }
});

router.get('/generic/tencent/auth/:attemptId', async (req: Request, res: Response) => {
  const entry = tencentDeviceAttempts.get(req.params.attemptId);
  if (!entry) {
    res.status(404).json({ error: '腾讯授权会话已过期，请重新发起授权' });
    return;
  }
  if (entry.userId !== userId(req)) {
    res.status(403).json({ error: '无权访问该授权会话' });
    return;
  }
  try {
    const polled = await pollTencentDeviceLogin(entry.state, fetch, entry.cookie);
    if (polled.pending) {
      res.json({ data: { status: 'pending' } });
      return;
    }
    const result = await ensureTencentFromAuth(entry.userId, entry.presetKey, polled.auth);
    clearTimeout(entry.timer);
    tencentDeviceAttempts.delete(entry.state);
    res.json({ data: { status: 'success', ...result } });
  } catch (error: any) {
    res.status(502).json({ error: error?.message || '腾讯官方授权失败' });
  }
});

router.delete('/generic/tencent/auth/:attemptId', (req: Request, res: Response) => {
  const entry = tencentDeviceAttempts.get(req.params.attemptId);
  if (entry && entry.userId === userId(req)) {
    clearTimeout(entry.timer);
    tencentDeviceAttempts.delete(req.params.attemptId);
  }
  res.json({ data: { ok: true } });
});

/* ── Trae CN（官方授权 + AES-GCM 信封协议 + 每日签到）──
 * ★ 授权走官方页面由用户人工完成；签到只经显式调用（不自动签）；
 *   风控码 4017 直接停止请求，不重试。 */

const traePendingLogins = new Map<string, {
  userId: string;
  attemptId: string;
  traceId: string;
  identityPromise: Promise<import('../services/subscription-trae.js').TraeIdentity>;
  status: 'pending' | 'connected' | 'error';
  servers: http.Server[];
  timer: NodeJS.Timeout;
  error?: string;
}>();

router.post('/trae/auth/start', async (req: Request, res: Response) => {
  const { resolveTraeIdentity, buildTraeAuthorizationUrl, credentialFromTraeCallback, persistTraeCredential } =
    await import('../services/subscription-trae.js');
  const uid = userId(req);
  const attemptId = `trae_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const traceId = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  const identity = await resolveTraeIdentity();
  const port = 1458;
  const servers: http.Server[] = [];
  const entry = {
    userId: uid,
    attemptId,
    traceId,
    identityPromise: Promise.resolve(identity),
    status: 'pending' as const,
    servers,
    timer: setTimeout(() => {
      const pending = traePendingLogins.get(attemptId);
      if (pending && pending.status === 'pending') {
        pending.status = 'error';
        pending.error = '授权超时（180 秒内未收到官方回调）';
      }
      for (const s of servers) s.close();
    }, 180_000),
  };
  traePendingLogins.set(attemptId, entry as any);

  const handleCallback = async (query: URLSearchParams, respond: (html: string) => void): Promise<void> => {
    const pending = traePendingLogins.get(attemptId);
    try {
      const credential = await credentialFromTraeCallback(query);
      persistTraeCredential(uid, credential);
      // 目录拉取失败不回滚授权：默认清单已铺底，用户可在设置里手动刷新
      try {
        await syncTraeModels(uid);
      } catch { /* 默认清单兜底 */ }
      if (pending) pending.status = 'connected';
      respond('<!doctype html><meta charset="utf-8"><h1>Trae 授权成功</h1><p>可以关闭此页面并返回言智。</p>');
    } catch (error: any) {
      if (pending) {
        pending.status = 'error';
        pending.error = error?.message || '授权失败';
      }
      respond(`<!doctype html><meta charset="utf-8"><h1>Trae 授权失败</h1><p>${String(error?.message || '授权失败').replace(/[<>&]/g, '')}</p>`);
    } finally {
      for (const s of servers) s.close();
      clearTimeout((traePendingLogins.get(attemptId) as any)?.timer);
    }
  };

  try {
    const server = http.createServer((request, response) => {
      const url = new URL(String(request.url), 'http://127.0.0.1');
      if (url.pathname === '/authorize') {
        void handleCallback(url.searchParams, (html) => {
          response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          response.end(html);
        });
        return;
      }
      response.writeHead(404);
      response.end();
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve());
    });
    servers.push(server);
    const callbackUrl = `http://127.0.0.1:${port}/authorize`;
    const authUrl = buildTraeAuthorizationUrl(callbackUrl, identity, traceId);
    res.status(201).json({ data: { attemptId, authUrl, callbackUrl, expiresAt: Date.now() + 180_000 } });
  } catch (error: any) {
    clearTimeout(entry.timer);
    traePendingLogins.delete(attemptId);
    res.status(500).json({ error: error?.message || '发起 Trae 授权失败' });
  }
});

router.get('/trae/auth/:attemptId', (req: Request, res: Response) => {
  const pending = traePendingLogins.get(req.params.attemptId);
  if (!pending || pending.userId !== userId(req)) {
    res.status(404).json({ error: '授权尝试不存在或已过期' });
    return;
  }
  res.json({ data: { status: pending.status, ...(pending.error ? { error: pending.error } : {}) } });
});

router.delete('/trae/auth/:attemptId', (req: Request, res: Response) => {
  const pending = traePendingLogins.get(req.params.attemptId);
  if (!pending || pending.userId !== userId(req)) {
    res.status(404).json({ error: '授权尝试不存在或已过期' });
    return;
  }
  pending.status = 'error';
  pending.error = '已取消';
  for (const s of pending.servers) s.close();
  clearTimeout(pending.timer);
  traePendingLogins.delete(req.params.attemptId);
  res.json({ ok: true });
});

router.get('/trae/usage', async (req: Request, res: Response) => {
  try {
    const { loadTraeCredentialOrThrow, fetchTraeUsage } = await import('../services/subscription-trae.js');
    const credential = await (loadTraeCredentialOrThrow ?? (async () => {
      throw new Error('unreachable');
    })())(userId(req));
    res.json({ data: await fetchTraeUsage(credential) });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || '读取 Trae 余额失败' });
  }
});

router.post('/trae/refresh-models', async (req: Request, res: Response) => {
  try {
    const mod = await import('../services/subscription-trae.js');
    res.json({ data: { models: await mod.syncTraeModels(userId(req)) } });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || '刷新 Trae 模型目录失败' });
  }
});

router.get('/trae/checkin', async (req: Request, res: Response) => {
  try {
    const mod = await import('../services/subscription-trae.js');
    const credential = await mod.loadTraeCredentialOrThrow(userId(req));
    res.json({ data: await mod.fetchTraeCheckinStatus(credential) });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || '读取 Trae 签到状态失败' });
  }
});
router.post('/trae/checkin/claim', async (req: Request, res: Response) => {
  try {
    const mod = await import('../services/subscription-trae.js');
    const credential = await mod.loadTraeCredentialOrThrow(userId(req));
    res.json({ data: await mod.claimTraeCheckin(credential) });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || 'Trae 签到失败' });
  }
});

export default router;

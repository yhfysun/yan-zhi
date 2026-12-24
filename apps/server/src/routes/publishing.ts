import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { PublishAdapterError } from '../services/publishing/adapters/common.js';
import {
  approveTargetForPublishing,
  listPublishingCapabilities,
  preflightPublishTarget,
  queuePublishTarget,
  refreshPublishTarget,
} from '../services/publishing/orchestrator.js';
import {
  createPublishAccount,
  createPublishContent,
  deletePublishAccount,
  getPublishContent,
  getPublishTarget,
  listPublishAccounts,
  listPublishAttempts,
  listPublishContents,
  listPublishMetrics,
  setPublishTargetBackToPending,
  updatePublishTargetAccount,
  updatePublishTargetVariant,
} from '../services/publishing/store.js';
import { PUBLISH_CHANNELS, PUBLISH_FORMATS } from '../services/publishing/types.js';
import { OAUTH_PLATFORMS, defaultPublishOAuthService } from '../services/publishing/oauth.js';

const router = Router();

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function oauthResultPage(ok: boolean, message: string): string {
  const title = ok ? '授权完成' : '授权失败';
  const color = ok ? '#0d9668' : '#c43d32';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>body{margin:0;display:grid;min-height:100vh;place-items:center;background:#f6f7f9;color:#20242a;font:14px/1.6 system-ui,sans-serif}main{max-width:440px;padding:28px;border:1px solid #e2e5e9;border-radius:8px;background:#fff}h1{margin:0 0 10px;font-size:20px;color:${color}}p{margin:0;color:#5d6673}button{margin-top:18px;padding:7px 14px;border:1px solid #d6dae0;border-radius:6px;background:#fff;cursor:pointer}</style></head>
<body><main><h1>${title}</h1><p>${escapeHtml(message)}</p><button onclick="window.close()">关闭窗口</button></main></body></html>`;
}

// OAuth 回调由平台浏览器跳转触发，不携带言智 Bearer Token；身份由一次性 state 解析。
router.get('/oauth/:platform/callback', async (req: Request, res: Response) => {
  try {
    const error = typeof req.query.error === 'string' ? req.query.error : '';
    const errorMessage = typeof req.query.error_msg === 'string'
      ? req.query.error_msg
      : typeof req.query.error_description === 'string'
        ? req.query.error_description
        : '';
    if (error) {
      res.status(400).type('html').send(oauthResultPage(false, errorMessage || `平台返回授权错误：${error}`));
      return;
    }
    const result = await defaultPublishOAuthService().complete({
      platform: req.params.platform,
      code: typeof req.query.code === 'string' ? req.query.code : '',
      state: typeof req.query.state === 'string' ? req.query.state : '',
    });
    res.type('html').send(oauthResultPage(
      true,
      `${result.account.label} 已连接，可以关闭此窗口并返回言智发布中心刷新账号列表。`,
    ));
  } catch (error) {
    res.status(400).type('html').send(oauthResultPage(false, errorMessage(error)));
  }
});

router.use(authMiddleware);

function errorMessage(error: unknown): string {
  return String((error as Error)?.message || error);
}

function sendError(res: Response, error: unknown, fallbackStatus = 400): void {
  if (error instanceof PublishAdapterError) {
    res.status(error.code.endsWith('NOT_FOUND') ? 404 : 409).json({
      error: error.message,
      code: error.code,
      data: { outcomeUnknown: error.outcomeUnknown, raw: error.raw },
    });
    return;
  }
  const message = errorMessage(error);
  const status = /不存在/.test(message)
    ? 404
    : /当前状态|不能|必须|不一致|缺少/.test(message)
      ? 409
      : fallbackStatus;
  res.status(status).json({ error: message });
}

router.get('/capabilities', (_req: Request, res: Response) => {
  res.json({ data: listPublishingCapabilities() });
});

router.post('/oauth/:platform/start', async (req: Request, res: Response) => {
  try {
    const platform = String(req.params.platform || '').trim().toLowerCase();
    if (!OAUTH_PLATFORMS.includes(platform as any)) {
      res.status(400).json({ error: `OAuth 平台必须是 ${OAUTH_PLATFORMS.join(' / ')} 之一` });
      return;
    }
    const body = req.body || {};
    const result = await defaultPublishOAuthService().start({
      userId: req.user!.userId,
      platform,
      label: typeof body.label === 'string' ? body.label : null,
      clientId: String(body.clientId || ''),
      clientSecret: String(body.clientSecret || ''),
      redirectUri: String(body.redirectUri || ''),
      scopes: Array.isArray(body.scopes) ? body.scopes.map(String) : undefined,
    });
    res.json({ data: result });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/accounts', (req: Request, res: Response) => {
  const platform = typeof req.query.platform === 'string' ? req.query.platform.trim().toLowerCase() : undefined;
  res.json({ data: listPublishAccounts(req.user!.userId, platform) });
});

router.post('/accounts', (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const credentials = body.credentials && typeof body.credentials === 'object'
      ? Object.fromEntries(Object.entries(body.credentials).map(([k, v]) => [k, String(v ?? '')]))
      : {};
    const account = createPublishAccount(req.user!.userId, {
      platform: String(body.platform || ''),
      label: typeof body.label === 'string' ? body.label : undefined,
      authMode: body.authMode === 'browser_session' || body.authMode === 'manual' ? body.authMode : 'oauth',
      credentials,
      metadata: body.metadata && typeof body.metadata === 'object' ? body.metadata : undefined,
      expiresAt: Number.isFinite(Number(body.expiresAt)) ? Number(body.expiresAt) : null,
    });
    res.status(201).json({ data: account });
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/accounts/:id', (req: Request, res: Response) => {
  const deleted = deletePublishAccount(req.user!.userId, req.params.id);
  if (!deleted) {
    res.status(404).json({ error: '发布账号不存在' });
    return;
  }
  res.json({ data: { deleted: true } });
});

router.get('/contents', (req: Request, res: Response) => {
  const limit = Number(req.query.limit) || 200;
  res.json({ data: listPublishContents(req.user!.userId, limit) });
});

router.get('/contents/:id', (req: Request, res: Response) => {
  const content = getPublishContent(req.user!.userId, req.params.id);
  if (!content) {
    res.status(404).json({ error: '发布内容不存在' });
    return;
  }
  res.json({ data: content });
});

router.post('/contents', (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const targets = Array.isArray(body.targets) ? body.targets : [];
    const content = createPublishContent(req.user!.userId, {
      conversationId: typeof body.conversationId === 'string' ? body.conversationId : null,
      title: String(body.title || ''),
      content: typeof body.content === 'string' ? body.content : '',
      tags: typeof body.tags === 'string' ? body.tags : '',
      mediaPaths: Array.isArray(body.mediaPaths) ? body.mediaPaths.map(String) : [],
      collection: typeof body.collection === 'string' ? body.collection : null,
      targets: targets.map((raw: any) => ({
        platform: String(raw?.platform || ''),
        accountId: raw?.accountId ? String(raw.accountId) : null,
        format: PUBLISH_FORMATS.includes(raw?.format) ? raw.format : undefined,
        channel: PUBLISH_CHANNELS.includes(raw?.channel) ? raw.channel : undefined,
        variant: raw?.variant && typeof raw.variant === 'object' ? raw.variant : {},
        scheduledAt: Number.isFinite(Number(raw?.scheduledAt)) ? Number(raw.scheduledAt) : null,
      })),
    });
    res.status(201).json({ data: content });
  } catch (error) {
    sendError(res, error);
  }
});

router.patch('/targets/:id', (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const targetId = req.params.id;
    let target = getPublishTarget(userId, targetId);
    if (!target) {
      res.status(404).json({ error: '发布目标不存在' });
      return;
    }
    if (req.body?.variant && typeof req.body.variant === 'object') {
      target = updatePublishTargetVariant(userId, targetId, req.body.variant);
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'accountId')) {
      target = updatePublishTargetAccount(
        userId,
        targetId,
        req.body.accountId ? String(req.body.accountId) : null,
      );
    }
    res.json({ data: target });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/targets/:id/attempts', (req: Request, res: Response) => {
  const target = getPublishTarget(req.user!.userId, req.params.id);
  if (!target) {
    res.status(404).json({ error: '发布目标不存在' });
    return;
  }
  res.json({ data: listPublishAttempts(req.user!.userId, req.params.id) });
});

router.get('/targets/:id/metrics', (req: Request, res: Response) => {
  const target = getPublishTarget(req.user!.userId, req.params.id);
  if (!target) {
    res.status(404).json({ error: '发布目标不存在' });
    return;
  }
  res.json({ data: listPublishMetrics(req.user!.userId, req.params.id) });
});

router.post('/targets/:id/preflight', async (req: Request, res: Response) => {
  try {
    const result = await preflightPublishTarget(req.user!.userId, req.params.id);
    res.json({ data: result });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/targets/:id/approve', (req: Request, res: Response) => {
  try {
    const target = approveTargetForPublishing(req.user!.userId, req.params.id);
    res.json({ data: target });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/targets/:id/reset', (req: Request, res: Response) => {
  try {
    const target = setPublishTargetBackToPending(req.user!.userId, req.params.id);
    res.json({ data: target });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/targets/:id/publish', async (req: Request, res: Response) => {
  try {
    const result = await queuePublishTarget(req.user!.userId, req.params.id);
    if (!result.queued) {
      res.status(409).json({
        error: result.preflight.errors.map((item) => item.message).join('；') || '目标已在发布队列中',
        code: result.preflight.ok ? 'ALREADY_QUEUED' : 'PREFLIGHT_FAILED',
        data: {
          target: result.target,
          preflight: result.preflight,
        },
      });
      return;
    }
    res.status(202).json({
      data: {
        target: result.target,
        preflight: result.preflight,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/targets/:id/query', async (req: Request, res: Response) => {
  try {
    const target = await refreshPublishTarget(req.user!.userId, req.params.id);
    res.json({ data: target });
  } catch (error) {
    sendError(res, error);
  }
});

export default router;

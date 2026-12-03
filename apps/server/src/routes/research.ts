import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  ResearchError,
  getResearchChannelCatalog,
  getResearchStatus,
  readResearch,
  searchResearch,
} from '../research/connectors.js';
import {
  deleteXiaohongshuAuth,
  getXiaohongshuAuthStatus,
  getXiaohongshuCookie,
  markXiaohongshuAuthExpired,
  markXiaohongshuAuthVerified,
  saveXiaohongshuAuth,
} from '../research/xiaohongshu-auth.js';

const router = Router();
router.use(authMiddleware);

function errorResponse(res: Response, error: unknown): void {
  if (error instanceof ResearchError) {
    const status = error.code === 'BAD_INPUT' || error.code === 'UNSUPPORTED' ? 422
      : error.code === 'AUTH_REQUIRED' ? 401
      : error.code === 'NOT_FOUND' ? 404
        : error.code === 'RATE_LIMITED' ? 429
          : error.code === 'TIMEOUT' ? 504
            : 502;
    res.status(status).json({
      error: error.message,
      code: error.code,
      hint: error.hint,
      ...(error.details ? { details: error.details } : {}),
    });
    return;
  }
  res.status(500).json({ error: error instanceof Error ? error.message : '联网调研失败' });
}

router.get('/status', (_req: Request, res: Response) => {
  res.json({ data: getResearchStatus() });
});

router.get('/channels', (req: Request, res: Response) => {
  const key = typeof req.query.channel === 'string' ? req.query.channel.trim().toLowerCase() : '';
  const channels = getResearchChannelCatalog();
  if (key) {
    const channel = channels.find((item) => item.key === key);
    if (!channel) {
      res.status(404).json({ error: '渠道不存在' });
      return;
    }
    res.json({ data: [channel] });
    return;
  }
  res.json({ data: channels });
});

router.get('/credentials/xiaohongshu', (req: Request, res: Response) => {
  res.json({ data: getXiaohongshuAuthStatus(req.user!.userId) });
});

router.put('/credentials/xiaohongshu', (req: Request, res: Response) => {
  try {
    res.json({
      data: saveXiaohongshuAuth(req.user!.userId, {
        label: req.body?.label,
        cookie: req.body?.cookie,
      }),
    });
  } catch (error) {
    res.status(422).json({
      error: error instanceof Error ? error.message : '保存小红书连接失败。',
      code: 'BAD_INPUT',
    });
  }
});

router.delete('/credentials/xiaohongshu', (req: Request, res: Response) => {
  deleteXiaohongshuAuth(req.user!.userId);
  res.json({ data: getXiaohongshuAuthStatus(req.user!.userId) });
});

router.post('/search', async (req: Request, res: Response) => {
  const controller = new AbortController();
  const onClose = () => { if (!res.writableEnded) controller.abort(); };
  res.once('close', onClose);
  try {
    res.json({
      data: await searchResearch({
        query: req.body?.query,
        channels: req.body?.channels,
        limit: req.body?.limit,
      }, controller.signal, { scope: { userId: req.user?.userId } }),
    });
  } catch (error) {
    errorResponse(res, error);
  } finally {
    res.off('close', onClose);
  }
});

router.post('/read', async (req: Request, res: Response) => {
  const controller = new AbortController();
  const onClose = () => { if (!res.writableEnded) controller.abort(); };
  res.once('close', onClose);
  try {
    const targetUrl = String(req.body?.url || '');
    const cookie = getXiaohongshuCookie(req.user!.userId);
    const isXiaohongshu = /^https?:\/\/(?:www\.)?xiaohongshu\.com\//i.test(targetUrl);
    res.json({
      data: await readResearch({
        url: req.body?.url,
        maxChars: req.body?.maxChars,
        transcriptOnly: req.body?.transcriptOnly,
        sourceId: req.body?.sourceId,
      }, controller.signal, {
        scope: { userId: req.user?.userId },
        auth: { xiaohongshuCookie: cookie },
      }),
    });
    if (isXiaohongshu && cookie) markXiaohongshuAuthVerified(req.user!.userId);
  } catch (error) {
    if (error instanceof ResearchError && error.code === 'AUTH_REQUIRED') {
      markXiaohongshuAuthExpired(req.user!.userId);
    }
    errorResponse(res, error);
  } finally {
    res.off('close', onClose);
  }
});

export default router;

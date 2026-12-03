import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  ResearchError,
  getResearchChannelCatalog,
  getResearchStatus,
  readResearch,
  searchResearch,
} from '../research/connectors.js';

const router = Router();
router.use(authMiddleware);

function errorResponse(res: Response, error: unknown): void {
  if (error instanceof ResearchError) {
    const status = error.code === 'BAD_INPUT' || error.code === 'UNSUPPORTED' ? 422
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
    res.json({
      data: await readResearch({
        url: req.body?.url,
        maxChars: req.body?.maxChars,
        transcriptOnly: req.body?.transcriptOnly,
        sourceId: req.body?.sourceId,
      }, controller.signal, { scope: { userId: req.user?.userId } }),
    });
  } catch (error) {
    errorResponse(res, error);
  } finally {
    res.off('close', onClose);
  }
});

export default router;

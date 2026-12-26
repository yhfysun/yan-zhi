import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  AgentWorkcellError,
  acceptAndMergeAgentWorkcell,
  controlAgentWorkcellService,
  createAgentWorkcellReviewComment,
  createAgentWorkcellCheckpoint,
  getAgentWorkcellDiff,
  getAgentWorkcellDetail,
  getAgentWorkcellServices,
  listAgentWorkcells,
  previewAgentWorkcellCleanup,
  resolveAgentWorkcellReviewComment,
  resolveAgentWorkcellPreviewTarget,
  restoreAgentWorkcellCheckpoint,
  runAgentWorkcellCleanup,
  sendAgentWorkcellReviewBatch,
  verifyAgentWorkcell,
} from '../services/agent-workcells.js';
import {
  WorkcellFeedbackError,
  cancelWorkcellFeedbackLoop,
  continueWorkcellFeedbackLoop,
  getLatestWorkcellFeedbackLoop,
  startWorkcellFeedbackLoop,
} from '../services/run-feedback-loop.js';

const router = Router();
router.use(authMiddleware);

function userIdOf(req: Request): string {
  return (req as any).user?.id || (req as any).user?.userId || 'local';
}

function workspaceIdOf(req: Request): string | null {
  return (req as any).workspace?.workspace?.id || null;
}

function fail(res: Response, error: unknown): void {
  if (error instanceof AgentWorkcellError || error instanceof WorkcellFeedbackError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  console.error('[workcells] 处理失败：', error);
  res.status(500).json({ error: `任务工作区出错：${message}` });
}

router.get('/', (req, res) => {
  try {
    res.json({
      data: listAgentWorkcells(userIdOf(req), {
        dir: typeof req.query.dir === 'string' ? req.query.dir : null,
        workspaceId: workspaceIdOf(req),
      }),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/cleanup/preview', (req, res) => {
  try {
    res.json({
      data: previewAgentWorkcellCleanup(userIdOf(req), {
        olderThanDays: Number(req.query.days) || 14,
        workspaceId: workspaceIdOf(req),
      }),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/cleanup/run', async (req, res) => {
  try {
    res.json({
      data: await runAgentWorkcellCleanup(userIdOf(req), {
        olderThanDays: Number(req.body?.days) || 14,
        workspaceId: workspaceIdOf(req),
      }),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/:id', (req, res) => {
  try {
    res.json({ data: getAgentWorkcellDetail(userIdOf(req), req.params.id, workspaceIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/:id/diff', async (req, res) => {
  try {
    res.json({ data: await getAgentWorkcellDiff(userIdOf(req), req.params.id, workspaceIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/:id/services', (req, res) => {
  try {
    res.json({ data: getAgentWorkcellServices(userIdOf(req), req.params.id, workspaceIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/services/:name/start', async (req, res) => {
  try {
    res.json({
      data: await controlAgentWorkcellService(
        userIdOf(req),
        req.params.id,
        req.params.name,
        'start',
        workspaceIdOf(req),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/services/:name/stop', async (req, res) => {
  try {
    res.json({
      data: await controlAgentWorkcellService(
        userIdOf(req),
        req.params.id,
        req.params.name,
        'stop',
        workspaceIdOf(req),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/verify', async (req, res) => {
  try {
    res.json({
      data: await verifyAgentWorkcell(userIdOf(req), req.params.id, workspaceIdOf(req)),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/:id/feedback-loops/latest', (req, res) => {
  try {
    res.json({
      data: getLatestWorkcellFeedbackLoop(
        userIdOf(req),
        req.params.id,
        workspaceIdOf(req),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/feedback-loops', async (req, res) => {
  try {
    res.json({
      data: await startWorkcellFeedbackLoop(
        userIdOf(req),
        req.params.id,
        {
          mode: req.body?.mode,
          maxRounds: req.body?.maxRounds,
        },
        workspaceIdOf(req),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/feedback-loops/:loopId/cancel', (req, res) => {
  try {
    res.json({
      data: cancelWorkcellFeedbackLoop(
        userIdOf(req),
        req.params.id,
        req.params.loopId,
        workspaceIdOf(req),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/feedback-loops/:loopId/continue', async (req, res) => {
  try {
    res.json({
      data: await continueWorkcellFeedbackLoop(
        userIdOf(req),
        req.params.id,
        req.params.loopId,
        workspaceIdOf(req),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

const SAFE_PREVIEW_RESPONSE_HEADERS = [
  'content-type', 'content-length', 'cache-control', 'etag', 'last-modified', 'x-content-type-options',
];

async function handleWorkcellPreview(req: Request, res: Response) {
  try {
    const port = Number(req.params.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      res.status(400).json({ error: '预览端口无效' });
      return;
    }
    const target = resolveAgentWorkcellPreviewTarget(
      userIdOf(req),
      req.params.id,
      port,
      workspaceIdOf(req),
    );
    const marker = `/preview/${req.params.port}/`;
    const idx = req.path.indexOf(marker);
    const sub = idx >= 0 ? req.path.slice(idx + marker.length) : '';
    if (sub.startsWith('/') || sub.startsWith('//') || sub.includes('..')) {
      res.status(400).json({ error: '预览路径非法' });
      return;
    }
    const qs = new URLSearchParams(String(req.url || '').split('?')[1] || '');
    qs.delete('token');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const upstream = await fetch(`${target.baseUrl}/${sub}${suffix}`, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: {
        ...(typeof req.headers.accept === 'string' ? { Accept: req.headers.accept } : {}),
        ...(typeof req.headers['accept-language'] === 'string'
          ? { 'Accept-Language': req.headers['accept-language'] }
          : {}),
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      res.status(502).json({ error: '上游返回重定向，预览已拒绝' });
      return;
    }
    const body = Buffer.from(await upstream.arrayBuffer());
    if (body.length > 2 * 1024 * 1024) {
      res.status(502).json({ error: '预览响应过大' });
      return;
    }
    for (const header of SAFE_PREVIEW_RESPONSE_HEADERS) {
      const value = upstream.headers.get(header);
      if (value) res.setHeader(header, value);
    }
    res.status(upstream.status).send(body);
  } catch (error) {
    if (error instanceof AgentWorkcellError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    res.status(502).json({ error: '任务工作区服务不可达，预览已关闭' });
  }
}

router.get('/:id/preview/:port', handleWorkcellPreview);
router.get('/:id/preview/:port/*', handleWorkcellPreview);
router.head('/:id/preview/:port', handleWorkcellPreview);
router.head('/:id/preview/:port/*', handleWorkcellPreview);

router.post('/:id/comments', (req, res) => {
  try {
    res.json({
      data: createAgentWorkcellReviewComment(
        userIdOf(req),
        req.params.id,
        req.body || {},
        workspaceIdOf(req),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/comments/:commentId/resolve', (req, res) => {
  try {
    const resolved = req.body?.resolved !== false;
    res.json({
      data: resolveAgentWorkcellReviewComment(
        userIdOf(req),
        req.params.id,
        req.params.commentId,
        resolved,
        workspaceIdOf(req),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/review-batches', (req, res) => {
  try {
    res.json({
      data: sendAgentWorkcellReviewBatch(
        userIdOf(req),
        req.params.id,
        req.body || {},
        workspaceIdOf(req),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/accept-merge', async (req, res) => {
  try {
    res.json({
      data: await acceptAndMergeAgentWorkcell(userIdOf(req), req.params.id, workspaceIdOf(req)),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/checkpoints', (req, res) => {
  try {
    res.json({
      data: createAgentWorkcellCheckpoint(userIdOf(req), req.params.id, workspaceIdOf(req)),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/checkpoints/:checkpointId/restore', async (req, res) => {
  try {
    res.json({
      data: await restoreAgentWorkcellCheckpoint(
        userIdOf(req),
        req.params.id,
        req.params.checkpointId,
        workspaceIdOf(req),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

export default router;

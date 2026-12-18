import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { requestExecutionProfile } from '../services/request-provenance.js';
import {
  AgentJobError,
  acceptAgentJob,
  cancelAgentJob,
  createAgentJob,
  createHumanTaskFromAgentJob,
  createSkillDraftFromAgentJob,
  getAgentJobDetail,
  getAgentJobUsageSummary,
  getAgentRuntimeBinding,
  listAgentJobs,
  requestAgentJobChanges,
  retryAgentJob,
  sendAgentJobMessage,
  setAgentRuntimeBinding,
} from '../services/agent-jobs.js';

const router = Router();
router.use(authMiddleware);

function userIdOf(req: Request): string {
  return (req as any).user?.id || (req as any).user?.userId || 'local';
}

function workspaceIdOf(req: Request): string | null {
  return (req as any).workspace?.workspace?.id || null;
}

function fail(res: Response, error: unknown): void {
  if (error instanceof AgentJobError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  console.error('[agent-jobs] 处理失败：', error);
  res.status(500).json({ error: `AI 执行台出错：${message}` });
}

router.get('/bindings/:agentId', (req, res) => {
  try {
    res.json({ data: getAgentRuntimeBinding(req.params.agentId, userIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

router.put('/bindings/:agentId', (req, res) => {
  try {
    res.json({
      data: setAgentRuntimeBinding(
        userIdOf(req),
        req.params.agentId,
        req.body || {},
        workspaceIdOf(req),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/', (req, res) => {
  try {
    res.json({
      data: listAgentJobs(userIdOf(req), {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        limit: Number(req.query.limit) || 80,
        workspaceId: workspaceIdOf(req),
      }),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/', (req, res) => {
  try {
    res.json({
      data: createAgentJob(userIdOf(req), {
        ...(req.body || {}),
        workspaceId: workspaceIdOf(req),
        executionProfile: requestExecutionProfile(req),
      }),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/usage/summary', (req, res) => {
  try {
    res.json({ data: getAgentJobUsageSummary(userIdOf(req), workspaceIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/:id', (req, res) => {
  try {
    res.json({ data: getAgentJobDetail(userIdOf(req), req.params.id, workspaceIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/runs', (req, res) => {
  try {
    const body = req.body || {};
    const feedback = String(body.feedback || body.instruction || '').trim();
    const profile = requestExecutionProfile(req);
    const opts = { freshWorktree: body.freshWorktree === true || body.fresh === true };
    const result = body.retryOnly
      ? retryAgentJob(userIdOf(req), req.params.id, feedback, workspaceIdOf(req), profile, opts)
      : requestAgentJobChanges(userIdOf(req), req.params.id, feedback, workspaceIdOf(req), profile, opts);
    res.json({ data: result });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/messages', async (req, res) => {
  try {
    const result = await sendAgentJobMessage(
      userIdOf(req),
      req.params.id,
      String(req.body?.content || req.body?.message || ''),
      workspaceIdOf(req),
    );
    res.json({ data: result });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/request-changes', (req, res) => {
  try {
    res.json({
      data: requestAgentJobChanges(
        userIdOf(req),
        req.params.id,
        String(req.body?.feedback || req.body?.reason || ''),
        workspaceIdOf(req),
        requestExecutionProfile(req),
        { freshWorktree: req.body?.freshWorktree === true || req.body?.fresh === true },
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/cancel', (req, res) => {
  try {
    res.json({ data: cancelAgentJob(userIdOf(req), req.params.id, workspaceIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/accept', (req, res) => {
  try {
    res.json({ data: acceptAgentJob(userIdOf(req), req.params.id, workspaceIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/create-human-task', (req, res) => {
  try {
    res.json({ data: createHumanTaskFromAgentJob(userIdOf(req), req.params.id, req.body || {}, workspaceIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/skill-draft', (req, res) => {
  try {
    res.json({ data: createSkillDraftFromAgentJob(userIdOf(req), req.params.id, workspaceIdOf(req)) });
  } catch (error) {
    fail(res, error);
  }
});

export default router;

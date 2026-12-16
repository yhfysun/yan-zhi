import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  addConversationTeamMember,
  addModeTeamMember,
  getModeTeamView,
  removeConversationTeamMember,
  removeModeTeamMember,
  searchModeAgents,
} from '../services/mode-team-service.js';

const router = Router();
router.use(authMiddleware);

function userIdOf(req: Request): string {
  return String(req.user?.userId || 'guest');
}

function fail(res: Response, error: unknown): void {
  res.status(400).json({ error: (error as Error)?.message || String(error) });
}

// 搜索必须定义在 GET /:mode 之前，避免被模态路由吞掉。
router.get('/search', (req: Request, res: Response) => {
  try {
    const userId = userIdOf(req);
    const mode = String(req.query.mode || 'office');
    const conversationId = String(req.query.conversationId || '');
    const q = String(req.query.q || '');
    const limit = Number(req.query.limit) || 8;
    const team = getModeTeamView(userId, mode, conversationId);
    const candidates = searchModeAgents({
      userId,
      query: q,
      mode: team.mode,
      conversationId,
      limit,
    });
    res.json({ data: { team, candidates } });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/conversations/:conversationId/members', (req: Request, res: Response) => {
  try {
    const agentId = String(req.body?.agentId || '').trim();
    if (!agentId) {
      res.status(400).json({ error: 'agentId 为必填项' });
      return;
    }
    const team = addConversationTeamMember(
      userIdOf(req),
      String(req.params.conversationId || ''),
      agentId,
      String(req.body?.roleLabel || ''),
    );
    res.json({ data: team });
  } catch (error) {
    fail(res, error);
  }
});

router.delete('/conversations/:conversationId/members/:agentId', (req: Request, res: Response) => {
  try {
    const removed = removeConversationTeamMember(
      userIdOf(req),
      String(req.params.conversationId || ''),
      String(req.params.agentId || ''),
    );
    const mode = String(req.query.mode || 'office');
    res.json({
      data: {
        removed,
        team: getModeTeamView(
          userIdOf(req),
          mode,
          String(req.params.conversationId || ''),
        ),
      },
    });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/:mode', (req: Request, res: Response) => {
  try {
    const mode = String(req.params.mode || 'office');
    const conversationId = String(req.query.conversationId || '');
    res.json({
      data: getModeTeamView(userIdOf(req), mode, conversationId),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:mode/members', (req: Request, res: Response) => {
  try {
    const mode = String(req.params.mode || 'office');
    const agentId = String(req.body?.agentId || '').trim();
    if (!agentId) {
      res.status(400).json({ error: 'agentId 为必填项' });
      return;
    }
    res.json({
      data: addModeTeamMember(
        userIdOf(req),
        mode,
        agentId,
        String(req.body?.roleLabel || ''),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.delete('/:mode/members/:agentId', (req: Request, res: Response) => {
  try {
    const mode = String(req.params.mode || 'office');
    const removed = removeModeTeamMember(
      userIdOf(req),
      mode,
      String(req.params.agentId || ''),
    );
    res.json({
      data: {
        removed,
        team: getModeTeamView(userIdOf(req), mode),
      },
    });
  } catch (error) {
    fail(res, error);
  }
});

export default router;

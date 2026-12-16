import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  addSpaceTeamMember,
  addConversationTeamMember,
  addModeTeamMember,
  getModeTeamView,
  removeConversationTeamMember,
  removeModeTeamMember,
  removeSpaceTeamMember,
  searchModeAgents,
} from '../services/mode-team-service.js';
import {
  connectConversationAgents,
  deleteBlackboardEntry,
  disconnectConversationAgents,
  listBlackboardEntries,
  listConversationAgentLinks,
  writeBlackboardEntry,
} from '../services/team-collaboration.js';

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

router.get('/conversations/:conversationId/blackboard', (req: Request, res: Response) => {
  try {
    res.json({
      data: listBlackboardEntries(
        userIdOf(req),
        String(req.params.conversationId || ''),
        {
          since: Number(req.query.since) || 0,
          limit: Number(req.query.limit) || 100,
        },
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/conversations/:conversationId/blackboard', (req: Request, res: Response) => {
  try {
    const entry = writeBlackboardEntry({
      userId: userIdOf(req),
      conversationId: String(req.params.conversationId || ''),
      taskId: req.body?.taskId ? String(req.body.taskId) : null,
      authorAgentId: req.body?.authorAgentId ? String(req.body.authorAgentId) : null,
      kind: String(req.body?.kind || 'note'),
      content: String(req.body?.content || ''),
      metadata: req.body?.metadata && typeof req.body.metadata === 'object' ? req.body.metadata : {},
    });
    res.json({ data: entry });
  } catch (error) {
    fail(res, error);
  }
});

router.delete('/conversations/:conversationId/blackboard/:entryId', (req: Request, res: Response) => {
  try {
    res.json({
      data: {
        removed: deleteBlackboardEntry(
          userIdOf(req),
          String(req.params.conversationId || ''),
          String(req.params.entryId || ''),
        ),
      },
    });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/conversations/:conversationId/links', (req: Request, res: Response) => {
  try {
    res.json({
      data: listConversationAgentLinks(
        userIdOf(req),
        String(req.params.conversationId || ''),
      ),
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/conversations/:conversationId/links', (req: Request, res: Response) => {
  try {
    const link = connectConversationAgents({
      userId: userIdOf(req),
      conversationId: String(req.params.conversationId || ''),
      sourceAgentId: req.body?.sourceAgentId ? String(req.body.sourceAgentId) : null,
      targetAgentId: String(req.body?.targetAgentId || ''),
      accessMode: String(req.body?.accessMode || 'interactive'),
    });
    res.json({ data: link });
  } catch (error) {
    fail(res, error);
  }
});

router.delete('/conversations/:conversationId/links/:linkId', (req: Request, res: Response) => {
  try {
    res.json({
      data: {
        removed: disconnectConversationAgents(
          userIdOf(req),
          String(req.params.conversationId || ''),
          String(req.params.linkId || ''),
        ),
      },
    });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/spaces/:spaceId/members', (req: Request, res: Response) => {
  try {
    const spaceId = String(req.params.spaceId || '');
    const agentId = String(req.body?.agentId || '').trim();
    if (!agentId) {
      res.status(400).json({ error: 'agentId 为必填项' });
      return;
    }
    res.json({
      data: {
        added: addSpaceTeamMember(
          userIdOf(req),
          spaceId,
          agentId,
          String(req.body?.roleLabel || ''),
        ),
      },
    });
  } catch (error) {
    fail(res, error);
  }
});

router.delete('/spaces/:spaceId/members/:agentId', (req: Request, res: Response) => {
  try {
    res.json({
      data: {
        removed: removeSpaceTeamMember(
          userIdOf(req),
          String(req.params.spaceId || ''),
          String(req.params.agentId || ''),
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

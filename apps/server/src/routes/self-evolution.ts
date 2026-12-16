import { Router, Request, Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  locateSelfEvolutionSources,
  resolveSelfEvolutionSourceRoot,
  type SelfEvolutionSnapshot,
} from '../services/self-evolution-locator.js';
import {
  applySelfEvolutionProposal,
  createSelfEvolutionProposal,
  getSelfEvolutionProposal,
  listSelfEvolutionProposals,
  prepareSelfEvolutionProposal,
  rejectSelfEvolutionProposal,
  verifySelfEvolutionProposal,
} from '../services/self-evolution.js';

const router = Router();
router.use(authMiddleware);

router.post('/locate', (req: Request, res: Response) => {
  const sourceRoot = resolveSelfEvolutionSourceRoot();
  if (!sourceRoot) {
    res.status(503).json({
      error: '当前运行环境没有可用的言智源码目录，无法定位界面源码',
      code: 'SOURCE_UNAVAILABLE',
    });
    return;
  }

  const snapshot = (req.body?.snapshot && typeof req.body.snapshot === 'object'
    ? req.body.snapshot
    : req.body) as SelfEvolutionSnapshot;
  try {
    const result = locateSelfEvolutionSources({ repoRoot: sourceRoot, snapshot });
    res.json({
      data: {
        sourceRoot,
        ...result,
      },
    });
  } catch (error) {
    res.status(400).json({ error: (error as Error)?.message || String(error) });
  }
});

router.get('/proposals', (req: Request, res: Response) => {
  try {
    res.json({
      data: listSelfEvolutionProposals(
        req.user!.userId,
        Number(req.query.limit) || 50,
      ),
    });
  } catch (error) {
    res.status(400).json({ error: (error as Error)?.message || String(error) });
  }
});

router.post('/proposals', (req: Request, res: Response) => {
  try {
    const snapshot = req.body?.snapshot && typeof req.body.snapshot === 'object'
      ? req.body.snapshot
      : {};
    const proposal = createSelfEvolutionProposal({
      userId: req.user!.userId,
      requirement: String(req.body?.requirement || ''),
      snapshot,
      kind: String(req.body?.kind || 'ui'),
      title: String(req.body?.title || ''),
      locateNow: req.body?.locateNow !== false,
    });
    res.json({ data: proposal });
  } catch (error) {
    res.status(400).json({ error: (error as Error)?.message || String(error) });
  }
});

router.get('/proposals/:id', (req: Request, res: Response) => {
  try {
    res.json({ data: getSelfEvolutionProposal(req.user!.userId, req.params.id) });
  } catch (error) {
    res.status(404).json({ error: (error as Error)?.message || String(error) });
  }
});

router.post('/proposals/:id/prepare', async (req: Request, res: Response) => {
  try {
    res.json({ data: await prepareSelfEvolutionProposal(req.user!.userId, req.params.id) });
  } catch (error) {
    res.status(400).json({ error: (error as Error)?.message || String(error) });
  }
});

router.post('/proposals/:id/verify', async (req: Request, res: Response) => {
  try {
    res.json({ data: await verifySelfEvolutionProposal(req.user!.userId, req.params.id) });
  } catch (error) {
    res.status(400).json({ error: (error as Error)?.message || String(error) });
  }
});

router.post('/proposals/:id/apply', async (req: Request, res: Response) => {
  try {
    res.json({ data: await applySelfEvolutionProposal(req.user!.userId, req.params.id) });
  } catch (error) {
    const message = (error as Error)?.message || String(error);
    res.status(/无法干净应用|冲突/.test(message) ? 409 : 400).json({ error: message });
  }
});

router.post('/proposals/:id/reject', async (req: Request, res: Response) => {
  try {
    res.json({
      data: await rejectSelfEvolutionProposal(
        req.user!.userId,
        req.params.id,
        req.body?.cleanup !== false,
      ),
    });
  } catch (error) {
    res.status(400).json({ error: (error as Error)?.message || String(error) });
  }
});

export default router;

// 智造设计 · 零件路由。
//
//   GET  /api/design/part/library          零件库定义（脚本即真相源）
//   POST /api/design/part/build            构建零件 → 几何事实（不落库）
//   GET  /api/design/part/current          当前 revision
//   GET  /api/design/part/revisions        revision 历史
//   POST /api/design/part/propose          生成变更提案（**只读**，不写 revision）
//   POST /api/design/part/accept           用户明确接受 → 写入新 revision
//   POST /api/design/part/reject           拒绝提案
//
// ★ 核心契约：propose 永远不改当前 revision。任何 AI 变更必须先显示
//   变更前、变更后、受影响稳定对象 ID、约束和检查结果；用户接受后才写入。
//
// ★ 硬约束 2：这里只产出几何事实，不含公差、工艺与结构复核。

import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  DESIGN_PART_LIBRARY,
  buildDesignPart,
  designPartFacts,
  diffDesignPartModels,
  findDesignPart,
  summarizeDesignPartDiff,
  ygeo,
} from '@yan-zhi/shared';
import {
  acceptDesignPartProposal,
  createDesignPartProposal,
  createDesignPartRevision,
  ensureDesignPartSchema,
  getCurrentDesignPart,
  listDesignPartProposals,
  listDesignPartRevisions,
  rejectDesignPartProposal,
} from '../services/design-part-store.js';

const router = Router();
router.use(authMiddleware);
ensureDesignPartSchema();

function userIdOf(req: Request): string {
  return String((req as unknown as { user?: { id?: string } }).user?.id || '');
}

function projectIdOf(body: Record<string, unknown>): string {
  return String(body.projectId || 'default');
}

function fail(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

router.get('/library', (_req: Request, res: Response) => {
  res.json({
    parts: DESIGN_PART_LIBRARY.map((p) => ({
      id: p.id,
      name: p.name,
      drawingNo: p.drawingNo,
      revision: p.revision,
      material: p.material,
      units: p.units,
      script: p.script,
    })),
  });
});

router.post('/build', (req: Request, res: Response) => {
  const body = (req.body || {}) as Record<string, unknown>;
  try {
    const partId = String(body.partId || '');
    const script = typeof body.script === 'string' ? body.script : '';
    if (!partId && !script.trim()) {
      return fail(res, 400, '需要 partId 或 script');
    }
    const built = partId
      ? (() => {
        const def = findDesignPart(partId);
        if (!def) return null;
        return buildDesignPart(def);
      })()
      : null;
    if (partId && !built) return fail(res, 404, `零件库里没有 ${partId}`);
    const result = built ?? (() => {
      const { model, violations } = ygeo.runPipe(script, { strict: true });
      return { definition: null, model, violations: violations.map((v) => v.message), facts: designPartFacts(model) };
    })();
    res.json({
      geometryOnly: true,
      units: result.model.units,
      partCount: result.model.parts.length,
      facts: result.facts,
      violations: result.violations,
      observations: result.model.observations,
      model: ygeo.serializeModel(result.model),
    });
  } catch (e) {
    fail(res, 400, e instanceof Error ? e.message : String(e));
  }
});

router.get('/current', (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const projectId = String(req.query.projectId || 'default');
  const partRef = String(req.query.partRef || '');
  if (!partRef) return fail(res, 400, '需要 partRef');
  const row = getCurrentDesignPart(userId, projectId, partRef);
  if (!row) return res.json({ current: null });
  res.json({
    geometryOnly: true,
    current: {
      partRef: row.partRef,
      revision: row.revision,
      units: row.units,
      script: row.script,
      facts: JSON.parse(row.factsJson),
      createdAt: row.createdAt,
    },
  });
});

router.get('/revisions', (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const projectId = String(req.query.projectId || 'default');
  const partRef = String(req.query.partRef || '');
  if (!partRef) return fail(res, 400, '需要 partRef');
  res.json({
    revisions: listDesignPartRevisions(userId, projectId, partRef).map((r) => ({
      revision: r.revision,
      units: r.units,
      createdAt: r.createdAt,
      facts: JSON.parse(r.factsJson),
    })),
  });
});

router.get('/proposals', (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const projectId = String(req.query.projectId || 'default');
  const partRef = String(req.query.partRef || '');
  if (!partRef) return fail(res, 400, '需要 partRef');
  res.json({
    proposals: listDesignPartProposals(userId, projectId, partRef).map((p) => ({
      id: p.id,
      partRef: p.partRef,
      baseRevision: p.baseRevision,
      status: p.status,
      note: p.note,
      createdAt: p.createdAt,
      decidedAt: p.decidedAt,
      diff: JSON.parse(p.diffJson),
    })),
  });
});

/**
 * 生成变更提案。**只读**：不写 design_part。
 * 返回变更前后、受影响稳定对象 ID、约束与检查结果，供用户审阅。
 */
router.post('/propose', (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const body = (req.body || {}) as Record<string, unknown>;
  const projectId = projectIdOf(body);
  const partRef = String(body.partRef || '');
  const script = typeof body.script === 'string' ? body.script : '';
  if (!partRef) return fail(res, 400, '需要 partRef');
  if (!script.trim()) return fail(res, 400, '需要 script');

  try {
    const current = getCurrentDesignPart(userId, projectId, partRef);
    const before = current
      ? ygeo.deserializeModel(JSON.parse(current.modelJson))
      : ygeo.emptyModel();
    const { model: after } = ygeo.runPipe(script, { strict: true });
    const diff = diffDesignPartModels(before, after);
    const facts = designPartFacts(after);

    const proposal = createDesignPartProposal({
      userId,
      projectId,
      partRef,
      baseRevision: current?.revision ?? 0,
      script,
      diffJson: JSON.stringify(diff),
      modelJson: JSON.stringify(ygeo.serializeModel(after)),
      factsJson: JSON.stringify(facts),
      note: String(body.note || ''),
    });

    res.json({
      geometryOnly: true,
      proposalId: proposal.id,
      partRef,
      baseRevision: proposal.baseRevision,
      status: proposal.status,
      diff,
      summary: summarizeDesignPartDiff(diff),
      facts,
    });
  } catch (e) {
    fail(res, 400, e instanceof Error ? e.message : String(e));
  }
});

/**
 * 接受提案 → 写入新 revision。
 * ★ 需要用户明确确认：confirmed 必须为 true，否则拒绝。
 */
router.post('/accept', (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const body = (req.body || {}) as Record<string, unknown>;
  const proposalId = String(body.proposalId || '');
  if (!proposalId) return fail(res, 400, '需要 proposalId');
  if (body.confirmed !== true) {
    return fail(res, 400, '写入 revision 需要用户明确确认（confirmed=true）');
  }
  try {
    const { proposal, part } = acceptDesignPartProposal(userId, proposalId);
    res.json({
      geometryOnly: true,
      status: proposal.status,
      partRef: part.partRef,
      revision: part.revision,
      facts: JSON.parse(part.factsJson),
    });
  } catch (e) {
    fail(res, 400, e instanceof Error ? e.message : String(e));
  }
});

router.post('/reject', (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const body = (req.body || {}) as Record<string, unknown>;
  const proposalId = String(body.proposalId || '');
  if (!proposalId) return fail(res, 400, '需要 proposalId');
  try {
    const proposal = rejectDesignPartProposal(userId, proposalId, String(body.note || ''));
    res.json({ status: proposal.status, proposalId: proposal.id });
  } catch (e) {
    fail(res, 400, e instanceof Error ? e.message : String(e));
  }
});

/** 新建零件（首次落库；不是 AI 变更，所以不需要提案流程） */
router.post('/create', (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const body = (req.body || {}) as Record<string, unknown>;
  const projectId = projectIdOf(body);
  const partRef = String(body.partRef || '');
  const script = typeof body.script === 'string' ? body.script : '';
  if (!partRef) return fail(res, 400, '需要 partRef');
  if (!script.trim()) return fail(res, 400, '需要 script');
  try {
    const { model } = ygeo.runPipe(script, { strict: true });
    const row = createDesignPartRevision({
      userId,
      projectId,
      partRef,
      script,
      units: model.units,
      modelJson: JSON.stringify(ygeo.serializeModel(model)),
      factsJson: JSON.stringify(designPartFacts(model)),
    });
    res.json({
      geometryOnly: true,
      partRef: row.partRef,
      revision: row.revision,
      facts: JSON.parse(row.factsJson),
    });
  } catch (e) {
    fail(res, 400, e instanceof Error ? e.message : String(e));
  }
});

export default router;

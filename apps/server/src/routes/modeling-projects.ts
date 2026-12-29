import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  acceptModelingProjectProposal,
  commitModelingProjectRevision,
  createModelingProjectProposal,
  createModelingProjectRevision,
  ensureModelingProjectSchema,
  getCurrentModelingProject,
  getModelingProjectProposal,
  listModelingProjectProposals,
  listModelingProjectRevisions,
  listModelingProjects,
  rejectModelingProjectProposal,
} from '../services/modeling-project-store.js';
import {
  diffModelingProjectDocuments,
  summarizeModelingProjectDocument,
} from '../services/modeling-project-diff.js';

const router = Router();
router.use(authMiddleware);
ensureModelingProjectSchema();

const MAX_PROJECT_DOCUMENT_BYTES = 20 * 1024 * 1024;

function userIdOf(req: Request): string {
  return String((req as unknown as { user?: { id?: string } }).user?.id || '');
}

function projectIdOf(req: Request): string {
  return String(req.params.projectId || '').trim().slice(0, 120);
}

function fail(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

function documentOf(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const document = value as Record<string, unknown>;
  if (document.format !== 'yanzhi.modeling.project' || Number(document.version) !== 2) return null;
  return document;
}

function validateDocumentSize(document: Record<string, unknown>, res: Response): boolean {
  const bytes = Buffer.byteLength(JSON.stringify(document), 'utf8');
  if (bytes > MAX_PROJECT_DOCUMENT_BYTES) {
    fail(res, 413, `建模项目文档超过 ${Math.round(MAX_PROJECT_DOCUMENT_BYTES / 1024 / 1024)} MB 限制`);
    return false;
  }
  return true;
}

function projectSummary(row: {
  projectId: string;
  revision: number;
  name: string;
  documentJson: string;
  createdAt: number;
}) {
  return {
    projectId: row.projectId,
    revision: row.revision,
    name: row.name,
    document: JSON.parse(row.documentJson),
    createdAt: row.createdAt,
  };
}

router.get('/', (req: Request, res: Response) => {
  const rows = listModelingProjects(userIdOf(req));
  res.json({
    projects: rows.map((row) => projectSummary(row)),
  });
});

router.get('/:projectId', (req: Request, res: Response) => {
  const projectId = projectIdOf(req);
  if (!projectId) return fail(res, 400, '需要 projectId');
  const row = getCurrentModelingProject(userIdOf(req), projectId);
  if (!row) return res.json({ current: null });
  res.json({ current: projectSummary(row) });
});

router.get('/:projectId/revisions', (req: Request, res: Response) => {
  const projectId = projectIdOf(req);
  if (!projectId) return fail(res, 400, '需要 projectId');
  res.json({
    revisions: listModelingProjectRevisions(userIdOf(req), projectId).map((row) => ({
      projectId: row.projectId,
      revision: row.revision,
      name: row.name,
      createdAt: row.createdAt,
      summary: JSON.parse(row.summaryJson),
    })),
  });
});

router.get('/:projectId/proposals', (req: Request, res: Response) => {
  const projectId = projectIdOf(req);
  if (!projectId) return fail(res, 400, '需要 projectId');
  res.json({
    proposals: listModelingProjectProposals(userIdOf(req), projectId).map((row) => ({
      id: row.id,
      projectId: row.projectId,
      baseRevision: row.baseRevision,
      status: row.status,
      note: row.note,
      createdAt: row.createdAt,
      decidedAt: row.decidedAt,
      diff: JSON.parse(row.diffJson),
    })),
  });
});

/** 新建项目（用户手动创建，不是 AI 变更）。 */
router.post('/', (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const body = (req.body || {}) as Record<string, unknown>;
  const projectId = String(body.projectId || '').trim().slice(0, 120);
  const document = documentOf(body.document);
  if (!projectId) return fail(res, 400, '需要 projectId');
  if (!document) return fail(res, 400, '需要 yanzhi.modeling.project v2 文档');
  if (!validateDocumentSize(document, res)) return;
  try {
    const documentJson = JSON.stringify(document);
    const row = createModelingProjectRevision({
      userId,
      projectId,
      name: String(document.name || '未命名工程'),
      documentJson,
      summaryJson: JSON.stringify(summarizeModelingProjectDocument(document)),
    });
    res.json({ current: projectSummary(row) });
  } catch (error) {
    fail(res, 400, error instanceof Error ? error.message : String(error));
  }
});

/** 手动保存：用户直接操作产生的不可变 revision，必须带 expectedRevision。 */
router.post('/:projectId/revisions', (req: Request, res: Response) => {
  const projectId = projectIdOf(req);
  const body = (req.body || {}) as Record<string, unknown>;
  const document = documentOf(body.document);
  if (!projectId) return fail(res, 400, '需要 projectId');
  if (!document) return fail(res, 400, '需要 yanzhi.modeling.project v2 文档');
  if (!validateDocumentSize(document, res)) return;
  const expectedRevision = Number(body.expectedRevision);
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
    return fail(res, 400, '需要 expectedRevision');
  }
  try {
    const row = commitModelingProjectRevision({
      userId: userIdOf(req),
      projectId,
      expectedRevision,
      name: String(document.name || '未命名工程'),
      documentJson: JSON.stringify(document),
      summaryJson: JSON.stringify(summarizeModelingProjectDocument(document)),
    });
    res.json({ current: projectSummary(row) });
  } catch (error) {
    fail(res, 409, error instanceof Error ? error.message : String(error));
  }
});

/**
 * AI 变更提案。**只写提案表，不写 modeling_project revision**。
 * 文档里的几何必须由用户确认后才能 accept。
 */
router.post('/:projectId/propose', (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const projectId = projectIdOf(req);
  const body = (req.body || {}) as Record<string, unknown>;
  const document = documentOf(body.document);
  if (!projectId) return fail(res, 400, '需要 projectId');
  if (!document) return fail(res, 400, '需要 yanzhi.modeling.project v2 文档');
  if (!validateDocumentSize(document, res)) return;
  const current = getCurrentModelingProject(userId, projectId);
  const baseRevision = Number.isInteger(Number(body.baseRevision))
    ? Number(body.baseRevision)
    : (current?.revision ?? 0);
  if (current && current.revision !== baseRevision) {
    return fail(res, 409, `提案基准 revision 已过期（请求 ${baseRevision}，当前 ${current.revision}）`);
  }
  try {
    const before = current ? JSON.parse(current.documentJson) : null;
    const diff = diffModelingProjectDocuments(before, document);
    const proposal = createModelingProjectProposal({
      userId,
      projectId,
      baseRevision,
      documentJson: JSON.stringify(document),
      diffJson: JSON.stringify(diff),
      note: String(body.note || ''),
    });
    res.json({
      proposalId: proposal.id,
      projectId,
      baseRevision: proposal.baseRevision,
      status: proposal.status,
      diff,
      summary: diff.summary,
    });
  } catch (error) {
    fail(res, 400, error instanceof Error ? error.message : String(error));
  }
});

/** 用户明确确认后才写入新的 revision。 */
router.post('/:projectId/accept', (req: Request, res: Response) => {
  const userId = userIdOf(req);
  const projectId = projectIdOf(req);
  const body = (req.body || {}) as Record<string, unknown>;
  const proposalId = String(body.proposalId || '');
  if (!projectId) return fail(res, 400, '需要 projectId');
  if (!proposalId) return fail(res, 400, '需要 proposalId');
  if (body.confirmed !== true) {
    return fail(res, 400, '写入 revision 需要用户明确确认（confirmed=true）');
  }
  try {
    const pending = getModelingProjectProposal(userId, proposalId);
    if (!pending || pending.projectId !== projectId) {
      return fail(res, 404, '提案不存在、无权访问或不属于当前项目');
    }
    const { proposal, project } = acceptModelingProjectProposal(userId, proposalId);
    res.json({
      status: proposal.status,
      projectId: project.projectId,
      revision: project.revision,
      summary: JSON.parse(project.summaryJson),
    });
  } catch (error) {
    fail(res, 409, error instanceof Error ? error.message : String(error));
  }
});

router.post('/:projectId/reject', (req: Request, res: Response) => {
  const projectId = projectIdOf(req);
  const body = (req.body || {}) as Record<string, unknown>;
  const proposalId = String(body.proposalId || '');
  if (!projectId) return fail(res, 400, '需要 projectId');
  if (!proposalId) return fail(res, 400, '需要 proposalId');
  try {
    const pending = getModelingProjectProposal(userIdOf(req), proposalId);
    if (!pending || pending.projectId !== projectId) {
      return fail(res, 404, '提案不存在、无权访问或不属于当前项目');
    }
    const proposal = rejectModelingProjectProposal(
      userIdOf(req),
      proposalId,
      String(body.note || ''),
    );
    res.json({ status: proposal.status, proposalId: proposal.id });
  } catch (error) {
    fail(res, 400, error instanceof Error ? error.message : String(error));
  }
});

export default router;

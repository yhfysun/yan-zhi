/**
 * 知识工作台 HTTP 面（2026-12-05 · 三栏改造方案任务 7 的服务端部分）
 *
 * 全部走 authMiddleware + 库主权限校验（服务函数内部已做）。
 * 编译/问答双模式：agent（执行器已注册）或 manual（前端提交编纂员 JSON，走同一校验链）。
 */
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  captureSource,
  listKnowledgeInbox,
  archiveInboxItem,
  listKnowledgePages,
  getKnowledgePage,
  editKnowledgePage,
  type KbSourceKind,
} from '../services/knowledge-workbench.js';
import {
  createProposalFromInbox,
  createProposalManual,
  listProposals,
  approveProposal,
  rejectProposal,
  applyProposal,
} from '../services/knowledge-compile.js';
import { answerFromKnowledgeBase, registerQaDeps } from '../services/knowledge-qa.js';
import { runAudit, getAuditReport, listAuditReports, convertIssueToTask } from '../services/knowledge-audit.js';
import { db } from '../db.js';

const router = Router();
router.use(authMiddleware);

const SOURCE_KINDS: KbSourceKind[] = ['browser_page', 'markdown_file', 'chat_message', 'paste_text'];

function err(res: Response, e: unknown, code = 400): Response {
  return res.status(code).json({ error: String((e as any)?.message || e) });
}

/* ── 收录 + 收件箱 ──────────────────────────────────────────────── */

router.post('/capture', async (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const kind = SOURCE_KINDS.includes(b.sourceKind) ? b.sourceKind as KbSourceKind : null;
    if (!kind) return err(res, `sourceKind 必须是 ${SOURCE_KINDS.join('/')}`);
    const r = await captureSource({
      baseId: String(b.baseId || ''),
      userId: (req as any).user.userId,
      sourceKind: kind,
      title: String(b.title || ''),
      content: String(b.content || ''),
      url: b.url ? String(b.url) : undefined,
      sourcePath: b.sourcePath ? String(b.sourcePath) : undefined,
      author: b.author ? String(b.author) : undefined,
    });
    res.json({ data: r });
  } catch (e) { err(res, e); }
});

router.get('/inbox', (req: Request, res: Response) => {
  try {
    const rows = listKnowledgeInbox(
      (req as any).user.userId,
      String(req.query.baseId || ''),
      req.query.status ? String(req.query.status) : undefined,
    );
    res.json({ data: rows });
  } catch (e) { err(res, e); }
});

router.post('/inbox/:id/archive', (req: Request, res: Response) => {
  try {
    archiveInboxItem((req as any).user.userId, req.params.id);
    res.json({ data: { ok: true } });
  } catch (e) { err(res, e); }
});

/* ── 编译提案（agent / manual 双模式）───────────────────────────── */

router.get('/pages', (req: Request, res: Response) => {
  try {
    res.json({ data: listKnowledgePages((req as any).user.userId, String(req.query.baseId || '')) });
  } catch (e) { err(res, e); }
});

router.get('/pages/:id', (req: Request, res: Response) => {
  try {
    res.json({ data: getKnowledgePage((req as any).user.userId, req.params.id) });
  } catch (e) { err(res, e); }
});

// 用户手编知识页（走修订记录，手编也是一版历史）
router.put('/pages/:id', (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const r = editKnowledgePage((req as any).user.userId, req.params.id, {
      title: b.title !== undefined ? String(b.title) : undefined,
      contentMd: String(b.contentMd || ''),
    });
    res.json({ data: r });
  } catch (e) { err(res, e); }
});

router.post('/compile', async (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const inboxId = String(b.inboxId || '');
    const r = b.proposalJson
      ? createProposalManual((req as any).user.userId, inboxId, String(b.proposalJson))
      : await createProposalFromInbox((req as any).user.userId, inboxId);
    res.json({ data: r });
  } catch (e) { err(res, e); }
});

router.get('/proposals', (req: Request, res: Response) => {
  try {
    const rows = listProposals(
      (req as any).user.userId,
      String(req.query.baseId || ''),
      req.query.status ? String(req.query.status) : undefined,
    );
    res.json({ data: rows });
  } catch (e) { err(res, e); }
});

router.post('/proposals/:id/approve', (req: Request, res: Response) => {
  try {
    res.json({ data: approveProposal((req as any).user.userId, req.params.id) });
  } catch (e) { err(res, e); }
});

router.post('/proposals/:id/reject', (req: Request, res: Response) => {
  try {
    rejectProposal((req as any).user.userId, req.params.id, req.body?.reason ? String(req.body.reason) : undefined);
    res.json({ data: { ok: true } });
  } catch (e) { err(res, e); }
});

router.post('/proposals/:id/apply', (req: Request, res: Response) => {
  try {
    const r = applyProposal((req as any).user.userId, req.params.id, String(req.body?.token || ''));
    res.json({ data: r });
  } catch (e) { err(res, e); }
});

/* ── 带出处问答 ────────────────────────────────────────────────── */

/** 手动问答：前端提交问答员 JSON，走同一引用校验链（执行器未注册时的兜底路径） */
router.post('/qa', async (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const baseId = String(b.baseId || '');
    const userId = (req as any).user.userId;
    const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(baseId) as any;
    if (!base || base.user_id !== userId) return err(res, '无权操作该知识库');
    if (b.answerJson) {
      // 手动模式：前端直接提交答案 JSON，走引用校验（复用 qa 服务的校验入口）
      const { parseQaAnswer, validateQaCitations } = await import('../services/knowledge-qa.js');
      const answer = parseQaAnswer(String(b.answerJson));
      if (!answer) return err(res, '问答输出无法解析为结构化结果');
      const v = validateQaCitations(answer);
      return res.json({ data: { ...v, saveHint: '保存为问题分析页请走提案流程（不直接写入）' } });
    }
    const r = await answerFromKnowledgeBase(userId, baseId, String(b.question || ''), {
      platformId: typeof b.platformId === 'string' ? b.platformId.trim() || undefined : undefined,
      modelId: typeof b.modelId === 'string' ? b.modelId.trim() || undefined : undefined,
    });
    res.json({ data: r });
  } catch (e) { err(res, e); }
});

/* ── 健康审计 ──────────────────────────────────────────────────── */

router.post('/audit', (req: Request, res: Response) => {
  try {
    const b = req.body || {};
    const scope = ['base', 'folder', 'page'].includes(b.scope) ? b.scope : 'base';
    const r = runAudit((req as any).user.userId, String(b.baseId || ''), scope, b.targetRef ? String(b.targetRef) : undefined);
    res.json({ data: r });
  } catch (e) { err(res, e); }
});

router.get('/audit/reports', (req: Request, res: Response) => {
  try {
    res.json({ data: listAuditReports((req as any).user.userId, String(req.query.baseId || '')) });
  } catch (e) { err(res, e); }
});

router.get('/audit/reports/:id', (req: Request, res: Response) => {
  try {
    const r = getAuditReport((req as any).user.userId, req.params.id);
    if (!r) return err(res, '报告不存在', 404);
    res.json({ data: r });
  } catch (e) { err(res, e); }
});

router.post('/audit/issues/:id/convert', (req: Request, res: Response) => {
  try {
    res.json({ data: convertIssueToTask((req as any).user.userId, req.params.id) });
  } catch (e) { err(res, e); }
});

/** 问答执行器注册出口（llm-task-manager 接入时调用；本期未接入走 manual 模式） */
export { registerQaDeps };

export default router;

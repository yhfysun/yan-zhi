// 成长守护 · HTTP 路由（挂载于 /api/learning/guardian）。
// 只做鉴权、参数校验与 HTTP 编排；业务规则全部收口在 guardian/{grading,entitlement,service}.ts。
import { Router } from 'express';
import { authMiddleware } from '../../auth.js';
import { normalizeUnlockAction } from './entitlement.js';
import { normalizeQuestionKind, validateQuestionPack } from './grading.js';
import * as svc from './service.js';

const router = Router();
router.use(authMiddleware);

function uid(req: any): string {
  return String(req.user?.userId || 'guest');
}

function fail(res: any, err: unknown): void {
  const e = err as any;
  res.status(400).json({ error: e instanceof Error ? e.message : String(e), issues: e?.issues });
}

function childGuard(req: any, res: any): boolean {
  try {
    svc.getChild(uid(req), String(req.params.childId || ''));
    return true;
  } catch (e) {
    fail(res, e);
    return false;
  }
}

// 学生端凭一次性配对码绑定（无需家长 PIN，码 5 分钟有效且兑换即失效）
router.post('/pair/redeem', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: svc.redeemPairCode(String(b?.code ?? ''), {
      deviceId: String(b?.deviceId ?? ''), name: String(b?.name ?? ''),
      platform: String(b?.platform ?? ''), capabilityLevel: Number(b?.capabilityLevel ?? 0),
    }) });
  } catch (e) { fail(res, e); }
});

// ── 家长 PIN 与孩子档案 ──────────────────────────────────────────────────────
router.get('/pin/status', (req, res) => {
  res.json({ data: { enabled: svc.hasParentPin(uid(req)) } });
});

router.post('/pin', (req, res) => {
  try {
    svc.setParentPin(uid(req), String((req.body as any)?.pin ?? ''));
    res.json({ data: { enabled: true } });
  } catch (e) { fail(res, e); }
});

router.get('/children', (req, res) => {
  res.json({ data: svc.listChildren(uid(req)) });
});

router.post('/children', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: svc.createChild(uid(req), String(b?.name ?? ''), String(b?.grade ?? '')) });
  } catch (e) { fail(res, e); }
});

// ── 计划与规则 ────────────────────────────────────────────────────────────────
router.get('/children/:childId/rule', (req, res) => {
  if (!childGuard(req, res)) return;
  res.json({ data: svc.getRule(String(req.params.childId)) });
});

router.put('/children/:childId/rule', (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    const { pin, ...rule } = req.body as any;
    if (svc.hasParentPin(uid(req))) svc.verifyParentPin(uid(req), String(pin ?? '')) || (() => { throw new Error('家长 PIN 不正确'); })();
    res.json({ data: svc.saveRule(String(req.params.childId), rule) });
  } catch (e) { fail(res, e); }
});

// ── 状态与家长动作 ────────────────────────────────────────────────────────────
router.get('/children/:childId/state', (req, res) => {
  if (!childGuard(req, res)) return;
  const childId = String(req.params.childId);
  res.json({ data: {
    entitlement: svc.getEntitlement(childId),
    session: svc.getSessionState(childId),
    rule: svc.getRule(childId),
  } });
});

router.post('/children/:childId/action', (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    const b = req.body as any;
    const action = normalizeUnlockAction(b?.action);
    if (!action) throw new Error('不支持的家长动作');
    res.json({ data: svc.applyParentUnlock(uid(req), String(req.params.childId), action, Number(b?.minutes ?? 0), b?.pin, String(b?.note ?? '')) });
  } catch (e) { fail(res, e); }
});

router.get('/children/:childId/audit', (req, res) => {
  if (!childGuard(req, res)) return;
  res.json({ data: svc.listUnlockAudit(String(req.params.childId)) });
});

router.post('/children/:childId/usage', (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    const b = req.body as any;
    res.json({ data: svc.reportUsageMinutes(String(req.params.childId), Number(b?.studyMin ?? 0), Number(b?.playMin ?? 0)) });
  } catch (e) { fail(res, e); }
});

// ── 题库与出题 ────────────────────────────────────────────────────────────────
router.get('/children/:childId/packages', (req, res) => {
  if (!childGuard(req, res)) return;
  res.json({ data: svc.listPackages(String(req.params.childId)) });
});

router.post('/children/:childId/packages', (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    const b = req.body as any;
    const questions = Array.isArray(b?.questions) ? b.questions : [];
    questions.forEach((q: any) => { q.kind = normalizeQuestionKind(q?.kind) ?? q?.kind; });
    res.json({ data: svc.createQuestionPackage(uid(req), String(req.params.childId), {
      name: String(b?.name ?? ''), source: b?.source, grade: String(b?.grade ?? ''),
      subject: String(b?.subject ?? ''), questions, publish: !!b?.publish,
    }) });
  } catch (e) { fail(res, e); }
});

router.post('/children/:childId/packages/:packageId/publish', (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    res.json({ data: svc.publishPackage(uid(req), String(req.params.childId), String(req.params.packageId), (req.body as any)?.pin) });
  } catch (e) { fail(res, e); }
});

router.post('/children/:childId/questions/preview', (req, res) => {
  if (!childGuard(req, res)) return;
  const b = req.body as any;
  const questions = Array.isArray(b?.questions) ? b.questions : svc.splitImportedQuestions(String(b?.text ?? ''));
  res.json({ data: { questions, issues: validateQuestionPack(questions) } });
});

router.post('/children/:childId/pair-code', (req, res) => {
  if (!childGuard(req, res)) return;
  res.json({ data: svc.createPairCode(uid(req), String(req.params.childId)) });
});

router.post('/children/:childId/questions/parse-file', async (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    const b = req.body as any;
    res.json({ data: await svc.parseUploadedQuestions(String(req.params.childId), String(b?.fileName ?? ''), String(b?.base64 ?? '')) });
  } catch (e) { fail(res, e); }
});

router.get('/children/:childId/wrong-questions', (req, res) => {
  if (!childGuard(req, res)) return;
  res.json({ data: svc.listReviewQuestions(String(req.params.childId)) });
});

router.post('/children/:childId/questions/variants', async (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    const b = req.body as any;
    res.json({ data: await svc.aiGenerateVariants(uid(req), String(req.params.childId), String(b?.questionId ?? ''), Number(b?.count ?? 3)) });
  } catch (e) { fail(res, e); }
});

router.post('/children/:childId/questions/ai-generate', async (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    const b = req.body as any;
    const questions = await svc.aiGenerateQuestions(uid(req), {
      prompt: String(b?.prompt ?? ''), grade: String(b?.grade ?? ''),
      subject: String(b?.subject ?? ''), count: Number(b?.count ?? 10),
    });
    res.json({ data: { questions, issues: validateQuestionPack(questions) } });
  } catch (e) { fail(res, e); }
});

// ── 学生答题与批改 ────────────────────────────────────────────────────────────
router.get('/children/:childId/study', (req, res) => {
  if (!childGuard(req, res)) return;
  const limit = Number((req.query as any)?.limit ?? 10);
  res.json({ data: svc.getStudySession(String(req.params.childId), Number.isFinite(limit) ? limit : 10) });
});

router.post('/children/:childId/answer', (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    const b = req.body as any;
    res.json({ data: svc.submitAnswer(String(req.params.childId), String(b?.questionId ?? ''), b?.answer, String(b?.ocrText ?? '')) });
  } catch (e) { fail(res, e); }
});

router.get('/children/:childId/pending-subjective', (req, res) => {
  if (!childGuard(req, res)) return;
  res.json({ data: svc.listPendingSubjective(String(req.params.childId)) });
});

router.post('/children/:childId/pending-subjective/:answerId/ai-draft', async (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    res.json({ data: await svc.aiDraftSubjective(uid(req), String(req.params.childId), String(req.params.answerId)) });
  } catch (e) { fail(res, e); }
});

router.post('/children/:childId/pending-subjective/:answerId/confirm', (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    const b = req.body as any;
    res.json({ data: svc.confirmSubjectiveGrade(uid(req), String(req.params.childId), String(req.params.answerId), Number(b?.score ?? 0), b?.pin) });
  } catch (e) { fail(res, e); }
});

// ── 报告、设备与知识点映射 ────────────────────────────────────────────────────
router.get('/children/:childId/report/daily', (req, res) => {
  if (!childGuard(req, res)) return;
  res.json({ data: svc.getDailyReport(String(req.params.childId)) });
});

router.get('/children/:childId/report/weekly', (req, res) => {
  if (!childGuard(req, res)) return;
  res.json({ data: svc.getWeeklyReport(String(req.params.childId)) });
});

router.post('/children/:childId/devices/heartbeat', (req, res) => {
  if (!childGuard(req, res)) return;
  try {
    res.json({ data: svc.heartbeatDevice(String(req.params.childId), req.body as any) });
  } catch (e) { fail(res, e); }
});

router.get('/children/:childId/devices', (req, res) => {
  if (!childGuard(req, res)) return;
  res.json({ data: svc.listDevices(String(req.params.childId)) });
});

router.get('/knowledge/:tag/v2-course', (req, res) => {
  res.json({ data: svc.findV2CourseByTag(String(req.params.tag ?? '')) });
});

export default router;

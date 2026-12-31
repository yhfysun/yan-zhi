import { Router, type NextFunction, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  evaluateCareerJob,
  evaluateCareerJobsBatch,
  acknowledgeCareerReminders,
  clearCareerData,
  deleteCareerClaim,
  dueCareerReminders,
  getCareerBootstrap,
  getCareerJob,
  getCareerProfile,
  importCareerBootstrap,
  listCareerApplicationDrafts,
  listCareerEvaluations,
  listCareerJobs,
  listCareerClaims,
  listCareerResumeVersions,
  listCareerStories,
  saveCareerApplicationDraft,
  saveCareerProfile,
  saveCareerClaim,
  saveCareerResumeVersion,
  saveCareerStory,
  updateCareerJob,
  upsertCareerJob,
  verifyCareerResume,
} from './service.js';
import { renderApplicationPdf, renderResumePdf } from './resume-export.js';
import { readPublicJobPage } from './url-import.js';
import {
  evaluateCareerJobWithAi,
  type EvaluateCareerWithAiOptions,
} from './ai-evaluation-runner.js';
import {
  buildCareerApplicationTemplate,
  generateCareerApplicationDraftWithAi,
  type GenerateCareerApplicationOptions,
} from './applications.js';
import { startCareerEvaluationBatchJob } from './evaluation-jobs.js';
import {
  CareerRecommendationProfileRequiredError,
  getCareerRecommendations,
  type CareerRecommendationOptions,
} from './ai-recommendations.js';
import { getBackgroundJob, type BackgroundJob } from '../services/background-jobs.js';
import {
  autoSyncCareerJobs,
  getCareerDiscovery,
  getCareerFeedBySource,
  getMohrssCareerFeed,
  getPublicCareerFeed,
  importPublicFeedJobs,
  isCareerFeedSourceId,
} from './public-job-feeds.js';
import { revalidateCareerJob } from './job-revalidation.js';
import {
  careerInterviewRetroSummary,
  finishCareerInterview,
  getCareerInterview,
  listCareerInterviews,
  recordCareerInterviewAnswer,
  startCareerInterview,
} from './interview-service.js';
import type { CareerInterviewQuestion } from './interview-practice.js';
import type { CareerAiRecommendationResult, CareerAutoSyncResult } from '@yan-zhi/shared';

function sendError(res: Response, status: number, code: string, message: string, details?: unknown): void {
  res.status(status).json({ error: { code, message, ...(details === undefined ? {} : { details }) } });
}

function userIdOf(req: Request): string {
  const userId = req.user?.userId;
  if (!userId) throw new Error('未登录');
  return userId;
}

function handle(res: Response, fn: () => void): void {
  try {
    fn();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /不存在/.test(message) ? 404 : /不能为空|过大|必须|非法/.test(message) ? 422 : 400;
    sendError(res, status, status === 404 ? 'NOT_FOUND' : status === 422 ? 'VALIDATION_ERROR' : 'BAD_REQUEST', message);
  }
}

export type CareerAuthMiddleware = (req: Request, res: Response, next: NextFunction) => void;

export interface CareerRouterOptions {
  evaluateWithAi?: (
    userId: string,
    jobId: string,
    options?: EvaluateCareerWithAiOptions,
  ) => Promise<unknown>;
  generateApplication?: (
    userId: string,
    jobId: string,
    kind: 'cover' | 'email',
    claimIds: string[],
    options?: GenerateCareerApplicationOptions,
  ) => Promise<unknown>;
  startBatchJob?: (userId: string, ids: string[]) => BackgroundJob;
  autoSyncJobs?: typeof autoSyncCareerJobs;
  recommendJobs?: (userId: string, options?: CareerRecommendationOptions) => Promise<CareerAiRecommendationResult>;
  /** 模拟面试题库 AI 生成器（不传 = 确定性题库；返回非法/失败由 service 回退） */
  generateInterview?: (
    userId: string,
    input: { jobTitle: string; company?: string; requirements: string[]; resumeHighlights: string[] },
  ) => Promise<CareerInterviewQuestion[]>;
}

function publicJob(job: BackgroundJob): Record<string, unknown> {
  return {
    jobId: job.id,
    kind: job.kind,
    status: job.status,
    title: job.title,
    progress: job.progress,
    bytesDone: job.bytesDone,
    bytesTotal: job.bytesTotal,
    result: job.result,
    error: job.error,
    updatedAt: job.updatedAt,
    terminalAt: job.terminalAt,
  };
}

export function createCareerRouter(
  auth: CareerAuthMiddleware = authMiddleware,
  options: CareerRouterOptions = {},
): Router {
  const router = Router();
  router.use(auth);
  const evaluateWithAi = options.evaluateWithAi || evaluateCareerJobWithAi;
  const generateApplication = options.generateApplication || generateCareerApplicationDraftWithAi;
  const startBatchJob = options.startBatchJob || startCareerEvaluationBatchJob;
  const autoSyncJobs = options.autoSyncJobs || autoSyncCareerJobs;
  const recommendJobs = options.recommendJobs || getCareerRecommendations;

  router.get('/bootstrap', (req, res) => {
    handle(res, () => res.json({ data: getCareerBootstrap(userIdOf(req)) }));
  });

  router.get('/export', (req, res) => {
    handle(res, () => res.json({ data: getCareerBootstrap(userIdOf(req)) }));
  });

  router.post('/import', (req, res) => {
    handle(res, () => res.json({ data: importCareerBootstrap(userIdOf(req), req.body || {}) }));
  });

  router.delete('/data', (req, res) => {
    handle(res, () => {
      clearCareerData(userIdOf(req));
      res.json({ data: { ok: true } });
    });
  });

  router.get('/profile', (req, res) => {
    handle(res, () => res.json({ data: getCareerProfile(userIdOf(req)) }));
  });

  router.get('/discovery', async (req, res) => {
    try {
      const data = await getCareerDiscovery(userIdOf(req), {
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
        sourceId: typeof req.query.source === 'string' ? req.query.source : undefined,
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        refresh: req.query.refresh === '1' || req.query.refresh === 'true',
        ...(Number.isFinite(Number(req.query.limit)) ? { limit: Number(req.query.limit) } : {}),
      });
      res.json({ data });
    } catch (error) {
      sendError(res, 502, 'JOB_DISCOVERY_UNAVAILABLE', error instanceof Error ? error.message : String(error));
    }
  });

  router.post('/recommendations', async (req, res) => {
    try {
      if (req.body?.consent !== true) {
        sendError(
          res,
          422,
          'AI_CONSENT_REQUIRED',
          'AI 岗位推荐会把职业画像、简历摘要和候选岗位摘要发送到当前模型，请先确认',
        );
        return;
      }
      const data: CareerAiRecommendationResult = await recommendJobs(userIdOf(req), {
        refresh: req.body?.refresh === true,
      });
      res.json({ data });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof CareerRecommendationProfileRequiredError) {
        sendError(res, 422, 'PROFILE_REQUIRED', message);
        return;
      }
      const unavailable = /未找到可用模型|模型不可用|未配置 API URL|候选模型均调用失败/.test(message);
      sendError(
        res,
        unavailable ? 503 : 502,
        unavailable ? 'MODEL_UNAVAILABLE' : 'AI_RECOMMENDATION_FAILED',
        message,
      );
    }
  });

  router.get('/sources/ncss/jobs', async (req, res) => {
    try {
      const data = await getPublicCareerFeed(userIdOf(req), {
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        refresh: req.query.refresh === '1' || req.query.refresh === 'true',
      });
      res.json({ data });
    } catch (error) {
      sendError(res, 502, 'JOB_FEED_UNAVAILABLE', error instanceof Error ? error.message : String(error));
    }
  });

  router.get('/sources/:sourceId/jobs', async (req, res) => {
    const sourceId = String(req.params.sourceId || '');
    if (!isCareerFeedSourceId(sourceId)) {
      sendError(res, 404, 'NOT_FOUND', '不支持的岗位来源');
      return;
    }
    try {
      const data = await getCareerFeedBySource(userIdOf(req), sourceId, {
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        refresh: req.query.refresh === '1' || req.query.refresh === 'true',
      });
      res.json({ data });
    } catch (error) {
      sendError(res, 502, 'JOB_FEED_UNAVAILABLE', error instanceof Error ? error.message : String(error));
    }
  });

  router.get('/sources/mohrss-public/jobs', async (req, res) => {
    try {
      const data = await getMohrssCareerFeed(userIdOf(req), {
        query: typeof req.query.query === 'string' ? req.query.query : undefined,
        refresh: req.query.refresh === '1' || req.query.refresh === 'true',
      });
      res.json({ data });
    } catch (error) {
      sendError(res, 502, 'JOB_FEED_UNAVAILABLE', error instanceof Error ? error.message : String(error));
    }
  });

  router.post('/auto-sync', async (req, res) => {
    try {
      const data: CareerAutoSyncResult = await autoSyncJobs(userIdOf(req), {
        query: typeof req.body?.query === 'string' ? req.body.query : undefined,
        sourceId: typeof req.body?.sourceId === 'string' ? req.body.sourceId : undefined,
        refresh: req.body?.refresh === true,
        ...(Number.isFinite(Number(req.body?.maxJobs)) ? { maxJobs: Number(req.body.maxJobs) } : {}),
        ...(Number.isFinite(Number(req.body?.minimumScore)) ? { minimumScore: Number(req.body.minimumScore) } : {}),
      });
      res.json({ data });
    } catch (error) {
      sendError(res, 502, 'JOB_AUTO_SYNC_FAILED', error instanceof Error ? error.message : String(error));
    }
  });

  router.post('/sources/ncss/import', async (req, res) => {
    try {
      const ids = Array.isArray(req.body?.externalIds)
        ? req.body.externalIds.map((id: unknown) => String(id)).filter(Boolean).slice(0, 50)
        : [];
      if (!ids.length) {
        sendError(res, 422, 'VALIDATION_ERROR', '请选择要导入的岗位');
        return;
      }
      res.json({ data: await importPublicFeedJobs(userIdOf(req), 'ncss', ids) });
    } catch (error) {
      sendError(res, 502, 'JOB_FEED_IMPORT_FAILED', error instanceof Error ? error.message : String(error));
    }
  });

  router.post('/sources/mohrss-public/import', async (req, res) => {
    try {
      const ids = Array.isArray(req.body?.externalIds)
        ? req.body.externalIds.map((id: unknown) => String(id)).filter(Boolean).slice(0, 50)
        : [];
      if (!ids.length) {
        sendError(res, 422, 'VALIDATION_ERROR', '请选择要导入的岗位');
        return;
      }
      res.json({ data: await importPublicFeedJobs(userIdOf(req), 'mohrss-public', ids) });
    } catch (error) {
      sendError(res, 502, 'JOB_FEED_IMPORT_FAILED', error instanceof Error ? error.message : String(error));
    }
  });

  router.post('/sources/:sourceId/import', async (req, res) => {
    const sourceId = String(req.params.sourceId || '');
    if (!isCareerFeedSourceId(sourceId)) {
      sendError(res, 404, 'NOT_FOUND', '不支持的岗位来源');
      return;
    }
    try {
      const ids = Array.isArray(req.body?.externalIds)
        ? req.body.externalIds.map((id: unknown) => String(id)).filter(Boolean).slice(0, 50)
        : [];
      if (!ids.length) {
        sendError(res, 422, 'VALIDATION_ERROR', '请选择要导入的岗位');
        return;
      }
      res.json({ data: await importPublicFeedJobs(userIdOf(req), sourceId, ids) });
    } catch (error) {
      sendError(res, 502, 'JOB_FEED_IMPORT_FAILED', error instanceof Error ? error.message : String(error));
    }
  });

  router.put('/profile', (req, res) => {
    handle(res, () => res.json({ data: saveCareerProfile(userIdOf(req), req.body || {}) }));
  });

  router.get('/jobs', (req, res) => {
    handle(res, () => res.json(listCareerJobs(userIdOf(req), {
      page: Number(req.query.page),
      pageSize: Number(req.query.pageSize),
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      query: typeof req.query.query === 'string' ? req.query.query : undefined,
    })));
  });

  router.post('/jobs', (req, res) => {
    handle(res, () => res.status(201).json({ data: upsertCareerJob(userIdOf(req), req.body || {}) }));
  });

  router.post('/jobs/import-url', async (req, res) => {
    try {
      userIdOf(req);
      const data = await readPublicJobPage(String(req.body?.url || ''));
      res.json({ data });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendError(res, 422, 'JOB_URL_IMPORT_FAILED', message);
    }
  });

  router.get('/jobs/:id', (req, res) => {
    handle(res, () => {
      const job = getCareerJob(userIdOf(req), req.params.id);
      if (!job) {
        sendError(res, 404, 'NOT_FOUND', '岗位不存在');
        return;
      }
      res.json({ data: job });
    });
  });

  router.patch('/jobs/:id', (req, res) => {
    handle(res, () => res.json({ data: updateCareerJob(userIdOf(req), req.params.id, req.body || {}) }));
  });

  router.post('/jobs/:id/evaluate', (req, res) => {
    handle(res, () => res.json({ data: evaluateCareerJob(userIdOf(req), req.params.id) }));
  });

  router.post('/jobs/:id/revalidate', async (req, res) => {
    try {
      res.json({ data: await revalidateCareerJob(userIdOf(req), req.params.id) });
    } catch (error) {
      sendError(res, 422, 'JOB_REVALIDATION_FAILED', error instanceof Error ? error.message : String(error));
    }
  });

  router.post('/jobs/:id/evaluate-ai', async (req, res) => {
    try {
      if (req.body?.consent !== true) {
        sendError(res, 422, 'AI_CONSENT_REQUIRED', 'AI 深度评估会发送岗位、职业档案和证据到当前模型，请先确认');
        return;
      }
      const data = await evaluateWithAi(userIdOf(req), req.params.id);
      res.json({ data });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const unavailable = /未找到可用模型|模型不可用|未配置 API URL/.test(message);
      sendError(
        res,
        unavailable ? 503 : 422,
        unavailable ? 'MODEL_UNAVAILABLE' : 'AI_EVALUATION_FAILED',
        message,
      );
    }
  });

  router.post('/jobs/evaluate-batch', (req, res) => {
    handle(res, () => {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map((id: unknown) => String(id)).filter(Boolean) : [];
      res.json({ data: evaluateCareerJobsBatch(userIdOf(req), ids) });
    });
  });

  router.post('/jobs/revalidate-batch', async (req, res) => {
    try {
      const userId = userIdOf(req);
      const ids: string[] = Array.isArray(req.body?.ids)
        ? req.body.ids
          .map((id: unknown) => String(id))
          .filter((id: string): id is string => Boolean(id))
          .slice(0, 30)
        : listCareerJobs(userId, { page: 1, pageSize: 30 }).data.map((job) => job.id);
      const jobs = [];
      const errors: Array<{ id: string; error: string }> = [];
      for (const id of [...new Set(ids)]) {
        try {
          jobs.push(await revalidateCareerJob(userId, id));
        } catch (error) {
          errors.push({ id, error: error instanceof Error ? error.message : String(error) });
        }
      }
      res.json({ data: { revalidated: jobs.length, failed: errors.length, jobs, errors } });
    } catch (error) {
      sendError(res, 422, 'JOB_REVALIDATION_FAILED', error instanceof Error ? error.message : String(error));
    }
  });

  router.post('/jobs/evaluate-batch-async', (req, res) => {
    handle(res, () => {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map((id: unknown) => String(id)).filter(Boolean) : [];
      res.status(202).json({ data: publicJob(startBatchJob(userIdOf(req), ids)) });
    });
  });

  router.get('/jobs/evaluate-batch-async/:jobId', (req, res) => {
    handle(res, () => {
      const job = getBackgroundJob(req.params.jobId, userIdOf(req));
      if (!job) {
        sendError(res, 404, 'NOT_FOUND', '批量评估任务不存在');
        return;
      }
      res.json({ data: publicJob(job) });
    });
  });

  router.get('/evaluations', (req, res) => {
    handle(res, () => res.json({
      data: listCareerEvaluations(
        userIdOf(req),
        typeof req.query.jobId === 'string' && req.query.jobId ? req.query.jobId : undefined,
      ),
    }));
  });

  router.get('/resumes', (req, res) => {
    handle(res, () => res.json({
      data: listCareerResumeVersions(
        userIdOf(req),
        typeof req.query.jobId === 'string' && req.query.jobId ? req.query.jobId : undefined,
      ),
    }));
  });

  router.get('/claims', (req, res) => {
    handle(res, () => res.json({ data: listCareerClaims(userIdOf(req)) }));
  });

  router.post('/claims', (req, res) => {
    handle(res, () => res.status(201).json({ data: saveCareerClaim(userIdOf(req), req.body || {}) }));
  });

  router.delete('/claims/:id', (req, res) => {
    handle(res, () => {
      deleteCareerClaim(userIdOf(req), req.params.id);
      res.json({ data: { ok: true } });
    });
  });

  router.post('/resumes', (req, res) => {
    handle(res, () => res.status(201).json({ data: saveCareerResumeVersion(userIdOf(req), req.body || {}) }));
  });

  router.post('/resumes/verify', (req, res) => {
    handle(res, () => res.json({
      data: verifyCareerResume(userIdOf(req), {
        summary: String(req.body?.summary || ''),
        bullets: Array.isArray(req.body?.bullets) ? req.body.bullets : [],
      }),
    }));
  });

  router.post('/resumes/export/pdf', async (req, res) => {
    try {
      userIdOf(req);
      const pdf = await renderResumePdf(req.body || {});
      const name = encodeURIComponent(`${String(req.body?.company || '定制')}-简历.pdf`);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${name}`);
      res.send(pdf);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendError(res, 500, 'PDF_EXPORT_FAILED', `PDF 导出失败：${message}`);
    }
  });

  router.get('/stories', (req, res) => {
    handle(res, () => res.json({ data: listCareerStories(userIdOf(req)) }));
  });

  router.post('/stories', (req, res) => {
    handle(res, () => res.status(201).json({ data: saveCareerStory(userIdOf(req), req.body || {}) }));
  });

  router.get('/applications', (req, res) => {
    handle(res, () => res.json({
      data: listCareerApplicationDrafts(
        userIdOf(req),
        typeof req.query.jobId === 'string' && req.query.jobId ? req.query.jobId : undefined,
      ),
    }));
  });

  router.post('/applications/template', (req, res) => {
    handle(res, () => {
      const userId = userIdOf(req);
      const jobId = String(req.body?.jobId || '');
      const job = getCareerJob(userId, jobId);
      if (!job) throw new Error('岗位不存在');
      const kind = req.body?.kind === 'email' ? 'email' : 'cover';
      const claims = listCareerClaims(userId);
      res.json({ data: buildCareerApplicationTemplate(job, getCareerProfile(userId), claims, kind) });
    });
  });

  router.post('/applications/generate', async (req, res) => {
    try {
      if (req.body?.consent !== true) {
        sendError(res, 422, 'AI_CONSENT_REQUIRED', 'AI 生成申请材料会发送岗位和选中证据到当前模型，请先确认');
        return;
      }
      const kind = req.body?.kind === 'email' ? 'email' : 'cover';
      const claimIds = Array.isArray(req.body?.claimIds)
        ? req.body.claimIds.map((id: unknown) => String(id)).filter(Boolean)
        : [];
      const data = await generateApplication(
        userIdOf(req),
        String(req.body?.jobId || ''),
        kind,
        claimIds,
      );
      res.json({ data });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const unavailable = /未找到可用模型|模型不可用|未配置 API URL/.test(message);
      sendError(
        res,
        unavailable ? 503 : 422,
        unavailable ? 'MODEL_UNAVAILABLE' : 'APPLICATION_GENERATION_FAILED',
        message,
      );
    }
  });

  router.post('/applications', (req, res) => {
    handle(res, () => res.status(201).json({ data: saveCareerApplicationDraft(userIdOf(req), req.body || {}) }));
  });

  router.post('/applications/export/pdf', async (req, res) => {
    try {
      userIdOf(req);
      const pdf = await renderApplicationPdf(req.body || {});
      const name = encodeURIComponent(
        `${String(req.body?.company || '求职')}-${req.body?.kind === 'email' ? '申请邮件' : '求职信'}.pdf`,
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${name}`);
      res.send(pdf);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendError(res, 500, 'APPLICATION_PDF_EXPORT_FAILED', `申请材料 PDF 导出失败：${message}`);
    }
  });

  router.get('/reminders/due', (req, res) => {
    handle(res, () => res.json({ data: { items: dueCareerReminders(userIdOf(req)) } }));
  });

  router.post('/reminders/ack', (req, res) => {
    handle(res, () => {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map((id: unknown) => String(id)) : [];
      res.json({ data: { acknowledged: acknowledgeCareerReminders(userIdOf(req), ids) } });
    });
  });

  // ── 模拟面试 + 定期复盘（2026-12-31 求职优化，交互协议对齐 WorkBuddy 求职文章）──
  // POST /interviews 返回完整题库（归档「面试资料」口径）；「每次只问一题、不提前
  // 展示完整题库」是前端消费协议（逐题渲染），后端一次落库全量题序保证复盘可比。
  router.post('/interviews', async (req, res) => {
    try {
      const session = await startCareerInterview(userIdOf(req), {
        jobId: typeof req.body?.jobId === 'string' ? req.body.jobId : undefined,
        jobTitle: typeof req.body?.jobTitle === 'string' ? req.body.jobTitle : undefined,
        company: typeof req.body?.company === 'string' ? req.body.company : undefined,
        generateWithAi: options.generateInterview
          ? async (input) => options.generateInterview!(userIdOf(req), input)
          : undefined,
      });
      res.json({ data: session });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendError(res, /不存在/.test(message) ? 404 : /不能为空|必须|非法/.test(message) ? 422 : 500, /不存在/.test(message) ? 'NOT_FOUND' : 'INTERVIEW_START_FAILED', message);
    }
  });

  router.get('/interviews', (req, res) => {
    handle(res, () => res.json({
      data: listCareerInterviews(userIdOf(req), {
        jobId: typeof req.query.jobId === 'string' ? req.query.jobId : undefined,
      }),
    }));
  });

  router.get('/interviews/:id', (req, res) => {
    handle(res, () => res.json({ data: getCareerInterview(userIdOf(req), String(req.params.id)) }));
  });

  router.post('/interviews/:id/answers', (req, res) => {
    handle(res, () => res.json({
      data: recordCareerInterviewAnswer(userIdOf(req), String(req.params.id), {
        questionIndex: Number(req.body?.questionIndex),
        answer: String(req.body?.answer || ''),
        stuck: req.body?.stuck === true,
        note: req.body?.note == null ? undefined : String(req.body.note),
      }),
    }));
  });

  router.post('/interviews/:id/finish', (req, res) => {
    handle(res, () => res.json({ data: finishCareerInterview(userIdOf(req), String(req.params.id)) }));
  });

  router.get('/retros/summary', (req, res) => {
    handle(res, () => res.json({
      data: careerInterviewRetroSummary(userIdOf(req), {
        jobId: typeof req.query.jobId === 'string' ? req.query.jobId : undefined,
      }),
    }));
  });

  return router;
}

export default createCareerRouter();

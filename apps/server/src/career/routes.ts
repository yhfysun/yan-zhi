import { Router, type NextFunction, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import {
  evaluateCareerJob,
  getCareerBootstrap,
  getCareerJob,
  getCareerProfile,
  listCareerJobs,
  listCareerClaims,
  listCareerResumeVersions,
  listCareerStories,
  saveCareerProfile,
  saveCareerClaim,
  saveCareerResumeVersion,
  saveCareerStory,
  updateCareerJob,
  upsertCareerJob,
} from './service.js';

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

export function createCareerRouter(auth: CareerAuthMiddleware = authMiddleware): Router {
  const router = Router();
  router.use(auth);

  router.get('/bootstrap', (req, res) => {
    handle(res, () => res.json({ data: getCareerBootstrap(userIdOf(req)) }));
  });

  router.get('/profile', (req, res) => {
    handle(res, () => res.json({ data: getCareerProfile(userIdOf(req)) }));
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

  router.post('/resumes', (req, res) => {
    handle(res, () => res.status(201).json({ data: saveCareerResumeVersion(userIdOf(req), req.body || {}) }));
  });

  router.get('/stories', (req, res) => {
    handle(res, () => res.json({ data: listCareerStories(userIdOf(req)) }));
  });

  router.post('/stories', (req, res) => {
    handle(res, () => res.status(201).json({ data: saveCareerStory(userIdOf(req), req.body || {}) }));
  });

  return router;
}

export default createCareerRouter();

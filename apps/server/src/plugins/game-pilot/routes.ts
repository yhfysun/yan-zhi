// Game Pilot · HTTP 接口（方案第五节运行前/运行中/运行后）
import { Router } from 'express';
import type { Request, Response } from 'express';
import { authMiddleware } from '../../auth.js';
import { GamePilotCoordinator } from './coordinator.js';
import type { CreateSessionInput } from './coordinator.js';
import { GamePilotError } from './session.js';
import type { ScriptedStep } from './adapters.js';

function sendError(res: Response, error: unknown): void {
  if (error instanceof GamePilotError) {
    const status = error.code === 'session-not-found' ? 404
      : error.code === 'window-busy' ? 409
      : error.code === 'invalid-transition' ? 409
      : 400;
    res.status(status).json({ error: { code: error.code, message: error.message, details: error.details, retryable: false } });
    return;
  }
  res.status(500).json({
    error: { code: 'INTERNAL', message: (error as Error)?.message || '内部错误', retryable: false },
  });
}

function bodyOf(req: Request): Record<string, unknown> {
  const body = req.body;
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

/** 全局单例：桌面端只有一个 Game Pilot 协调器，急停与清理都要收口在同一处。 */
export const gamePilot = new GamePilotCoordinator();

export function createGamePilotRouter(): Router {
  const router = Router();
  router.use(authMiddleware);

  router.get('/windows', async (_req, res) => {
    try {
      res.json(await gamePilot.listWindows());
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get('/sessions', (_req, res) => {
    res.json({ sessions: gamePilot.listSessions() });
  });

  router.get('/sessions/:id', (req, res) => {
    const session = gamePilot.getSession(String(req.params.id));
    if (!session) {
      res.status(404).json({ error: { code: 'session-not-found', message: '会话不存在', retryable: false } });
      return;
    }
    res.json({ session });
  });

  router.post('/sessions', (req, res) => {
    try {
      const body = bodyOf(req);
      const input: CreateSessionInput = {
        goal: String(body.goal || ''),
        mode: body.mode === 'instant' ? 'instant' : 'adaptive',
        inference: body.inference as CreateSessionInput['inference'],
        projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
        revision: typeof body.revision === 'number' ? body.revision : undefined,
        lumine: body.lumine as CreateSessionInput['lumine'],
        script: Array.isArray(body.script) ? (body.script as ScriptedStep[]) : undefined,
      };
      res.json({ session: gamePilot.createSession(input) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/sessions/:id/preflight', async (req, res) => {
    try {
      const body = bodyOf(req);
      const report = await gamePilot.preflight(String(req.params.id), {
        hwnd: typeof body.hwnd === 'number' ? body.hwnd : undefined,
        title: typeof body.title === 'string' ? body.title : undefined,
      });
      res.json({ report, session: gamePilot.getSession(String(req.params.id)) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/sessions/:id/start', async (req, res) => {
    try {
      res.json({ session: await gamePilot.start(String(req.params.id)) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/sessions/:id/pause', async (req, res) => {
    try {
      res.json({ session: await gamePilot.pause(String(req.params.id)) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/sessions/:id/takeover', async (req, res) => {
    try {
      res.json({ session: await gamePilot.takeover(String(req.params.id)) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/sessions/:id/return', async (req, res) => {
    try {
      res.json({ session: await gamePilot.returnControl(String(req.params.id)) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/sessions/:id/stop', async (req, res) => {
    try {
      res.json({ session: await gamePilot.stop(String(req.params.id), 'user_stop') });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/panic', async (_req, res) => {
    try {
      res.json({ stopped: await gamePilot.panic() });
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
}

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import scheduledTaskRoutes from '../src/routes/scheduled-tasks.js';
import { refreshScheduledTaskScheduler } from '../src/services/scheduled-tasks.js';
import { db } from '../src/db.js';

function mockRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) { res.statusCode = code; return res; },
    json(body: unknown) { res.body = body; return res; },
  };
  return res;
}

function handler(method: 'post' | 'patch', routePath: string) {
  const route = (scheduledTaskRoutes as any).stack.find(
    (layer: any) => layer.route?.path === routePath && layer.route.methods[method],
  );
  if (!route) throw new Error(`缺少路由 ${method.toUpperCase()} ${routePath}`);
  return route.route.stack.at(-1).handle as (req: unknown, res: unknown) => Promise<void>;
}

async function call(
  method: 'post' | 'patch',
  routePath: string,
  body: Record<string, unknown>,
  remoteAddress: string,
  params: Record<string, string> = {},
) {
  const res = mockRes();
  await handler(method, routePath)({
    body,
    params,
    query: {},
    headers: {},
    socket: { remoteAddress },
    user: { userId: 'guest' },
  }, res);
  return res;
}

beforeEach(() => {
  db.exec('DELETE FROM scheduled_task;');
});

afterEach(() => {
  db.exec('DELETE FROM scheduled_task;');
  refreshScheduledTaskScheduler();
});

describe('scheduled task execution profile', () => {
  it('persists the request execution domain at creation time', async () => {
    const local = await call('post', '/', {
      name: 'local-task',
      prompt: 'local',
      cronExpr: '0 9 * * *',
    }, '127.0.0.1');
    expect(local.statusCode).toBe(200);
    const localId = String((local.body as any).data.id);
    expect((db.prepare('SELECT execution_profile FROM scheduled_task WHERE id = ?').get(localId) as any).execution_profile)
      .toBe('local_desktop');

    const remote = await call('post', '/', {
      name: 'remote-task',
      prompt: 'remote',
      cronExpr: '0 9 * * *',
    }, '10.0.0.8');
    expect(remote.statusCode).toBe(200);
    const remoteId = String((remote.body as any).data.id);
    expect((db.prepare('SELECT execution_profile FROM scheduled_task WHERE id = ?').get(remoteId) as any).execution_profile)
      .toBe('hosted_network');
  });

  it('never downgrades a hosted task back to local_desktop', async () => {
    const created = await call('post', '/', {
      name: 'switch-me',
      prompt: 'p',
      cronExpr: '0 9 * * *',
    }, '127.0.0.1');
    const id = String((created.body as any).data.id);
    expect((db.prepare('SELECT execution_profile FROM scheduled_task WHERE id = ?').get(id) as any).execution_profile)
      .toBe('local_desktop');

    await call('patch', '/:id', { prompt: 'edited remotely' }, '10.0.0.8', { id });
    expect((db.prepare('SELECT execution_profile FROM scheduled_task WHERE id = ?').get(id) as any).execution_profile)
      .toBe('hosted_network');

    await call('patch', '/:id', { prompt: 'edited by loopback' }, '127.0.0.1', { id });
    expect((db.prepare('SELECT execution_profile FROM scheduled_task WHERE id = ?').get(id) as any).execution_profile)
      .toBe('hosted_network');
  });
});

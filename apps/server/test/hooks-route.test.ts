import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db.js';
import hooksRouter from '../src/routes/hooks.js';

const app = express();
app.use(express.json());
app.use('/api/hooks', hooksRouter);
let server: Server | null = null;
let base = '';
beforeAll(async () => { await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); }); base = `http://127.0.0.1:${(server!.address() as any).port}/api/hooks`; });
afterAll(async () => { await new Promise<void>((r) => server!.close(() => r())); });
beforeEach(() => { db.prepare("DELETE FROM goal_trigger_event WHERE source LIKE 't_%'").run(); });

const post = async (source: string, body: unknown) => {
  const res = await fetch(`${base}/${source}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
};

describe('POST /api/hooks/:source', () => {
  it('首次投递 ok:false duplicate，二次同 eventId ⇒ duplicate 幂等', async () => {
    const a = await post('t_ci', { eventId: 'e1', payload: { hi: 1 } });
    expect(a.status).toBe(200);
    expect(a.json.data).toMatchObject({ ok: true, duplicate: false });
    const b = await post('t_ci', { eventId: 'e1' });
    expect(b.json.data).toMatchObject({ ok: true, duplicate: true });
  });

  it('缺 eventId ⇒ 400', async () => {
    const r = await post('t_ci', {});
    expect(r.status).toBe(400);
  });
});

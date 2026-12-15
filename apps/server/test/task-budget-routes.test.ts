/**
 * 任务预算（金额）路由测试（2026-12-15）。照 cost-budget-routes 同构：真 express + temp DB。
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db.js';
import costBudgetRouter from '../src/routes/cost-budget.js';

const app = express();
app.use(express.json());
app.use('/api/cost-budget', costBudgetRouter);
let server: Server | null = null;
let base = '';
beforeAll(async () => { await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); }); base = `http://127.0.0.1:${(server!.address() as any).port}/api/cost-budget`; });
afterAll(async () => { await new Promise<void>((r) => server!.close(() => r())); });
beforeEach(() => { db.prepare("DELETE FROM app_config WHERE key = 'task_budget'").run(); });

const getJson = async (p: string) => (await fetch(`${base}${p}`)).json();
const putJson = async (p: string, body: unknown) => {
  const res = await fetch(`${base}${p}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
};

describe('GET /task-budget：默认不自动停', () => {
  it('无 app_config 行 ⇒ maxCostCny=0', async () => {
    const { data } = await getJson('/task-budget');
    expect(data).toEqual({ maxCostCny: 0 });
  });
});

describe('PUT /task-budget：保存与钳位', () => {
  it('合法金额保存后读回一致', async () => {
    const { json } = await putJson('/task-budget', { maxCostCny: 12.5 });
    expect(json.data.maxCostCny).toBe(12.5);
    const { data } = await getJson('/task-budget');
    expect(data.maxCostCny).toBe(12.5);
  });
  it('坏值/负数钳位，绝不写 NaN', async () => {
    expect((await putJson('/task-budget', { maxCostCny: -5 })).json.data.maxCostCny).toBe(0);
    const bad = (await putJson('/task-budget', { maxCostCny: 'abc' })).json.data.maxCostCny;
    expect(Number.isFinite(bad)).toBe(true);
  });
});

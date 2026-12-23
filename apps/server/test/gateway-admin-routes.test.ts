import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db.js';
import gatewayAdminRouter from '../src/routes/gateway-admin.js';

const TEST_MODEL = 'gateway-admin-route-test-model';
const TEST_ACCOUNT = '网关管理路由测试客户';

let server: Server;
let base = '';

async function json(path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  const accounts = db.prepare('SELECT id FROM gateway_account WHERE name = ?').all(TEST_ACCOUNT) as Array<{ id: string }>;
  for (const account of accounts) {
    db.prepare('DELETE FROM gateway_reservation WHERE account_id = ?').run(account.id);
    db.prepare('DELETE FROM gateway_account_entry WHERE account_id = ?').run(account.id);
    db.prepare('DELETE FROM gateway_client_key WHERE account_id = ?').run(account.id);
    db.prepare('DELETE FROM gateway_account WHERE id = ?').run(account.id);
  }
  db.prepare('DELETE FROM gateway_model_price WHERE model_id = ?').run(TEST_MODEL);
});

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/admin/gateway', gatewayAdminRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${(server.address() as any).port}/api/admin/gateway`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  const accounts = db.prepare('SELECT id FROM gateway_account WHERE name = ?').all(TEST_ACCOUNT) as Array<{ id: string }>;
  for (const account of accounts) {
    db.prepare('DELETE FROM gateway_reservation WHERE account_id = ?').run(account.id);
    db.prepare('DELETE FROM gateway_account_entry WHERE account_id = ?').run(account.id);
    db.prepare('DELETE FROM gateway_client_key WHERE account_id = ?').run(account.id);
    db.prepare('DELETE FROM gateway_account WHERE id = ?').run(account.id);
  }
  db.prepare('DELETE FROM gateway_model_price WHERE model_id = ?').run(TEST_MODEL);
});

describe('管理端模型网关路由', () => {
  it('开户、充值、签发令牌、配置双价格形成完整管理闭环', async () => {
    let res = await json('/accounts', {
      method: 'POST',
      body: JSON.stringify({ name: TEST_ACCOUNT, balanceCny: 10, enforceBalance: true }),
    });
    expect(res.status).toBe(201);
    const accountId = res.body.data.id as string;

    res = await json(`/accounts/${accountId}/adjustments`, {
      method: 'POST',
      body: JSON.stringify({ amountCny: 5, note: '追加充值' }),
    });
    expect(res.status).toBe(200);
    expect(res.body.data.account.balanceCny).toBe(15);

    res = await json('/keys', {
      method: 'POST',
      body: JSON.stringify({
        accountId,
        name: '管理端令牌',
        totalCostLimitCny: 12,
        allowedIps: ['127.0.0.1'],
      }),
    });
    expect(res.status).toBe(201);
    expect(res.body.data.key).toMatch(/^yzg_/);
    expect(res.body.data.accountId).toBe(accountId);
    expect(res.body.data.allowedIps).toEqual(['127.0.0.1']);

    res = await json('/prices', {
      method: 'PUT',
      body: JSON.stringify({
        platformId: '*',
        modelId: TEST_MODEL,
        salePricing: { unit: 'per_1m', currency: 'CNY', input: 4, output: 8, configured: true },
        costPricing: { unit: 'per_1m', currency: 'CNY', input: 1, output: 2, configured: true },
      }),
    });
    expect(res.status).toBe(200);
    expect(res.body.data.salePricing.input).toBe(4);
    expect(res.body.data.costPricing.input).toBe(1);

    res = await json(`/prices?modelId=${encodeURIComponent(TEST_MODEL)}`);
    expect(res.body.data).toHaveLength(1);
    res = await json(`/accounts/${accountId}/entries`);
    expect(res.body.data.map((entry: any) => entry.kind)).toEqual(expect.arrayContaining(['recharge']));
  });
});

/**
 * 「本会话不再提醒」测试（2026-12-31 用户要求）。
 *
 * ★ 钉的是三条**会真实咬人**的判据：
 *   ① 静默落库后 checkAndSaveNotice 恒返回 kind:null —— 后端是提醒的**唯一发出口**，
 *      这里静默了前端才真的不会再弹（前端兜层只是第二道保险）；
 *   ② 静默**不影响记账**（task:cost / usage 累计照旧）；
 *   ③ HTTP 端点真跑：PUT notice-mute → GET usage 读回 noticeMuted，取消静默可恢复提醒。
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db.js';
import costBudgetRouter from '../src/routes/cost-budget.js';
import {
  recordUsage, checkAndSaveNotice, setConversationNoticeMuted,
} from '../src/services/usage-ledger.js';

/** 判定用的预算配置：与出厂默认同构（maybeNoticeCost 收到 undefined/limit 0 会直接不提醒） */
const TEST_CFG = { enabled: true, limitCny: 5, warnRatio: 0.8, hardStopCny: 0, usdToCny: 7.1 };

const app = express();
app.use(express.json());
app.use('/api/cost-budget', costBudgetRouter);

let server: Server | null = null;
let base = '';

beforeAll(async () => {
  await new Promise<void>((r) => {
    server = app.listen(0, '127.0.0.1', () => r());
  });
  base = `http://127.0.0.1:${(server!.address() as any).port}/api/cost-budget`;
});

afterAll(async () => {
  await new Promise<void>((r) => server!.close(() => r()));
});

beforeEach(() => {
  db.prepare('DELETE FROM usage_event').run();
  db.prepare('DELETE FROM conversation_usage').run();
});

/**
 * 造一笔 ¥10 的账（档位默认 ¥5），触发 exceeded。
 * ★ 用显式 pricing 而非内置参考价：内置价随版本变动，¥5 这个门槛不能依赖它。
 */
function spendOverLimit(convId: string): void {
  recordUsage({
    conversationId: convId, source: 'main',
    detail: { inputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 },
    pricing: { unit: 'per_1m', currency: 'CNY', input: 10, output: 10, configured: true },
  });
}

describe('checkAndSaveNotice：静默闸门', () => {
  it('未静默 ⇒ 超 ¥5 返回 exceeded（基线，防止闸门恒 true 的假绿）', () => {
    spendOverLimit('c_mute0');
    expect(checkAndSaveNotice('c_mute0', TEST_CFG).kind).toBe('exceeded');
  });

  it('★ 静默后同会话不再提醒（kind:null），且再去重状态不动', () => {
    spendOverLimit('c_mute1');
    setConversationNoticeMuted('c_mute1', true);
    const r = checkAndSaveNotice('c_mute1', TEST_CFG);
    expect(r.kind).toBeNull();
    // 花费再涨一档也不弹（静默是会话级持久态，不是单条 dismiss）
    spendOverLimit('c_mute1');
    expect(checkAndSaveNotice('c_mute1', TEST_CFG).kind).toBeNull();
  });

  it('★ 会话还没账就点静默（无 usage 行）⇒ 不报错，后续记账照常、提醒静默', () => {
    setConversationNoticeMuted('c_mute2', true);
    spendOverLimit('c_mute2');
    const usage = db.prepare('SELECT * FROM conversation_usage WHERE conversation_id=?').get('c_mute2') as any;
    expect(Number(usage.cost_cny)).toBeGreaterThan(0);
    expect(checkAndSaveNotice('c_mute2', TEST_CFG).kind).toBeNull();
  });

  it('★ 取消静默 ⇒ 恢复提醒（muted:false 可逆）', () => {
    spendOverLimit('c_mute3');
    setConversationNoticeMuted('c_mute3', true);
    expect(checkAndSaveNotice('c_mute3', TEST_CFG).kind).toBeNull();
    setConversationNoticeMuted('c_mute3', false);
    expect(checkAndSaveNotice('c_mute3', TEST_CFG).kind).toBe('exceeded');
  });

  it('★ 静默不影响记账：cost_cny 照常累加', () => {
    spendOverLimit('c_mute4');
    const first = Number((db.prepare('SELECT cost_cny FROM conversation_usage WHERE conversation_id=?').get('c_mute4') as any).cost_cny);
    expect(first).toBeGreaterThan(0);
    setConversationNoticeMuted('c_mute4', true);
    spendOverLimit('c_mute4');
    const total = Number((db.prepare('SELECT cost_cny FROM conversation_usage WHERE conversation_id=?').get('c_mute4') as any).cost_cny);
    expect(total).toBeCloseTo(first * 2, 6);
  });
});

describe('HTTP：PUT /conversation/:id/notice-mute', () => {
  it('★ 静默 → GET usage 读回 noticeMuted:true → 取消后读回 false', async () => {
    spendOverLimit('c_api1');
    const put1 = await fetch(`${base}/conversation/c_api1/notice-mute`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ muted: true }),
    });
    expect(put1.status).toBe(200);
    const after1 = await (await fetch(`${base}/conversation/c_api1/usage`)).json();
    expect(after1.data.noticeMuted).toBe(true);

    await fetch(`${base}/conversation/c_api1/notice-mute`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ muted: false }),
    });
    const after2 = await (await fetch(`${base}/conversation/c_api1/usage`)).json();
    expect(after2.data.noticeMuted).toBe(false);
  });
});

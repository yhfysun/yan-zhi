/**
 * `noHistory` 的守门测试（2026-12-14 体验收尾）。
 *
 * 为什么要这个开关：对比中心会在"选项防抖 / 写回后刷新"时自动重跑 compare。
 * 这些**自动**重跑如果也落库，用户勾两下「忽略空白」就会在历史里堆出七八条一模一样的记录，
 * 真正想回看的那次反而被挤走。所以：显式点「开始对比」留档、自动重跑不留档。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { db } from '../src/db.js';
import diffRouter from '../src/routes/diff.js';

let server: Server;
let base = '';
let tmp = '';

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-diff-nohistory-'));
  fs.writeFileSync(path.join(tmp, 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(tmp, 'b.txt'), 'b\n');
  // 清掉其它用例可能留下的会话，保证计数从 0 开始（同一 vitest 进程共享临时库）
  db.prepare('DELETE FROM diff_session').run();

  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use('/api/diff', diffRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 清理失败不影响结论 */ }
});

async function post(p: string, body: unknown): Promise<{ status: number; json: any }> {
  const r = await fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

function sessionCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM diff_session').get() as { n: number }).n;
}

describe('POST /api/diff/compare 的 noHistory', () => {
  it('显式对比 → 返回 sessionId 且落库', async () => {
    const before = sessionCount();
    const r = await post('/api/diff/compare', {
      a: { path: path.join(tmp, 'a.txt') },
      b: { path: path.join(tmp, 'b.txt') },
    });
    expect(r.status).toBe(200);
    expect(typeof r.json.sessionId).toBe('string');
    expect(sessionCount()).toBe(before + 1);
  });

  it('noHistory:true → 无 sessionId 且不落库（自动重跑不该刷屏历史）', async () => {
    const before = sessionCount();
    const r = await post('/api/diff/compare', {
      a: { path: path.join(tmp, 'a.txt') },
      b: { path: path.join(tmp, 'b.txt') },
      noHistory: true,
    });
    expect(r.status).toBe(200);
    expect(r.json.sessionId).toBeUndefined();
    expect(r.json.mode).toBe('text');
    expect(sessionCount()).toBe(before);
  });

  it('目录模式同样遵守 noHistory', async () => {
    fs.mkdirSync(path.join(tmp, 'da'));
    fs.mkdirSync(path.join(tmp, 'db'));
    fs.writeFileSync(path.join(tmp, 'da', 'x.txt'), 'x\n');
    fs.writeFileSync(path.join(tmp, 'db', 'x.txt'), 'y\n');
    const before = sessionCount();
    const r = await post('/api/diff/compare', {
      a: { path: path.join(tmp, 'da') },
      b: { path: path.join(tmp, 'db') },
      noHistory: true,
    });
    expect(r.status).toBe(200);
    expect(r.json.mode).toBe('dir');
    expect(r.json.sessionId).toBeUndefined();
    expect(sessionCount()).toBe(before);
  });

  it('noHistory 为非布尔真值时不生效（严格判定，避免 "0"/"false" 被误当 true）', async () => {
    const before = sessionCount();
    const r = await post('/api/diff/compare', {
      a: { path: path.join(tmp, 'a.txt') },
      b: { path: path.join(tmp, 'b.txt') },
      noHistory: 'false',
    });
    expect(r.status).toBe(200);
    expect(typeof r.json.sessionId).toBe('string');
    expect(sessionCount()).toBe(before + 1);
  });
});

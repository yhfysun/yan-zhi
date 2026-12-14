/**
 * POST /api/diff/merge 的**老坐标**（纯删除块）路由级回归测试（2026-12-14）。
 *
 * 为什么单开一个文件：diff-compare.test.ts 守的是匹配算法（服务层），而这条线真正的
 * 易错点在**路由的坐标透传** —— 旧实现无条件 `Number(h.newStart)`，于是只给
 * oldStart/oldEnd 的请求会被转成 NaN，一路走到 "所选 hunk 与差异不匹配" 的 400。
 * 服务层改对了但路由吞掉 old 字段，用户看到的仍然是 400。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import diffRouter from '../src/routes/diff.js';

let server: Server;
let base = '';
let tmp = '';

/** 20 行基底：「删除老文件第 3~5 行」+「第 15 行改写」两处相隔很远的改动 */
const lines = (n: number) => Array.from({ length: n }, (_, i) => `l${i + 1}`);
const BASE = lines(20).join('\n') + '\n';
const INCOMING = ['l1', 'l2', 'l6', 'l7', 'l8', 'l9', 'l10', 'l11', 'l12', 'l13', 'l14', 'NEW15', 'l16', 'l17', 'l18', 'l19', 'l20'].join('\n') + '\n';

async function post(p: string, body: unknown): Promise<{ status: number; json: any }> {
  const r = await fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-diff-merge-old-'));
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

describe('POST /api/diff/merge（老坐标）', () => {
  it('只给 {oldStart,oldEnd} 也能写回（此前 NaN → 400）', async () => {
    const target = path.join(tmp, 'old-only.txt');
    const r = await post('/api/diff/merge', {
      baseText: BASE,
      incomingText: INCOMING,
      hunks: [{ oldStart: 3, oldEnd: 5 }],
      saveAs: target,
    });
    expect(r.status).toBe(200);
    const out = fs.readFileSync(target, 'utf8');
    // 删除块生效
    expect(out).not.toContain('l3');
    expect(out).toContain('l6');
    // 另一处改动没被选中 → 仍是基底内容
    expect(out).toContain('l15');
    expect(out).not.toContain('NEW15');
  });

  it('useOldCoords 透传：两套坐标都给时只按老坐标命中', async () => {
    const target = path.join(tmp, 'use-old-coords.txt');
    const r = await post('/api/diff/merge', {
      baseText: BASE,
      incomingText: INCOMING,
      hunks: [{ newStart: 12, newEnd: 13, oldStart: 3, oldEnd: 5, useOldCoords: true }],
      saveAs: target,
    });
    expect(r.status).toBe(200);
    const out = fs.readFileSync(target, 'utf8');
    expect(out).not.toContain('l3');
    expect(out).not.toContain('NEW15');
  });

  it('越界的 old 区间 → 400（不静默无操作、不落盘）', async () => {
    const target = path.join(tmp, 'old-ghost.txt');
    const r = await post('/api/diff/merge', {
      baseText: BASE,
      incomingText: INCOMING,
      hunks: [{ oldStart: 900, oldEnd: 901 }],
      saveAs: target,
    });
    expect(r.status).toBe(400);
    expect(fs.existsSync(target)).toBe(false);
  });
});

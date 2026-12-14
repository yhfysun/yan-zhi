/**
 * POST /api/diff/stats（目录条目批量 ±行数）回归测试（2026-12-14）。
 *
 * 这个接口的存在理由是"列表要行数但不要正文" —— 所以测试的重心不是 LCS 正确性
 * （那由 compareFiles 的既有单测守），而是**批量边界与安全闸门**：
 *   ① 一次最多 100 条（否则前端一屏就把后端读爆）；
 *   ② 每条 rel 必须过 resolveInside（`../` 一条就能读全盘）；
 *   ③ 单条失败不能吞掉其它条目（列表不能整页空白）；
 *   ④ 二进制/超大文件如实标 truncated，不能假装 0 差异。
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
let dirA = '';
let dirB = '';

function write(p: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

async function post(p: string, body: unknown): Promise<{ status: number; json: any }> {
  const r = await fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-diff-stats-'));
  dirA = path.join(tmp, 'a');
  dirB = path.join(tmp, 'b');
  // 修改：第 2 行不同 → +1 −1
  write(path.join(dirA, 'modified.txt'), 'l1\nl2\nl3\n');
  write(path.join(dirB, 'modified.txt'), 'l1\nL2\nl3\n');
  // 只在 B：整文件新增 → +2 −0
  write(path.join(dirB, 'added.txt'), 'n1\nn2\n');
  // 只在 A：整文件删除 → +0 −2
  write(path.join(dirA, 'removed.txt'), 'r1\nr2\n');
  // 二进制：truncated=true 且 0/0
  write(path.join(dirA, 'bin.dat'), Buffer.from([0x00, 0x01, 0x00, 0xff]));
  write(path.join(dirB, 'bin.dat'), Buffer.from([0x00, 0x02, 0x00, 0xff]));
  // 超 LCS 护栏（> 5000 行）：如实标 truncated
  const bigA = Array.from({ length: 6001 }, (_, i) => `line ${i + 1}`);
  const bigB = bigA.slice();
  bigB[3000] = 'line CHANGED';
  fs.writeFileSync(path.join(dirA, 'big.txt'), bigA.join('\n') + '\n');
  fs.writeFileSync(path.join(dirB, 'big.txt'), bigB.join('\n') + '\n');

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

describe('POST /api/diff/stats', () => {
  it('批量返回每条 rel 的 ±行数（新增/删除/修改三态）', async () => {
    const r = await post('/api/diff/stats', {
      aRoot: dirA,
      bRoot: dirB,
      rels: ['modified.txt', 'added.txt', 'removed.txt'],
    });
    expect(r.status).toBe(200);
    const byRel = new Map(r.json.items.map((it: any) => [it.rel, it]));
    expect(byRel.get('modified.txt')).toEqual({ rel: 'modified.txt', added: 1, deleted: 1, truncated: false });
    expect(byRel.get('added.txt')).toEqual({ rel: 'added.txt', added: 2, deleted: 0, truncated: false });
    expect(byRel.get('removed.txt')).toEqual({ rel: 'removed.txt', added: 0, deleted: 2, truncated: false });
  });

  it('空数组 → 空 items（不是 400）', async () => {
    const r = await post('/api/diff/stats', { aRoot: dirA, bRoot: dirB, rels: [] });
    expect(r.status).toBe(200);
    expect(r.json.items).toEqual([]);
  });

  it('二进制文件 → {truncated:true, added:0, deleted:0}', async () => {
    const r = await post('/api/diff/stats', { aRoot: dirA, bRoot: dirB, rels: ['bin.dat'] });
    expect(r.status).toBe(200);
    expect(r.json.items[0]).toEqual({ rel: 'bin.dat', added: 0, deleted: 0, truncated: true });
  });

  it('超过 LCS 护栏的大文件 → truncated:true（不假装 0 差异）', async () => {
    const r = await post('/api/diff/stats', { aRoot: dirA, bRoot: dirB, rels: ['big.txt'] });
    expect(r.status).toBe(200);
    expect(r.json.items[0]).toEqual({ rel: 'big.txt', added: 0, deleted: 0, truncated: true });
  });

  it('rels 超过 100 条 → 400', async () => {
    const rels = Array.from({ length: 101 }, (_, i) => `f${i}.txt`);
    const r = await post('/api/diff/stats', { aRoot: dirA, bRoot: dirB, rels });
    expect(r.status).toBe(400);
    expect(String(r.json.error)).toContain('100');
  });

  it('rel 穿越（../）→ 400，且不返回任何 items', async () => {
    const r = await post('/api/diff/stats', { aRoot: dirA, bRoot: dirB, rels: ['modified.txt', '../etc/passwd'] });
    expect(r.status).toBe(400);
    expect(String(r.json.error)).toContain('越界');
    expect(r.json.items).toBeUndefined();
  });

  it('缺 aRoot/bRoot 或 rels 非数组 → 400', async () => {
    expect((await post('/api/diff/stats', { bRoot: dirB, rels: ['a'] })).status).toBe(400);
    expect((await post('/api/diff/stats', { aRoot: dirA, bRoot: dirB, rels: 'a.txt' })).status).toBe(400);
  });

  it('单条非法 rel 只影响该条，其它条目照常返回', async () => {
    const r = await post('/api/diff/stats', { aRoot: dirA, bRoot: dirB, rels: ['modified.txt', '', 'added.txt'] });
    expect(r.status).toBe(200);
    expect(r.json.items.length).toBe(3);
    expect(r.json.items[0].added).toBe(1);
    expect(r.json.items[1].error).toBeTruthy();
    expect(r.json.items[2].added).toBe(2);
  });
});

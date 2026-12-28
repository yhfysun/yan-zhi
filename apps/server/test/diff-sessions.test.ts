/**
 * 对比会话持久化（diff_session）的路由级回归测试（2026-12-14）。
 *
 * 为什么这些用例必须存在：会话是「一次对比查询」的落库历史，它同时踩三条线 ——
 *   ① 对比主链路不能因为历史落库失败而受影响（响应里 sessionId 可有可无）；
 *   ② 列表/单条/删除都必须返回**解析后的对象**，不能把 JSON 字符串丢给前端；
 *   ③ user_id 隔离是安全边界：跨用户必须 404，不能"查得到但删不掉"或反之。
 * 另外钉住 200 条封顶 —— 历史表只增不删会无限长（本机长期使用）。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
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
let dirA = '';
let dirB = '';

function write(p: string, content: string): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

/** 测试用身份：签真实 Bearer JWT，走生产同一条 authMiddleware 校验路径 */
const JWT_SECRET = process.env.JWT_SECRET || 'yan-zhi-secret-change-in-production';
function headers(user?: string, json = false): Record<string, string> {
  const h: Record<string, string> = {};
  if (json) h['content-type'] = 'application/json';
  if (user) h['authorization'] = `Bearer ${jwt.sign({ userId: user, username: user }, JWT_SECRET, { expiresIn: '1h' })}`;
  return h;
}

async function post(p: string, body: unknown, user?: string): Promise<{ status: number; json: any }> {
  const r = await fetch(base + p, { method: 'POST', headers: headers(user, true), body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

async function get(p: string, user?: string): Promise<{ status: number; json: any }> {
  const r = await fetch(base + p, { headers: headers(user) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

async function del(p: string, user?: string): Promise<{ status: number; json: any }> {
  const r = await fetch(base + p, { method: 'DELETE', headers: headers(user) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

/** 直接造一条历史行（不经过路由）：用于确定性时间戳的排序/封顶用例 */
function seedSession(id: string, userId: string, createdAt: number): void {
  db.prepare(
    `INSERT INTO diff_session (id, user_id, kind, a_ref, b_ref, c_ref, options_json, summary_json, a_root, b_root, created_at)
     VALUES (?, ?, 'text', ?, ?, NULL, ?, ?, NULL, NULL, ?)`,
  ).run(id, userId, '{"path":"a.txt"}', '{"path":"b.txt"}', '{"ignoreWhitespace":false}', '{"added":1,"deleted":0,"truncated":false}', createdAt);
}

let prevAuthMode: string | undefined;

beforeAll(async () => {
  // 本文件验证 multi 模式下的 user_id 隔离：setup-env-isolation 默认钉 guest，
  // guest 模式下 authMiddleware 会把所有请求身份统一成 LOCAL_USER，隔离无法被验证。
  prevAuthMode = process.env.YZ_AUTH_MODE;
  process.env.YZ_AUTH_MODE = 'multi';

  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-diff-session-'));
  dirA = path.join(tmp, 'a');
  dirB = path.join(tmp, 'b');
  write(path.join(dirA, 'same.txt'), 'same\n');
  write(path.join(dirB, 'same.txt'), 'same\n');
  write(path.join(dirA, 'changed.txt'), 'l1\nl2\n');
  write(path.join(dirB, 'changed.txt'), 'l1\nL2\n');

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
  if (prevAuthMode === undefined) delete process.env.YZ_AUTH_MODE;
  else process.env.YZ_AUTH_MODE = prevAuthMode;
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 清理失败不影响结论 */ }
});

describe('POST /api/diff/compare 自动落库', () => {
  it('目录对比成功后写入会话，响应带 sessionId，行内 kind/aRoot/summary 齐全', async () => {
    const r = await post('/api/diff/compare', { a: { path: dirA }, b: { path: dirB } });
    expect(r.status).toBe(200);
    expect(typeof r.json.sessionId).toBe('string');
    expect(r.json.sessionId.startsWith('ds_')).toBe(true);

    const row = db.prepare('SELECT * FROM diff_session WHERE id = ?').get(r.json.sessionId) as any;
    expect(row).toBeTruthy();
    expect(row.kind).toBe('dir');
    expect(row.user_id).toBe('guest'); // 没注入身份 → guest（与全仓口径一致）
    expect(row.a_root).toBe(path.resolve(dirA));
    expect(row.b_root).toBe(path.resolve(dirB));
    // summary_json 存的是目录四态计数
    expect(JSON.parse(row.summary_json)).toMatchObject({ added: 0, removed: 0, modified: 1, unchanged: 1, total: 2 });
  });

  it('文本对比落 kind=text，summary 是 {added,deleted,truncated}', async () => {
    const r = await post('/api/diff/compare', { a: { text: 'a\n' }, b: { text: 'a\nb\n' } });
    expect(r.status).toBe(200);
    const row = db.prepare('SELECT * FROM diff_session WHERE id = ?').get(r.json.sessionId) as any;
    expect(row.kind).toBe('text');
    expect(JSON.parse(row.summary_json)).toEqual({ added: 1, deleted: 0, truncated: false });
    // {text} 引用不入库正文，只记字节数（库不能变成正文仓）
    expect(JSON.parse(row.a_ref)).toMatchObject({ text: '', textBytes: 2 });
  });

  it('三路对比也落 kind=threeway，cRef 有值', async () => {
    const r = await post('/api/diff/compare', {
      a: { text: 'x\n' },
      b: { text: 'y\n' },
      c: { text: 'z\n' },
      mode: 'threeway',
    });
    expect(r.status).toBe(200);
    const row = db.prepare('SELECT * FROM diff_session WHERE id = ?').get(r.json.sessionId) as any;
    expect(row.kind).toBe('threeway');
    expect(row.c_ref).toBeTruthy();
  });
});

describe('GET /api/diff/sessions', () => {
  it('返回最近 N 条，且 JSON 列已解析成对象（不是字符串）', async () => {
    const r = await get('/api/diff/sessions?limit=5');
    expect(r.status).toBe(200);
    expect(Array.isArray(r.json.items)).toBe(true);
    expect(r.json.items.length).toBeGreaterThan(0);
    expect(r.json.items.length).toBeLessThanOrEqual(5);
    const first = r.json.items[0];
    expect(typeof first.id).toBe('string');
    expect(typeof first.options).toBe('object');
    expect(first.options.ignoreWhitespace).toBe(false);
    expect(typeof first.summary).toBe('object');
    expect(typeof first.aRef).toBe('object');
    expect(typeof first.createdAt).toBe('number');
  });

  it('limit 生效且按 created_at 倒序（允许的 limit 才生效）', async () => {
    seedSession('ds_order_old', 'u-order', 1000);
    seedSession('ds_order_mid', 'u-order', 2000);
    seedSession('ds_order_new', 'u-order', 3000);

    const r = await get('/api/diff/sessions?limit=2', 'u-order');
    expect(r.status).toBe(200);
    expect(r.json.items.map((x: any) => x.id)).toEqual(['ds_order_new', 'ds_order_mid']);

    // 只看到自己的：别人的行不会混进来
    const other = await get('/api/diff/sessions?limit=30', 'u-nobody');
    expect(other.json.items.every((x: any) => x.id.startsWith('ds_order_') === false)).toBe(true);
  });
});

describe('GET/DELETE /api/diff/sessions/:id', () => {
  it('单条可取，未知 id → 404', async () => {
    const created = await post('/api/diff/compare', { a: { path: dirA }, b: { path: dirB } });
    const one = await get(`/api/diff/sessions/${created.json.sessionId}`);
    expect(one.status).toBe(200);
    expect(one.json.id).toBe(created.json.sessionId);
    expect(one.json.kind).toBe('dir');
    expect(one.json.aRoot).toBe(path.resolve(dirA));

    expect((await get('/api/diff/sessions/ds_no_such')).status).toBe(404);
  });

  it('删除返回 {ok:true}；再删一次 404；删后单条 404', async () => {
    const created = await post('/api/diff/compare', { a: { path: dirA }, b: { path: dirB } });
    const id = created.json.sessionId;

    const first = await del(`/api/diff/sessions/${id}`);
    expect(first.status).toBe(200);
    expect(first.json).toEqual({ ok: true });

    expect((await del(`/api/diff/sessions/${id}`)).status).toBe(404);
    expect((await get(`/api/diff/sessions/${id}`)).status).toBe(404);
  });
});

describe('跨用户隔离（安全边界）', () => {
  let id = '';

  it('u1 建的会话：u1 可读，u2 读/删都 404 且不删掉别人的行', async () => {
    const created = await post('/api/diff/compare', { a: { path: dirA }, b: { path: dirB } }, 'u1');
    expect(created.status).toBe(200);
    id = created.json.sessionId;

    expect((await get(`/api/diff/sessions/${id}`, 'u1')).status).toBe(200);

    // 跨用户读取 → 404（不泄露"行存在但不属于你"）
    const peek = await get(`/api/diff/sessions/${id}`, 'u2');
    expect(peek.status).toBe(404);
    // 跨用户删除 → 404，且行仍在
    const kill = await del(`/api/diff/sessions/${id}`, 'u2');
    expect(kill.status).toBe(404);
    expect((await get(`/api/diff/sessions/${id}`, 'u1')).status).toBe(200);

    // 列表里也看不到别人的行
    const list = await get('/api/diff/sessions?limit=50', 'u2');
    expect(list.json.items.some((x: any) => x.id === id)).toBe(false);
  });
});

describe('200 条封顶清理', () => {
  it('写入后总数超 200 → 删最老的一条（保留最新 200 条）', async () => {
    db.prepare('DELETE FROM diff_session').run();
    // 造 200 条"很老"的行（created_at 1000..1199，远小于 Date.now()）
    for (let i = 0; i < 200; i++) {
      seedSession(`ds_seed_${String(i).padStart(3, '0')}`, 'u-bulk', 1000 + i);
    }
    expect((db.prepare('SELECT COUNT(*) AS n FROM diff_session').get() as any).n).toBe(200);

    // 第 201 条（最新）→ 触发清理，只删掉最老的 ds_seed_000
    const created = await post('/api/diff/compare', { a: { path: dirA }, b: { path: dirB } });
    expect(created.status).toBe(200);

    const count = (db.prepare('SELECT COUNT(*) AS n FROM diff_session').get() as any).n;
    expect(count).toBe(200);
    const oldest = db.prepare('SELECT id FROM diff_session WHERE id = ?').get('ds_seed_000');
    expect(oldest).toBeUndefined();
    // 刚写入的那条必须还在（清理按 created_at DESC 保留最新）
    expect(db.prepare('SELECT id FROM diff_session WHERE id = ?').get(created.json.sessionId)).toBeTruthy();
  });
});

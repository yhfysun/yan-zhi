/**
 * GET /api/workspace/changes/task/:taskId/diff 回归测试（2026-12-14）。
 *
 * 钉住四件容易坏的事：
 *  1. 同一路径多次编辑只取**最新**一条 pending（review 的是最后态）
 *  2. 单文件 > 1MB 只给 {path, changeId, sizeTooLarge:true}，不带正文
 *  3. summary 的 files/added/deleted 与 items 对得上，且 applied 快照不混进来
 *  4. `.yan-zhi` 智能体草稿目录不算用户改动
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { db } from '../src/db.js';
import workspaceRouter from '../src/routes/workspace.js';

const JWT_SECRET = process.env.JWT_SECRET || 'yan-zhi-secret-change-in-production';
const AUTH = { authorization: `Bearer ${jwt.sign({ userId: 'u1', username: 'u1' }, JWT_SECRET, { expiresIn: '1h' })}` };
let prevAuthMode: string | undefined;

const TASK = 'task-diff-test';
const BIG = 'y'.repeat(1024 * 1024 + 10);
let server: Server;
let base = '';

function insert(id: string, filePath: string, before: string | null, after: string | null, createdAt: number, opts?: { taskId?: string; status?: string }): void {
  db.prepare(
    'INSERT INTO file_change (id, user_id, conversation_id, task_id, path, before_content, after_content, tool, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, 'u1', 'c1', opts?.taskId ?? TASK, filePath, before, after, 'file_edit', opts?.status ?? 'pending', createdAt);
}

beforeAll(async () => {
  // 路由按 req.user.userId 过滤；setup-env-isolation 默认钉 guest，这里显式切 multi 用真实 JWT
  prevAuthMode = process.env.YZ_AUTH_MODE;
  process.env.YZ_AUTH_MODE = 'multi';

  // 旧快照（应被同路径的新快照覆盖）与新快照
  insert('fc_old', 'C:/work/a.ts', 'old-before\n', 'old-after\n', 100);
  insert('fc_new', 'C:/work/a.ts', 'a\n', 'a\nb\n', 200);
  insert('fc_add', 'C:/work/b.ts', null, 'new\n', 300);
  insert('fc_big', 'C:/work/big.txt', 'small\n', BIG, 400);
  insert('fc_applied', 'C:/work/applied.ts', 'x\n', 'y\n', 500, { status: 'applied' });
  insert('fc_internal', 'C:/work/.yan-zhi/tasks/c1/intermediate/x.md', 'x\n', 'y\n', 600);
  insert('fc_other_task', 'C:/work/other.ts', 'x\n', 'y\n', 700, { taskId: 'another-task' });

  const app = express();
  app.use(express.json());
  app.use('/api/workspace', workspaceRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  if (prevAuthMode === undefined) delete process.env.YZ_AUTH_MODE;
  else process.env.YZ_AUTH_MODE = prevAuthMode;
});

describe('GET /changes/task/:taskId/diff', () => {
  it('按路径取最新 pending，排除 applied 与 .yan-zhi 草稿', async () => {
    const res = await fetch(`${base}/api/workspace/changes/task/${TASK}/diff`, { headers: AUTH });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    const byPath = new Map(body.items.map((it: any) => [it.path, it]));
    expect(byPath.has('C:/work/.yan-zhi/tasks/c1/intermediate/x.md')).toBe(false);
    expect(byPath.has('C:/work/other.ts')).toBe(false);
    expect(byPath.has('C:/work/applied.ts')).toBe(false);
    const a = byPath.get('C:/work/a.ts');
    expect(a.changeId).toBe('fc_new');
    expect(a.status).toBe('modified');
    expect(a.before).toBe('a\n');
    expect(a.after).toBe('a\nb\n');
    expect(a.added).toBe(1);
    expect(a.deleted).toBe(0);
    const b = byPath.get('C:/work/b.ts');
    expect(b.status).toBe('added');
    expect(b.before).toBe('');
  });

  it('单文件 >1MB 只给 sizeTooLarge，不带正文', async () => {
    const res = await fetch(`${base}/api/workspace/changes/task/${TASK}/diff`, { headers: AUTH });
    const body = (await res.json()) as any;
    const big = body.items.find((it: any) => it.path === 'C:/work/big.txt');
    expect(big).toEqual({ path: 'C:/work/big.txt', changeId: 'fc_big', sizeTooLarge: true });
    expect(body.summary.files).toBe(3);
    // a.ts +1；b.ts 整文件新增 +1；big.txt 被护栏跳过
    expect(body.summary.added).toBe(2);
    expect(body.summary.deleted).toBe(0);
    expect(body.truncated).toBe(false);
  });

  it('未知任务返回空清单', async () => {
    const res = await fetch(`${base}/api/workspace/changes/task/no-such-task/diff`, { headers: AUTH });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.items).toEqual([]);
    expect(body.summary).toEqual({ files: 0, added: 0, deleted: 0 });
  });
});

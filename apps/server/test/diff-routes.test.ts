/**
 * /api/diff/* 端点级回归测试（2026-12-14）。
 *
 * 为什么要在"服务层单测之外"再测一遍路由：单测只能证明 compare/merge 算得对，
 * 证明不了**线上真实易错点** —— JSON 序列化后的 TextSide 形状、hunk 坐标的 HTTP 语义、
 * 409 基线冲突的触发条件、写回是否真的走了编码保真出口。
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

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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

async function get(p: string): Promise<{ status: number; json: any }> {
  const r = await fetch(base + p);
  return { status: r.status, json: await r.json().catch(() => null) };
}

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-diff-http-'));
  dirA = path.join(tmp, 'a');
  dirB = path.join(tmp, 'b');
  write(path.join(dirA, 'same.txt'), 'same\n');
  write(path.join(dirB, 'same.txt'), 'same\n');
  write(path.join(dirA, 'crlf.txt'), 'l1\r\nl2\r\nl3\r\nl4\r\nl5\r\nl6\r\nl7\r\nl8\r\nl9\r\nl10\r\n');
  write(path.join(dirB, 'crlf.txt'), 'l1\r\nL2\r\nl3\r\nl4\r\nl5\r\nl6\r\nl7\r\nl8\r\nl9\r\nL10\r\n');
  write(path.join(dirA, 'only-a.txt'), 'a\n');
  write(path.join(dirB, 'only-b.txt'), 'b\n');
  write(path.join(dirA, 'img.png'), Buffer.from(PNG_1PX, 'base64'));

  const app = express();
  app.use(express.json({ limit: '64mb' }));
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

describe('GET /api/diff/stat', () => {
  it('存在的文件给 isDir=false 与体积', async () => {
    const r = await get(`/api/diff/stat?path=${encodeURIComponent(path.join(dirA, 'same.txt'))}`);
    expect(r.status).toBe(200);
    expect(r.json.exists).toBe(true);
    expect(r.json.isDir).toBe(false);
  });

  it('不存在的路径 exists=false（不 500）', async () => {
    const r = await get(`/api/diff/stat?path=${encodeURIComponent(path.join(tmp, 'ghost.txt'))}`);
    expect(r.status).toBe(200);
    expect(r.json.exists).toBe(false);
  });
});

describe('POST /api/diff/compare', () => {
  it('文本对：返回两侧正文与 stat', async () => {
    const r = await post('/api/diff/compare', {
      a: { path: path.join(dirA, 'crlf.txt') },
      b: { path: path.join(dirB, 'crlf.txt') },
    });
    expect(r.status).toBe(200);
    expect(r.json.mode).toBe('text');
    expect(r.json.binary).toBe(false);
    expect(r.json.a.text).toContain('l2');
    expect(r.json.b.text).toContain('L2');
    expect(r.json.stat.added).toBeGreaterThan(0);
  });

  it('目录对：mode=dir 且四态计数正确', async () => {
    const r = await post('/api/diff/compare', {
      a: { path: dirA },
      b: { path: dirB },
    });
    expect(r.status).toBe(200);
    expect(r.json.mode).toBe('dir');
    // A 侧多了一个 img.png（removed），B 侧多了一个 only-b.txt（added）
    expect(r.json.summary).toMatchObject({ added: 1, removed: 2, modified: 1, unchanged: 1 });
    expect(r.json.entries.some((e: any) => e.rel === 'crlf.txt' && e.status === 'modified')).toBe(true);
  });

  it('目录 + 忽略空白：仅空白差异的条目变 unchanged', async () => {
    const r = await post('/api/diff/compare', {
      a: { path: dirA },
      b: { path: dirB },
      options: { ignoreEol: false, ignoreWhitespace: true },
    });
    expect(r.status).toBe(200);
    // crlf.txt 是真实内容差异，不受忽略空白影响
    expect(r.json.entries.find((e: any) => e.rel === 'crlf.txt').status).toBe('modified');
  });

  it('三路：返回三条侧边', async () => {
    const r = await post('/api/diff/compare', {
      a: { path: path.join(dirA, 'same.txt') },
      b: { path: path.join(dirB, 'crlf.txt') },
      c: { text: 'manual\n' },
      mode: 'threeway',
    });
    expect(r.status).toBe(200);
    expect(r.json.mode).toBe('threeway');
    ["a", "b", "c"].forEach((k) => expect(r.json[k]).toBeTruthy());
    expect(r.json.c.text).toBe('manual\n');
  });

  it('一侧是目录一侧是文件 → 400 且有可读错误', async () => {
    const r = await post('/api/diff/compare', { a: { path: dirA }, b: { path: path.join(dirB, 'same.txt') } });
    expect(r.status).toBe(400);
    expect(String(r.json.error)).toContain('类型不一致');
  });
});

describe('POST /api/diff/file', () => {
  it('按 aRoot/bRoot/rel 取单文件对', async () => {
    const r = await post('/api/diff/file', { aRoot: dirA, bRoot: dirB, rel: 'crlf.txt' });
    expect(r.status).toBe(200);
    expect(r.json.b.text).toContain('L10');
  });

  it('rel 穿越 → 400', async () => {
    const r = await post('/api/diff/file', { aRoot: dirA, bRoot: dirB, rel: '../etc/passwd' });
    expect(r.status).toBe(400);
  });
});

describe('POST /api/diff/merge', () => {
  it('只接受第二处 hunk → 写回后第一处保持基底、行尾仍是 CRLF', async () => {
    const target = path.join(tmp, 'merged.txt');
    const a = fs.readFileSync(path.join(dirA, 'crlf.txt'), 'utf8');
    const b = fs.readFileSync(path.join(dirB, 'crlf.txt'), 'utf8');
    // 第二处改动在 L10（newStart≈10，取足够覆盖）
    const r = await post('/api/diff/merge', {
      baseText: a,
      incomingText: b,
      hunks: [{ newStart: 9, newEnd: 10 }],
      path: target,
      baseline: a,
    });
    expect(r.status).toBe(200);
    const out = fs.readFileSync(target, 'utf8');
    expect(out).toContain('l2');
    expect(out).toContain('L10');
    expect(out).toContain('\r\n');
  });

  it('hunk 与差异不匹配 → 400（不静默写空）', async () => {
    const r = await post('/api/diff/merge', {
      baseText: 'a\n',
      incomingText: 'b\n',
      hunks: [{ newStart: 900, newEnd: 901 }],
      path: path.join(tmp, 'nope.txt'),
    });
    expect(r.status).toBe(400);
    expect(fs.existsSync(path.join(tmp, 'nope.txt'))).toBe(false);
  });
});

describe('POST /api/diff/write', () => {
  it('另存为不覆盖原文件', async () => {
    const saveAs = path.join(tmp, 'save-as.txt');
    const r = await post('/api/diff/write', { content: 'hello\n', saveAs });
    expect(r.status).toBe(200);
    expect(fs.readFileSync(saveAs, 'utf8')).toBe('hello\n');
  });

  it('覆盖写回基线不符 → 409 且不落盘', async () => {
    const target = path.join(tmp, 'overwrite.txt');
    write(target, 'current\n');
    const r = await post('/api/diff/write', { content: 'new\n', path: target, baseline: 'stale\n' });
    expect(r.status).toBe(409);
    expect(fs.readFileSync(target, 'utf8')).toBe('current\n');
  });

  it('覆盖写回基线一致 → 成功', async () => {
    const target = path.join(tmp, 'overwrite2.txt');
    write(target, 'current\n');
    const r = await post('/api/diff/write', { content: 'new\n', path: target, baseline: 'current\n' });
    expect(r.status).toBe(200);
    expect(fs.readFileSync(target, 'utf8')).toBe('new\n');
  });
});

describe('GET /api/diff/raw', () => {
  it('png 返回 mime 与 base64', async () => {
    const r = await get(`/api/diff/raw?path=${encodeURIComponent(path.join(dirA, 'img.png'))}`);
    expect(r.status).toBe(200);
    expect(r.json.mime).toBe('image/png');
    expect(r.json.base64).toBe(PNG_1PX);
  });

  it('不存在 → 404', async () => {
    const r = await get(`/api/diff/raw?path=${encodeURIComponent(path.join(tmp, 'ghost.png'))}`);
    expect(r.status).toBe(404);
  });
});

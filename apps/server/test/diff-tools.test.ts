/**
 * diff_paths 智能体工具守门测试（2026-12-14）。
 *
 * 只验证契约相关的、最容易悄悄坏掉的性质：
 *  1. 目录模式**绝不**返回文件正文，且条目/字节双上限生效
 *  2. 文本模式给出 stat/hunks/preview（路径为绝对路径）
 *  3. 单侧不存在时按新增/删除对比，不抛异常；两侧都不存在给明确 error
 *  4. 三路计数存在且带 approximate 标记
 *  5. 目录内 path 参数拒绝 `..` 穿越
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getToolRegistry } from '@yan-zhi/core';
import { ensureToolsInitialized } from '../src/mcp/index.js';
import { DiffPathsTool } from '../src/services/diff-tools.js';

const tool = new DiffPathsTool();
let root = '';
let dirA = '';
let dirB = '';

function write(rel: string, content: string): void {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

async function call(args: Record<string, unknown>): Promise<{ isError: boolean; json: any; bytes: number }> {
  const r = (await tool.execute(args)) as { content: Array<{ text: string }>; isError?: boolean };
  const text = r.content[0]?.text || '{}';
  return { isError: r.isError === true, json: JSON.parse(text), bytes: Buffer.byteLength(text, 'utf8') };
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-diff-tool-'));
  dirA = path.join(root, 'a');
  dirB = path.join(root, 'b');
  write('a/same.txt', 'hello\nworld\n');
  write('b/same.txt', 'hello\nworld\n');
  write('a/changed.txt', 'line1\nline2\nline3\n');
  write('b/changed.txt', 'line1\nline2 changed\nline3\n');
  write('a/only-a.txt', 'only a\n');
  write('b/only-b.txt', 'only b\n');
  // 300 个文件把目录条目顶过 200 上限（验证 entries 截断 + truncated）
  for (let i = 0; i < 300; i++) {
    write(`a/bulk/f${i}.txt`, `same ${i}\n`);
    write(`b/bulk/f${i}.txt`, `same ${i}\n`);
  }
});

afterAll(() => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 清理失败不影响结论 */ }
});

describe('diff_paths dir 模式', () => {
  it('只返回摘要+条目，不返回正文，且条目 ≤200、JSON ≤8KB', async () => {
    const { isError, json, bytes } = await call({ mode: 'dir', a: { path: dirA }, b: { path: dirB } });
    expect(isError).toBe(false);
    expect(json.kind).toBe('dir');
    expect(json.summary.total).toBeGreaterThan(200);
    // 条目上限 200 与 8KB 体积上限会同时生效：先取前 200 条，再按字节预算继续裁
    expect(json.entries.length).toBeLessThanOrEqual(200);
    expect(json.entries.length).toBeGreaterThan(0);
    expect(json.truncated).toBe(true);
    expect(json.hint).toContain('path');
    expect(path.isAbsolute(json.aRoot)).toBe(true);
    expect(path.isAbsolute(json.bRoot)).toBe(true);
    // 正文红线：条目里不能有任何内容字段
    for (const e of json.entries) {
      expect(e).not.toHaveProperty('text');
      expect(e).not.toHaveProperty('before');
      expect(e).not.toHaveProperty('after');
      expect(typeof e.rel).toBe('string');
      expect(['added', 'removed', 'modified', 'unchanged']).toContain(e.status);
    }
    expect(bytes).toBeLessThanOrEqual(8 * 1024);
  });

  it('path 穿越被拒绝（不读盘、不抛异常）', async () => {
    const { isError, json } = await call({ mode: 'dir', a: { path: dirA }, b: { path: dirB }, path: '../secret.txt' });
    expect(isError).toBe(true);
    expect(json.kind).toBe('error');
    expect(String(json.error)).toContain('越界');
  });

  it('dir 模式传 path 时返回单文件详情（绝对路径）', async () => {
    const { isError, json } = await call({ mode: 'dir', a: { path: dirA }, b: { path: dirB }, path: 'changed.txt' });
    expect(isError).toBe(false);
    expect(json.kind).toBe('text');
    expect(json.stat.added).toBeGreaterThan(0);
    expect(json.hunks.length).toBeGreaterThan(0);
    expect(path.isAbsolute(json.a.path)).toBe(true);
    expect(path.isAbsolute(json.b.path)).toBe(true);
  });
});

describe('diff_paths text 模式', () => {
  it('给出 stat/hunks/preview，且每条 preview ≤200 字符', async () => {
    const { isError, json, bytes } = await call({
      a: { path: path.join(dirA, 'changed.txt') },
      b: { path: path.join(dirB, 'changed.txt') },
    });
    expect(isError).toBe(false);
    expect(json.kind).toBe('text');
    expect(json.stat.added).toBeGreaterThan(0);
    expect(json.stat.deleted).toBeGreaterThan(0);
    expect(json.hunks.length).toBeGreaterThan(0);
    expect(json.preview.length).toBeGreaterThan(0);
    for (const line of json.preview) expect(line.length).toBeLessThanOrEqual(200);
    expect(bytes).toBeLessThanOrEqual(8 * 1024);
  });

  it('单侧不存在按删除处理（不抛异常）', async () => {
    const { isError, json } = await call({
      a: { path: path.join(dirA, 'only-a.txt') },
      b: { path: path.join(dirB, 'nope.txt') },
    });
    expect(isError).toBe(false);
    expect(json.kind).toBe('text');
    expect(json.stat.deleted).toBeGreaterThan(0);
    expect(Array.isArray(json.warnings)).toBe(true);
  });

  it('两侧都不存在 → 明确 error', async () => {
    const { isError, json } = await call({
      a: { path: path.join(dirA, 'nope-a.txt') },
      b: { path: path.join(dirB, 'nope-b.txt') },
    });
    expect(isError).toBe(true);
    expect(json.kind).toBe('error');
    expect(String(json.error)).toContain('不存在');
  });

  it('内联文本可直接对比', async () => {
    const { isError, json } = await call({ a: { text: 'a\n' }, b: { text: 'b\n' } });
    expect(isError).toBe(false);
    expect(json.kind).toBe('text');
    expect(json.stat.added).toBe(1);
    expect(json.stat.deleted).toBe(1);
  });
});

describe('diff_paths threeway 模式', () => {
  it('返回 onlyOurs/onlyTheirs/conflict 且标注近似', async () => {
    write('base.txt', 'l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\nl9\n');
    write('ours.txt', 'l1\nOURS\nl3\nl4\nl5\nl6\nl7\nl8\nl9\n');
    write('theirs.txt', 'l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\nTHEIRS\n');
    const { isError, json } = await call({
      mode: 'threeway',
      a: { path: path.join(root, 'ours.txt') },
      b: { path: path.join(root, 'theirs.txt') },
      c: { path: path.join(root, 'base.txt') },
    });
    expect(isError).toBe(false);
    expect(json.kind).toBe('threeway');
    expect(json.approximate).toBe(true);
    expect(json.counts).toEqual({
      onlyOurs: expect.any(Number),
      onlyTheirs: expect.any(Number),
      conflict: expect.any(Number),
    });
    expect(json.counts.onlyOurs).toBe(1);
    expect(json.counts.onlyTheirs).toBe(1);
    expect(json.counts.conflict).toBe(0);
  });
});

describe('diff_paths 注册', () => {
  it('服务端工具初始化后可从全局 registry 按名取到', () => {
    ensureToolsInitialized();
    const registered = getToolRegistry().get('diff_paths');
    expect(registered, '★ 未注册 diff_paths（mcp/index.ts 的 ensureToolsInitialized 漏了 registerDiffTools）').toBeTruthy();
    expect(registered!.inputSchema).toEqual(tool.inputSchema);
  });
});

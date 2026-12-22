import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setPlatformAdapter } from '@yan-zhi/core';
import { cgGraph, normalizePendingChanges } from '../src/services/codegraph.js';

const tempDirs: string[] = [];

beforeAll(() => {
  setPlatformAdapter({
    fs: {
      stat: async (dir: string) => ({
        size: 0,
        mtimeMs: 0,
        isDir: fs.statSync(dir).isDirectory(),
      }),
    },
  } as any);
});

function makeGraphDb(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-codegraph-'));
  tempDirs.push(dir);
  const graphDir = path.join(dir, '.codegraph');
  fs.mkdirSync(graphDir, { recursive: true });
  const db = new Database(path.join(graphDir, 'codegraph.db'));
  db.exec(`
    CREATE TABLE nodes (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      qualified_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      start_line INTEGER NOT NULL
    );
    CREATE TABLE edges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      target TEXT NOT NULL,
      kind TEXT NOT NULL,
      line INTEGER,
      provenance TEXT
    );
  `);
  const insertNode = db.prepare(
    'INSERT INTO nodes (id, kind, name, qualified_name, file_path, start_line) VALUES (?, ?, ?, ?, ?, ?)',
  );
  insertNode.run('component:panel', 'component', 'Panel', 'src/a.ts::Panel', 'src/a.ts', 1);
  insertNode.run('function:doThing', 'function', 'doThing', 'src/b.ts::doThing', 'src/b.ts', 12);
  insertNode.run('function:helper', 'function', 'helper', 'src/c.ts::helper', 'src/c.ts', 3);
  insertNode.run('function:other', 'function', 'other', 'src/a.ts::other', 'src/a.ts', 30);
  const insertEdge = db.prepare(
    'INSERT INTO edges (source, target, kind, line, provenance) VALUES (?, ?, ?, ?, ?)',
  );
  insertEdge.run('component:panel', 'function:doThing', 'calls', 7, null);
  insertEdge.run('function:doThing', 'function:helper', 'calls', 15, null);
  insertEdge.run('function:other', 'function:helper', 'calls', 34, null);
  db.close();
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('CodeGraph 集成', () => {
  it('pendingChanges 统一归一化，全 0 不会被误判为待同步', () => {
    expect(normalizePendingChanges({ added: 0, modified: 0, removed: 0 })).toEqual({
      added: 0,
      modified: 0,
      removed: 0,
      total: 0,
    });
    expect(normalizePendingChanges({ added: 2, modified: '3', removed: 1 })).toEqual({
      added: 2,
      modified: 3,
      removed: 1,
      total: 6,
    });
    expect(normalizePendingChanges(null).total).toBe(0);
  });

  it('按符号返回真实的调用方、被调用方和边', async () => {
    const dir = makeGraphDb();
    const result = await cgGraph(dir, { symbol: 'doThing' });
    expect(result.ok).toBe(true);
    expect(result.data?.mode).toBe('symbol');
    expect(result.data?.focusLabel).toBe('doThing');
    expect(result.data?.nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'function:doThing', role: 'focus' }),
      expect.objectContaining({ id: 'component:panel', role: 'caller' }),
      expect.objectContaining({ id: 'function:helper', role: 'callee' }),
    ]));
    expect(result.data?.edges).toHaveLength(2);
  });

  it('可按当前文件选中心符号，也可回退为跨文件调用热点', async () => {
    const dir = makeGraphDb();
    const byFile = await cgGraph(dir, { file: 'src/a.ts' });
    expect(byFile.ok).toBe(true);
    expect(byFile.data?.mode).toBe('symbol');
    expect(byFile.data?.focusFilePath).toBe('src/a.ts');

    const overview = await cgGraph(dir);
    expect(overview.ok).toBe(true);
    expect(overview.data?.mode).toBe('overview');
    expect(overview.data?.nodes.length).toBeGreaterThanOrEqual(2);
    expect(overview.data?.edges.length).toBeGreaterThan(0);
    expect(overview.data?.edges.every((edge) => edge.kind === 'calls')).toBe(true);
  });

  it('未命中符号时返回可读空状态，不报 500', async () => {
    const dir = makeGraphDb();
    const result = await cgGraph(dir, { symbol: 'notExistsAnywhere' });
    expect(result.ok).toBe(true);
    expect(result.data?.mode).toBe('empty');
    expect(result.data?.message).toContain('未找到符号');
  });
});

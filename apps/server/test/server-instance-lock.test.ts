import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireServerDataLock } from '../src/services/server-instance-lock.js';

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-server-lock-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) {
    const dir = dirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('server data instance lock', () => {
  it('同一数据目录只允许一个活实例获取锁', () => {
    const dir = tempDir();
    const first = acquireServerDataLock(dir);
    expect(first.acquired).toBe(true);

    const second = acquireServerDataLock(dir);
    expect(second.acquired).toBe(false);
    expect(second.holder?.pid).toBe(process.pid);

    first.release();
    expect(fs.existsSync(first.lockPath)).toBe(false);
  });

  it('进程退出后残留的死锁会被下一次启动接管', () => {
    const dir = tempDir();
    const lockPath = path.join(dir, 'server-instance.lock');
    fs.writeFileSync(lockPath, JSON.stringify({
      pid: 2147483647,
      token: 'dead-holder',
      startedAt: Date.now() - 60_000,
    }));

    const acquired = acquireServerDataLock(dir);
    expect(acquired.acquired).toBe(true);
    expect(acquired.holder?.pid).not.toBe(2147483647);
    acquired.release();
  });

  it('释放时不会误删后来实例写入的锁文件', () => {
    const dir = tempDir();
    const first = acquireServerDataLock(dir);
    expect(first.acquired).toBe(true);
    fs.writeFileSync(first.lockPath, JSON.stringify({
      pid: process.pid,
      token: 'replacement-holder',
      startedAt: Date.now(),
    }));

    first.release();
    expect(fs.existsSync(first.lockPath)).toBe(true);
  });
});

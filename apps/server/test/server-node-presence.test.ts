import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  hasLivePeerNodes,
  listServerNodes,
  registerServerNode,
} from '../src/services/server-node-presence.js';

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-node-presence-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) {
    const dir = dirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('server node presence', () => {
  it('同一数据库允许多个节点并行登记，不再创建独占锁', () => {
    const dir = tempDir();
    const first = registerServerNode(dir, {
      nodeId: 'node-a',
      hostname: 'test-host',
      pid: process.pid,
      startHeartbeat: false,
    });
    const second = registerServerNode(dir, {
      nodeId: 'node-b',
      hostname: 'test-host',
      pid: process.pid,
      startHeartbeat: false,
    });

    expect(first.hasOtherLiveNodes()).toBe(true);
    expect(second.hasOtherLiveNodes()).toBe(true);
    expect(listServerNodes(dir, { hostname: 'test-host' }).map((n) => n.nodeId).sort())
      .toEqual(['node-a', 'node-b']);
    expect(fs.existsSync(path.join(dir, 'server-instance.lock'))).toBe(false);

    first.release();
    expect(second.hasOtherLiveNodes()).toBe(false);
    second.release();
  });

  it('同机 pid 已退出的节点会立即失效并清理', () => {
    const dir = tempDir();
    const live = registerServerNode(dir, {
      nodeId: 'live-node',
      hostname: 'test-host',
      pid: process.pid,
      startHeartbeat: false,
    });
    registerServerNode(dir, {
      nodeId: 'dead-node',
      hostname: 'test-host',
      pid: 2147483647,
      startHeartbeat: false,
    });

    const nodes = listServerNodes(dir, { hostname: 'test-host' });
    expect(nodes.map((n) => n.nodeId)).toEqual(['live-node']);
    expect(hasLivePeerNodes(dir, live.nodeId, { hostname: 'test-host' })).toBe(false);
    live.release();
  });

  it('远端节点心跳过期后不再算存活节点', () => {
    const dir = tempDir();
    const presenceDir = path.join(dir, 'server-nodes');
    fs.mkdirSync(presenceDir, { recursive: true });
    const staleAt = Date.now() - 10_000;
    const file = path.join(presenceDir, 'node-deadbeef.json');
    fs.writeFileSync(file, JSON.stringify({
      nodeId: 'remote-stale',
      pid: 1234,
      hostname: 'other-host',
      startedAt: staleAt - 10_000,
      heartbeatAt: staleAt,
    }));
    fs.utimesSync(file, staleAt / 1000, staleAt / 1000);

    expect(listServerNodes(dir, { hostname: os.hostname(), ttlMs: 1_000 })).toEqual([]);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('启动入口不再使用独占数据锁，并在有对等节点时跳过全局孤儿回收', () => {
    const index = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
    const db = fs.readFileSync(new URL('../src/db.ts', import.meta.url), 'utf8');
    expect(index).not.toContain('acquireServerDataLock');
    expect(index).not.toContain('server-instance.lock');
    expect(index).toContain('registerServerNode(dataDir)');
    expect(index).toContain('startupPeerNodes.length > 0');
    expect(db).toContain('busy_timeout = 15000');
  });
});

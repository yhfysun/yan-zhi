import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import {
  acquireClusterLease,
  releaseClusterLease,
  type ClusterLeaseDb,
} from '../src/services/cluster-leader-lease.js';

function memoryDb(): ClusterLeaseDb {
  return new Database(':memory:') as unknown as ClusterLeaseDb;
}

describe('cluster leader lease', () => {
  it('同一时刻只允许一个 owner 持有租约，同 owner 可续租', () => {
    const db = memoryDb();
    expect(acquireClusterLease(db, 'scheduled-task-scheduler', 'node-a', 1_000, 5_000)).toBe(true);
    expect(acquireClusterLease(db, 'scheduled-task-scheduler', 'node-b', 1_100, 5_000)).toBe(false);
    expect(acquireClusterLease(db, 'scheduled-task-scheduler', 'node-a', 2_000, 5_000)).toBe(true);
    expect(acquireClusterLease(db, 'scheduled-task-scheduler', 'node-b', 4_000, 5_000)).toBe(false);
  });

  it('主节点释放后立即可由其他节点接管', () => {
    const db = memoryDb();
    acquireClusterLease(db, 'scheduled-task-scheduler', 'node-a', 1_000, 5_000);
    releaseClusterLease(db, 'scheduled-task-scheduler', 'node-a');
    expect(acquireClusterLease(db, 'scheduled-task-scheduler', 'node-b', 1_100, 5_000)).toBe(true);
  });

  it('主节点失联超过 TTL 后租约可被接管，但原 owner 不能继续续租', () => {
    const db = memoryDb();
    expect(acquireClusterLease(db, 'scheduled-task-scheduler', 'node-a', 1_000, 1_000)).toBe(true);
    expect(acquireClusterLease(db, 'scheduled-task-scheduler', 'node-b', 2_500, 1_000)).toBe(true);
    expect(acquireClusterLease(db, 'scheduled-task-scheduler', 'node-a', 2_600, 1_000)).toBe(false);
  });

  it('定时任务调度器接入选主租约，而不是每个节点直接起轮询', () => {
    const src = fs.readFileSync(new URL('../src/services/scheduled-tasks.ts', import.meta.url), 'utf8');
    expect(src).toContain("SCHEDULER_LEASE_NAME = 'scheduled-task-scheduler'");
    expect(src).toContain('acquireClusterLease(');
    expect(src).toContain('isSchedulerLeader');
  });
});

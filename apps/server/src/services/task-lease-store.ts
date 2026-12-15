/**
 * 执行租约的 DB 层（2026-12-15 §4.4）。把 `task-lease.ts` 的纯判定接到 llm_task 行上。
 *
 * ★ 默认关：`YZ_TASK_LEASE !== '1'` 时所有函数直接返回 false/no-op ⇒ 零行为变化。
 * ★ 全部 try/catch 吞异常：租约是"防双跑的旁路保险",绝不能因为租约写失败把任务本身拖垮。
 */
import { randomUUID } from 'node:crypto';
import { tryAcquire, type LeaseState } from './task-lease.js';

/** 只用到 prepare().get/run（better-sqlite3 与 WASM 包装均满足）。 */
interface Stmt { get(...a: unknown[]): unknown; run(...a: unknown[]): unknown }
export interface PragmableDb { prepare(sql: string): Stmt }

/** 本进程实例 id（一次进程内稳定）。env 可显式指定（编排器注入），否则随机。 */
let _owner: string | null = null;
export function getLeaseOwner(): string {
  if (_owner) return _owner;
  _owner = (process.env.YZ_INSTANCE_ID || '').trim() || `proc-${randomUUID()}`;
  return _owner;
}

export const LEASE_TTL_MS = 120_000; // 2 分钟；心跳续租，进程死 → 2 分钟后可被接管
export const isLeaseEnabled = (): boolean => process.env.YZ_TASK_LEASE === '1';

/** 认领：仅当无人持有/已过期/本人重入成功。成功返回 true 并写库。 */
export function claimTaskLease(db: PragmableDb, taskId: string, now = Date.now()): boolean {
  if (!isLeaseEnabled()) return false;
  try {
    const row = db.prepare('SELECT lease_owner, lease_until FROM llm_task WHERE id = ?').get(taskId) as { lease_owner: string | null; lease_until: number | null } | undefined;
    const cur: LeaseState = { leaseOwner: row?.lease_owner ?? null, leaseUntil: row?.lease_until ?? null };
    const next = tryAcquire(cur, getLeaseOwner(), now, LEASE_TTL_MS);
    if (!next) return false;
    db.prepare('UPDATE llm_task SET lease_owner = ?, lease_until = ? WHERE id = ?').run(next.leaseOwner, next.leaseUntil, taskId);
    return true;
  } catch { return false; }
}

/** 续租（本人持有时）。 */
export function renewTaskLease(db: PragmableDb, taskId: string, now = Date.now()): boolean {
  if (!isLeaseEnabled()) return false;
  try {
    db.prepare('UPDATE llm_task SET lease_until = ? WHERE id = ? AND lease_owner = ?').run(now + LEASE_TTL_MS, taskId, getLeaseOwner());
    return true;
  } catch { return false; }
}

/** 释放（终态时清空 owner/until）。 */
export function releaseTaskLease(db: PragmableDb, taskId: string): void {
  if (!isLeaseEnabled()) return;
  try { db.prepare('UPDATE llm_task SET lease_owner = NULL, lease_until = NULL WHERE id = ?').run(taskId); } catch { /* ignore */ }
}

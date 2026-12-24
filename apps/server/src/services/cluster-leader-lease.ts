interface LeaseStatement {
  get(...args: unknown[]): unknown;
  run(...args: unknown[]): { changes?: number };
}

export interface ClusterLeaseDb {
  exec(sql: string): unknown;
  prepare(sql: string): LeaseStatement;
}

const LEASE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS cluster_leader_lease (
    name TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    lease_until INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
`;
const initializedDbs = new WeakSet<object>();

function ensureLeaseSchema(db: ClusterLeaseDb): void {
  if (initializedDbs.has(db)) return;
  db.exec(LEASE_TABLE_SQL);
  initializedDbs.add(db);
}

/**
 * 原子抢/续某个集群单例任务的租约。
 *
 * - 同一 owner：直接续期；
 * - 其他 owner 且尚未过期：UPDATE 的 WHERE 不成立，抢不到；
 * - 其他 owner 但已过期：允许接管。
 *
 * 不阻塞其他节点启动，只决定谁执行调度器。
 */
export function acquireClusterLease(
  db: ClusterLeaseDb,
  name: string,
  ownerId: string,
  now: number,
  ttlMs: number,
): boolean {
  const safeName = String(name || '').trim();
  const safeOwner = String(ownerId || '').trim();
  if (!safeName || !safeOwner) return false;
  const ttl = Math.max(1_000, Number(ttlMs) || 0);
  ensureLeaseSchema(db);
  const leaseUntil = now + ttl;
  const result = db.prepare(`
    INSERT INTO cluster_leader_lease (name, owner_id, lease_until, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      owner_id = excluded.owner_id,
      lease_until = excluded.lease_until,
      updated_at = excluded.updated_at
    WHERE cluster_leader_lease.owner_id = excluded.owner_id
       OR cluster_leader_lease.lease_until <= ?
  `).run(safeName, safeOwner, leaseUntil, now, now);
  if (Number(result?.changes || 0) > 0) return true;
  const current = db.prepare(
    'SELECT owner_id, lease_until FROM cluster_leader_lease WHERE name = ?',
  ).get(safeName) as { owner_id?: string; lease_until?: number } | undefined;
  return current?.owner_id === safeOwner && Number(current.lease_until) > now;
}

export function releaseClusterLease(db: ClusterLeaseDb, name: string, ownerId: string): void {
  try {
    ensureLeaseSchema(db);
    db.prepare('DELETE FROM cluster_leader_lease WHERE name = ? AND owner_id = ?')
      .run(String(name || '').trim(), String(ownerId || '').trim());
  } catch {
    // 释放失败只会让其他节点多等一个 TTL，不影响正确性。
  }
}

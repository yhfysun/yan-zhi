import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { db } from '../src/db.js';
import { claimTaskLease, renewTaskLease, releaseTaskLease, getLeaseOwner } from '../src/services/task-lease-store';

function seed(id: string) {
  db.prepare('INSERT OR REPLACE INTO llm_task (id, user_id, conversation_id, origin, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, 'u1', 'c1', 'chat', 'running', Date.now(), Date.now());
}
const row = (id: string) => db.prepare('SELECT lease_owner, lease_until FROM llm_task WHERE id = ?').get(id) as any;

let prevFlag: string | undefined;
beforeAll(() => { prevFlag = process.env.YZ_TASK_LEASE; });
afterAll(() => { if (prevFlag === undefined) delete process.env.YZ_TASK_LEASE; else process.env.YZ_TASK_LEASE = prevFlag; });
beforeEach(() => { db.prepare('DELETE FROM llm_task WHERE id LIKE ?').run('ck_test_%'); });

describe('默认关 ⇒ 全 no-op', () => {
  it('YZ_TASK_LEASE 未设时 claim 返回 false 且不写库', () => {
    delete process.env.YZ_TASK_LEASE;
    seed('ck_test_off');
    expect(claimTaskLease(db, 'ck_test_off')).toBe(false);
    expect(row('ck_test_off').lease_owner).toBeNull();
  });
});

describe('开启后 claim/renew/release', () => {
  beforeAll(() => { process.env.YZ_TASK_LEASE = '1'; });

  it('首次认领成功并写 owner/until', () => {
    seed('ck_test_a');
    expect(claimTaskLease(db, 'ck_test_a', 1_000_000)).toBe(true);
    const r = row('ck_test_a');
    expect(r.lease_owner).toBe(getLeaseOwner());
    expect(r.lease_until).toBeGreaterThan(1_000_000);
  });

  it('本人重入可再 claim；未过期他人抢不到', () => {
    seed('ck_test_b');
    claimTaskLease(db, 'ck_test_b', 1_000_000);
    // 模拟他人（临时改 owner 列）持有且未过期
    db.prepare('UPDATE llm_task SET lease_owner = ?, lease_until = ? WHERE id = ?').run('someone-else', 9_999_999, 'ck_test_b');
    expect(claimTaskLease(db, 'ck_test_b', 1_000_000)).toBe(false);
    expect(row('ck_test_b').lease_owner).toBe('someone-else');
  });

  it('过期后可被接管', () => {
    seed('ck_test_c');
    db.prepare('UPDATE llm_task SET lease_owner = ?, lease_until = ? WHERE id = ?').run('dead-owner', 500, 'ck_test_c');
    expect(claimTaskLease(db, 'ck_test_c', 1_000_000)).toBe(true);
    expect(row('ck_test_c').lease_owner).toBe(getLeaseOwner());
  });

  it('renew 延长 until；release 清空', () => {
    seed('ck_test_d');
    claimTaskLease(db, 'ck_test_d', 1_000_000);
    renewTaskLease(db, 'ck_test_d', 1_050_000);
    expect(row('ck_test_d').lease_until).toBe(1_050_000 + 120_000);
    releaseTaskLease(db, 'ck_test_d');
    const r = row('ck_test_d');
    expect(r.lease_owner).toBeNull();
    expect(r.lease_until).toBeNull();
  });
});

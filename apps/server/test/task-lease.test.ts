import { describe, it, expect } from 'vitest';
import { tryAcquire, tryRenew, release, isLeaseHeld, isLeaseExpired, isHeldBy } from '../src/services/task-lease';

const now = 1000000;
const ttl = 30000;

describe('task-lease', () => {
  it('无人持有时可获取', () => {
    const r = tryAcquire({ leaseOwner: null, leaseUntil: null }, 'A', now, ttl);
    expect(r).toEqual({ leaseOwner: 'A', leaseUntil: now + ttl });
  });

  it('被他人有效持有时抢不到', () => {
    const held = { leaseOwner: 'B', leaseUntil: now + 1000 };
    expect(tryAcquire(held, 'A', now, ttl)).toBeNull();
  });

  it('过期后可被接管', () => {
    const expired = { leaseOwner: 'B', leaseUntil: now - 1 };
    const r = tryAcquire(expired, 'A', now, ttl);
    expect(r?.leaseOwner).toBe('A');
  });

  it('本人重入可续（不因自己持有而失败）', () => {
    const mine = { leaseOwner: 'A', leaseUntil: now + 5000 };
    const r = tryAcquire(mine, 'A', now, ttl);
    expect(r?.leaseOwner).toBe('A');
  });

  it('renew 只有本人有效持有才成功；被接管后老持有者 renew 失败', () => {
    const mine = { leaseOwner: 'A', leaseUntil: now + 5000 };
    expect(tryRenew(mine, 'A', now, ttl)?.leaseUntil).toBe(now + ttl);
    expect(tryRenew(mine, 'B', now, ttl)).toBeNull();
    const expired = { leaseOwner: 'A', leaseUntil: now - 1 };
    expect(tryRenew(expired, 'A', now, ttl)).toBeNull();
  });

  it('isLeaseHeld / Expired / By 边界', () => {
    const held = { leaseOwner: 'A', leaseUntil: now + 1 };
    expect(isLeaseHeld(held, now)).toBe(true);
    expect(isLeaseExpired(held, now)).toBe(false);
    expect(isHeldBy(held, 'A', now)).toBe(true);
    expect(isHeldBy(held, 'C', now)).toBe(false);
    const exp = { leaseOwner: 'A', leaseUntil: now };
    expect(isLeaseHeld(exp, now)).toBe(false);
    expect(isLeaseExpired(exp, now)).toBe(true);
  });

  it('release 交回无主', () => {
    expect(release()).toEqual({ leaseOwner: null, leaseUntil: null });
  });
});

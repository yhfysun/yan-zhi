/**
 * 可续跑执行租约（2026-12-15 §4.4 骨架，抄 Goal 的 lease 语义）。
 *
 * 目的：让一个任务同一时刻只被**一个执行者**持有；持有者定期续租；租约过期后别的执行者
 * 才能接管。这是"进程崩溃/重启后由自动续跑接管"的地基，也是防"双写/重复执行"的关键。
 *
 * ★ 本模块是**纯函数判定**（无 DB/时钟副作用），便于单测；DB 读写与心跳在调用方。
 * ★ 本轮只做骨架 + 落库字段，**不改主循环派发逻辑**（零回归）。接管线留 §4.4 B3 灰度。
 */

export interface LeaseState {
  leaseOwner: string | null;
  leaseUntil: number | null; // epoch ms
}

/** 现在 `now` 时，该租约是否已被持有者有效占用（未过期且 owner 非空）。 */
export function isLeaseHeld(state: LeaseState, now: number): boolean {
  return !!state.leaseOwner && !!state.leaseUntil && state.leaseUntil > now;
}

/** 某 owner 当前是否持有有效租约。 */
export function isHeldBy(state: LeaseState, owner: string, now: number): boolean {
  return isLeaseHeld(state, now) && state.leaseOwner === owner;
}

/** 给定当前时间与持有状态，返回还能续多久之前是否已过期（可被接管）。 */
export function isLeaseExpired(state: LeaseState, now: number): boolean {
  return !!state.leaseOwner && !!state.leaseUntil && state.leaseUntil <= now;
}

/**
 * 尝试获取：仅当「无人持有」或「已过期」或「自己本就持有(重入)」时成功。
 * 返回新的 LeaseState；失败返回 null（表示被别人有效持有）。纯函数、可单测。
 */
export function tryAcquire(
  state: LeaseState, owner: string, now: number, ttlMs: number,
): LeaseState | null {
  const held = isLeaseHeld(state, now);
  if (held && state.leaseOwner !== owner) return null; // 别人有效持有 → 抢不到
  return { leaseOwner: owner, leaseUntil: now + ttlMs };
}

/** 续租：仅当确为本人有效持有时成功，否则 null（防止被接管后老持有者误续）。 */
export function tryRenew(state: LeaseState, owner: string, now: number, ttlMs: number): LeaseState | null {
  if (!isHeldBy(state, owner, now)) return null;
  return { leaseOwner: owner, leaseUntil: now + ttlMs };
}

/** 释放：交回无主状态。 */
export function release(): LeaseState {
  return { leaseOwner: null, leaseUntil: null };
}

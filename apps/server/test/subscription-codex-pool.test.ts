import { describe, expect, it } from 'vitest';
import type { SubscriptionUsageView } from '@yan-zhi/shared';
import { rankCodexAccounts } from '../src/services/subscription-codex-pool.js';

const now = 1_000_000;

function usage(usedPercent: number, hoursToReset: number, credits?: SubscriptionUsageView['credits']): SubscriptionUsageView {
  return {
    windows: [{ kind: 'session', usedPercent, resetsAt: now + hoursToReset * 3_600_000 }],
    ...(credits ? { credits } : {}),
    refreshedAt: now,
  };
}

describe('Codex 账号池额度调度', () => {
  it('优先选择剩余额度多且更快重置的账号', () => {
    const ranked = rankCodexAccounts([
      { id: 'slow', status: 'connected', usage: usage(10, 10) },
      { id: 'better', status: 'connected', usage: usage(20, 2) },
    ], { now });
    expect(ranked.map((item) => item.account.id)).toEqual(['better', 'slow']);
  });

  it('跳过额度耗尽且没有 credits 的账号', () => {
    const ranked = rankCodexAccounts([
      { id: 'empty', status: 'connected', usage: usage(100, 1) },
      { id: 'available', status: 'connected', usage: usage(80, 1) },
    ], { now });
    expect(ranked.map((item) => item.account.id)).toEqual(['available']);
  });

  it('付费 credits 可在额度耗尽后兜底', () => {
    const ranked = rankCodexAccounts([
      { id: 'empty', status: 'connected', usage: usage(100, 1) },
      { id: 'paid', status: 'connected', usage: usage(100, 1, { balance: 3, hasCredits: true }) },
    ], { now });
    expect(ranked.map((item) => item.account.id)).toContain('paid');
  });

  it('冷却中的账号不参与本次选择', () => {
    const ranked = rankCodexAccounts([
      { id: 'cooling', status: 'connected', usage: usage(0, 1) },
      { id: 'ready', status: 'connected', usage: usage(50, 1) },
    ], { now, cooldownUntil: new Map([['cooling', now + 60_000]]) });
    expect(ranked.map((item) => item.account.id)).toEqual(['ready']);
  });

  it('会话粘性账号不会被普通优势账号抢占，超过两倍才切换', () => {
    const holdAccounts = [
      { id: 'sticky', status: 'connected', usage: usage(10, 2) },
      { id: 'challenger', status: 'connected', usage: usage(15, 2) },
      { id: 'dominant', status: 'connected', usage: usage(40, 10) },
    ];
    const hold = rankCodexAccounts(holdAccounts, { now, stickyAccountId: 'sticky' });
    expect(hold[0].account.id).toBe('sticky');
    const switchAway = rankCodexAccounts([
      { id: 'sticky', status: 'connected', usage: usage(99, 10) },
      { id: 'challenger', status: 'connected', usage: usage(98, 10) },
      { id: 'dominant', status: 'connected', usage: usage(90, 1) },
    ], { now, stickyAccountId: 'sticky' });
    expect(switchAway[0].account.id).toBe('dominant');
  });
});

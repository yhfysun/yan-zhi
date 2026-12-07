import type { SubscriptionUsageView } from '@yan-zhi/shared';

export interface CodexPoolAccount {
  id: string;
  status: string;
  usage?: SubscriptionUsageView;
  lastUsedAt?: number;
}

export interface RankedCodexAccount<T extends CodexPoolAccount> {
  account: T;
  score: number;
}

const HOUR_MS = 60 * 60 * 1000;

function quotaState(usage: SubscriptionUsageView | undefined, now: number): {
  exhausted: boolean;
  score: number;
} {
  if (!usage?.windows?.length) return { exhausted: false, score: 0 };
  let maxScore = 0;
  for (const window of usage.windows) {
    if (window.usedPercent >= 100) {
      const credits = usage.credits;
      if (!(credits?.unlimited || Number(credits?.balance || 0) > 0)) {
        return { exhausted: true, score: 0 };
      }
      continue;
    }
    const remaining = Math.max(0, 100 - window.usedPercent);
    const hoursLeft = window.resetsAt
      ? Math.max(1, (window.resetsAt - now) / HOUR_MS)
      : 24;
    maxScore = Math.max(maxScore, remaining / hoursLeft);
  }
  return { exhausted: false, score: maxScore };
}

/**
 * 按剩余额度和重置紧迫度排序可用账号。
 *
 * score 越高表示越应优先消耗：剩余百分比越大、离重置越近，分数越高。
 * 同一会话有粘性账号时，挑战者必须超过粘性账号两倍才切换，以保护 prompt cache。
 */
export function rankCodexAccounts<T extends CodexPoolAccount>(
  accounts: readonly T[],
  options: {
    now: number;
    cooldownUntil?: ReadonlyMap<string, number>;
    stickyAccountId?: string;
    switchMargin?: number;
  },
): RankedCodexAccount<T>[] {
  const cooldown = options.cooldownUntil;
  const ranked = accounts.flatMap((account) => {
    if (account.status !== 'connected') return [];
    if ((cooldown?.get(account.id) || 0) > options.now) return [];
    const quota = quotaState(account.usage, options.now);
    if (quota.exhausted) return [];
    return [{ account, score: quota.score }];
  });
  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.account.lastUsedAt || 0) - (b.account.lastUsedAt || 0);
  });
  const stickyIndex = options.stickyAccountId
    ? ranked.findIndex((item) => item.account.id === options.stickyAccountId)
    : -1;
  if (stickyIndex > 0) {
    const sticky = ranked[stickyIndex];
    const best = ranked[0];
    const margin = Math.max(1, options.switchMargin ?? 2);
    if (best.score <= sticky.score * margin) {
      ranked.splice(stickyIndex, 1);
      ranked.unshift(sticky);
    }
  }
  return ranked;
}

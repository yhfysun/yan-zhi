import { LlmUpstreamError } from '@yan-zhi/core';
import type { CodexSession } from './subscription-codex.js';
import {
  rankCodexAccounts,
  type CodexPoolAccount,
} from './subscription-codex-pool.js';
import {
  listCodexPoolAccounts,
  loadCodexSession,
  markCodexAccountError,
  touchCodexAccount,
} from './subscription-store.js';

const TRANSIENT_COOLDOWN_MS = 60_000;
const QUOTA_COOLDOWN_FALLBACK_MS = 5 * 60_000;
const AUTH_COOLDOWN_MS = 5 * 60_000;
const STICKY_LIMIT = 1000;

const cooldownUntil = new Map<string, number>();
const stickyAccount = new Map<string, string>();

/** 同一会话优先留在原账号，保护缓存；额度明显更优时才切换。 */
export function rememberCodexSticky(sessionKey: string, accountId: string): void {
  stickyAccount.delete(sessionKey);
  if (stickyAccount.size >= STICKY_LIMIT) {
    const oldest = stickyAccount.keys().next();
    if (!oldest.done) stickyAccount.delete(oldest.value);
  }
  stickyAccount.set(sessionKey, accountId);
}

export function rankAvailableCodexAccounts<T extends CodexPoolAccount>(
  accounts: readonly T[],
  options: {
    sessionKey: string;
    now?: number;
    switchMargin?: number;
  },
): Array<{ account: T; score: number }> {
  return rankCodexAccounts(accounts, {
    now: options.now ?? Date.now(),
    cooldownUntil,
    stickyAccountId: stickyAccount.get(options.sessionKey),
    switchMargin: options.switchMargin ?? 2,
  });
}

export function codexErrorStatus(error: unknown): number | undefined {
  return error instanceof LlmUpstreamError ? error.status : undefined;
}

export function shouldFailoverCodex(error: unknown): boolean {
  const status = codexErrorStatus(error);
  if (status === undefined) return true;
  return status === 401 || status === 403 || status === 408 || status === 429 || status >= 500;
}

export function coolDownCodexAccount(
  account: CodexPoolAccount,
  error: unknown,
  now = Date.now(),
): void {
  const explicit = Number((error as any)?.retryAfterMs);
  if (Number.isFinite(explicit) && explicit > 0) {
    cooldownUntil.set(account.id, now + explicit);
    return;
  }
  const status = codexErrorStatus(error);
  if (status === 401) {
    cooldownUntil.set(account.id, now + AUTH_COOLDOWN_MS);
    return;
  }
  if (status === 403 || status === 429) {
    const nextReset = (account.usage?.windows || [])
      .map((window) => Number(window.resetsAt) || 0)
      .filter((value) => value > now)
      .sort((a, b) => a - b)[0];
    cooldownUntil.set(account.id, nextReset || now + QUOTA_COOLDOWN_FALLBACK_MS);
    return;
  }
  cooldownUntil.set(account.id, now + TRANSIENT_COOLDOWN_MS);
}

export interface CodexPoolRequest<T> {
  userId: string;
  platformId: string;
  sessionKey: string;
  operation: (session: CodexSession, account: CodexPoolAccount) => Promise<T>;
}

/**
 * 非流式调用共用的账号池执行器。
 *
 * 遇到 401 先强制刷新一次；限流、鉴权拒绝和服务端错误会冷却当前账号并
 * 在同一轮请求内尝试下一个账号。该逻辑与流式聊天共用同一份冷却/粘性状态。
 */
export async function runCodexAccountRequest<T>(input: CodexPoolRequest<T>): Promise<T> {
  const accounts = rankAvailableCodexAccounts(
    listCodexPoolAccounts(input.userId, input.platformId),
    { sessionKey: input.sessionKey },
  );
  if (!accounts.length) {
    throw new Error('没有可用额度或所有 Codex 订阅账号都在冷却中');
  }

  let lastError: unknown;
  for (const ranked of accounts) {
    const account = ranked.account;
    for (let refreshAttempt = 0; refreshAttempt < 2; refreshAttempt += 1) {
      try {
        const session = await loadCodexSession(account, { forceRefresh: refreshAttempt > 0 });
        const result = await input.operation(session, account);
        rememberCodexSticky(input.sessionKey, account.id);
        touchCodexAccount(account.id);
        return result;
      } catch (error) {
        lastError = error;
        const status = codexErrorStatus(error);
        if (status === 401 && refreshAttempt === 0) continue;
        if (status === 401) markCodexAccountError(account.id, 'Codex 登录已失效');
        if (shouldFailoverCodex(error)) {
          coolDownCodexAccount(account, error);
          break;
        }
        throw error;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Codex 订阅调用失败');
}

import type { ChatChunk } from '@yan-zhi/shared';
import { isSubscriptionProtocol } from '@yan-zhi/shared';
import { LlmUpstreamError, type ToolChoiceOption } from '@yan-zhi/core';
import { db } from '../db.js';
import { streamCodexChat } from './subscription-codex.js';
import { rankCodexAccounts } from './subscription-codex-pool.js';
import {
  listCodexPoolAccounts,
  loadCodexSession,
  markCodexAccountError,
  touchCodexAccount,
} from './subscription-store.js';

export interface SubscriptionChatInput {
  userId: string;
  platformId: string;
  model: string;
  messages: unknown[];
  options?: {
    tools?: unknown[];
    temperature?: number;
    maxTokens?: number;
    topP?: number;
    reasoningEffort?: string;
    toolChoice?: ToolChoiceOption;
    signal?: AbortSignal;
    sessionId?: string;
    fast?: boolean;
  };
}

const TRANSIENT_COOLDOWN_MS = 60_000;
const QUOTA_COOLDOWN_FALLBACK_MS = 5 * 60_000;
const AUTH_COOLDOWN_MS = 5 * 60_000;
const cooldownUntil = new Map<string, number>();
const stickyAccount = new Map<string, string>();
const STICKY_LIMIT = 1000;

function rememberSticky(key: string, accountId: string): void {
  stickyAccount.delete(key);
  if (stickyAccount.size >= STICKY_LIMIT) {
    const oldest = stickyAccount.keys().next();
    if (!oldest.done) stickyAccount.delete(oldest.value);
  }
  stickyAccount.set(key, accountId);
}

function errorStatus(error: unknown): number | undefined {
  return error instanceof LlmUpstreamError ? error.status : undefined;
}

function shouldFailover(error: unknown): boolean {
  const status = errorStatus(error);
  if (status === undefined) return true;
  return status === 401 || status === 403 || status === 408 || status === 429 || status >= 500;
}

function cooldownForAccount(
  account: { id: string; usage?: { windows?: Array<{ resetsAt?: number }> } },
  error: unknown,
  now: number,
): number {
  const explicit = Number((error as any)?.retryAfterMs);
  if (Number.isFinite(explicit) && explicit > 0) return now + explicit;
  const status = errorStatus(error);
  if (status === 401) return now + AUTH_COOLDOWN_MS;
  if (status === 403 || status === 429) {
    const nextReset = (account.usage?.windows || [])
      .map((window) => Number(window.resetsAt) || 0)
      .filter((value) => value > now)
      .sort((a, b) => a - b)[0];
    return nextReset || now + QUOTA_COOLDOWN_FALLBACK_MS;
  }
  return now + TRANSIENT_COOLDOWN_MS;
}

export async function* streamSubscriptionChat(input: SubscriptionChatInput): AsyncIterable<ChatChunk> {
  const platform = db.prepare(
    `SELECT id, user_id, protocol, preset_key
       FROM platform
      WHERE id = ? AND user_id = ? AND llm_enabled = 1`,
  ).get(input.platformId, input.userId) as any;
  if (!platform || !isSubscriptionProtocol(platform.protocol)) {
    throw new Error('订阅模型平台不存在或已禁用');
  }
  if (platform.preset_key !== 'codex-subscription') {
    throw new Error(`暂不支持的订阅 provider：${platform.preset_key || 'unknown'}`);
  }

  const now = Date.now();
  const sessionKey = input.options?.sessionId || `${input.userId}:${input.platformId}`;
  const accounts = rankCodexAccounts(listCodexPoolAccounts(input.userId, input.platformId), {
    now,
    cooldownUntil,
    stickyAccountId: stickyAccount.get(sessionKey),
    switchMargin: 2,
  });
  if (!accounts.length) {
    throw new Error('没有可用额度或所有 Codex 订阅账号都在冷却中');
  }

  let lastError: unknown;
  for (const ranked of accounts) {
    const account = ranked.account;
    for (let refreshAttempt = 0; refreshAttempt < 2; refreshAttempt += 1) {
      let yielded = false;
      try {
        const session = await loadCodexSession(account, { forceRefresh: refreshAttempt > 0 });
        for await (const chunk of streamCodexChat({
          session,
          model: input.model,
          messages: input.messages,
          options: input.options,
        })) {
          if (chunk.delta?.content || chunk.delta?.reasoningContent || chunk.delta?.toolCalls?.length) {
            yielded = true;
            rememberSticky(sessionKey, account.id);
            touchCodexAccount(account.id);
          }
          yield chunk;
        }
        return;
      } catch (error) {
        lastError = error;
        const status = errorStatus(error);
        if (yielded) {
          if (shouldFailover(error)) {
            cooldownUntil.set(account.id, cooldownForAccount(account, error, Date.now()));
          }
          throw error;
        }
        if (status === 401 && refreshAttempt === 0) continue;
        if (status === 401) {
          markCodexAccountError(account.id, 'Codex 登录已失效');
        }
        if (shouldFailover(error)) {
          cooldownUntil.set(account.id, cooldownForAccount(account, error, Date.now()));
          break;
        }
        throw error;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Codex 订阅调用失败');
}

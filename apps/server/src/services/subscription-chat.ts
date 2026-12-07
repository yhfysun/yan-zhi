import type { ChatChunk } from '@yan-zhi/shared';
import { isSubscriptionProtocol } from '@yan-zhi/shared';
import type { ToolChoiceOption } from '@yan-zhi/core';
import { db } from '../db.js';
import { streamCodexChat } from './subscription-codex.js';
import {
  codexErrorStatus,
  coolDownCodexAccount,
  rankAvailableCodexAccounts,
  rememberCodexSticky,
  shouldFailoverCodex,
} from './subscription-codex-scheduler.js';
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
  const accounts = rankAvailableCodexAccounts(
    listCodexPoolAccounts(input.userId, input.platformId),
    { sessionKey, now },
  );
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
            rememberCodexSticky(sessionKey, account.id);
            touchCodexAccount(account.id);
          }
          yield chunk;
        }
        return;
      } catch (error) {
        lastError = error;
        const status = codexErrorStatus(error);
        if (yielded) {
          if (shouldFailoverCodex(error)) {
            coolDownCodexAccount(account, error);
          }
          throw error;
        }
        if (status === 401 && refreshAttempt === 0) continue;
        if (status === 401) {
          markCodexAccountError(account.id, 'Codex 登录已失效');
        }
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

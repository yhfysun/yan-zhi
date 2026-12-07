import type { ChatChunk } from '@yan-zhi/shared';
import { isSubscriptionProtocol } from '@yan-zhi/shared';
import { LlmUpstreamError, type ToolChoiceOption } from '@yan-zhi/core';
import { db } from '../db.js';
import { streamCodexChat } from './subscription-codex.js';
import {
  getPrimaryCodexAccount,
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

function authFailure(error: unknown): boolean {
  if (!(error instanceof LlmUpstreamError)) return false;
  return error.status === 401 || error.status === 403;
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

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const account = getPrimaryCodexAccount(input.userId, input.platformId);
    if (!account) throw new Error('没有可用的 Codex 订阅账号，请先在模型平台登录');
    let yielded = false;
    try {
      const session = await loadCodexSession(account, { forceRefresh: attempt > 0 });
      touchCodexAccount(account.id);
      for await (const chunk of streamCodexChat({
        session,
        model: input.model,
        messages: input.messages,
        options: input.options,
      })) {
        yielded = true;
        yield chunk;
      }
      return;
    } catch (error) {
      lastError = error;
      if (yielded || attempt > 0 || !authFailure(error)) {
        if (error instanceof LlmUpstreamError && error.status === 401) {
          markCodexAccountError(account.id, 'Codex 登录已失效');
        }
        throw error;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Codex 订阅调用失败');
}

// Codex（ChatGPT 订阅）provider 适配器 —— 从 subscription-chat.ts 原样迁出（2026-12-31 方案 §3.1）。
//
// ★ 行为不变迁移：账号池排序、会话粘性、401 刷新重试、429/5xx 冷却与首轮内容块前 failover
//   逻辑逐行保留；守门是 `subscription-codex-pool.integration.test.ts` 等既有 Codex 测试全绿。

import type { ChatChunk } from '@yan-zhi/shared';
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
import type { SubscriptionStreamInput } from './subscription-adapters.js';

export async function* streamCodexSubscriptionChat(input: SubscriptionStreamInput): AsyncIterable<ChatChunk> {
  const platform = db.prepare(
    `SELECT id, user_id, protocol, preset_key
       FROM platform
      WHERE id = ? AND user_id = ? AND llm_enabled = 1`,
  ).get(input.platformId, input.userId) as any;
  if (!platform || platform.protocol !== 'subscription' || platform.preset_key !== 'codex-subscription') {
    throw new Error('订阅模型平台不存在或已禁用');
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

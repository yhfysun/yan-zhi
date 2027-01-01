// 订阅模型统一分派入口（2026-12-31 方案 §3.1）。
//
// ★ 平台存在性 / 协议校验在分派层做一次；preset_key → adapter 的路由在注册表
//   （subscription-adapters.ts）。新增订阅渠道只改注册表文件，不动本文件。
// ★ 兼容：`SubscriptionChatInput` 名称保留（原 Codex 专属入参类型，现为通用入参别名）。
// ★ 2027-01-01 恢复：`1fecde0c` 曾把本文件回退成 Codex 专属硬编码实现，导致
//   注册表里已接入的 5 家 C 类 / Trae 渠道虽能建平台同步模型、调用时却一律报错。
//   Codex 原账号池逻辑已逐行迁到 subscription-codex-adapter.ts（行为不变）。

import type { ChatChunk } from '@yan-zhi/shared';
import { isSubscriptionProtocol } from '@yan-zhi/shared';
import { db } from '../db.js';
import {
  getSubscriptionAdapter,
  listSubscriptionAdapterPresetKeys,
  type SubscriptionStreamInput,
} from './subscription-adapters.js';

export type { SubscriptionStreamInput } from './subscription-adapters.js';
export type SubscriptionChatInput = Omit<SubscriptionStreamInput, 'presetKey'>;

export async function* streamSubscriptionChat(input: SubscriptionChatInput): AsyncIterable<ChatChunk> {
  const platform = db.prepare(
    `SELECT id, user_id, protocol, preset_key
       FROM platform
      WHERE id = ? AND user_id = ? AND llm_enabled = 1`,
  ).get(input.platformId, input.userId) as any;
  if (!platform || !isSubscriptionProtocol(platform.protocol)) {
    throw new Error('订阅模型平台不存在或已禁用');
  }

  const adapter = getSubscriptionAdapter(platform.preset_key);
  if (!adapter) {
    throw new Error(
      `暂不支持的订阅 provider：${platform.preset_key || 'unknown'}（已接入：${listSubscriptionAdapterPresetKeys().join(', ')}）`,
    );
  }
  yield* adapter({ ...input, presetKey: platform.preset_key });
}

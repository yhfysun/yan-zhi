// 订阅 provider 适配器注册表（2026-12-31 多渠道接入方案 §3.1）。
//
// ★ 为什么要注册表：原 `subscription-chat.ts` 硬判 `preset_key !== 'codex-subscription'`
//   直接抛错，第二家订阅渠道（CodeBuddy / Trae / QCode / 千问办公 / WorkBuddy）没有落点。
//   现在按 `platform.preset_key` 查注册表分派；每家 adapter 自己负责登录态、账号池与协议转换，
//   最终统一输出 `ChatChunk`（ADR-0003 决策 2）。
//
// ★ 通用能力（账号池排序、会话粘性、429 冷却、首轮内容块前 failover、加密凭据）由各家
//   复用公共 helper，不进本注册表；注册表只做「preset_key → 流式实现」路由。

import type { ChatChunk } from '@yan-zhi/shared';
import type { ToolChoiceOption } from '@yan-zhi/core';
import { streamCodexSubscriptionChat } from './subscription-codex-adapter.js';
import { streamGenericSubscriptionChat, GENERIC_SUBSCRIPTION_PROVIDERS } from './subscription-generic-adapter.js';
import { streamTraeSubscriptionChat } from './subscription-trae.js';

export interface SubscriptionStreamInput {
  userId: string;
  platformId: string;
  /** 已由分派层校验过的平台 preset_key（= 注册表键） */
  presetKey: string;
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

export type SubscriptionStreamFn = (input: SubscriptionStreamInput) => AsyncIterable<ChatChunk>;

const registry = new Map<string, SubscriptionStreamFn>();

/** 注册/替换一个订阅 provider 的流式实现（同 preset_key 后注册覆盖前者） */
export function registerSubscriptionAdapter(presetKey: string, stream: SubscriptionStreamFn): void {
  const key = String(presetKey || '').trim();
  if (!key) throw new Error('订阅 provider 的 preset_key 不能为空');
  if (typeof stream !== 'function') throw new Error(`订阅 provider ${key} 的流式实现必须是函数`);
  registry.set(key, stream);
}

/** 按 preset_key 取 adapter；未注册返回 undefined（分派层负责报可行动错误） */
export function getSubscriptionAdapter(presetKey: string | null | undefined): SubscriptionStreamFn | undefined {
  if (!presetKey) return undefined;
  return registry.get(String(presetKey));
}

/** 已接入的订阅 provider 清单（错误提示与设置页共用口径） */
export function listSubscriptionAdapterPresetKeys(): string[] {
  return Array.from(registry.keys()).sort();
}

// ---- 已接入 provider：Codex（ChatGPT 订阅，OAuth + 账号池 + Responses 流）----
registerSubscriptionAdapter('codex-subscription', streamCodexSubscriptionChat);

// ---- 已接入 provider：C 类通用 OpenAI 兼容渠道（CodeBuddy / Trae / QCode / 千问办公 / WorkBuddy）----
// ★ 注册 ≠ 已可用：平台未创建/未保存凭据前 llm_enabled=0，不会进入模型选择器；
//   各家真实端点摸底后可在「订阅设置」配置 baseUrl + 凭据即通（方案 §3.1）。
for (const meta of GENERIC_SUBSCRIPTION_PROVIDERS) {
  registerSubscriptionAdapter(meta.presetKey, streamGenericSubscriptionChat);
}

// ---- 已接入 provider：Trae CN（官方授权页 + AES-GCM 信封 + SSE 帧协议，来源见 subscription-trae.ts）----
registerSubscriptionAdapter('trae-subscription', streamTraeSubscriptionChat);

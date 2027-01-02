// 通用 OpenAI 兼容订阅 provider 适配器（2026-12-31 多渠道接入方案 §3.1 / P3）。
//
// ★ 覆盖渠道：CodeBuddy / Trae / QCode / 千问办公 / WorkBuddy 的「赠送额度、OpenAI 兼容
//   端点」形态。各家真实端点未经摸底验证（方案 §7-4 待用户账号配合），因此：
//   ① baseUrl **不内置**——创建平台时必须显式提供，杜绝把猜测的端点写死进代码；
//   ② 平台创建即注册表可路由，但没有凭据前 llm_enabled=0，不出现在可用模型里；
//   ③ 凭据（apiKey）AES-256-GCM 落 subscription_account（provider='generic'），不出服务端。
//
// ★ 与 Codex adapter 的分工：Codex 是 OAuth + Responses 流 + 账号池；通用渠道是
//   单凭据 + OpenAI Chat Completions 流。真实协议摸清后（例如 CodeBuddy 实为设备码 OAuth），
//   再按 ADR-0003 演进为专属 adapter 并保留本实现作为 OpenAI 兼容兜底。

import type { ChatChunk } from '@yan-zhi/shared';
import { LlmUpstreamError } from '@yan-zhi/core';
import { db } from '../db.js';
import { encrypt, decrypt } from '../utils/crypto.js';
import { syncCodexModels } from './subscription-store.js';
import type { SubscriptionStreamInput } from './subscription-adapters.js';
import {
  TENCENT_BACKEND,
  TENCENT_CHAT_BASE_URL,
  TENCENT_CONFIG_USER_AGENT,
  isTencentSubscriptionPresetKey,
} from './subscription-tencent-protocol.js';

/**
 * 腾讯系聊天基址规范化：历史落库的 baseUrl 是 https://copilot.tencent.com，
 * 但官方聊天端点是 /v2/chat/completions（直接拼 /chat/completions 会返回 HTML 首页 200，
 * 被 SSE 解析器当成"空流/上游中断"）。新接入与旧库都经此唯一出口收口。
 */
export function resolveChatBaseUrl(baseUrl: string, presetKey?: string | null): string {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (isTencentSubscriptionPresetKey(presetKey) && clean === TENCENT_BACKEND) {
    return TENCENT_CHAT_BASE_URL;
  }
  return clean;
}

export interface GenericSubscriptionProviderMeta {
  presetKey: string;
  displayName: string;
  provider: 'generic';
}

/** C 类渠道清单（注册表与设置页共用单一来源；端点一律由用户在创建时提供）
 * ★ trae 已升级为专属 adapter（subscription-trae.ts），不再走 generic 手填 */
export const GENERIC_SUBSCRIPTION_PROVIDERS: GenericSubscriptionProviderMeta[] = [
  { presetKey: 'codebuddy-subscription', displayName: 'CodeBuddy 订阅账号', provider: 'generic' },
  { presetKey: 'qcode-subscription', displayName: 'QCode 订阅账号', provider: 'generic' },
  { presetKey: 'qwen-office-subscription', displayName: '千问办公账号', provider: 'generic' },
  { presetKey: 'workbuddy-subscription', displayName: 'WorkBuddy 账号', provider: 'generic' },
];

export function isGenericSubscriptionPresetKey(presetKey: string | null | undefined): boolean {
  return GENERIC_SUBSCRIPTION_PROVIDERS.some((p) => p.presetKey === presetKey);
}

export function genericProviderMeta(presetKey: string): GenericSubscriptionProviderMeta | undefined {
  return GENERIC_SUBSCRIPTION_PROVIDERS.find((p) => p.presetKey === presetKey);
}

function genericPlatformId(userId: string, presetKey: string): string {
  return `sub_gen_${presetKey}_${userId}`.slice(0, 64);
}

export interface GenericCredential {
  apiKey: string;
  baseUrl: string;
  /**
   * 额外鉴权头（2026-12-31 腾讯系接入）：如 CodeBuddy/WorkBuddy 的
   * x-user-id / x-enterprise-id / x-tenant-id / x-domain。请求时合并到
   * 默认头之后（可覆盖）；加密后随凭据一起落库，绝不出服务端。
   */
  headers?: Record<string, string>;
}

/** 平台行（generic provider） */
export interface GenericPlatformRow {
  id: string;
  user_id: string;
  preset_key: string;
  api_url: string | null;
  llm_enabled: number;
}

export function findGenericPlatform(userId: string, presetKey: string): GenericPlatformRow | undefined {
  return db.prepare(
    `SELECT id, user_id, preset_key, api_url, llm_enabled FROM platform
      WHERE user_id = ? AND protocol = 'subscription' AND preset_key = ? LIMIT 1`,
  ).get(userId, presetKey) as GenericPlatformRow | undefined;
}

export function findGenericAccount(userId: string, platformId: string): { id: string; credential_enc: string; status: string } | undefined {
  return db.prepare(
    `SELECT id, credential_enc, status FROM subscription_account
      WHERE user_id = ? AND platform_id = ? AND provider = 'generic'
      ORDER BY updated_at DESC LIMIT 1`,
  ).get(userId, platformId) as { id: string; credential_enc: string; status: string } | undefined;
}

/** 创建/更新 generic 订阅平台（幂等）：无凭据时 llm_enabled=0，保存凭据并同步模型后才启用 */
export async function ensureGenericPlatform(
  userId: string,
  presetKey: string,
  input: { baseUrl: string; apiKey: string; modelIds?: string[]; displayName?: string; headers?: Record<string, string> },
): Promise<{ platformId: string; enabled: boolean; models: string[] }> {
  const meta = genericProviderMeta(presetKey);
  if (!meta) throw new Error(`未知的通用订阅 provider：${presetKey}`);
  const baseUrl = String(input.baseUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(baseUrl)) throw new Error('baseUrl 必须是 http(s) 地址');
  const apiKey = String(input.apiKey || '').trim();
  if (!apiKey) throw new Error('apiKey 为必填项（免费额度凭据不下发前端）');
  const displayName = (input.displayName || meta.displayName).slice(0, 64);

  const id = genericPlatformId(userId, presetKey);
  const now = Date.now();
  const existing = db.prepare('SELECT id FROM platform WHERE id = ? AND user_id = ?').get(id, userId);
  if (!existing) {
    db.prepare(
      `INSERT INTO platform
        (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, llm_enabled, is_builtin, preset_key, pause_min_ms, pause_max_ms, created_at)
       VALUES (?, ?, ?, 'subscription', ?, '', ?, 1, 0, 1, ?, 0, 0, ?)`,
    ).run(id, userId, displayName, baseUrl, JSON.stringify({ provider: 'generic' }), presetKey, now);
  } else {
    db.prepare('UPDATE platform SET name = ?, api_url = ? WHERE id = ? AND user_id = ?')
      .run(displayName, baseUrl, id, userId);
  }

  // 凭据加密落 subscription_account（provider='generic'，单凭据账号池）
  const accountKey = presetKey;
  const accountIdRow = db.prepare(
    `SELECT id FROM subscription_account WHERE user_id = ? AND platform_id = ? AND provider = 'generic' LIMIT 1`,
  ).get(userId, id) as { id: string } | undefined;
  const credentialEnc = encrypt(JSON.stringify({
    apiKey,
    baseUrl,
    ...(input.headers && Object.keys(input.headers).length ? { headers: input.headers } : {}),
  } satisfies GenericCredential));
  if (accountIdRow) {
    db.prepare(
      `UPDATE subscription_account SET status = 'connected', credential_enc = ?, updated_at = ? WHERE id = ?`,
    ).run(credentialEnc, now, accountIdRow.id);
  } else {
    db.prepare(
      `INSERT INTO subscription_account
        (id, platform_id, user_id, provider, account_key, display_name, status, credential_enc, created_at, updated_at)
       VALUES (?, ?, ?, 'generic', ?, ?, 'connected', ?, ?, ?)`,
    ).run(`subacct_gen_${presetKey}_${userId}`.slice(0, 64), id, userId, accountKey, meta.displayName, credentialEnc, now, now);
  }

  // 模型清单：显式 modelIds 优先；否则尝试 GET {baseUrl}/models（失败则保持空，平台不启用）
  let modelIds = (input.modelIds || []).map((m) => String(m).trim()).filter(Boolean);
  if (!modelIds.length) modelIds = await fetchGenericModelIds(baseUrl, apiKey);
  const models = modelIds.map((mid) => ({ id: mid, name: mid }));
  syncCodexModels(userId, id, models);
  return { platformId: id, enabled: modelIds.length > 0, models: modelIds };
}

/** 拉取 OpenAI 兼容模型列表；失败返回空数组（不抛错——凭据有效但目录端点不同时应显式填 modelIds） */
async function fetchGenericModelIds(baseUrl: string, apiKey: string): Promise<string[]> {
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 10_000);
    try {
      const r = await fetch(`${baseUrl}/models`, { headers: { authorization: `Bearer ${apiKey}` }, signal: ac.signal });
      if (!r.ok) return [];
      const parsed = await r.json().catch(() => null);
      const data = parsed?.data;
      if (!Array.isArray(data)) return [];
      return data.map((m: any) => String(m?.id || '')).filter(Boolean);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return [];
  }
}

/** 读凭据；失效/缺失时抛可行动错误 */
function loadGenericCredential(userId: string, platformId: string, presetKey: string): GenericCredential {
  const account = findGenericAccount(userId, platformId);
  if (!account || account.status !== 'connected') {
    throw new Error(`${presetKey} 订阅账号未配置或已失效，请先在订阅设置里保存凭据`);
  }
  try {
    const parsed = JSON.parse(decrypt(account.credential_enc)) as GenericCredential;
    if (!parsed?.apiKey || !parsed?.baseUrl) throw new Error('bad credential');
    return parsed;
  } catch {
    throw new Error(`${presetKey} 凭据无法解密，请重新保存`);
  }
}

/** OpenAI Chat Completions SSE → ChatChunk（单凭据，无账号池） */
export async function* streamGenericSubscriptionChat(input: SubscriptionStreamInput): AsyncIterable<ChatChunk> {
  const cred = loadGenericCredential(input.userId, input.platformId, input.presetKey);
  const isTencent = isTencentSubscriptionPresetKey(input.presetKey);
  const response = await fetch(`${resolveChatBaseUrl(cred.baseUrl, input.presetKey)}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${cred.apiKey}`,
      accept: 'text/event-stream',
      'content-type': 'application/json',
      ...(cred.headers || {}),
      ...(isTencent ? { 'user-agent': TENCENT_CONFIG_USER_AGENT } : {}),
    },
    body: JSON.stringify({
      model: input.model,
      messages: input.messages,
      stream: true,
      ...(input.options?.tools?.length ? { tools: input.options.tools } : {}),
      ...(input.options?.toolChoice ? { tool_choice: input.options.toolChoice } : {}),
      ...(Number.isFinite(input.options?.temperature) ? { temperature: input.options!.temperature } : {}),
      ...(Number.isFinite(input.options?.maxTokens) ? { max_tokens: input.options!.maxTokens } : {}),
      ...(Number.isFinite(input.options?.topP) ? { top_p: input.options!.topP } : {}),
    }),
    signal: input.options?.signal,
  });
  const contentType = String(response.headers?.get?.('content-type') || '');
  // ★ 上游可能以 HTTP 200 返回 HTML 首页而非 SSE（例如端点拼错），
  //   旧逻辑只判 response.ok → 静默产出空流、被上层误报为"上游输出被提前中断"。
  const notSse = !!contentType && !/text\/event-stream/i.test(contentType);
  if (!response.ok || !response.body || notSse) {
    const text = await response.text().catch(() => '');
    let code = '';
    try {
      const parsed = JSON.parse(text);
      code = String(parsed?.error?.code || parsed?.code || '');
    } catch { /* 非 JSON 错误体 */ }
    const error = new LlmUpstreamError(
      response.status,
      `${input.presetKey} 请求失败：HTTP ${response.status} ${response.statusText}`
        + (notSse ? `（返回 ${contentType}，非 SSE 流）` : '')
        + (text ? ` ${text.slice(0, 300)}` : ''),
      code,
    );
    const retryAfter = Number(response.headers?.get?.('retry-after') || 0);
    if (retryAfter > 0) (error as any).retryAfterMs = retryAfter * 1000;
    throw error;
  }
  yield* parseOpenAIChatSSE(response.body);
}

/** 最小 OpenAI Chat SSE 解析：content / reasoning_content / tool_calls / finish_reason / usage */
async function* parseOpenAIChatSSE(body: ReadableStream<Uint8Array>): AsyncIterable<ChatChunk> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') return;
        let json: any;
        try { json = JSON.parse(payload); } catch { continue; } // 心跳/注释行
        const choice = json?.choices?.[0];
        if (!choice) continue;
        const rawDelta = choice.delta || {};
        const delta: ChatChunk['delta'] = {};
        if (rawDelta.content) delta.content = String(rawDelta.content);
        if (rawDelta.reasoning_content) delta.reasoningContent = String(rawDelta.reasoning_content);
        if (Array.isArray(rawDelta.tool_calls) && rawDelta.tool_calls.length) {
          delta.toolCalls = rawDelta.tool_calls.map((tc: any, i: number) => ({
            index: typeof tc.index === 'number' ? tc.index : i,
            ...(tc.id ? { id: tc.id } : {}),
            ...(tc.function?.name ? { name: tc.function.name } : {}),
            ...(tc.function?.arguments ? { arguments: tc.function.arguments } : {}),
          }));
        }
        const usage = json.usage
          ? {
              promptTokens: Number(json.usage.prompt_tokens) || 0,
              completionTokens: Number(json.usage.completion_tokens) || 0,
              ...(Number(json.usage.prompt_tokens_details?.cached_tokens) > 0
                ? { cachedTokens: Number(json.usage.prompt_tokens_details.cached_tokens) } : {}),
            }
          : undefined;
        const chunk: ChatChunk = {
          ...(Object.keys(delta).length ? { delta } : {}),
          ...(choice.finish_reason ? { finishReason: String(choice.finish_reason) } : {}),
          ...(usage ? { usage } : {}),
        };
        if (Object.keys(chunk).length) yield chunk;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

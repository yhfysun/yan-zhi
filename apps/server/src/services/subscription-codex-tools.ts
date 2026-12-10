import crypto from 'node:crypto';
import { LlmUpstreamError } from '@yan-zhi/core';
import { db } from '../db.js';
import {
  CODEX_IMAGE_MODEL,
  CODEX_SEARCH_MODEL,
  codexAuthHeaders,
  codexEndpoint,
  codexRetryAfterMs,
  type CodexSession,
} from './subscription-codex.js';
import { runCodexAccountRequest } from './subscription-codex-scheduler.js';
import { codexPlatformId } from './subscription-store.js';

const MAX_SEARCH_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_RESPONSE_BYTES = 64 * 1024 * 1024;
const SEARCH_TIMEOUT_MS = 60_000;
const IMAGE_TIMEOUT_MS = 180_000;
const MAX_SOURCE_URL_LENGTH = 8192;
const MAX_TITLE_LENGTH = 1000;
const MAX_SNIPPET_LENGTH = 4000;

export interface CodexSearchSource {
  title?: string;
  url: string;
  snippet?: string;
}

export interface CodexSearchResult {
  content: string;
  sources: CodexSearchSource[];
  truncated: boolean;
}

export interface CodexGeneratedImage {
  data: Buffer;
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  revisedPrompt?: string;
}

export interface CodexImageResult {
  model: typeof CODEX_IMAGE_MODEL;
  images: CodexGeneratedImage[];
}

export interface SearchCodexInput {
  userId: string;
  query: string;
  maxResults?: number;
  sessionKey?: string;
  searchUrl?: string;
  fetchFn?: typeof fetch;
}

export interface GenerateCodexImageInput {
  userId: string;
  prompt: string;
  size?: '1024x1024' | '1024x1536' | '1536x1024' | 'auto';
  quality?: 'low' | 'medium' | 'high' | 'auto';
  sessionKey?: string;
  /** 仅测试注入：覆盖请求地址（不传时按有无 images 自动选 generations/edits） */
  imageUrl?: string;
  /**
   * ★ 参考图（1-5 张 dataURL，如 data:image/png;base64,...）。
   * 有值时切 /images/edits 走图生图；不传则走 /images/generations 文生图。
   * 本地路径/裸 URL 由上层 api-tool-executor 的 toImageBlob 统一转成 dataURL 后再传进来。
   */
  images?: string[];
  fetchFn?: typeof fetch;
}

function subscriptionPlatformId(userId: string): string {
  const id = codexPlatformId(userId);
  const row = db.prepare(
    `SELECT id FROM platform
      WHERE id = ? AND user_id = ? AND protocol = 'subscription' AND preset_key = 'codex-subscription'`,
  ).get(id, userId);
  if (!row) {
    throw new Error('尚未登录 ChatGPT 订阅账号。请先在“模型平台”中完成 Codex 订阅登录。');
  }
  return id;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text || text.length > maxLength || /[\u0000-\u001f]/.test(text)) return undefined;
  return text;
}

function httpUrl(value: string): string | undefined {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    if (parsed.username || parsed.password) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

/**
 * Codex alpha/search 的线上结构以 output + results 为主。这里只保留能安全
 * 交给前端和模型使用的 HTTP(S) 来源，并对标题、摘要和 URL 做长度限制。
 */
export function normalizeCodexSearchResponse(value: unknown, maxResults = 8): CodexSearchResult {
  if (!record(value) || typeof value.output !== 'string' || !value.output.trim()) {
    throw new LlmUpstreamError(422, 'Codex Web Search 返回了不可用的响应', 'CODEX_SEARCH_RESPONSE');
  }
  const limit = Math.min(Math.max(Math.trunc(maxResults) || 8, 1), 20);
  const sources: CodexSearchSource[] = [];
  const seen = new Set<string>();
  const candidates = Array.isArray(value.results) ? value.results : [];
  for (const candidate of candidates) {
    if (!record(candidate)) continue;
    const rawUrl = safeString(candidate.url, MAX_SOURCE_URL_LENGTH)
      ?? safeString(candidate.source_url, MAX_SOURCE_URL_LENGTH);
    const url = rawUrl ? httpUrl(rawUrl) : undefined;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = safeString(candidate.title, MAX_TITLE_LENGTH)
      ?? safeString(candidate.source_title, MAX_TITLE_LENGTH);
    const snippet = safeString(candidate.snippet, MAX_SNIPPET_LENGTH)
      ?? safeString(candidate.text, MAX_SNIPPET_LENGTH);
    sources.push({
      url,
      ...(title ? { title } : {}),
      ...(snippet ? { snippet } : {}),
    });
  }
  return {
    content: value.output,
    sources: sources.slice(0, limit),
    truncated: sources.length > limit,
  };
}

async function boundedText(response: Response, maxBytes: number, label: string): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new LlmUpstreamError(422, `${label}响应超过安全大小上限`, 'CODEX_RESPONSE_TOO_LARGE');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) {
        throw new LlmUpstreamError(422, `${label}响应超过安全大小上限`, 'CODEX_RESPONSE_TOO_LARGE');
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    try { reader.releaseLock(); } catch { /* best effort */ }
  }
}

async function responseError(
  response: Response,
  text: string,
  label: string,
): Promise<LlmUpstreamError> {
  let code = '';
  try {
    const parsed = JSON.parse(text);
    code = String(parsed?.error?.code || parsed?.error || parsed?.code || '');
  } catch {}
  const error = new LlmUpstreamError(
    response.status,
    `${label}失败：HTTP ${response.status} ${response.statusText}${text ? ` ${text.slice(0, 300)}` : ''}`,
    code,
  );
  const retryAfterMs = codexRetryAfterMs(response, text);
  if (retryAfterMs) (error as any).retryAfterMs = retryAfterMs;
  return error;
}

async function requestJson(input: {
  url: string;
  session: CodexSession;
  body: unknown;
  label: string;
  maxBytes: number;
  timeoutMs: number;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}): Promise<unknown> {
  const response = await (input.fetchFn ?? fetch)(input.url, {
    method: 'POST',
    headers: {
      ...codexAuthHeaders(input.session),
      accept: 'application/json',
      'content-type': 'application/json',
    },
    body: JSON.stringify(input.body),
    signal: input.signal ?? AbortSignal.timeout(input.timeoutMs),
  });
  const text = await boundedText(response, input.maxBytes, input.label);
  if (!response.ok) throw await responseError(response, text, input.label);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new LlmUpstreamError(422, `${input.label}返回了非法 JSON`, 'CODEX_RESPONSE_JSON');
  }
}

function normalizeQuery(value: string): string {
  const query = String(value || '').trim();
  if (!query) throw new Error('query 不能为空');
  if (query.length > 4000) throw new Error('query 不能超过 4000 个字符');
  return query;
}

export async function searchCodexSubscription(input: SearchCodexInput): Promise<CodexSearchResult> {
  const platformId = subscriptionPlatformId(input.userId);
  const query = normalizeQuery(input.query);
  const maxResults = Math.min(Math.max(Math.trunc(input.maxResults || 8), 1), 20);
  const value = await runCodexAccountRequest({
    userId: input.userId,
    platformId,
    sessionKey: input.sessionKey || `${input.userId}:codex:search`,
    operation: (session) => requestJson({
      url: input.searchUrl || codexEndpoint('search'),
      session,
      body: {
        id: crypto.randomUUID(),
        model: CODEX_SEARCH_MODEL,
        input: query,
        commands: { search_query: [{ q: query }] },
        settings: {
          search_context_size: 'medium',
          allowed_callers: ['direct'],
          external_web_access: 'live',
        },
        max_output_tokens: 2048,
      },
      label: 'Codex Web Search',
      maxBytes: MAX_SEARCH_RESPONSE_BYTES,
      timeoutMs: SEARCH_TIMEOUT_MS,
      fetchFn: input.fetchFn,
    }),
  });
  return normalizeCodexSearchResponse(value, maxResults);
}

function normalizePrompt(value: string): string {
  const prompt = String(value || '').trim();
  if (!prompt) throw new Error('prompt 不能为空');
  if (prompt.length > 8000) throw new Error('prompt 不能超过 8000 个字符');
  return prompt;
}

function sniffImageMediaType(data: Buffer): CodexGeneratedImage['mediaType'] {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    data.length >= 12
    && data.toString('latin1', 0, 4) === 'RIFF'
    && data.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]))) {
    return 'image/png';
  }
  throw new LlmUpstreamError(422, 'Codex 生图返回了无法识别的图片格式', 'CODEX_IMAGE_FORMAT');
}

export function parseCodexImageResponse(payload: unknown): CodexImageResult {
  if (!record(payload) || !Array.isArray(payload.data)) {
    throw new LlmUpstreamError(422, 'Codex 生图返回了不可用的响应', 'CODEX_IMAGE_RESPONSE');
  }
  const images: CodexGeneratedImage[] = [];
  for (const entry of payload.data) {
    if (!record(entry) || typeof entry.b64_json !== 'string' || !entry.b64_json.trim()) continue;
    const encoded = entry.b64_json.replace(/\s+/g, '');
    if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) continue;
    const data = Buffer.from(encoded, 'base64');
    if (!data.length) continue;
    const revisedPrompt = safeString(entry.revised_prompt, 8000);
    images.push({
      data,
      mediaType: sniffImageMediaType(data),
      ...(revisedPrompt ? { revisedPrompt } : {}),
    });
    if (images.length >= 4) break;
  }
  if (!images.length) {
    throw new LlmUpstreamError(422, 'Codex 生图响应中没有可用图片', 'CODEX_IMAGE_RESPONSE');
  }
  return { model: CODEX_IMAGE_MODEL, images };
}

export async function generateCodexSubscriptionImage(
  input: GenerateCodexImageInput,
): Promise<CodexImageResult> {
  const platformId = subscriptionPlatformId(input.userId);
  const prompt = normalizePrompt(input.prompt);
  if (input.size && !['1024x1024', '1024x1536', '1536x1024', 'auto'].includes(input.size)) {
    throw new Error('size 只支持 1024x1024、1024x1536、1536x1024 或 auto');
  }
  if (input.quality && !['low', 'medium', 'high', 'auto'].includes(input.quality)) {
    throw new Error('quality 只支持 low、medium、high 或 auto');
  }
  // ★ 1-5 张参考图走 edits 端点，body 带 images:[{image_url}]；否则保持原生文生图零改动。
  const refs = input.images?.map((v) => String(v).trim()).filter(Boolean) ?? [];
  if (refs.length > 5) throw new Error('参考图最多 5 张');
  const isEdit = refs.length > 0;
  const value = await runCodexAccountRequest({
    userId: input.userId,
    platformId,
    sessionKey: input.sessionKey || `${input.userId}:codex:image`,
    operation: (session) => requestJson({
      url: input.imageUrl || codexEndpoint(isEdit ? 'imageEdit' : 'image'),
      session,
      body: {
        prompt,
        model: CODEX_IMAGE_MODEL,
        ...(input.size ? { size: input.size } : {}),
        ...(input.quality ? { quality: input.quality } : {}),
        ...(isEdit ? { images: refs.map((image_url) => ({ image_url })) } : {}),
      },
      label: isEdit ? 'Codex 图生图' : 'Codex 生图',
      maxBytes: MAX_IMAGE_RESPONSE_BYTES,
      timeoutMs: IMAGE_TIMEOUT_MS,
      fetchFn: input.fetchFn,
    }),
  });
  return parseCodexImageResponse(value);
}

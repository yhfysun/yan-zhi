/**
 * 模型建连超时与网络重试收敛（2027-01-01，用户实报「1 分 13 秒才失败」）。
 *
 * 现场：模型侧网络不通时，Node/undici 默认 connectTimeout 10s × core 3 次网络重试
 * × 候选池 2 个模型 + 退避 ≈ 73s，用户等一分钟以上才看到「调用失败」。
 * 收口：唯一出口 upstreamFetch 加 15s 建连超时，网络失败不再在 core 内重试，
 * 由候选池的 2 次机会承担 → 15s × 2 ≈ 30s 快速失败；429/5xx 的 HTTP 重试保留。
 *
 * 本测试是真实行为测试：挂一个永不返回响应头的 fetch，验证超时抛错且只请求 1 次。
 */
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { LlmClient, DEFAULT_LLM_CONNECT_TIMEOUT_MS, resolveLlmConnectTimeoutMs } from './client';
import { setPlatformAdapter } from '../platform/types';

const USER_MSG = [{ id: 'm', conversationId: 'c', role: 'user', content: 'hi', createdAt: 0 }] as any;
const platform: any = { id: 'p', apiUrl: 'https://up.example', protocol: 'openai', headers: {} };
const model: any = { modelId: 'agnes-3.0-flash' };
const realFetch = globalThis.fetch;
const oldEnv = process.env.YANZHI_LLM_CONNECT_TIMEOUT_MS;

beforeEach(() => {
  setPlatformAdapter({
    platform: 'web',
    db: {} as any,
    fs: {} as any,
    keyring: { async get() { return 'sk-test'; }, async set() {}, async delete() {} },
  } as any);
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (oldEnv === undefined) delete process.env.YANZHI_LLM_CONNECT_TIMEOUT_MS;
  else process.env.YANZHI_LLM_CONNECT_TIMEOUT_MS = oldEnv;
  vi.restoreAllMocks();
});

describe('模型建连超时（15s × 2 ≈ 30s）', () => {
  it('默认 15s，环境变量可覆盖', () => {
    delete process.env.YANZHI_LLM_CONNECT_TIMEOUT_MS;
    expect(resolveLlmConnectTimeoutMs()).toBe(DEFAULT_LLM_CONNECT_TIMEOUT_MS);
    expect(DEFAULT_LLM_CONNECT_TIMEOUT_MS).toBe(15_000);
    process.env.YANZHI_LLM_CONNECT_TIMEOUT_MS = '8000';
    expect(resolveLlmConnectTimeoutMs()).toBe(8000);
    process.env.YANZHI_LLM_CONNECT_TIMEOUT_MS = '0';
    expect(resolveLlmConnectTimeoutMs()).toBe(0);
  });

  it('★★★ 上游建连挂起：到点抛「连接超时（ETIMEDOUT」且只请求 1 次（不重试）', async () => {
    process.env.YANZHI_LLM_CONNECT_TIMEOUT_MS = '120';
    const fetchMock = vi.fn((_url: any, init: any) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    globalThis.fetch = fetchMock as any;
    const t0 = Date.now();
    let err: any = null;
    try {
      await new LlmClient(platform, model).chat(USER_MSG);
    } catch (e) { err = e; }
    const dt = Date.now() - t0;
    expect(err).toBeTruthy();
    expect(String(err.message)).toMatch(/连接超时（ETIMEDOUT, 120ms）/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(dt).toBeGreaterThanOrEqual(100);
    expect(dt).toBeLessThan(2000);
  });

  it('网络层 fetch failed 只请求 1 次（不在 core 内重试）', async () => {
    process.env.YANZHI_LLM_CONNECT_TIMEOUT_MS = '5000';
    const fetchMock = vi.fn().mockRejectedValue(new Error('fetch failed'));
    globalThis.fetch = fetchMock as any;
    await expect(async () => {
      for await (const _ of new LlmClient(platform, model).chatStream(USER_MSG)) { /* drain */ }
    }).rejects.toThrow(/代理或网络不通/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('HTTP 429 仍保留状态重试', async () => {
    process.env.YANZHI_LLM_CONNECT_TIMEOUT_MS = '5000';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{"error":"rate limit"}', { status: 429 }))
      .mockResolvedValueOnce(new Response(
        'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ));
    globalThis.fetch = fetchMock as any;
    const out: string[] = [];
    for await (const chunk of new LlmClient(platform, model).chatStream(USER_MSG)) {
      if (chunk.delta?.content) out.push(chunk.delta.content);
    }
    expect(out.join('')).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

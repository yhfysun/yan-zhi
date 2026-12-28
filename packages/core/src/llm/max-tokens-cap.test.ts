/**
 * 上游 `max_tokens` 硬上限自适应收敛 —— 守门测试（2026-12-26，用户实报）。
 *
 * 现场：`任务结果 · 调用失败。LLM 请求失败: 400 Bad Request
 *   {"error":{"code":10163,"message":"'max_tokens' value must be less or equal than 32768;","type":"invalid_request_error"}}`
 *
 * 根因：智能体默认 `max_tokens=65536`（推理模型 reasoning+content 共享预算，见
 *   shared/utils/agent-defaults.ts），而部分模型/网关单次输出上限只有 32768。
 *   不同模型上限不同，不能把全局默认值一刀切改小；在 LlmClient 的唯一出口
 *   `upstreamFetchRetry` 按上游 400 报文学得上限并收敛重发，才覆盖所有协议与调用方。
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { LlmClient, applyMaxTokensCap, parseMaxTokensCap } from './client';
import { setPlatformAdapter } from '../platform/types';

const USER_MSG = [{ id: 'm', conversationId: 'c', role: 'user', content: 'hi', createdAt: 0 }] as any;
const OK_BODY = { choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
const CAP_400 = {
  error: { code: 10163, message: "'max_tokens' value must be less or equal than 32768;", type: 'invalid_request_error' },
};
const SSE_OK = 'data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
function sseResponse(): Response {
  return new Response(SSE_OK, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
function bodyOf(fetchMock: any, n: number): any {
  return JSON.parse(fetchMock.mock.calls[n][1].body);
}

function platform(id: string): any {
  return { id, apiUrl: 'https://up.example', protocol: 'openai', headers: {} };
}
const model: any = { modelId: 'qwen3.6-flash' };

const realFetch = globalThis.fetch;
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
  vi.restoreAllMocks();
});

describe('① parseMaxTokensCap：只认「输出上限」报错', () => {
  it('★★★ 实测 code 10163 报文精确解析', () => {
    expect(parseMaxTokensCap(JSON.stringify(CAP_400))).toBe(32768);
  });

  it('兼容常见网关表述与字段名', () => {
    expect(parseMaxTokensCap('max_tokens must be <= 8192')).toBe(8192);
    expect(parseMaxTokensCap("'max_output_tokens' cannot exceed 16384")).toBe(16384);
    expect(parseMaxTokensCap('max_tokens 不超过 65536')).toBe(65536);
    expect(parseMaxTokensCap('maxOutputTokens must be <= 8192')).toBe(8192);
  });

  it('不把普通 400 或上下文长度误当输出上限', () => {
    expect(parseMaxTokensCap('{"error":{"message":"messages 参数非法"}}')).toBeNull();
    expect(parseMaxTokensCap('context length must be less than 1048576')).toBeNull();
    expect(parseMaxTokensCap('')).toBeNull();
  });
});

describe('② applyMaxTokensCap：各协议字段收敛', () => {
  it('OpenAI / Responses / Gemini 三种字段名都收敛，且只往下调', () => {
    const openai = { max_tokens: 65536 };
    expect(applyMaxTokensCap(openai, 32768)).toBe(true);
    expect(openai.max_tokens).toBe(32768);
    expect(applyMaxTokensCap(openai, 32768)).toBe(false);

    const responses = { max_output_tokens: 65536 };
    expect(applyMaxTokensCap(responses, 32768)).toBe(true);
    expect(responses.max_output_tokens).toBe(32768);

    const gemini = { generationConfig: { maxOutputTokens: 65536 } };
    expect(applyMaxTokensCap(gemini, 32768)).toBe(true);
    expect(gemini.generationConfig.maxOutputTokens).toBe(32768);
  });

  it('原值低于上限时不动', () => {
    const body = { max_tokens: 4096 };
    expect(applyMaxTokensCap(body, 32768)).toBe(false);
    expect(body.max_tokens).toBe(4096);
  });
});

describe('③ LlmClient 出口自适应（唯一收口 upstreamFetchRetry）', () => {
  it('★★★ 400 上限错误自动收敛重发，且同平台+模型后续请求直接用 learned 上限', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(400, CAP_400))
      .mockResolvedValueOnce(jsonResponse(200, OK_BODY))
      .mockResolvedValueOnce(jsonResponse(200, OK_BODY));
    globalThis.fetch = fetchMock as any;

    const out = await new LlmClient(platform('p-cap-1'), model).chat(USER_MSG, { maxTokens: 65536 });
    expect(out.delta?.content).toBe('hi');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodyOf(fetchMock, 0).max_tokens).toBe(65536);
    expect(bodyOf(fetchMock, 1).max_tokens).toBe(32768);

    // 新的 client 实例（每轮都新建）不再先吃 400
    await new LlmClient(platform('p-cap-1'), model).chat(USER_MSG, { maxTokens: 65536 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(bodyOf(fetchMock, 2).max_tokens).toBe(32768);
  });

  it('★★ 流式聊天（用户实际路径）同样生效', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(400, CAP_400))
      .mockResolvedValueOnce(sseResponse());
    globalThis.fetch = fetchMock as any;

    const parts: string[] = [];
    for await (const chunk of new LlmClient(platform('p-cap-stream'), model).chatStream(USER_MSG, { maxTokens: 65536 })) {
      if (chunk.delta?.content) parts.push(chunk.delta.content);
    }
    expect(parts.join('')).toBe('hi');
    expect(bodyOf(fetchMock, 1).max_tokens).toBe(32768);
  });

  it('非上限类 400 不触发额外重试（保持原行为）', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(400, { error: { message: 'messages 参数非法' } }));
    globalThis.fetch = fetchMock as any;

    await expect(new LlmClient(platform('p-cap-other'), model).chat(USER_MSG, { maxTokens: 65536 }))
      .rejects.toThrow(/400/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

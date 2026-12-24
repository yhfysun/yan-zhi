import { describe, expect, it } from 'vitest';
import type { Message } from '@yan-zhi/shared';
import {
  chunkToGeminiResponse,
  fromGeminiRequest,
  geminiModelUrl,
  geminiResponseToChunk,
  normalizeGeminiUsage,
  toGeminiRequest,
} from './gemini.js';

describe('Gemini 原生协议适配', () => {
  it('内部消息转换为 system_instruction / contents / tools / inlineData', () => {
    const messages: Message[] = [
      { id: 's', conversationId: '', role: 'system', content: '你是助手', createdAt: 0 },
      {
        id: 'u', conversationId: '', role: 'user', content: '看图',
        imageParts: [{ mime: 'image/png', base64: 'AAAA' }], createdAt: 0,
      },
      {
        id: 'a', conversationId: '', role: 'assistant', content: '我来调用',
        toolCalls: [{ id: 'c1', messageId: 'a', toolName: 'read_file', arguments: { path: 'a.txt' } }],
        createdAt: 0,
      },
      { id: 't', conversationId: '', role: 'tool', content: '{"ok":true}', toolCallId: 'c1', createdAt: 0 },
    ];
    const body = toGeminiRequest(messages, {
      maxTokens: 128, temperature: 0.2,
      tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }],
      toolChoice: { type: 'function', name: 'read_file' },
    }) as any;
    expect(body.system_instruction.parts[0].text).toBe('你是助手');
    expect(body.contents[0].parts[1].inlineData).toEqual({ mimeType: 'image/png', data: 'AAAA' });
    expect(body.contents[1].parts[1].functionCall).toEqual({ name: 'read_file', args: { path: 'a.txt' } });
    expect(body.contents[2].parts[0].functionResponse.name).toBe('read_file');
    expect(body.tools[0].functionDeclarations[0].name).toBe('read_file');
    expect(body.tool_config.functionCallingConfig).toEqual({ mode: 'ANY', allowedFunctionNames: ['read_file'] });
    expect(body.generation_config).toEqual({ temperature: 0.2, maxOutputTokens: 128 });
  });

  it('Gemini 响应与 usageMetadata 映射为统一 ChatChunk（缓存为输入子集）', () => {
    const chunk = geminiResponseToChunk({
      candidates: [{
        content: { parts: [{ text: '答案' }, { functionCall: { name: 'search', args: { q: 'x' } } }] },
        finishReason: 'STOP',
      }],
      usageMetadata: {
        promptTokenCount: 100,
        cachedContentTokenCount: 20,
        candidatesTokenCount: 15,
        thoughtsTokenCount: 7,
      },
    });
    expect(chunk.delta?.content).toBe('答案');
    expect(chunk.delta?.toolCalls?.[0]?.function).toEqual({ name: 'search', arguments: '{"q":"x"}' });
    expect(chunk.finishReason).toBe('tool_calls');
    expect(chunk.usage?.detail).toMatchObject({
      inputTokens: 80, cacheReadTokens: 20, outputTokens: 15, reasoningTokens: 7,
    });
    expect(normalizeGeminiUsage({ promptTokenCount: 20, cachedContentTokenCount: 30 })).toMatchObject({
      inputTokens: 0, cacheReadTokens: 20,
    });
  });

  it('Gemini 入站请求反解成内部消息，并生成外部 Gemini 响应', () => {
    const inbound = fromGeminiRequest({
      systemInstruction: { parts: [{ text: '系统' }] },
      contents: [{ role: 'user', parts: [{ text: '你好' }] }],
      generationConfig: { maxOutputTokens: 64, temperature: 0.3 },
    });
    expect(inbound.messages).toMatchObject([
      { role: 'system', content: '系统' },
      { role: 'user', content: '你好' },
    ]);
    expect(inbound.options).toMatchObject({ maxTokens: 64, temperature: 0.3 });
    const response = chunkToGeminiResponse({
      delta: { content: '世界' },
      finishReason: 'stop',
      usage: {
        promptTokens: 10, completionTokens: 2,
        detail: { inputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 2 },
      },
    }, 'gemini-2.5-pro') as any;
    expect(response.candidates[0].content.parts[0].text).toBe('世界');
    expect(response.candidates[0].finishReason).toBe('STOP');
    expect(response.usageMetadata.totalTokenCount).toBe(12);
  });

  it('原生 URL 不重复版本段', () => {
    expect(geminiModelUrl('https://generativelanguage.googleapis.com', 'gemini-2.5-pro', false))
      .toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent');
    expect(geminiModelUrl('https://generativelanguage.googleapis.com/v1beta/', 'models/gemini-2.5-flash', true))
      .toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
  });
});

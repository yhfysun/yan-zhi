import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { ChatChunk, Message, Model, Platform } from '@yan-zhi/shared';
import { LlmClient } from './client.js';
import { setPlatformAdapter, type PlatformAdapter } from '../platform/types.js';

let server: Server;
let base = '';
let platform: Platform;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    expect(req.headers['x-goog-api-key']).toBe('gm-key');
    if (req.method === 'GET' && req.url === '/v1beta/models') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        models: [
          { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
        ],
      }));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    expect(body.contents?.[0]?.parts?.[0]?.text).toBe('你好');
    if (req.url?.includes(':streamGenerateContent')) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '你' }] } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text: '好' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 },
      })}\n\n`);
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      candidates: [{ content: { role: 'model', parts: [{ text: '你好' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 },
    }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  platform = {
    id: 'p-gemini',
    name: 'Gemini',
    protocol: 'gemini',
    apiUrl: base,
    apiKeyEnc: '',
    headers: {},
  } as Platform;
  setPlatformAdapter({
    keyring: {
      async get() { return 'gm-key'; },
      async set() {},
      async delete() {},
    },
  } as unknown as PlatformAdapter);
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const model = { modelId: 'gemini-2.5-pro' } as Model;
const messages: Message[] = [{
  id: 'u', conversationId: 'c', role: 'user', content: '你好', createdAt: 0,
}];

describe('LlmClient 原生 Gemini', () => {
  it('非流式 generateContent 使用 x-goog-api-key 并返回统一 ChatChunk', async () => {
    const chunk = await new LlmClient(platform, model).chat(messages);
    expect(chunk.delta?.content).toBe('你好');
    expect(chunk.finishReason).toBe('stop');
    expect(chunk.usage?.detail).toMatchObject({ inputTokens: 3, outputTokens: 2 });
  });

  it('流式 streamGenerateContent?alt=sse 输出统一分片与终止状态', async () => {
    const chunks: ChatChunk[] = [];
    for await (const chunk of new LlmClient(platform, model).chatStream(messages)) chunks.push(chunk);
    expect(chunks.map((chunk) => chunk.delta?.content || '').join('')).toBe('你好');
    expect(chunks.at(-1)?.finishReason).toBe('stop');
  });

  it('模型列表从 /v1beta/models 读取并过滤非 generateContent 模型', async () => {
    expect(await new LlmClient(platform, model).listModels()).toEqual([
      { id: 'gemini-2.5-pro', type: 'llm' },
    ]);
  });
});

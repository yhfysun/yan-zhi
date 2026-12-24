import { describe, expect, it } from 'vitest';
import type { ChatChunk, Message, Platform, Model } from '@yan-zhi/shared';
import { LlmClient } from './client.js';
import { setPlatformAdapter, type PlatformAdapter } from '../platform/types.js';

function adapter(): PlatformAdapter {
  return {
    platform: 'web',
    db: {
      async exec() {},
      async query() { return []; },
      async transaction(fn) { return fn(); },
    },
    fs: {
      async readFile() { return ''; },
      async readFileBase64() { return ''; },
      async writeFile() {},
      async writeFileBase64() {},
      async exists() { return false; },
      async mkdir() {},
      async remove() {},
      async readDir() { return []; },
    },
    keyring: {
      async set() {},
      async get() { return null; },
      async delete() {},
    },
    webChat: {
      async *chat(input): AsyncIterable<ChatChunk> {
        expect(input.messages.at(-1)?.content).toBe('你好');
        yield { delta: { content: '网页' } };
        yield { delta: { content: '回答' } };
        yield { finishReason: 'stop', terminated: true };
      },
    },
  };
}

describe('LlmClient web-session', () => {
  it('服务端直连时走注入的网页会话适配器', async () => {
    setPlatformAdapter(adapter());
    const platform = {
      id: 'p',
      name: '网页',
      protocol: 'web-session',
      apiUrl: 'https://example.com',
    } as Platform;
    const model = { modelId: 'web' } as Model;
    const messages: Message[] = [{
      id: 'u',
      conversationId: 'c',
      role: 'user',
      content: '你好',
      createdAt: 0,
    }];
    const chunks: ChatChunk[] = [];
    for await (const chunk of new LlmClient(platform, model).chatStream(messages)) chunks.push(chunk);
    expect(chunks.map((chunk) => chunk.delta?.content || '').join('')).toBe('网页回答');
    expect(chunks.at(-1)?.finishReason).toBe('stop');
  });

  it('网页会话模型不支持图片输入时必须明确报错，不能误走 OpenAI 代理', async () => {
    setPlatformAdapter(adapter());
    const platform = {
      id: 'p',
      name: '网页',
      protocol: 'web-session',
      apiUrl: 'https://example.com',
    } as Platform;
    const model = { modelId: 'gpt-4o-mini' } as Model;
    await expect(new LlmClient(platform, model).visionAnalyze('AAAA', 'image/png', '看图'))
      .rejects.toThrow(/不支持图片输入/);
  });
});

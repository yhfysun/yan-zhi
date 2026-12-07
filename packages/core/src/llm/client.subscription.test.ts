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
    subscriptionChat: {
      async *chat(input): AsyncIterable<ChatChunk> {
        expect(input.platform.id).toBe('p-sub');
        expect(input.model.modelId).toBe('gpt-5.4-codex');
        expect(input.messages.at(-1)).toMatchObject({ role: 'user', content: '请检查文件' });
        expect(input.options?.tools).toHaveLength(1);
        yield { delta: { reasoningContent: '思考中' } };
        yield {
          delta: {
            toolCalls: [{
              index: 0,
              id: 'call_1',
              type: 'function',
              function: { name: 'read_file', arguments: '{}' },
            }],
          },
        };
        yield { finishReason: 'tool_calls', terminated: true };
      },
    },
  };
}

describe('LlmClient subscription', () => {
  it('服务端直连时走订阅适配器并保持 ChatChunk 形状', async () => {
    setPlatformAdapter(adapter());
    const platform = {
      id: 'p-sub',
      name: 'ChatGPT 订阅',
      protocol: 'subscription',
      apiUrl: 'https://chatgpt.com/backend-api/codex/responses',
    } as Platform;
    const model = { modelId: 'gpt-5.4-codex' } as Model;
    const messages: Message[] = [{
      id: 'u',
      conversationId: 'c',
      role: 'user',
      content: '请检查文件',
      createdAt: 0,
    }];
    const chunks: ChatChunk[] = [];
    for await (const chunk of new LlmClient(platform, model).chatStream(messages, {
      tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }],
    })) {
      chunks.push(chunk);
    }
    expect(chunks[0]?.delta?.reasoningContent).toBe('思考中');
    expect(chunks[1]?.delta?.toolCalls?.[0]?.function?.name).toBe('read_file');
    expect(chunks.at(-1)?.finishReason).toBe('tool_calls');
  });

  it('非流式调用会合并同一工具调用的名称与参数增量', async () => {
    const split = adapter();
    split.subscriptionChat = {
      async *chat(): AsyncIterable<ChatChunk> {
        yield {
          delta: {
            toolCalls: [{
              index: 0,
              id: 'call_1',
              type: 'function',
              function: { name: 'read_file', arguments: '' },
            }],
          },
        };
        yield {
          delta: {
            toolCalls: [{ index: 0, function: { arguments: '{"path":"a.txt"}' } }],
          },
        };
        yield { finishReason: 'tool_calls', terminated: true };
      },
    };
    setPlatformAdapter(split);
    const platform = {
      id: 'p-sub',
      name: 'ChatGPT 订阅',
      protocol: 'subscription',
      apiUrl: 'https://chatgpt.com/backend-api/codex/responses',
    } as Platform;
    const model = { modelId: 'gpt-5.4-codex' } as Model;
    const messages: Message[] = [{
      id: 'u',
      conversationId: 'c',
      role: 'user',
      content: '请检查文件',
      createdAt: 0,
    }];
    const chunk = await new LlmClient(platform, model).chat(messages, {
      tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }],
    });
    expect(chunk.delta?.toolCalls).toEqual([{
      index: 0,
      id: 'call_1',
      type: 'function',
      function: { name: 'read_file', arguments: '{"path":"a.txt"}' },
    }]);
  });
});

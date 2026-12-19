import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpTool, LibtvVideoGenerateRequest } from '@yan-zhi/shared';
import {
  buildSchemaArgs,
  createLibtvMediaAdapter,
  normalizeLibtvModelContract,
  parseLibtvSearchModels,
} from '../src/services/libtv-media-adapter.js';

function tool(name: string, inputSchema: Record<string, unknown>): McpTool {
  return {
    id: `s:${name}`,
    mcpServerId: 'srv-1',
    name,
    inputSchema,
  } as McpTool;
}

function request(overrides: Partial<LibtvVideoGenerateRequest> = {}): LibtvVideoGenerateRequest {
  return {
    idempotencyKey: 'drt-libtv',
    shotId: 'shot-1',
    prompt: '雨夜追逐',
    modelKey: 'model-search',
    mode: 'text-to-video',
    durationSec: 5,
    references: [],
    nativeAudio: false,
    longTake: false,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LibTV MCP 媒体适配', () => {
  it('按实时 schema 映射字段，未知字段不瞎传，嵌套 request 保留 params', () => {
    const schema = {
      type: 'object',
      properties: {
        modelId: { type: 'string' },
        referenceImageNodeIds: { type: 'array', items: { type: 'string' } },
        request: {
          type: 'object',
          properties: {
            model: { type: 'string' },
            prompt: { type: 'string' },
            params: { type: 'object', additionalProperties: true },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    };
    const requestArgs = buildSchemaArgs(schema.properties.request, [
      { names: ['model', 'modelKey'], value: 'live-model' },
      { names: ['prompt', 'text'], value: 'hello' },
      { names: ['params'], value: { durationSec: 5 } },
    ]);
    const args = buildSchemaArgs(schema, [
      { names: ['modelId', 'model'], value: 'live-model' },
      { names: ['referenceImageNodes', 'referenceImageNodeIds'], value: ['n1', 'n2'] },
      { names: ['request'], value: requestArgs },
      { names: ['unknownField'], value: 'drop-me' },
    ]);
    expect(args).toEqual({
      modelId: 'live-model',
      referenceImageNodeIds: ['n1', 'n2'],
      request: { model: 'live-model', prompt: 'hello', params: { durationSec: 5 } },
    });
    expect(args).not.toHaveProperty('unknownField');
  });

  it('搜索结果归一化为视频模型契约，并从 inputContract 提取实时能力', () => {
    const models = parseLibtvSearchModels({
      result: {
        models: [{
          id: 'search-model',
          type: 'video',
          inputContract: {
            model: 'live-model-key',
            maxDurationSec: 45,
            maxReferences: 12,
            nativeAudio: true,
            modes: ['text-to-video', 'reference-to-video', 'audio'],
            pricing: { currency: 'CNY', perSecond: 0.6 },
          },
        }],
      },
    });
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      modelKey: 'live-model-key',
      maxDurationSec: 45,
      maxReferences: 12,
      nativeAudio: true,
      contractSource: 'provider-live',
    });
    expect(models[0].inputKinds).toEqual(expect.arrayContaining(['text', 'image', 'video', 'audio']));
    expect(models[0].pricing?.perSecond).toBe(0.6);

    const unknown = normalizeLibtvModelContract({ id: 'unknown-limits' }, 'fallback');
    expect(unknown?.maxDurationSec).toBe(0);
    expect(unknown?.maxReferences).toBe(0);
  });

  it('无参考走 generation_submit：create_project → get_model → generation_submit', async () => {
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const tools: McpTool[] = [
      tool('create_project', {
        type: 'object',
        properties: { name: { type: 'string' }, description: { type: 'string' } },
        additionalProperties: false,
      }),
      tool('get_model', {
        type: 'object',
        properties: { modelId: { type: 'string' } },
        additionalProperties: false,
      }),
      tool('generation_submit', {
        type: 'object',
        properties: {
          request: {
            type: 'object',
            properties: {
              model: { type: 'string' },
              prompt: { type: 'string' },
              params: { type: 'object', additionalProperties: true },
            },
            additionalProperties: false,
          },
          idempotencyKey: { type: 'string' },
        },
        additionalProperties: false,
      }),
    ];
    const adapter = createLibtvMediaAdapter({
      findServerId: () => 'srv-1',
      tools: async () => tools,
      callTool: async (_serverId, toolName, args) => {
        calls.push({ tool: toolName, args });
        if (toolName === 'create_project') return { projectId: 'p-1' };
        if (toolName === 'get_model') return {
          inputContract: {
            model: 'live-model',
            maxDurationSec: 10,
            maxReferences: 6,
            nativeAudio: true,
            parameterSchemas: {
              durationSec: { type: 'number' },
              aspectRatio: { type: 'string' },
            },
          },
        };
        if (toolName === 'generation_submit') return { taskId: 'task-9', status: 'queued' };
        throw new Error(`unexpected ${toolName}`);
      },
    });

    const result = await adapter.submit('u-1', request({ size: '16:9' }), [], {
      projectTitle: '早餐店短片',
    });
    expect(result.taskId).toBe('task-9');
    expect(result.status).toBe('queued');
    expect(calls.map((item) => item.tool)).toEqual(['get_model', 'create_project', 'generation_submit']);
    const submit = calls.find((item) => item.tool === 'generation_submit')!;
    expect(submit.args).toEqual({
      request: {
        model: 'live-model',
        prompt: '雨夜追逐',
        params: { durationSec: 5, aspectRatio: '16:9' },
      },
      idempotencyKey: 'drt-libtv',
    });
  });

  it('有参考走完整上传链并 generate_video；不把本地路径直接传给远端', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'yz-libtv-ref-'));
    const file = join(dir, 'first.png');
    writeFileSync(file, Buffer.from([137, 80, 78, 71]));
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', {
      status: 200,
      headers: { etag: 'etag-1' },
    })));
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const tools: McpTool[] = [
      tool('create_project', { type: 'object', properties: { name: { type: 'string' } }, additionalProperties: false }),
      tool('get_model', { type: 'object', properties: { modelId: { type: 'string' } }, additionalProperties: false }),
      tool('upload_ticket', {
        type: 'object',
        properties: {
          projectId: { type: 'string' }, fileName: { type: 'string' }, fileSize: { type: 'number' }, contentType: { type: 'string' },
        },
        additionalProperties: false,
      }),
      tool('upload_complete', {
        type: 'object',
        properties: { projectId: { type: 'string' }, uploadId: { type: 'string' }, fileName: { type: 'string' } },
        additionalProperties: false,
      }),
      tool('upload_media', {
        type: 'object',
        properties: { projectId: { type: 'string' }, uploadId: { type: 'string' } },
        additionalProperties: false,
      }),
      tool('generate_video', {
        type: 'object',
        properties: {
          prompt: { type: 'string' },
          model: { type: 'string' },
          intent: { type: 'string', enum: ['t2v', 'i2v', 'r2v'] },
          startFrameNode: { type: 'string' },
          referenceImageNodes: { type: 'array', items: { type: 'string' } },
          idempotencyKey: { type: 'string' },
          run: { type: 'boolean' },
          wait: { type: 'boolean' },
        },
        additionalProperties: false,
      }),
    ];
    const adapter = createLibtvMediaAdapter({
      findServerId: () => 'srv-1',
      tools: async () => tools,
      callTool: async (_serverId, toolName, args) => {
        calls.push({ tool: toolName, args });
        if (toolName === 'create_project') return { projectId: 'p-1' };
        if (toolName === 'get_model') return {
          inputContract: { model: 'live-model', maxDurationSec: 10, maxReferences: 5, nativeAudio: false },
        };
        if (toolName === 'upload_ticket') return {
          uploadUrl: 'https://upload.test/file',
          method: 'PUT',
          ticketId: 'ticket-1',
        };
        if (toolName === 'upload_complete') return { uploadId: 'upload-1' };
        if (toolName === 'upload_media') return { nodeId: 'node-1' };
        if (toolName === 'generate_video') return { nodeId: 'out-node', status: 'running' };
        throw new Error(`unexpected ${toolName}`);
      },
    });

    try {
      const result = await adapter.submit('u-1', request({ firstFrameFile: file }), [{
        id: 'r1',
        role: 'first-frame',
        file,
        label: '首帧',
        required: true,
        source: 'project',
      }], { projectTitle: '早餐店短片' });
      expect(result.nodeId).toBe('out-node');
      expect(result.status).toBe('running');
      const generation = calls.find((item) => item.tool === 'generate_video')!;
      expect(generation.args.startFrameNode).toBe('node-1');
      expect(generation.args.intent).toBe('i2v');
      expect(generation.args.model).toBe('live-model');
      expect(JSON.stringify(generation.args)).not.toContain(file);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('没有连接器时 probe 返回 not_connected，不触发网络', async () => {
    const adapter = createLibtvMediaAdapter({ findServerId: () => null });
    const probe = await adapter.probe('u-1');
    expect(probe.status).toBe('not_connected');
    expect(probe.detail).toContain('尚未创建 LibTV 连接器');
  });
});

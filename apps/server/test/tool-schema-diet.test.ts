import { describe, expect, it } from 'vitest';
import {
  compactJsonSchema,
  compactToolSchema,
  compactToolSchemas,
  estimateCompactToolSchemaTokens,
  estimateTextTokens,
} from '../src/services/tool-schema-diet.js';

const sampleTool = {
  type: 'function' as const,
  function: {
    name: 'file_read',
    description: '读取文件内容。支持 Excel / Word / PDF，自动识别编码（UTF-8 / GBK / UTF-16）。',
    parameters: {
      type: 'object',
      $schema: 'http://json-schema.org/draft-07/schema#',
      title: 'FileReadParams',
      properties: {
        path: {
          type: 'string',
          description: 'The absolute or relative path to the file to read. 也接受 file_path 别名。',
          examples: ['C:\\tmp\\a.txt', 'D:\\b.xlsx'],
        },
        category: { type: 'string', enum: ['deliverable', 'intermediate'], description: '产物分类' },
      },
      required: ['path'],
    },
  },
};

describe('中文感知 token 估算', () => {
  it('中文按 1 tok、ASCII 按 4 字符 / tok', () => {
    expect(estimateTextTokens('中文')).toBe(2);
    expect(estimateTextTokens('abcd')).toBe(1);
    expect(estimateTextTokens('中文abcd')).toBe(3);
    expect(estimateTextTokens('')).toBe(0);
  });

  it('中文长 schema 不再被 chars/4 低估数倍', () => {
    const text = JSON.stringify(sampleTool);
    expect(estimateTextTokens(text)).toBeGreaterThan(Math.ceil(text.length / 4));
  });
});

describe('compactToolSchema', () => {
  it('剔除参数级说明与示例，保留 name / description / type / enum / required', () => {
    const compacted = compactToolSchema(sampleTool);
    expect(compacted.function.name).toBe('file_read');
    expect(compacted.function.description).toBe(sampleTool.function.description);
    const props = compacted.function.parameters as any;
    expect(props.$schema).toBeUndefined();
    expect(props.title).toBeUndefined();
    expect(props.properties.path.description).toBeUndefined();
    expect(props.properties.path.examples).toBeUndefined();
    expect(props.properties.path.type).toBe('string');
    expect(props.properties.category.enum).toEqual(['deliverable', 'intermediate']);
    expect(props.required).toEqual(['path']);
  });

  it('支持未包 function 的扁平 schema，且不修改入参、幂等', () => {
    const flat = { name: 'ping', description: '探活', parameters: { type: 'object', properties: { x: { type: 'number', description: '次数' } } } };
    const snapshot = JSON.stringify(flat);
    const once = compactToolSchema(flat);
    const twice = compactToolSchema(once);
    expect(JSON.stringify(flat)).toBe(snapshot);
    expect(once).toEqual(twice);
    expect((once.parameters as any).properties.x).toEqual({ type: 'number' });
  });

  it('批量瘦身对真实形态 50 工具样本节省 >35% token 且调用结构不丢', () => {
    const tools = Array.from({ length: 50 }, (_, i) => ({
      type: 'function' as const,
      function: {
        name: `tool_${i}`,
        description: `执行第 ${i} 类操作，支持中文参数与文件处理，包含关键使用规则。`,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: '文件路径，支持绝对路径与相对路径'.repeat(3) },
            mode: { type: 'string', enum: ['auto', 'fast'], description: '执行模式' },
          },
          required: ['path'],
        },
      },
    }));
    const before = tools.reduce((sum, t) => sum + estimateTextTokens(JSON.stringify(t)), 0);
    const after = compactToolSchemas(tools).reduce((sum, t) => sum + estimateCompactToolSchemaTokens(t), 0);
    expect(after / before).toBeLessThan(0.65);
    expect(compactJsonSchema({ description: 'x', enum: ['a'], items: { description: 'y', type: 'string' } }))
      .toEqual({ enum: ['a'], items: { type: 'string' } });
  });
});

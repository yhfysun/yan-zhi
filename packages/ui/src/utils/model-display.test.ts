import { describe, expect, it } from 'vitest';
import { resolveModelDisplayName, resolveModelTag } from './model-display';

const MODELS = [
  { id: 'internal-uuid-1', modelId: 'text-embedding-v4', alias: '通义向量' },
  { id: 'internal-uuid-2', modelId: 'gpt-4o-mini', alias: '' },
];

describe('resolveModelDisplayName', () => {
  it('会话引用内部模型 id 时优先显示别名', () => {
    expect(resolveModelDisplayName(MODELS, 'internal-uuid-1')).toBe('通义向量');
  });

  it('别名为空时显示平台模型 ID，而不是内部 UUID', () => {
    expect(resolveModelDisplayName(MODELS, 'internal-uuid-2')).toBe('gpt-4o-mini');
  });

  it('会话已经保存平台模型 ID 时也能反查别名', () => {
    expect(resolveModelDisplayName(MODELS, 'text-embedding-v4')).toBe('通义向量');
  });

  it('模型已删除时回退原始引用，空引用不占位', () => {
    expect(resolveModelDisplayName(MODELS, 'unknown-model')).toBe('unknown-model');
    expect(resolveModelDisplayName(MODELS, '')).toBe('');
  });
});

describe('resolveModelTag', () => {
  const platforms = [{ id: 'p1', name: 'AGNES', apiUrl: 'https://api.agnes.test', protocol: 'openai-chat' }];
  const tagged = [
    { id: 'internal-uuid-1', modelId: 'agnes-3.0-flash', alias: 'agnes 3.0 Flash', platformId: 'p1' },
    ...MODELS,
  ];

  it('真实模型 id 解析出展示名与 hover 明细', () => {
    const tag = resolveModelTag(tagged, platforms, 'internal-uuid-1');
    expect(tag?.name).toBe('agnes 3.0 Flash');
    expect(tag?.hover).toContain('模型：agnes 3.0 Flash');
    expect(tag?.hover).toContain('平台：AGNES');
  });

  it('程序返回消息（无 modelId）返回 null，不贴模型标签', () => {
    expect(resolveModelTag(tagged, platforms, undefined)).toBeNull();
    expect(resolveModelTag(tagged, platforms, '')).toBeNull();
  });
});

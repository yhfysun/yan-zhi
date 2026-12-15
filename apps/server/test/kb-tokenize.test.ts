import { describe, it, expect } from 'vitest';
import { segmentTokens, rankChunksByTokens, MAX_QUERY_TERMS } from '../src/services/kb-tokenize';

describe('segmentTokens', () => {
  it('中文产出字 + 相邻二元组', () => {
    const t = segmentTokens('知识库检索');
    expect(t).toContain('知识');
    expect(t).toContain('识库');
    expect(t).toContain('检索');
    expect(t).toContain('库');
  });

  it('英文按词、小写、去标点', () => {
    const t = segmentTokens('DeepSeek RRF, Fusion!');
    expect(t).toContain('deepseek');
    expect(t).toContain('rrf');
    expect(t).toContain('fusion');
    expect(t.every((x) => !/[，,!.]/.test(x))).toBe(true);
  });

  it('混排：拉丁词与中文段都能切出', () => {
    const t = segmentTokens('用 embedding 向量化');
    expect(t).toContain('embedding');
    expect(t).toContain('向量');
    expect(t).toContain('量化');
  });

  it('空/纯标点返回空数组', () => {
    expect(segmentTokens('')).toEqual([]);
    expect(segmentTokens('   ')).toEqual([]);
    expect(segmentTokens('，。、！')).toEqual([]);
  });

  it('项数有上限保护', () => {
    const long = Array.from({ length: 200 }, (_, i) => '词' + i).join('');
    expect(segmentTokens(long).length).toBeLessThanOrEqual(MAX_QUERY_TERMS);
  });
});

describe('rankChunksByTokens', () => {
  const docs = [
    { id: 'a', content: '本文介绍知识库的检索与向量召回机制' },
    { id: 'b', content: '如何做红烧肉家常菜' },
    { id: 'c', content: '向量数据库支持混合检索模式' },
  ];

  it('改写后的多词 query 仍能命中（旧整串 LIKE 会漏）', () => {
    // 旧实现 content LIKE '%怎么检索%' 命中不了 a；分词后「检索」命中
    const r = rankChunksByTokens(docs, '怎么检索');
    expect(r[0].item.id).toBe('a');
    expect(r.some((x) => x.item.id === 'b')).toBe(false);
  });

  it('整串原样命中排在仅部分命中之前', () => {
    const local = [{ id: 'x', content: '混合检索很好' }, { id: 'y', content: '只提到检一个字' }];
    const r = rankChunksByTokens(local, '混合检索');
    expect(r[0].item.id).toBe('x');
  });

  it('minScore 过滤低分项', () => {
    const r = rankChunksByTokens(docs, '向量检索', { minScore: 2 });
    for (const x of r) expect(x.score).toBeGreaterThanOrEqual(2);
  });

  it('topK 截断', () => {
    const r = rankChunksByTokens(docs, '检索向量', { topK: 1 });
    expect(r.length).toBe(1);
  });

  it('无任何命中返回空', () => {
    const r = rankChunksByTokens(docs, '航空航天发动机');
    expect(r).toEqual([]);
  });
});

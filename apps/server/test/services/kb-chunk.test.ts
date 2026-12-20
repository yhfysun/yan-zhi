import { describe, it, expect } from 'vitest';
import { chunkText, splitIntoSegments } from '../../src/services/kb-chunk';

describe('kb-chunk 结构化切分', () => {
  it('空/空白输入返回空数组', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('   \n  \n')).toEqual([]);
  });

  it('代码块整体保留，不被腰斩', () => {
    const code = [
      '```java',
      'private static final int CORE_POOL_SIZE = 5;',
      'private static final int MAX_POOL_SIZE = 10;',
      'private static final int QUEUE_CAPACITY = 100;',
      '```',
    ].join('\n');
    const text = `线程池配置如下。\n\n${code}\n\n以上是参数。`;
    const chunks = chunkText(text, 60, 10); // 故意小 maxLength，逼出「会不会切代码」
    const hasWholeCode = chunks.some((c) => c.includes('CORE_POOL_SIZE') && c.includes('QUEUE_CAPACITY') && c.includes('```'));
    expect(hasWholeCode).toBe(true);
    // 没有任何 chunk 从代码中间截断（出现只有开头没有结尾围栏的碎片）
    for (const c of chunks) {
      const open = (c.match(/```/g) || []).length;
      expect(open % 2).toBe(0); // 成对，说明代码块未被劈开
    }
  });

  it('标题自成段边界', () => {
    const segs = splitIntoSegments('# 第一章\n内容A\n\n# 第二章\n内容B');
    expect(segs.map((s) => s.text)).toEqual(['# 第一章\n内容A', '# 第二章\n内容B']);
  });

  it('长段落兜底硬切且带重叠', () => {
    const long = 'x'.repeat(500);
    const chunks = chunkText(long, 200, 50);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].length).toBeLessThanOrEqual(200);
  });

  it('无 markdown 的纯散文行为接近旧版（按空行分段聚合）', () => {
    const text = '段落一\n继续一。\n\n段落二\n继续二。';
    const chunks = chunkText(text, 1200, 120);
    expect(chunks.length).toBe(1);
    expect(chunks[0]).toContain('段落一');
    expect(chunks[0]).toContain('段落二');
  });
});

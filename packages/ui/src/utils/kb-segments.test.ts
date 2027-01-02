import { describe, it, expect } from 'vitest';
import { splitIntoSegments, buildKbSegments, mergeSegments } from './kb-segments';

describe('kb-segments 知识库分段卡片', () => {
  it('按段落与字数切分并统计字数', () => {
    const text = '第一段说明。\n\n第二段说明。\n\n第三段说明。';
    const segs = buildKbSegments(text, 12, { 0: { count: 3, at: '今天' } });
    expect(segs.length).toBeGreaterThan(1);
    expect(segs[0].chars).toBe(segs[0].text.length);
    expect(segs[0].recallCount).toBe(3);
    expect(segs[1].recallCount).toBeUndefined();
    expect(segs.every((s) => s.chars <= 12 || s.text.includes('。'))).toBe(true);
  });

  it('合并相邻分段重算字数', () => {
    const segs = buildKbSegments('AAAA。\n\nBBBB。', 100);
    expect(segs).toHaveLength(2);
    const merged = mergeSegments(segs, 0);
    expect(merged).toHaveLength(1);
    expect(merged[0].chars).toBe(segs[0].chars + segs[1].chars + 2);
  });

  it('空文本返回空数组', () => {
    expect(splitIntoSegments('')).toEqual([]);
  });
});

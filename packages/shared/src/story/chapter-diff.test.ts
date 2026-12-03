import { describe, expect, it } from 'vitest';
import { diffStoryChapterText, mergeStoryChapterText } from './chapter-diff.js';

describe('story chapter diff', () => {
  it('reports added, removed and unchanged lines', () => {
    const segments = diffStoryChapterText('甲\n乙\n丙', '甲\n乙二\n丙\n丁');
    expect(segments.filter((segment) => segment.type === 'added').map((segment) => segment.text))
      .toEqual(['乙二', '丁']);
    expect(segments.filter((segment) => segment.type === 'removed').map((segment) => segment.text))
      .toEqual(['乙']);
    expect(segments.filter((segment) => segment.type === 'same').map((segment) => segment.text))
      .toEqual(['甲', '丙']);
  });

  it('keeps local text and appends only server-only paragraphs', () => {
    const merged = mergeStoryChapterText('甲\n乙', '甲\n乙\n本地新增', '甲\n乙\n服务端新增');
    expect(merged).toContain('本地新增');
    expect(merged).toContain('服务端新增');
    expect(merged.split('\n').filter((line) => line === '乙')).toHaveLength(1);
  });

  it('does not duplicate server paragraphs already present locally', () => {
    const merged = mergeStoryChapterText('甲', '甲\n共同新增', '甲\n共同新增');
    expect(merged.split('\n').filter((line) => line === '共同新增')).toHaveLength(1);
  });
});

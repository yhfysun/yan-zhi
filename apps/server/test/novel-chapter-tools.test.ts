import { describe, expect, it } from 'vitest';
import { buildNovelChapterTools } from '../src/plugins/novel-studio/tools.js';

const textOf = (result: { content: Array<{ text?: string }> }): string =>
  result.content.map((part) => part.text || '').join('\n');

describe('novel chapter tools', () => {
  it('exposes read and write tools for the active chapter', () => {
    const names = buildNovelChapterTools().map((tool) => tool.name).sort();
    expect(names).toEqual(['novel_read_chapter', 'novel_write_chapter']);
  });

  it('writes through the store and reports the new revision', async () => {
    const calls: Array<{ content: string; expectedRevision: number }> = [];
    const tools = buildNovelChapterTools({
      userId: () => 'u1',
      writeChapter: async (input) => {
        calls.push({ content: input.content, expectedRevision: input.expectedRevision });
        return { revision: input.expectedRevision + 1, wordCount: input.content.length };
      },
      readChapter: async () => ({ title: '第一章', content: '旧正文', revision: 3 }),
    });
    const write = tools.find((tool) => tool.name === 'novel_write_chapter')!;
    const result = await write.execute({ projectId: 'p1', chapterId: 'c1', content: '新的正文。', expectedRevision: 3 });
    expect(calls).toHaveLength(1);
    expect(calls[0].content).toBe('新的正文。');
    expect(textOf(result)).toContain('4');
    expect(result.isError).toBeFalsy();
  });

  it('surfaces a conflict instead of silently overwriting', async () => {
    const tools = buildNovelChapterTools({
      userId: () => 'u1',
      writeChapter: async () => {
        throw new Error('STORY_PROJECT_CONFLICT: 期望 revision 1，当前 revision 2');
      },
      readChapter: async () => ({ title: '', content: '', revision: 1 }),
    });
    const write = tools.find((tool) => tool.name === 'novel_write_chapter')!;
    const result = await write.execute({ projectId: 'p1', chapterId: 'c1', content: 'x', expectedRevision: 1 });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/冲突|CONFLICT/);
  });

  it('rejects an empty write instead of clearing the chapter', async () => {
    const tools = buildNovelChapterTools({
      userId: () => 'u1',
      writeChapter: async () => ({ revision: 2, wordCount: 0 }),
      readChapter: async () => ({ title: '', content: '原有正文', revision: 1 }),
    });
    const write = tools.find((tool) => tool.name === 'novel_write_chapter')!;
    const result = await write.execute({ projectId: 'p1', chapterId: 'c1', content: '   ', expectedRevision: 1 });
    expect(result.isError).toBe(true);
  });
});

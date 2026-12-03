import { describe, expect, it } from 'vitest';
import {
  createBlankStoryProject,
  normalizeStoryProject,
  STORY_PROJECT_VERSION,
} from './index.js';

describe('StoryProject', () => {
  it('creates a writable first chapter with stable metadata', () => {
    const project = createBlankStoryProject({
      title: '雾隐镇的第七码头',
      kind: 'long-novel',
      genre: '悬疑',
    });

    expect(project.version).toBe(STORY_PROJECT_VERSION);
    expect(project.title).toBe('雾隐镇的第七码头');
    expect(project.revision).toBe(1);
    expect(project.chapters).toHaveLength(1);
    expect(project.chapters[0]).toEqual(expect.objectContaining({
      no: 1,
      title: '第一章',
      status: 'draft',
      wordCount: 0,
    }));
    expect(project.selectedChapterId).toBe(project.chapters[0].id);
  });

  it('normalizes unknown persisted values without losing chapter order', () => {
    const project = normalizeStoryProject({
      id: 'story-a',
      title: '  测试作品  ',
      revision: 4,
      chapters: [
        { id: 'ch-2', no: 2, title: '第二章', status: 'review' },
        { id: 'ch-1', no: 1, title: '第一章', status: 'approved' },
      ],
    });

    expect(project?.title).toBe('测试作品');
    expect(project?.revision).toBe(4);
    expect(project?.chapters.map((chapter) => chapter.id)).toEqual(['ch-1', 'ch-2']);
    expect(project?.selectedChapterId).toBe('ch-1');
  });

  it('rejects a project without a title', () => {
    expect(normalizeStoryProject({ id: 'bad', title: '   ' })).toBeNull();
  });
});


// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearNovelDraftConflict,
  listNovelDrafts,
  markNovelDraftConflict,
  readNovelDraft,
  removeNovelDraft,
  saveNovelDraft,
} from './novel-draft-queue';

describe('novel local draft queue', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('keeps offline chapter text and restores it after reload', () => {
    saveNovelDraft({
      projectId: 'story-1',
      chapterId: 'chapter-1',
      title: '第一章',
      content: '离线写入的正文。',
      baseRevision: 4,
    });
    expect(readNovelDraft('story-1', 'chapter-1')).toEqual(expect.objectContaining({
      content: '离线写入的正文。',
      baseRevision: 4,
    }));
    expect(listNovelDrafts()).toHaveLength(1);
  });

  it('records a 409 conflict and clears it after merge', () => {
    saveNovelDraft({
      projectId: 'story-1',
      chapterId: 'chapter-1',
      title: '第一章',
      content: '本地正文。',
      baseRevision: 4,
    });
    const serverState = { revision: 5, title: '第一章', content: '服务端正文。' };
    markNovelDraftConflict('story-1', 'chapter-1', serverState);
    expect(readNovelDraft('story-1', 'chapter-1')?.conflict).toEqual(serverState);

    clearNovelDraftConflict('story-1', 'chapter-1');
    expect(readNovelDraft('story-1', 'chapter-1')?.conflict).toBeUndefined();
  });

  it('removes a draft after a successful sync', () => {
    saveNovelDraft({
      projectId: 'story-2',
      chapterId: 'chapter-2',
      title: '第二章',
      content: '草稿。',
      baseRevision: 1,
    });
    removeNovelDraft('story-2', 'chapter-2');
    expect(readNovelDraft('story-2', 'chapter-2')).toBeNull();
  });
});

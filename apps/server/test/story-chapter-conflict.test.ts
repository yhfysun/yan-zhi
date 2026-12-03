import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-story-conflict-'));
process.env.DATA_DIR = dataDir;

let store: typeof import('../src/services/story-store.js');

beforeAll(async () => {
  store = await import('../src/services/story-store.js');
});

afterAll(() => {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows may keep a short-lived handle after the test worker exits.
  }
});

describe('story chapter conflict payload', () => {
  it('returns the current server chapter with the 409 conflict', () => {
    const project = store.createStoryProject('writer', { title: '冲突基线', kind: 'long-novel' });
    const chapter = project.chapters[0];
    const first = store.saveStoryChapter('writer', project.id, chapter.id, {
      content: '共同开头。',
      expectedRevision: project.revision,
    });
    const second = store.saveStoryChapter('writer', project.id, chapter.id, {
      content: '共同开头。\n服务端新增段落。',
      expectedRevision: first.project.revision,
    });

    try {
      store.saveStoryChapter('writer', project.id, chapter.id, {
        content: '共同开头。\n本地新增段落。',
        expectedRevision: first.project.revision,
      });
      throw new Error('expected a conflict');
    } catch (error) {
      const conflict = error as import('../src/services/story-store.js').StoryProjectConflictError;
      expect(conflict.code).toBe('STORY_PROJECT_CONFLICT');
      expect(conflict.serverState).toEqual(expect.objectContaining({
        revision: second.project.revision,
        content: '共同开头。\n服务端新增段落。',
      }));
    }
  });
});

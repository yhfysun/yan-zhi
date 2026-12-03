import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-story-publish-mgmt-'));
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

function publish(userId: string, projectId: string, revision: number, visibility: 'public' | 'private' = 'public') {
  return store.publishStoryProject(userId, projectId, {
    expectedRevision: revision,
    title: '发布管理验收',
    synopsis: '用于验证下架与历史版本。',
    tags: ['验收'],
    visibility,
    rightsDeclaration: { confirmedByUser: true, basis: 'original' },
    allowDerivativeAdaptation: false,
    coverAssetId: 'cover-local-1',
  });
}

describe('story publication management', () => {
  it('keeps publication history, unpublishes and removes it from the public directory', () => {
    const project = store.createStoryProject('author', { title: '发布管理验收', kind: 'long-novel' });
    const chapter = project.chapters[0];
    const saved = store.saveStoryChapter('author', project.id, chapter.id, {
      content: '发布正文。',
      expectedRevision: project.revision,
    });
    const first = publish('author', project.id, saved.project.revision);
    const afterFirst = store.getStoryProject('author', project.id)!;
    const second = publish('author', project.id, afterFirst.revision, 'private');

    const history = store.listStoryPublications('author', project.id);
    expect(history.map((item) => item.publication.revision)).toEqual([2, 1]);
    expect(history[0].publication.coverAssetId).toBe('cover-local-1');

    store.unpublishStoryPublication('author', project.id, first.publication.id);
    expect(store.listPublicStoryLibraryBooks()).toEqual([]);
    expect(store.listStoryPublications('author', project.id)
      .find((item) => item.publication.id === first.publication.id)?.publication.status)
      .toBe('unpublished');

    store.unpublishStoryPublication('author', project.id, second.publication.id);
    expect(store.getStoryProject('author', project.id)?.publication?.status).toBe('unpublished');
  });

  it('reorders chapters with optimistic revision', () => {
    const project = store.createStoryProject('author', { title: '章节排序', kind: 'long-novel' });
    const added = store.addStoryChapter('author', project.id, project.revision);
    const ids = added.project.chapters.map((chapter) => chapter.id);

    const moved = store.moveStoryChapter('author', project.id, ids[1], 'up', added.project.revision);
    expect(moved.chapters.map((chapter) => chapter.id)).toEqual([ids[1], ids[0]]);
    expect(moved.chapters[0].no).toBe(1);
    expect(() => store.moveStoryChapter('author', project.id, ids[0], 'up', added.project.revision))
      .toThrowError(/STORY_PROJECT_CONFLICT/);
  });
});

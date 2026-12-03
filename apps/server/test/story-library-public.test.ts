import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-story-public-'));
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

function publish(
  userId: string,
  title: string,
  visibility: 'public' | 'unlisted' | 'private',
  tags: string[] = ['试读'],
) {
  const project = store.createStoryProject(userId, { title, kind: 'long-novel' });
  const chapter = project.chapters[0];
  const saved = store.saveStoryChapter(userId, project.id, chapter.id, {
    title: '第一章',
    content: `${title}的正文。`,
    expectedRevision: project.revision,
  });
  return store.publishStoryProject(userId, project.id, {
    expectedRevision: saved.project.revision,
    title,
    synopsis: `${title}的简介。`,
    tags,
    visibility,
    rightsDeclaration: { confirmedByUser: true, basis: 'original' },
    allowDerivativeAdaptation: false,
  });
}

describe('story library public directory', () => {
  it('exposes public works cross-account while unlisted and private stay hidden', () => {
    const publicBook = publish('alice', '公开潮汐', 'public', ['悬疑']);
    const unlistedBook = publish('alice', '仅链接星火', 'unlisted');
    const privateBook = publish('alice', '私人旧信', 'private');

    const own = store.listStoryLibraryBooks('alice');
    expect(own.map((book) => book.visibility).sort()).toEqual(['private', 'public', 'unlisted']);

    const publicBooks = store.listPublicStoryLibraryBooks();
    expect(publicBooks.map((book) => book.publicationId)).toEqual([publicBook.publication.id]);
    expect(publicBooks[0].title).toBe('公开潮汐');
    expect(store.listStoryLibraryBooks('bob')).toEqual([]);

    expect(store.getPublishedStoryBook('bob', publicBook.publication.id).chapters[0].content)
      .toContain('公开潮汐');
    expect(store.getPublishedStoryBook('bob', unlistedBook.publication.id).publication.visibility)
      .toBe('unlisted');
    expect(() => store.getPublishedStoryBook('bob', privateBook.publication.id))
      .toThrowError(/图书馆发布记录不存在/);
    expect(store.getPublishedStoryBook('alice', privateBook.publication.id).publication.visibility)
      .toBe('private');
  });

  it('filters the public directory by keyword and tag', () => {
    publish('carol', '雾港夜话', 'public', ['悬疑', '都市']);
    publish('carol', '清晨面包店', 'public', ['日常']);

    expect(store.listPublicStoryLibraryBooks({ keyword: '雾港' }).map((book) => book.title))
      .toEqual(['雾港夜话']);
    expect(store.listPublicStoryLibraryBooks({ tag: '日常' }).map((book) => book.title))
      .toEqual(['清晨面包店']);
    expect(store.listPublicStoryLibraryBooks({ keyword: '不存在的书' })).toEqual([]);
  });
});

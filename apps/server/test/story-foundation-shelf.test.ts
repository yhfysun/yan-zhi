import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-story-shelf-'));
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

describe('story foundation shelf', () => {
  it('lists every importable public-domain foundation with license facts', () => {
    const shelf = store.listStoryFoundationBooks();
    expect(shelf.length).toBeGreaterThanOrEqual(20);
    expect(shelf.every((book) => book.canAdapt)).toBe(true);
    const liaozhai = shelf.find((book) => book.assetKey === 'liaozhai');
    expect(liaozhai).toEqual(expect.objectContaining({
      libraryBookId: 'zhiguai-liaozhai',
      title: '聊斋志异',
      canRead: true,
    }));
    expect(liaozhai?.license).toBeTruthy();
  });

  it('builds an adaptation project from verified foundation text without client chapters', async () => {
    const { chapters } = await store.readStoryFoundationBook('zhiguai-liaozhai');
    expect(chapters.length).toBeGreaterThan(1);
    const project = await store.createStoryProjectFromFoundation('writer', {
      libraryBookId: 'zhiguai-liaozhai',
      title: '聊斋新编',
      logline: '以志怪为底本重写。',
    }, chapters);
    expect(project.kind).toBe('library-adaptation');
    expect(project.chapters.length).toBe(chapters.length);
    expect(project.chapters[0].wordCount).toBeGreaterThan(0);
    expect(project.sources[0].libraryBookId).toBe('zhiguai-liaozhai');
    expect(project.sources[0].usageMode).toBe('fulltext-import');
  });

  it('refuses a book that the server catalog does not allow to import', async () => {
    await expect(store.createStoryProjectFromFoundation('writer', {
      libraryBookId: 'web-fanqie',
      title: '伪造底本',
    }, [{ title: '第一章', content: '不应写入。' }])).rejects.toThrowError(/底本不存在/);
  });
});

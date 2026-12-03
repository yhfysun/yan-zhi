import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-story-license-'));
process.env.DATA_DIR = dataDir;

let store: typeof import('../src/services/story-store.js');
let shared: typeof import('@yan-zhi/shared');

beforeAll(async () => {
  store = await import('../src/services/story-store.js');
  shared = await import('@yan-zhi/shared');
});

afterAll(() => {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows may keep a short-lived handle after the test worker exits.
  }
});

function sourceOf(overrides: Record<string, unknown> = {}) {
  return {
    libraryBookId: 'zhiguai-liaozhai',
    usageMode: 'fulltext-import',
    title: '聊斋志异',
    author: '蒲松龄',
    sourceId: 'wikisource-zh',
    sourceName: '中文维基文库',
    license: '公版文言短篇小说；篇目与版本需复核',
    access: 'public-domain',
    ...overrides,
  };
}

describe('story library import license resolution', () => {
  it('ignores client access and usageMode for a platform-locked book', () => {
    expect(() => store.createStoryProjectFromLibrary('reader', {
      title: '伪授权平台改编',
      source: sourceOf({
        libraryBookId: 'web-fanqie',
        sourceId: 'fanqie-official',
        sourceName: '番茄小说',
        license: '官方平台；登录与付费范围以平台为准',
        access: 'public-domain',
        usageMode: 'fulltext-import',
      }),
      chapters: [{ title: '第一章', content: '平台登录后的付费正文，不应进入项目。' }],
    })).toThrowError(/LIBRARY_IMPORT_NOT_ALLOWED/);
  });

  it('blocks unknown book ids that claim to be public domain', () => {
    expect(() => store.createStoryProjectFromLibrary('reader', {
      title: '未知来源改编',
      source: sourceOf({ libraryBookId: 'unknown-secret-book', access: 'open-license' }),
      chapters: [{ title: '第一章', content: '无法核验授权的正文。' }],
    })).toThrowError(/LIBRARY_IMPORT_NOT_ALLOWED/);
  });

  it('derives import rights from the server catalog even when the client lies', () => {
    const chapters = [
      { title: '考城隍', content: '予姊丈之祖，宋公讳焘，邑廪生。' },
      { title: '耳中人', content: '谭晋玄，邑诸生也。笃信导引之术。' },
    ];
    const project = store.createStoryProjectFromLibrary('reader', {
      title: '聊斋新编',
      source: sourceOf({ access: 'platform', usageMode: 'fulltext-import' }),
      chapters,
    });

    expect(project.sources[0]).toEqual(expect.objectContaining({
      libraryBookId: 'zhiguai-liaozhai',
      access: 'public-domain',
      usageMode: 'fulltext-import',
      sourceName: '内置公版全文',
    }));
    expect(store.getStoryChapter('reader', project.id, project.chapters[0].id).content)
      .toContain('宋公');
  });

  it('keeps platform books as reference links and discards submitted chapters', () => {
    const project = store.createStoryProjectFromLibrary('reader', {
      title: '番茄书参考',
      source: sourceOf({
        libraryBookId: 'web-fanqie',
        sourceId: 'fanqie-official',
        sourceName: '番茄小说',
        access: 'public-domain',
        usageMode: 'reference-only',
      }),
      chapters: [{ title: '第一章', content: '不应写入项目的平台正文。' }],
    });

    expect(project.sources[0].usageMode).toBe('reference-only');
    expect(project.sources[0].access).toBe('platform');
    expect(project.sources[0].importedChapterIds).toEqual([]);
    expect(store.getStoryChapter('reader', project.id, project.chapters[0].id).content).toBe('');
  });

  it('requires a server-registered owned source whose fingerprint matches the chapters', () => {
    const chapters = [{ title: '自稿第一章', content: '这是作者自己写的正文。' }];
    const localSource = sourceOf({
      libraryBookId: 'import-local-manuscript',
      sourceId: 'local-import',
      sourceName: '本地导入',
      access: 'owned',
      usageMode: 'fulltext-import',
    });

    expect(() => store.createStoryProjectFromLibrary('writer', {
      title: '未登记自稿',
      source: localSource,
      chapters,
    })).toThrowError(/LIBRARY_IMPORT_NOT_ALLOWED/);

    store.registerOwnedStoryLibrarySource('writer', {
      libraryBookId: 'import-local-manuscript',
      title: '作者自稿',
      author: '本地作者',
      contentHash: '0123456789abcdef',
    });
    expect(() => store.createStoryProjectFromLibrary('writer', {
      title: '指纹不匹配自稿',
      source: localSource,
      chapters,
    })).toThrowError(/LIBRARY_IMPORT_NOT_ALLOWED/);

    expect(() => store.registerOwnedStoryLibrarySource('writer', {
      libraryBookId: 'zhiguai-liaozhai',
      title: '伪装自有',
      author: '读者',
      contentHash: shared.fingerprintStoryImportChapters(chapters),
    })).toThrowError(/LIBRARY_IMPORT_NOT_ALLOWED/);

    store.registerOwnedStoryLibrarySource('writer', {
      libraryBookId: 'import-local-manuscript',
      title: '作者自稿',
      author: '本地作者',
      contentHash: shared.fingerprintStoryImportChapters(chapters),
    });
    const project = store.createStoryProjectFromLibrary('writer', {
      title: '作者自稿改编',
      source: localSource,
      chapters,
    });
    expect(project.sources[0].access).toBe('owned');
    expect(project.sources[0].usageMode).toBe('fulltext-import');
    expect(store.getStoryChapter('writer', project.id, project.chapters[0].id).content)
      .toContain('作者自己写的正文');
  });
});

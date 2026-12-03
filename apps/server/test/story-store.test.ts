import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-story-store-'));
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

describe('story store', () => {
  it('creates a project, persists a chapter and restores it after reload', () => {
    const created = store.createStoryProject('guest', {
      title: '潮汐来信',
      kind: 'long-novel',
      genre: '悬疑',
    });
    const first = created.chapters[0];

    const saved = store.saveStoryChapter('guest', created.id, first.id, {
      title: '第一章 退潮',
      content: '雨停以后，林砚第一次看见那张船票。',
      expectedRevision: created.revision,
    });

    expect(saved.project.revision).toBe(created.revision + 1);
    expect(saved.project.chapters[0]).toEqual(expect.objectContaining({
      title: '第一章 退潮',
      wordCount: 17,
    }));

    const restored = store.getStoryChapter('guest', created.id, first.id);
    expect(restored.content).toContain('林砚');
    expect(store.listStoryProjects('guest')).toHaveLength(1);
  });

  it('rejects stale chapter writes with a revision conflict', () => {
    const project = store.createStoryProject('guest', {
      title: '并发测试',
      kind: 'short-story',
    });
    const chapter = project.chapters[0];
    store.saveStoryChapter('guest', project.id, chapter.id, {
      content: '第一次保存',
      expectedRevision: project.revision,
    });

    expect(() => store.saveStoryChapter('guest', project.id, chapter.id, {
      content: '过期保存',
      expectedRevision: project.revision,
    })).toThrowError(/STORY_PROJECT_CONFLICT/);
  });

  it('adds and deletes chapters without removing the final chapter', () => {
    const project = store.createStoryProject('guest', {
      title: '章节测试',
      kind: 'long-novel',
    });
    const added = store.addStoryChapter('guest', project.id, project.revision);
    expect(added.project.chapters).toHaveLength(2);

    const deleted = store.deleteStoryChapter(
      'guest',
      project.id,
      added.project.chapters[1].id,
      added.project.revision,
    );
    expect(deleted.chapters).toHaveLength(1);

    expect(() => store.deleteStoryChapter(
      'guest',
      project.id,
      deleted.chapters[0].id,
      deleted.revision,
    )).toThrowError(/至少保留一个章节/);
  });

  it('creates a library adaptation with licensed chapters and source mapping', () => {
    const project = store.createStoryProjectFromLibrary('guest', {
      title: '聊斋新编',
      source: {
        libraryBookId: 'classics-liaozhai',
        usageMode: 'fulltext-import',
        title: '聊斋志异',
        author: '蒲松龄',
        sourceId: 'wikisource-zh',
        sourceName: '内置公版全文',
        license: '公版文言短篇小说；篇目与版本需复核',
        access: 'public-domain',
        contentVersion: 'test-edition-v1',
      },
      chapters: [
        {
          libraryChapterId: 'chapter-kaocheng',
          title: '考城隍',
          content: '予姊丈之祖，宋公讳焘，邑廪生。',
        },
        {
          libraryChapterId: 'chapter-jiao',
          title: '耳中人',
          content: '谭晋玄，邑诸生也。笃信导引之术。',
        },
      ],
    });

    expect(project.kind).toBe('library-adaptation');
    expect(project.chapters).toHaveLength(2);
    expect(project.sources[0]).toEqual(expect.objectContaining({
      libraryBookId: 'classics-liaozhai',
      usageMode: 'fulltext-import',
      access: 'public-domain',
      contentVersion: 'test-edition-v1',
    }));
    expect(project.sources[0].importedChapterIds).toEqual(project.chapters.map((chapter) => chapter.id));
    expect(project.chapters[0].libraryChapterRef).toEqual(expect.objectContaining({
      libraryChapterId: 'chapter-kaocheng',
      libraryChapterTitle: '考城隍',
    }));
    expect(store.getStoryChapter('guest', project.id, project.chapters[0].id).content).toContain('宋公');
  });

  it('blocks full-text imports from platform-locked sources', () => {
    expect(() => store.createStoryProjectFromLibrary('guest', {
      title: '平台书改编',
      source: {
        libraryBookId: 'fanqie-platform-book',
        usageMode: 'fulltext-import',
        title: '平台作品',
        author: '平台作者',
        sourceId: 'fanqie-official',
        sourceName: '番茄小说',
        license: '官方授权平台；账号与付费范围以平台为准',
        access: 'platform',
      },
      chapters: [
        { title: '第一章', content: '不应写入项目的平台正文。' },
      ],
    })).toThrowError(/平台锁定内容只能建立参考链接/);
  });

  it('publishes an immutable library revision after explicit rights confirmation', () => {
    const project = store.createStoryProject('guest', {
      title: '潮汐来信',
      kind: 'long-novel',
    });
    const chapter = project.chapters[0];
    const saved = store.saveStoryChapter('guest', project.id, chapter.id, {
      title: '第一章 退潮',
      content: '雨停以后，林砚第一次看见那张船票。',
      expectedRevision: project.revision,
    });

    const first = store.publishStoryProject('guest', project.id, {
      expectedRevision: saved.project.revision,
      title: '潮汐来信',
      synopsis: '一封来自退潮线的信，把两个人重新拉回旧码头。',
      tags: ['悬疑', '都市'],
      visibility: 'public',
      rightsDeclaration: {
        confirmedByUser: true,
        basis: 'original',
      },
      allowDerivativeAdaptation: true,
    });

    expect(first.publication).toEqual(expect.objectContaining({
      libraryBookId: expect.stringContaining('library-'),
      revision: 1,
      sourceRevision: saved.project.revision,
      visibility: 'public',
      status: 'published',
    }));
    expect(first.chapters).toHaveLength(1);
    expect(first.chapters[0].content).toContain('船票');
    expect(store.listStoryLibraryBooks('guest')[0]).toEqual(expect.objectContaining({
      publicationId: first.publication.id,
      title: '潮汐来信',
      visibility: 'public',
    }));

    const savedAgain = store.saveStoryChapter('guest', project.id, chapter.id, {
      content: '雨停以后，林砚第二次看见那张船票。',
      expectedRevision: saved.project.revision + 1,
    });
    const second = store.publishStoryProject('guest', project.id, {
      expectedRevision: savedAgain.project.revision,
      title: '潮汐来信',
      synopsis: '一封来自退潮线的信，把两个人重新拉回旧码头。',
      tags: ['悬疑', '都市'],
      visibility: 'unlisted',
      rightsDeclaration: {
        confirmedByUser: true,
        basis: 'original',
      },
      allowDerivativeAdaptation: false,
    });

    expect(second.publication.revision).toBe(2);
    expect(store.getPublishedStoryBook('guest', first.publication.id).chapters[0].content)
      .toContain('第一次');
    expect(store.getPublishedStoryBook('guest', second.publication.id).chapters[0].content)
      .toContain('第二次');
  });

  it('rejects publishing without confirmed rights or readable chapters', () => {
    const project = store.createStoryProject('guest', {
      title: '空稿',
      kind: 'short-story',
    });

    expect(() => store.publishStoryProject('guest', project.id, {
      expectedRevision: project.revision,
      title: '空稿',
      synopsis: '尚未写出正文。',
      tags: [],
      visibility: 'private',
      rightsDeclaration: {
        confirmedByUser: false,
        basis: 'original',
      },
      allowDerivativeAdaptation: false,
    })).toThrowError(/必须确认原创或授权声明/);

    expect(() => store.publishStoryProject('guest', project.id, {
      expectedRevision: project.revision,
      title: '空稿',
      synopsis: '尚未写出正文。',
      tags: [],
      visibility: 'private',
      rightsDeclaration: {
        confirmedByUser: true,
        basis: 'original',
      },
      allowDerivativeAdaptation: false,
    })).toThrowError(/至少需要一个非空章节/);
  });

  it('creates a ready-to-write default example project', () => {
    const project = store.createStoryProjectFromExample('guest', 'tide-letter');

    expect(project.title).toBe('潮汐来信');
    expect(project.brief.genre).toBe('悬疑');
    expect(project.chapters).toHaveLength(2);
    expect(project.chapters[1]).toEqual(expect.objectContaining({
      title: '第二章 第七码头',
      status: 'planned',
      wordCount: 0,
    }));
    expect(store.getStoryChapter('guest', project.id, project.chapters[0].id).content)
      .toContain('七天后，不要让灯塔熄灭');
  });
});

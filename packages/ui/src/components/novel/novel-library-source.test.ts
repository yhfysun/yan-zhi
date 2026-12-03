import { describe, expect, it } from 'vitest';
import type { LearningV2ReadingEntry } from '@yan-zhi/shared';
import {
  builtinBookToStoryChapters,
  readingEntryToNovelSourceCandidate,
} from './novel-library-source';

const BASE_ENTRY: LearningV2ReadingEntry = {
  id: 'classics-liaozhai',
  title: '聊斋志异',
  author: '蒲松龄',
  category: 'zhiguai',
  sourceId: 'wikisource-zh',
  sourceName: '内置公版全文',
  url: 'https://zh.wikisource.org/wiki/%E8%81%8A%E9%BD%8B%E5%BF%97%E7%95%B0',
  license: '公版文言短篇小说；篇目与版本需复核',
  description: '适合按篇精读。',
  collections: ['adult'],
  subjects: ['culture'],
  readingMode: 'builtin',
  language: 'zh-Hant',
  assetKey: 'liaozhai',
  annotations: [],
  edition: '内置离线校读版',
};

describe('novel library source adapter', () => {
  it('maps a built-in public-domain full text to an importable story source', () => {
    const candidate = readingEntryToNovelSourceCandidate(BASE_ENTRY);

    expect(candidate).toMatchObject({
      id: 'classics-liaozhai',
      title: '聊斋志异',
      sourceName: '内置公版全文',
      access: 'public-domain',
      usageMode: 'fulltext-import',
      canImport: true,
      assetKey: 'liaozhai',
    });
  });

  it('keeps an official platform entry as a reference-only source', () => {
    const candidate = readingEntryToNovelSourceCandidate({
      ...BASE_ENTRY,
      id: 'web-fanqie',
      title: '番茄小说官方书库',
      category: 'web-novel',
      sourceId: 'fanqie-official',
      sourceName: '番茄小说',
      readingMode: 'platform',
      assetKey: undefined,
    });

    expect(candidate).toMatchObject({
      access: 'platform',
      usageMode: 'reference-only',
      canImport: false,
    });
  });

  it('turns a built-in book asset into chapter drafts with stable metadata', () => {
    const chapters = builtinBookToStoryChapters({
      id: 'liaozhai',
      title: '聊斋志异',
      author: '蒲松龄',
      language: 'zh-Hant',
      source: '中文维基文库',
      license: '公版',
      chapterCount: 2,
      chapters: [
        { title: '考城隍', paragraphs: ['予姊丈之祖，宋公讳焘。', '公力疾乘马。'] },
        { title: '耳中人', paragraphs: ['谭晋玄，邑诸生也。'] },
      ],
    });

    expect(chapters).toEqual([
      {
        libraryChapterId: 'liaozhai:1',
        title: '考城隍',
        content: '予姊丈之祖，宋公讳焘。\n\n公力疾乘马。',
      },
      {
        libraryChapterId: 'liaozhai:2',
        title: '耳中人',
        content: '谭晋玄，邑诸生也。',
      },
    ]);
  });
});

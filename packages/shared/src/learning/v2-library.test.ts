import { describe, expect, it } from 'vitest';
import {
  LEARNING_V2_READING_CATEGORIES,
  LEARNING_V2_READING_COLLECTIONS,
  getLearningV2BookSources,
  getLearningV2ReadingCatalog,
  getLearningV2ReadingForSubject,
  getLearningV2SubjectReadingCounts,
} from './v2-library.js';

describe('Learning V2 reading library', () => {
  it('covers literature, science, everyday knowledge, superlatives and trivia', () => {
    expect(LEARNING_V2_READING_CATEGORIES.map((category) => category.key)).toEqual([
      'classics',
      'zhiguai',
      'web-novel',
      'comics',
      'science',
      'common-sense',
      'world-records',
      'trivia',
      'course',
    ]);
    expect(new Set(getLearningV2ReadingCatalog().map((entry) => entry.category))).toEqual(
      new Set(['classics', 'zhiguai', 'web-novel', 'comics', 'science', 'common-sense', 'world-records', 'trivia', 'course']),
    );
  });

  it('keeps every built-in source https, licensed and referenced by the catalog', () => {
    const sources = getLearningV2BookSources();
    const sourceIds = new Set(sources.map((source) => source.id));

    expect(sources.length).toBeGreaterThanOrEqual(18);
    expect(new Set(sourceIds).size).toBe(sources.length);
    for (const source of sources) {
      expect(source.url, source.name).toMatch(/^https:\/\//);
      expect(source.license.trim(), source.name).not.toBe('');
      expect(source.description.trim(), source.name).not.toBe('');
    }
    for (const entry of getLearningV2ReadingCatalog()) {
      expect(sourceIds.has(entry.sourceId), entry.title).toBe(true);
      expect(entry.url).toMatch(/^https:\/\//);
      expect(entry.license.trim(), entry.title).not.toBe('');
    }
  });

  it('only lists official network novel platforms as authorized reading entries', () => {
    const officialHosts = new Set([
      'fanqienovel.com',
      'www.qidian.com',
      'www.qimao.com',
      'www.jjwxc.net',
    ]);
    const networkSources = getLearningV2BookSources()
      .filter((source) => source.category === 'web-novel');

    expect(networkSources.length).toBeGreaterThanOrEqual(4);
    for (const source of networkSources) {
      expect(source.access, source.name).toBe('authorized-platform');
      expect(officialHosts.has(new URL(source.url).hostname), source.name).toBe(true);
    }
  });

  it('curates youth, adult and subject reading lists across all learning subjects', () => {
    const catalog = getLearningV2ReadingCatalog();
    const collectionKeys = LEARNING_V2_READING_COLLECTIONS.map((collection) => collection.key);
    const subjectKeys = new Set(catalog.flatMap((entry) => entry.subjects));

    expect(collectionKeys).toEqual(expect.arrayContaining(['youth', 'adult', 'subject']));
    expect(catalog.filter((entry) => entry.collections.includes('youth')).length).toBeGreaterThanOrEqual(10);
    expect(catalog.filter((entry) => entry.collections.includes('adult')).length).toBeGreaterThanOrEqual(10);
    expect(subjectKeys).toEqual(new Set([
      'party', 'politics', 'economics', 'military', 'history', 'calligraphy',
      'memory', 'thinking', 'math', 'physics', 'schools', 'english', 'japanese',
      'soft', 'security', 'culture', 'music', 'zhouyi', 'divination',
    ]));
  });

  it('ships built-in, annotated full-text editions instead of source-only cards', () => {
    const catalog = getLearningV2ReadingCatalog();
    const builtin = catalog.filter((entry) => entry.readingMode === 'builtin');

    expect(builtin.length).toBeGreaterThanOrEqual(10);
    expect(builtin.some((entry) => entry.language === 'zh-Hant')).toBe(true);
    expect(builtin.some((entry) => entry.language === 'en')).toBe(true);
    expect(builtin.every((entry) => !!entry.assetKey)).toBe(true);
    expect(builtin.every((entry) => entry.annotations.length > 0)).toBe(true);
  });

  it('joins the library catalog to subjects both directions (教案↔馆藏 closed loop)', () => {
    const forSchools = getLearningV2ReadingForSubject('schools');
    expect(forSchools.length).toBeGreaterThanOrEqual(1);
    expect(forSchools.every((entry) => entry.subjects.includes('schools'))).toBe(true);
    // 新入库的公版原典应能在对应科目里被检索到
    expect(forSchools.some((entry) => entry.id === 'classics-analects')).toBe(true);
    expect(getLearningV2ReadingForSubject('  ').length).toBe(0);
    expect(getLearningV2ReadingForSubject('no-such-subject').length).toBe(0);
    const limitOne = getLearningV2ReadingForSubject('culture', 1);
    expect(limitOne.length).toBeLessThanOrEqual(1);

    const counts = getLearningV2SubjectReadingCounts();
    const total = getLearningV2ReadingCatalog().reduce((sum, entry) => sum + entry.subjects.length, 0);
    expect(Object.values(counts).reduce((sum, n) => sum + n, 0)).toBe(total);
    expect(counts.schools).toBe(forSchools.length);

    // 蒙学韵文/正史扩充应挂到对应科目，供"本科目延伸书单"反查
    const forCalligraphy = getLearningV2ReadingForSubject('calligraphy').map((e) => e.id);
    expect(forCalligraphy).toContain('mengxue-shenglv');
    expect(forCalligraphy).toContain('mengxue-qianziwen');
    expect(forCalligraphy).toContain('mengxue-liweng');
    const forHistory = getLearningV2ReadingForSubject('history').map((e) => e.id);
    expect(forHistory).toContain('classics-shiji');
    expect(forHistory).toContain('classics-zizhitongjian');
    expect(forHistory).toContain('classics-sanguozhi');
    const forThinking = getLearningV2ReadingForSubject('thinking').map((e) => e.id);
    expect(forThinking).toContain('classics-gongsunlong');
  });
});

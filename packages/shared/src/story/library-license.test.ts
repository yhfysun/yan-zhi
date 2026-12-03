import { describe, expect, it } from 'vitest';
import {
  fingerprintStoryImportChapters,
  isOwnedLocalLibraryBookId,
  resolveCatalogStoryLibraryCapability,
} from './library-license.js';

describe('story library license capability', () => {
  it('allows only builtin public-domain catalog entries to import text', () => {
    const builtin = resolveCatalogStoryLibraryCapability('zhiguai-liaozhai');
    expect(builtin).toEqual(expect.objectContaining({
      recognized: true,
      access: 'public-domain',
      canImport: true,
      sourceId: 'wikisource-zh',
      sourceName: '内置公版全文',
    }));
    expect(builtin.usageModes).toEqual(['fulltext-import', 'excerpt-import', 'reference-only']);
  });

  it('always downgrades platform and unknown entries to reference only', () => {
    const platform = resolveCatalogStoryLibraryCapability('web-fanqie');
    expect(platform.canImport).toBe(false);
    expect(platform.access).toBe('platform');
    expect(platform.usageModes).toEqual(['reference-only']);

    const unknown = resolveCatalogStoryLibraryCapability('秘密付费书');
    expect(unknown.recognized).toBe(false);
    expect(unknown.canImport).toBe(false);
  });

  it('separates local owned ids from catalog ids', () => {
    expect(isOwnedLocalLibraryBookId('import-local-manuscript')).toBe(true);
    expect(isOwnedLocalLibraryBookId('zhiguai-liaozhai')).toBe(false);
    expect(isOwnedLocalLibraryBookId('import-x')).toBe(false);
  });

  it('computes a stable fingerprint for the same chapters', () => {
    const chapters = [
      { title: '第一章', content: '同一段正文。' },
      { title: '第二章', content: '另一段正文。' },
    ];
    const fingerprint = fingerprintStoryImportChapters(chapters);
    expect(fingerprint).toMatch(/^[0-9a-f]{16}$/u);
    expect(fingerprintStoryImportChapters(chapters)).toBe(fingerprint);
    expect(fingerprintStoryImportChapters([{ title: '第一章', content: '不同正文。' }, chapters[1]]))
      .not.toBe(fingerprint);
  });
});

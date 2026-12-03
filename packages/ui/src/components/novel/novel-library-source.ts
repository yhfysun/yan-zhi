import {
  getLearningV2BookSources,
  type LearningV2ReadingCategoryKey,
  type LearningV2ReadingEntry,
  type StoryLibraryAccess,
  type StoryLibraryImportChapterInput,
  type StoryLibraryUsageMode,
} from '@yan-zhi/shared';
import type { BuiltinBookAsset } from '../../assets/learning-library/book-assets.generated';

export interface NovelSourceCandidate {
  id: string;
  title: string;
  author: string;
  description: string;
  category: LearningV2ReadingCategoryKey;
  sourceId: string;
  sourceName: string;
  sourceUrl: string;
  license: string;
  access: StoryLibraryAccess;
  usageMode: StoryLibraryUsageMode;
  canImport: boolean;
  assetKey?: string;
}

export function readingEntryToNovelSourceCandidate(entry: LearningV2ReadingEntry): NovelSourceCandidate {
  const source = getLearningV2BookSources().find((item) => item.id === entry.sourceId);
  const access: StoryLibraryAccess = entry.readingMode === 'builtin'
    ? 'public-domain'
    : source?.access === 'public-domain'
      ? 'public-domain'
      : 'platform';
  const canImport = entry.readingMode === 'builtin' && !!entry.assetKey;
  return {
    id: entry.id,
    title: entry.title,
    author: entry.author,
    description: entry.description,
    category: entry.category,
    sourceId: entry.sourceId,
    sourceName: entry.sourceName,
    sourceUrl: entry.url,
    license: entry.license,
    access,
    usageMode: canImport ? 'fulltext-import' : 'reference-only',
    canImport,
    ...(entry.assetKey ? { assetKey: entry.assetKey } : {}),
  };
}

export function builtinBookToStoryChapters(asset: BuiltinBookAsset): StoryLibraryImportChapterInput[] {
  return asset.chapters.map((chapter, index) => ({
    libraryChapterId: `${asset.id}:${index + 1}`,
    title: chapter.title,
    content: chapter.paragraphs
      .map((paragraph) => String(paragraph || '').trim())
      .filter(Boolean)
      .join('\n\n'),
  }));
}

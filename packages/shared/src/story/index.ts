export const STORY_PROJECT_VERSION = 1 as const;

export type StoryProjectKind =
  | 'long-novel'
  | 'short-story'
  | 'imported-novel'
  | 'library-adaptation';

export type StoryProjectStatus = 'draft' | 'writing' | 'paused' | 'completed';
export type StoryChapterStatus = 'planned' | 'draft' | 'review' | 'approved' | 'needs-revision' | 'settled';
export type StoryLibraryUsageMode = 'fulltext-import' | 'excerpt-import' | 'reference-only';
export type StoryLibraryAccess = 'public-domain' | 'open-license' | 'owned' | 'authorized' | 'platform';
export type StoryLibrarySyncStatus = 'linked' | 'outdated' | 'conflict' | 'reference-only';
export type StoryLibraryVisibility = 'private' | 'unlisted' | 'public';
export type StoryPublicationStatus = 'draft' | 'review' | 'published' | 'unpublished' | 'failed';
export type StoryRightsBasis = 'original' | 'public-domain' | 'authorized-adaptation';

export interface StoryLibraryChapterRef {
  libraryChapterId: string;
  libraryChapterTitle: string;
  libraryContentHash?: string;
  importedAt: number;
}

export interface StoryChapterMeta {
  id: string;
  no: number;
  title: string;
  status: StoryChapterStatus;
  wordCount: number;
  createdAt: number;
  updatedAt: number;
  libraryChapterRef?: StoryLibraryChapterRef;
}

export interface StoryChapter extends StoryChapterMeta {
  content: string;
}

export interface StoryBrief {
  logline: string;
  genre: string;
  audience: string;
  platform: string;
  language: 'zh' | 'en';
  targetChapters: number;
  targetChapterWords: number;
  taboos: string[];
}

export interface StoryControls {
  authorIntent: string;
  currentFocus: string;
}

export interface StoryBible {
  premise: string;
  themes: string[];
  rules: string[];
}

export interface StoryOutlineNode {
  id: string;
  no: number;
  title: string;
  summary: string;
}

export interface StoryLibrarySourceLink {
  id: string;
  libraryBookId: string;
  usageMode: StoryLibraryUsageMode;
  title: string;
  author: string;
  sourceId?: string;
  sourceName: string;
  sourceUrl?: string;
  license: string;
  access: StoryLibraryAccess;
  contentVersion?: string;
  contentHash?: string;
  syncStatus?: StoryLibrarySyncStatus;
  importedChapterIds: string[];
  createdAt: number;
  lastSyncedAt?: number;
}

export interface StoryLibraryPublication {
  id: string;
  libraryBookId: string;
  revision: number;
  sourceRevision: number;
  visibility: StoryLibraryVisibility;
  status: StoryPublicationStatus;
  title: string;
  synopsis: string;
  tags: string[];
  author: string;
  coverAssetId?: string;
  rightsDeclaration: StoryRightsDeclaration;
  allowDerivativeAdaptation: boolean;
  publishedAt?: number;
  updatedAt: number;
}

export interface StoryRightsDeclaration {
  confirmedByUser: boolean;
  basis: StoryRightsBasis;
  note?: string;
}

export interface StoryPublishedChapter {
  id: string;
  no: number;
  title: string;
  content: string;
  wordCount: number;
}

export interface StoryLibraryBookSnapshot {
  publication: StoryLibraryPublication;
  projectId: string;
  chapters: StoryPublishedChapter[];
}

export interface StoryLibraryBookSummary {
  publicationId: string;
  libraryBookId: string;
  projectId: string;
  title: string;
  synopsis: string;
  author: string;
  tags: string[];
  visibility: StoryLibraryVisibility;
  revision: number;
  sourceRevision: number;
  chapterCount: number;
  wordCount: number;
  publishedAt?: number;
  updatedAt: number;
}

export interface StoryProject {
  version: typeof STORY_PROJECT_VERSION;
  id: string;
  title: string;
  kind: StoryProjectKind;
  status: StoryProjectStatus;
  revision: number;
  brief: StoryBrief;
  controls: StoryControls;
  bible: StoryBible;
  outline: StoryOutlineNode[];
  chapters: StoryChapterMeta[];
  selectedChapterId: string;
  sources: StoryLibrarySourceLink[];
  publication?: StoryLibraryPublication;
  createdAt: number;
  updatedAt: number;
}

export interface NewStoryProjectInput {
  title: string;
  kind?: StoryProjectKind;
  genre?: string;
  logline?: string;
  audience?: string;
  platform?: string;
  language?: 'zh' | 'en';
  targetChapters?: number;
  targetChapterWords?: number;
}

export interface SaveStoryChapterInput {
  title?: string;
  content: string;
  status?: StoryChapterStatus;
  expectedRevision: number;
}

export interface StoryLibraryImportSourceInput {
  libraryBookId: string;
  usageMode: StoryLibraryUsageMode;
  title: string;
  author: string;
  sourceId?: string;
  sourceName: string;
  sourceUrl?: string;
  license: string;
  access: StoryLibraryAccess;
  contentVersion?: string;
}

export interface StoryLibraryImportChapterInput {
  libraryChapterId?: string;
  title: string;
  content: string;
}

export interface CreateStoryProjectFromLibraryInput {
  title: string;
  genre?: string;
  logline?: string;
  source: StoryLibraryImportSourceInput;
  chapters: StoryLibraryImportChapterInput[];
}

export interface PublishStoryProjectInput {
  expectedRevision: number;
  title: string;
  synopsis: string;
  author?: string;
  tags: string[];
  visibility: StoryLibraryVisibility;
  rightsDeclaration: StoryRightsDeclaration;
  allowDerivativeAdaptation: boolean;
  coverAssetId?: string;
}

export interface StoryChapterSaveResult {
  project: StoryProject;
  chapter: StoryChapter;
}

type StoryProjectNormalizationInput = Partial<Omit<
  StoryProject,
  'brief' | 'controls' | 'bible' | 'outline' | 'chapters' | 'sources' | 'publication'
>> & {
  brief?: Partial<StoryBrief>;
  controls?: Partial<StoryControls>;
  bible?: Partial<StoryBible>;
  outline?: Array<Partial<StoryOutlineNode>>;
  chapters?: Array<Partial<StoryChapterMeta>>;
  sources?: Array<Partial<StoryLibrarySourceLink>>;
  publication?: Partial<StoryLibraryPublication>;
};

const KIND_VALUES = new Set<StoryProjectKind>([
  'long-novel',
  'short-story',
  'imported-novel',
  'library-adaptation',
]);
const PROJECT_STATUS_VALUES = new Set<StoryProjectStatus>([
  'draft',
  'writing',
  'paused',
  'completed',
]);
const CHAPTER_STATUS_VALUES = new Set<StoryChapterStatus>([
  'planned',
  'draft',
  'review',
  'approved',
  'needs-revision',
  'settled',
]);
const LIBRARY_USAGE_VALUES = new Set<StoryLibraryUsageMode>([
  'fulltext-import',
  'excerpt-import',
  'reference-only',
]);
const LIBRARY_ACCESS_VALUES = new Set<StoryLibraryAccess>([
  'public-domain',
  'open-license',
  'owned',
  'authorized',
  'platform',
]);
const LIBRARY_SYNC_VALUES = new Set<StoryLibrarySyncStatus>([
  'linked',
  'outdated',
  'conflict',
  'reference-only',
]);
const LIBRARY_VISIBILITY_VALUES = new Set<StoryLibraryVisibility>([
  'private',
  'unlisted',
  'public',
]);
const RIGHTS_BASIS_VALUES = new Set<StoryRightsBasis>([
  'original',
  'public-domain',
  'authorized-adaptation',
]);

function text(value: unknown, fallback = '', max = 20_000): string {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return (normalized || fallback).slice(0, max);
}

function integer(value: unknown, fallback: number, min = 0, max = 1_000_000): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function timestamp(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : fallback;
}

function stringList(value: unknown, maxItems = 40, maxLength = 500): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => text(item, '', maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

function makeId(prefix: string): string {
  const randomId = globalThis.crypto?.randomUUID?.();
  return `${prefix}-${randomId || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`}`;
}

export function countStoryTextLength(content: string): number {
  return content.replace(/\s+/gu, '').length;
}

function normalizeLibraryChapterRef(
  input: Partial<StoryLibraryChapterRef> | null | undefined,
  now: number,
): StoryLibraryChapterRef | undefined {
  const libraryChapterId = text(input?.libraryChapterId, '', 180);
  if (!libraryChapterId) return undefined;
  return {
    libraryChapterId,
    libraryChapterTitle: text(input?.libraryChapterTitle, libraryChapterId, 240),
    ...(text(input?.libraryContentHash, '', 160)
      ? { libraryContentHash: text(input?.libraryContentHash, '', 160) }
      : {}),
    importedAt: timestamp(input?.importedAt, now),
  };
}

function normalizeChapter(input: Partial<StoryChapterMeta>, index: number, now: number): StoryChapterMeta {
  const no = integer(input.no, index + 1, 1, 100_000);
  const status = CHAPTER_STATUS_VALUES.has(input.status as StoryChapterStatus)
    ? input.status as StoryChapterStatus
    : 'draft';
  const libraryChapterRef = normalizeLibraryChapterRef(input.libraryChapterRef, now);
  return {
    id: text(input.id, makeId('chapter'), 120),
    no,
    title: text(input.title, `第${no}章`, 240),
    status,
    wordCount: integer(input.wordCount, 0),
    createdAt: timestamp(input.createdAt, now),
    updatedAt: timestamp(input.updatedAt, now),
    ...(libraryChapterRef ? { libraryChapterRef } : {}),
  };
}

function normalizeSource(input: Partial<StoryLibrarySourceLink>, now: number): StoryLibrarySourceLink | null {
  const libraryBookId = text(input.libraryBookId, '', 180);
  const title = text(input.title, '', 240);
  if (!libraryBookId || !title) return null;
  return {
    id: text(input.id, makeId('source'), 120),
    libraryBookId,
    usageMode: LIBRARY_USAGE_VALUES.has(input.usageMode as StoryLibraryUsageMode)
      ? input.usageMode as StoryLibraryUsageMode
      : 'reference-only',
    title,
    author: text(input.author, '', 160),
    ...(text(input.sourceId, '', 160) ? { sourceId: text(input.sourceId, '', 160) } : {}),
    sourceName: text(input.sourceName, '图书馆', 180),
    ...(text(input.sourceUrl, '', 2_000) ? { sourceUrl: text(input.sourceUrl, '', 2_000) } : {}),
    license: text(input.license, '来源许可待确认', 1_000),
    access: LIBRARY_ACCESS_VALUES.has(input.access as StoryLibraryAccess)
      ? input.access as StoryLibraryAccess
      : 'platform',
    ...(text(input.contentVersion, '', 200) ? { contentVersion: text(input.contentVersion, '', 200) } : {}),
    ...(text(input.contentHash, '', 160) ? { contentHash: text(input.contentHash, '', 160) } : {}),
    syncStatus: LIBRARY_SYNC_VALUES.has(input.syncStatus as StoryLibrarySyncStatus)
      ? input.syncStatus as StoryLibrarySyncStatus
      : 'linked',
    importedChapterIds: stringList(input.importedChapterIds, 10_000, 120),
    createdAt: timestamp(input.createdAt, now),
    ...(timestamp(input.lastSyncedAt, 0) ? { lastSyncedAt: timestamp(input.lastSyncedAt, now) } : {}),
  };
}

export function normalizeStoryProject(input: StoryProjectNormalizationInput | null | undefined): StoryProject | null {
  if (!input || typeof input !== 'object') return null;
  const title = text(input.title, '', 240);
  if (!title) return null;

  const now = Date.now();
  const rawChapters = Array.isArray(input.chapters) ? input.chapters : [];
  const chapters = rawChapters
    .map((chapter, index) => normalizeChapter(chapter, index, now))
    .sort((left, right) => left.no - right.no || left.id.localeCompare(right.id))
    .slice(0, 100_000);
  if (chapters.length === 0) {
    chapters.push(normalizeChapter({ no: 1, title: '第一章', status: 'draft' }, 0, now));
  }

  const brief: Partial<StoryBrief> = input.brief ?? {};
  const controls: Partial<StoryControls> = input.controls ?? {};
  const bible: Partial<StoryBible> = input.bible ?? {};
  const sources = Array.isArray(input.sources)
    ? input.sources
      .map((source) => normalizeSource(source, now))
      .filter((source): source is StoryLibrarySourceLink => !!source)
      .slice(0, 100)
    : [];
  const publication = input.publication
    && text(input.publication.id, '', 120)
    && text(input.publication.libraryBookId, '', 180)
    && text(input.publication.title, title, 240)
    ? {
      id: text(input.publication.id, '', 120),
      libraryBookId: text(input.publication.libraryBookId, '', 180),
      revision: integer(input.publication.revision, 1, 1),
      sourceRevision: integer(input.publication.sourceRevision, 1, 1),
      visibility: LIBRARY_VISIBILITY_VALUES.has(input.publication.visibility as StoryLibraryVisibility)
        ? input.publication.visibility as StoryLibraryVisibility
        : 'private',
      status: ['draft', 'review', 'published', 'unpublished', 'failed'].includes(input.publication.status as string)
        ? input.publication.status as StoryLibraryPublication['status']
        : 'draft',
      title: text(input.publication.title, title, 240),
      synopsis: text(input.publication.synopsis, '', 20_000),
      tags: stringList(input.publication.tags, 20, 60),
      author: text(input.publication.author, '本机作者', 160),
      ...(text(input.publication.coverAssetId, '', 160)
        ? { coverAssetId: text(input.publication.coverAssetId, '', 160) }
        : {}),
      rightsDeclaration: {
        confirmedByUser: input.publication.rightsDeclaration?.confirmedByUser === true,
        basis: RIGHTS_BASIS_VALUES.has(input.publication.rightsDeclaration?.basis as StoryRightsBasis)
          ? input.publication.rightsDeclaration?.basis as StoryRightsBasis
          : 'original',
        ...(text(input.publication.rightsDeclaration?.note, '', 2_000)
          ? { note: text(input.publication.rightsDeclaration?.note, '', 2_000) }
          : {}),
      },
      allowDerivativeAdaptation: input.publication.allowDerivativeAdaptation === true,
      ...(timestamp(input.publication.publishedAt, 0)
        ? { publishedAt: timestamp(input.publication.publishedAt, now) }
        : {}),
      updatedAt: timestamp(input.publication.updatedAt, now),
    } satisfies StoryLibraryPublication
    : undefined;

  const selectedChapterId = chapters.some((chapter) => chapter.id === input.selectedChapterId)
    ? String(input.selectedChapterId)
    : chapters[0].id;

  return {
    version: STORY_PROJECT_VERSION,
    id: text(input.id, makeId('story'), 120),
    title,
    kind: KIND_VALUES.has(input.kind as StoryProjectKind)
      ? input.kind as StoryProjectKind
      : 'long-novel',
    status: PROJECT_STATUS_VALUES.has(input.status as StoryProjectStatus)
      ? input.status as StoryProjectStatus
      : 'draft',
    revision: integer(input.revision, 1, 1, 1_000_000_000),
    brief: {
      logline: text(brief.logline, '', 4_000),
      genre: text(brief.genre, '剧情', 80),
      audience: text(brief.audience, '成年读者', 100),
      platform: text(brief.platform, '', 100),
      language: brief.language === 'en' ? 'en' : 'zh',
      targetChapters: integer(brief.targetChapters, 32, 1, 100_000),
      targetChapterWords: integer(brief.targetChapterWords, 3_500, 100, 100_000),
      taboos: stringList(brief.taboos, 100, 1_000),
    },
    controls: {
      authorIntent: text(controls.authorIntent, '', 20_000),
      currentFocus: text(controls.currentFocus, '', 20_000),
    },
    bible: {
      premise: text(bible.premise, brief.logline || '', 20_000),
      themes: stringList(bible.themes, 50, 200),
      rules: stringList(bible.rules, 100, 1_000),
    },
    outline: Array.isArray(input.outline)
      ? input.outline
        .map((node, index) => ({
          id: text(node?.id, makeId('outline'), 120),
          no: integer(node?.no, index + 1, 1, 100_000),
          title: text(node?.title, `第${index + 1}卷`, 240),
          summary: text(node?.summary, '', 20_000),
        }))
        .sort((left, right) => left.no - right.no)
        .slice(0, 2_000)
      : [],
    chapters,
    selectedChapterId,
    sources,
    ...(publication ? { publication } : {}),
    createdAt: timestamp(input.createdAt, now),
    updatedAt: timestamp(input.updatedAt, now),
  };
}

export function createBlankStoryProject(input: NewStoryProjectInput): StoryProject {
  const now = Date.now();
  const no = 1;
  const chapter = normalizeChapter({
    id: makeId('chapter'),
    no,
    title: '第一章',
    status: 'draft',
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  }, 0, now);

  return normalizeStoryProject({
    id: makeId('story'),
    title: input.title,
    kind: input.kind || 'long-novel',
    status: 'draft',
    revision: 1,
    brief: {
      logline: input.logline || '',
      genre: input.genre || '剧情',
      audience: input.audience || '成年读者',
      platform: input.platform || '',
      language: input.language || 'zh',
      targetChapters: input.targetChapters || 32,
      targetChapterWords: input.targetChapterWords || 3_500,
      taboos: [],
    },
    controls: {
      authorIntent: '',
      currentFocus: '',
    },
    bible: {
      premise: input.logline || '',
      themes: [],
      rules: [],
    },
    outline: [],
    chapters: [chapter],
    selectedChapterId: chapter.id,
    sources: [],
    createdAt: now,
    updatedAt: now,
  }) as StoryProject;
}

export * from './examples.js';
export * from './library-license.js';

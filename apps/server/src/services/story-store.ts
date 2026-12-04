import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  countStoryTextLength,
  createBlankStoryProject,
  fingerprintStoryImportChapters,
  getStoryExampleDefinition,
  isOwnedLocalLibraryBookId,
  normalizeStoryProject,
  resolveCatalogStoryLibraryCapability,
  type CreateStoryProjectFromLibraryInput,
  type NewStoryProjectInput,
  type PublishStoryProjectInput,
  type SaveStoryChapterInput,
  type StoryChapterVersion,
  type StoryChapter,
  type StoryChapterMeta,
  type StoryChapterSaveResult,
  type StoryLibraryAccess,
  type StoryLibraryBookSnapshot,
  type StoryLibraryBookSummary,
  type StoryProject,
  type StoryPublishedChapter,
  type StoryLibraryUsageMode,
  type StoryFoundationBook,
  listStoryFoundationBooks as listSharedStoryFoundationBooks,
  getLearningV2ReadingCatalog,
} from '@yan-zhi/shared';
import { resolveArtifactDirFor } from '../host-bridge.js';
import { fetchFoundationChapters, type FetchedFoundationChapter } from './story-foundation-fetch.js';

const PROJECT_FILE_MAX_BYTES = 16 * 1024 * 1024;
const CHAPTER_FILE_MAX_BYTES = 4 * 1024 * 1024;
const PUBLICATION_FILE_MAX_BYTES = 32 * 1024 * 1024;

export class StoryProjectNotFoundError extends Error {
  readonly code = 'STORY_PROJECT_NOT_FOUND';
}

export class StoryChapterNotFoundError extends Error {
  readonly code = 'STORY_CHAPTER_NOT_FOUND';
}

export interface StoryChapterServerState {
  revision: number;
  title: string;
  content: string;
}

export class StoryProjectConflictError extends Error {
  readonly code = 'STORY_PROJECT_CONFLICT';

  constructor(
    expected: number,
    actual: number,
    readonly serverState?: StoryChapterServerState,
  ) {
    super(`STORY_PROJECT_CONFLICT: 期望 revision ${expected}，当前 revision ${actual}`);
  }
}

export class StoryLibraryImportNotAllowedError extends Error {
  readonly code = 'LIBRARY_IMPORT_NOT_ALLOWED';

  constructor(message: string, readonly sourceUrl?: string) {
    super(`${message}（${'LIBRARY_IMPORT_NOT_ALLOWED'}）`);
  }
}

function safeUserId(userId: string | null | undefined): string {
  const raw = String(userId || 'guest').trim() || 'guest';
  return raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 96);
}

function safeSegment(value: string, label: string): string {
  const text = String(value || '').trim();
  if (!text || text === '.' || text === '..' || /[\\/:*?"<>|\0]/u.test(text)) {
    throw new Error(`${label} 非法`);
  }
  return text.slice(0, 160);
}

function rootDir(userId?: string | null): string {
  return path.join(resolveArtifactDirFor({ category: 'intermediate' }).dir, 'story-projects', safeUserId(userId));
}

function projectDir(userId: string | null | undefined, projectId: string): string {
  return path.join(rootDir(userId), safeSegment(projectId, 'projectId'));
}

function projectFile(userId: string | null | undefined, projectId: string): string {
  return path.join(projectDir(userId, projectId), 'project.json');
}

function chapterFile(userId: string | null | undefined, projectId: string, chapterId: string): string {
  return path.join(projectDir(userId, projectId), 'chapters', `${safeSegment(chapterId, 'chapterId')}.md`);
}

function publicationFile(
  userId: string | null | undefined,
  projectId: string,
  publicationId: string,
): string {
  return path.join(
    projectDir(userId, projectId),
    'publications',
    `${safeSegment(publicationId, 'publicationId')}.json`,
  );
}

function ownedSourceFile(userId: string | null | undefined, libraryBookId: string): string {
  return path.join(
    rootDir(userId),
    'owned-sources',
    `${safeSegment(libraryBookId, 'libraryBookId')}.json`,
  );
}

function projectsRootDir(): string {
  return path.join(resolveArtifactDirFor({ category: 'intermediate' }).dir, 'story-projects');
}

function allStoryUserIds(): string[] {
  const root = projectsRootDir();
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

export type { StoryChapterVersion } from '@yan-zhi/shared';

function chapterVersionDir(
  userId: string | null | undefined,
  projectId: string,
  chapterId: string,
): string {
  return path.join(projectDir(userId, projectId), 'history', safeSegment(chapterId, 'chapterId'));
}

function chapterVersionFile(
  userId: string | null | undefined,
  projectId: string,
  chapterId: string,
  version: number,
): string {
  return path.join(chapterVersionDir(userId, projectId, chapterId), `${Math.floor(version)}.json`);
}

function atomicWrite(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

function readProjectFile(file: string): StoryProject | null {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > PROJECT_FILE_MAX_BYTES) return null;
    return normalizeStoryProject(JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<StoryProject>);
  } catch {
    return null;
  }
}

function readPublicationFile(file: string): StoryLibraryBookSnapshot | null {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > PUBLICATION_FILE_MAX_BYTES) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<StoryLibraryBookSnapshot>;
    if (!raw.publication || !Array.isArray(raw.chapters) || raw.chapters.length === 0) return null;
    const normalized = normalizeStoryProject({
      id: String(raw.projectId || 'snapshot'),
      title: String(raw.publication.title || ''),
      chapters: raw.chapters.map((chapter, index) => ({
        id: String(chapter.id || `chapter-${index + 1}`),
        no: Number(chapter.no) || index + 1,
        title: String(chapter.title || `第${index + 1}章`),
        status: 'settled',
        wordCount: Number(chapter.wordCount) || 0,
        createdAt: nowFallback(raw.publication?.updatedAt),
        updatedAt: nowFallback(raw.publication?.updatedAt),
      })),
      publication: raw.publication,
    });
    if (!normalized?.publication) return null;
    return {
      publication: normalized.publication,
      projectId: String(raw.projectId || normalized.id),
      chapters: raw.chapters.map((chapter, index) => ({
        id: String(chapter.id || `chapter-${index + 1}`),
        no: Number(chapter.no) || index + 1,
        title: String(chapter.title || normalized.chapters[index]?.title || `第${index + 1}章`),
        content: String(chapter.content || ''),
        wordCount: Number(chapter.wordCount) || normalized.chapters[index]?.wordCount || 0,
      })),
    };
  } catch {
    return null;
  }
}

function readJsonFile<T>(file: string): T | null {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > PUBLICATION_FILE_MAX_BYTES) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

function nowFallback(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : Date.now();
}

function writeProject(userId: string | null | undefined, project: StoryProject): StoryProject {
  const normalized = normalizeStoryProject(project);
  if (!normalized) throw new Error('小说项目结构非法');
  atomicWrite(projectFile(userId, normalized.id), `${JSON.stringify(normalized, null, 2)}\n`);
  return normalized;
}

function getProjectOrThrow(userId: string | null | undefined, projectId: string): StoryProject {
  const project = getStoryProject(userId, projectId);
  if (!project) throw new StoryProjectNotFoundError(`小说项目不存在: ${projectId}`);
  return project;
}

function assertRevision(project: StoryProject, expectedRevision: number): void {
  if (project.revision !== expectedRevision) {
    throw new StoryProjectConflictError(expectedRevision, project.revision);
  }
}

function chapterMeta(project: StoryProject, chapterId: string): StoryChapterMeta {
  const chapter = project.chapters.find((item) => item.id === chapterId);
  if (!chapter) throw new StoryChapterNotFoundError(`章节不存在: ${chapterId}`);
  return chapter;
}

export function listStoryProjects(userId?: string | null): StoryProject[] {
  const root = rootDir(userId);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readProjectFile(path.join(root, entry.name, 'project.json')))
    .filter((project): project is StoryProject => !!project)
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, 500);
}

export function getStoryProject(userId: string | null | undefined, projectId: string): StoryProject | null {
  return readProjectFile(projectFile(userId, projectId));
}

export function createStoryProject(
  userId: string | null | undefined,
  input: NewStoryProjectInput,
): StoryProject {
  const project = createBlankStoryProject(input);
  const firstChapter = project.chapters[0];
  atomicWrite(chapterFile(userId, project.id, firstChapter.id), '');
  return writeProject(userId, project);
}

export function createStoryProjectFromExample(
  userId: string | null | undefined,
  exampleId: string,
): StoryProject {
  const example = getStoryExampleDefinition(String(exampleId || ''));
  if (!example) throw new Error('示例作品不存在');
  const now = Date.now();
  const blank = createBlankStoryProject({
    title: example.title,
    kind: example.kind,
    genre: example.genre,
    logline: example.logline,
    targetChapters: example.targetChapters,
    targetChapterWords: example.targetChapterWords,
  });
  const chapters = example.chapters.map((chapter, index) => ({
    id: `chapter-${crypto.randomUUID()}`,
    no: index + 1,
    title: chapter.title,
    status: chapter.status,
    wordCount: countStoryTextLength(chapter.content),
    createdAt: now,
    updatedAt: now,
  }));
  const project = normalizeStoryProject({
    ...blank,
    brief: {
      ...blank.brief,
      genre: example.genre,
      logline: example.logline,
      targetChapters: example.targetChapters,
      targetChapterWords: example.targetChapterWords,
    },
    bible: {
      ...blank.bible,
      premise: example.logline,
    },
    chapters,
    selectedChapterId: chapters[0].id,
    createdAt: now,
    updatedAt: now,
  });
  if (!project) throw new Error('示例作品结构非法');
  project.chapters.forEach((chapter, index) => {
    atomicWrite(chapterFile(userId, project.id, chapter.id), example.chapters[index]?.content || '');
  });
  return writeProject(userId, project);
}

function contentHash(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

interface RegisteredOwnedSource {
  libraryBookId: string;
  title: string;
  author: string;
  contentHash: string;
  createdAt: number;
}

function readOwnedSource(userId: string | null | undefined, libraryBookId: string): RegisteredOwnedSource | null {
  try {
    const raw = JSON.parse(fs.readFileSync(ownedSourceFile(userId, libraryBookId), 'utf8')) as Partial<RegisteredOwnedSource>;
    if (!raw || typeof raw.contentHash !== 'string' || !/^[0-9a-f]{16}$/iu.test(raw.contentHash)) return null;
    return {
      libraryBookId,
      title: String(raw.title || '本地书稿').slice(0, 240),
      author: String(raw.author || '本地作者').slice(0, 160),
      contentHash: raw.contentHash.toLowerCase(),
      createdAt: nowFallback(raw.createdAt),
    };
  } catch {
    return null;
  }
}

/** 本地自有书稿在服务端登记；目录内书目不能借这个入口洗成自有来源。 */
export function registerOwnedStoryLibrarySource(
  userId: string | null | undefined,
  input: {
    libraryBookId: string;
    title: string;
    author: string;
    contentHash: string;
  },
): RegisteredOwnedSource {
  const libraryBookId = String(input.libraryBookId || '').trim();
  if (!isOwnedLocalLibraryBookId(libraryBookId)) {
    throw new StoryLibraryImportNotAllowedError('仅本地导入书稿可以登记为自有来源');
  }
  const fingerprint = String(input.contentHash || '').trim().toLowerCase();
  if (!/^[0-9a-f]{16}$/u.test(fingerprint)) throw new Error('书稿指纹格式非法');
  const record: RegisteredOwnedSource = {
    libraryBookId,
    title: String(input.title || '本地书稿').trim().slice(0, 240) || '本地书稿',
    author: String(input.author || '本地作者').trim().slice(0, 160) || '本地作者',
    contentHash: fingerprint,
    createdAt: Date.now(),
  };
  atomicWrite(ownedSourceFile(userId, libraryBookId), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

interface ResolvedLibraryImport {
  access: StoryLibraryAccess;
  usageMode: StoryLibraryUsageMode;
  title: string;
  author: string;
  sourceId?: string;
  sourceName: string;
  sourceUrl?: string;
  license: string;
  contentVersion?: string;
}

/**
 * 唯一许可判定口径：客户端提交的 access / usageMode / license 一律不作为授权依据。
 * 目录内书目取服务端目录；本地书稿必须已登记且正文指纹一致；其余只做参考链接。
 */
function resolveStoryLibraryImport(
  userId: string | null | undefined,
  source: CreateStoryProjectFromLibraryInput['source'],
  chapters: CreateStoryProjectFromLibraryInput['chapters'],
): ResolvedLibraryImport {
  const libraryBookId = String(source.libraryBookId || '').trim();
  const requestedUsage = source.usageMode === 'reference-only' ? 'reference-only' : source.usageMode;
  const catalog = resolveCatalogStoryLibraryCapability(libraryBookId);
  const reference = (access: StoryLibraryAccess): ResolvedLibraryImport => ({
    access,
    usageMode: 'reference-only',
    title: String(source.title || catalog.title || '').slice(0, 240),
    author: String(source.author || catalog.author || '').slice(0, 160),
    ...(source.sourceId ? { sourceId: String(source.sourceId).slice(0, 160) } : {}),
    sourceName: String(source.sourceName || catalog.sourceName || '图书馆').slice(0, 180),
    ...(source.sourceUrl ? { sourceUrl: String(source.sourceUrl).slice(0, 2_000) } : {}),
    license: String(source.license || catalog.licenseSummary || '来源许可待确认').slice(0, 1_000),
    ...(source.contentVersion ? { contentVersion: String(source.contentVersion).slice(0, 200) } : {}),
  });

  if (catalog.recognized) {
    if (requestedUsage !== 'reference-only' && !catalog.canImport) {
      throw new StoryLibraryImportNotAllowedError(
        '平台锁定内容只能建立参考链接；登录、付费或 DRM 正文同样禁止导入',
        catalog.sourceUrl,
      );
    }
    return {
      access: catalog.access,
      usageMode: requestedUsage === 'reference-only' || !catalog.canImport
        ? 'reference-only'
        : requestedUsage,
      title: catalog.title || String(source.title || '').slice(0, 240),
      author: catalog.author || String(source.author || '').slice(0, 160),
      ...(catalog.sourceId ? { sourceId: catalog.sourceId } : {}),
      sourceName: catalog.sourceName,
      ...(catalog.sourceUrl ? { sourceUrl: catalog.sourceUrl } : {}),
      license: catalog.licenseSummary,
      ...(source.contentVersion ? { contentVersion: String(source.contentVersion).slice(0, 200) } : {}),
    };
  }

  if (isOwnedLocalLibraryBookId(libraryBookId)) {
    const registered = readOwnedSource(userId, libraryBookId);
    if (requestedUsage === 'reference-only') return reference(registered ? 'owned' : 'platform');
    if (!registered || registered.contentHash !== fingerprintStoryImportChapters(chapters || [])) {
      throw new StoryLibraryImportNotAllowedError('本地书稿未登记或正文指纹不匹配，不能导入正文');
    }
    return {
      access: 'owned',
      usageMode: requestedUsage,
      title: registered.title,
      author: registered.author,
      sourceId: 'local-import',
      sourceName: '本地导入',
      license: '用户自有或已获授权的本地书稿；正文仅保存在当前设备',
      ...(source.contentVersion ? { contentVersion: String(source.contentVersion).slice(0, 200) } : {}),
    };
  }

  if (requestedUsage !== 'reference-only') {
    throw new StoryLibraryImportNotAllowedError('服务端无法核验该书目来源，未授权导入正文');
  }
  return reference('platform');
}

export function createStoryProjectFromLibrary(
  userId: string | null | undefined,
  input: CreateStoryProjectFromLibraryInput,
): StoryProject {
  const title = String(input.title || '').trim();
  const source = input.source;
  if (!title) throw new Error('小说标题必填');
  if (!source?.libraryBookId || !source.title) throw new Error('图书馆来源不完整');
  const resolved = resolveStoryLibraryImport(userId, source, input.chapters || []);

  const now = Date.now();
  const rawChapters = resolved.usageMode === 'reference-only'
    ? []
    : Array.isArray(input.chapters)
      ? input.chapters.slice(0, 5_000)
      : [];
  const blank = createBlankStoryProject({
    title,
    kind: 'library-adaptation',
    genre: input.genre || '改编',
    logline: input.logline || '',
  });
  const chapters: StoryChapterMeta[] = rawChapters.map((chapter, index) => {
    const content = String(chapter.content ?? '');
    if (Buffer.byteLength(content, 'utf8') > CHAPTER_FILE_MAX_BYTES) {
      throw new Error(`第 ${index + 1} 章正文超过 4MB`);
    }
    const chapterTitle = String(chapter.title || `第${index + 1}章`).trim().slice(0, 240);
    return {
      id: `chapter-${crypto.randomUUID()}`,
      no: index + 1,
      title: chapterTitle || `第${index + 1}章`,
      status: 'draft',
      wordCount: countStoryTextLength(content),
      createdAt: now,
      updatedAt: now,
      libraryChapterRef: {
        libraryChapterId: String(chapter.libraryChapterId || `${source.libraryBookId}:${index + 1}`).slice(0, 180),
        libraryChapterTitle: chapterTitle || `第${index + 1}章`,
        libraryContentHash: contentHash(content),
        importedAt: now,
      },
    };
  });
  if (!chapters.length) chapters.push(blank.chapters[0]);
  const sourceHash = contentHash(chapters
    .map((chapter, index) => `${chapter.libraryChapterRef?.libraryChapterId || index}:${chapter.title}:${rawChapters[index]?.content || ''}`)
    .join('\n'));
  const nextProject = normalizeStoryProject({
    ...blank,
    title,
    kind: 'library-adaptation',
    brief: {
      ...blank.brief,
      genre: input.genre || '改编',
      logline: input.logline || '',
    },
    chapters,
    selectedChapterId: chapters[0].id,
    sources: [{
      id: `source-${crypto.randomUUID()}`,
      libraryBookId: source.libraryBookId,
      usageMode: resolved.usageMode,
      title: resolved.title,
      author: resolved.author,
      ...(resolved.sourceId ? { sourceId: resolved.sourceId } : {}),
      sourceName: resolved.sourceName,
      ...(resolved.sourceUrl ? { sourceUrl: resolved.sourceUrl } : {}),
      license: resolved.license,
      access: resolved.access,
      ...(resolved.contentVersion ? { contentVersion: resolved.contentVersion } : {}),
      contentHash: sourceHash,
      syncStatus: resolved.usageMode === 'reference-only' ? 'reference-only' : 'linked',
      importedChapterIds: chapters
        .filter((chapter) => !!chapter.libraryChapterRef && !!rawChapters.length)
        .map((chapter) => chapter.id),
      createdAt: now,
      lastSyncedAt: now,
    }],
    revision: 1,
    createdAt: now,
    updatedAt: now,
  });
  if (!nextProject) throw new Error('小说项目结构非法');

  nextProject.chapters.forEach((chapter, index) => {
    atomicWrite(
      chapterFile(userId, nextProject.id, chapter.id),
      rawChapters[index]?.content || '',
    );
  });
  return writeProject(userId, nextProject);
}

export function saveStoryProject(
  userId: string | null | undefined,
  input: Partial<StoryProject>,
  expectedRevision: number,
): StoryProject {
  const projectId = String(input.id || '');
  const current = getProjectOrThrow(userId, projectId);
  assertRevision(current, expectedRevision);
  const normalized = normalizeStoryProject({
    ...current,
    ...input,
    revision: current.revision + 1,
    updatedAt: Date.now(),
  });
  if (!normalized) throw new Error('小说项目结构非法');
  return writeProject(userId, normalized);
}

export function getStoryChapter(
  userId: string | null | undefined,
  projectId: string,
  chapterId: string,
): StoryChapter {
  const project = getProjectOrThrow(userId, projectId);
  const meta = chapterMeta(project, chapterId);
  const file = chapterFile(userId, projectId, chapterId);
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > CHAPTER_FILE_MAX_BYTES) {
      throw new Error('章节文件过大或不是普通文件');
    }
    return {
      ...meta,
      content: fs.readFileSync(file, 'utf8'),
    };
  } catch (error) {
    if (error instanceof StoryChapterNotFoundError) throw error;
    throw new StoryChapterNotFoundError(`章节正文不存在: ${chapterId}`);
  }
}

export function saveStoryChapter(
  userId: string | null | undefined,
  projectId: string,
  chapterId: string,
  input: SaveStoryChapterInput,
): StoryChapterSaveResult {
  const project = getProjectOrThrow(userId, projectId);
  if (project.revision !== input.expectedRevision) {
    const meta = project.chapters.find((item) => item.id === chapterId);
    let content = '';
    if (meta) {
      try {
        content = fs.readFileSync(chapterFile(userId, projectId, chapterId), 'utf8');
      } catch {
        content = '';
      }
    }
    throw new StoryProjectConflictError(input.expectedRevision, project.revision, {
      revision: project.revision,
      title: meta?.title || '',
      content,
    });
  }
  const current = chapterMeta(project, chapterId);
  const content = String(input.content ?? '');
  if (Buffer.byteLength(content, 'utf8') > CHAPTER_FILE_MAX_BYTES) {
    throw new Error('章节正文超过 4MB');
  }
  const now = Date.now();
  const chapter: StoryChapter = {
    ...current,
    title: String(input.title || current.title).trim().slice(0, 240) || current.title,
    status: input.status || current.status,
    wordCount: countStoryTextLength(content),
    updatedAt: now,
    content,
  };
  const nextProject = normalizeStoryProject({
    ...project,
    revision: project.revision + 1,
    updatedAt: now,
    selectedChapterId: chapter.id,
    chapters: project.chapters.map((item) => item.id === chapter.id
      ? {
        id: chapter.id,
        no: chapter.no,
        title: chapter.title,
        status: chapter.status,
        wordCount: chapter.wordCount,
        createdAt: chapter.createdAt,
        updatedAt: chapter.updatedAt,
      }
      : item),
  });
  if (!nextProject) throw new Error('小说项目结构非法');

  const versionFile = chapterVersionFile(userId, projectId, chapterId, nextProject.revision);
  if (!fs.existsSync(versionFile)) {
    atomicWrite(versionFile, `${JSON.stringify({
      version: nextProject.revision,
      title: chapter.title,
      content: chapter.content,
      wordCount: chapter.wordCount,
      updatedAt: chapter.updatedAt,
    } satisfies StoryChapterVersion, null, 2)}\n`);
  }
  atomicWrite(chapterFile(userId, projectId, chapterId), content);
  return {
    project: writeProject(userId, nextProject),
    chapter,
  };
}

export function listStoryChapterVersions(
  userId: string | null | undefined,
  projectId: string,
  chapterId: string,
): StoryChapterVersion[] {
  const dir = chapterVersionDir(userId, projectId, chapterId);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => /^\d+\.json$/u.test(name))
    .flatMap((name) => {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as Partial<StoryChapterVersion>;
        if (typeof raw.version !== 'number') return [];
        return [{
          version: raw.version,
          title: String(raw.title || ''),
          content: String(raw.content || ''),
          wordCount: Number(raw.wordCount) || 0,
          updatedAt: nowFallback(raw.updatedAt),
        } satisfies StoryChapterVersion];
      } catch {
        return [];
      }
    })
    .sort((left, right) => left.version - right.version);
}

export function getStoryChapterVersion(
  userId: string | null | undefined,
  projectId: string,
  chapterId: string,
  version: number,
): StoryChapterVersion {
  const raw = readJsonFile<StoryChapterVersion>(chapterVersionFile(userId, projectId, chapterId, version));
  if (!raw || raw.version !== version) throw new StoryChapterNotFoundError(`章节版本不存在: ${version}`);
  return raw;
}

export function restoreStoryChapterVersion(
  userId: string | null | undefined,
  projectId: string,
  chapterId: string,
  version: number,
  expectedRevision: number,
): StoryChapterSaveResult {
  const snapshot = getStoryChapterVersion(userId, projectId, chapterId, version);
  return saveStoryChapter(userId, projectId, chapterId, {
    title: snapshot.title,
    content: snapshot.content,
    expectedRevision,
  });
}

export type StoryFoundationChapter = FetchedFoundationChapter;

const foundationAssetCache = new Map<string, StoryFoundationChapter[] | null>();

function resolveFoundationAssetDir(): string | null {
  const candidates: string[] = [];
  try {
    candidates.push(path.resolve(process.cwd(), '..', '..', 'packages', 'ui', 'src', 'assets', 'learning-library'));
  } catch {
    // 打包后 cwd 可能是安装目录，继续看下面的候选。
  }
  try {
    candidates.push(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../packages/ui/src/assets/learning-library'));
  } catch {
    // 单文件打包时 dirname 可能不可用。
  }
  return candidates.find((dir) => {
    try {
      return fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  }) || null;
}

function foundationCacheFile(): string {
  const base = String(process.env.DATA_DIR || process.env.APPDATA || os.tmpdir());
  return path.join(base, 'story-foundation-cache-v1.json');
}

async function loadFoundationChapters(assetKey: string): Promise<StoryFoundationChapter[] | null> {
  if (foundationAssetCache.has(assetKey)) return foundationAssetCache.get(assetKey) ?? null;
  const cached = readFoundationCache(assetKey);
  if (cached) {
    foundationAssetCache.set(assetKey, cached);
    return cached;
  }
  const dir = resolveFoundationAssetDir();
  const file = dir ? path.join(dir, `${safeSegment(assetKey, 'assetKey')}.json`) : '';
  if (!file || !fs.existsSync(file)) {
    foundationAssetCache.set(assetKey, null);
    return null;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      chapters?: Array<{ title?: string; paragraphs?: string[] }>;
    };
    const chapters = (raw.chapters || []).map((chapter, index) => ({
      title: String(chapter?.title || `第${index + 1}章`).trim().slice(0, 240),
      content: (chapter?.paragraphs || [])
        .map((paragraph) => String(paragraph || '').trim())
        .filter(Boolean)
        .join('\n\n'),
    })).filter((chapter) => chapter.content);
    const result = chapters.length ? chapters : null;
    foundationAssetCache.set(assetKey, result);
    writeFoundationCache(assetKey, result);
    return result;
  } catch {
    foundationAssetCache.set(assetKey, null);
    return null;
  }
}

function readFoundationCache(assetKey: string): StoryFoundationChapter[] | null {
  try {
    const file = foundationCacheFile();
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, StoryFoundationChapter[]>;
    return Array.isArray(raw[assetKey]) && raw[assetKey].length ? raw[assetKey] : null;
  } catch {
    return null;
  }
}

function writeFoundationCache(assetKey: string, chapters: StoryFoundationChapter[] | null): void {
  if (!chapters) return;
  try {
    const file = foundationCacheFile();
    const raw = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, StoryFoundationChapter[]>
      : {};
    raw[assetKey] = chapters;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(raw), 'utf8');
  } catch {
    // 缓存写失败不影响本次请求，下次重新读磁盘。
  }
}

/** 平台底本目录：与学习图书馆同一份书目，正文由服务端直接读内置全文。 */
export function listStoryFoundationBooks(): StoryFoundationBook[] {
  return listSharedStoryFoundationBooks();
}

/** 底本阅读器用：返回服务端核验过的正文，不依赖客户端上传。 */
export async function readStoryFoundationBook(
  libraryBookId: string,
): Promise<{ book: StoryFoundationBook; chapters: StoryFoundationChapter[] }> {
  const book = listStoryFoundationBooks().find((item) => item.libraryBookId === libraryBookId);
  if (!book) throw new StoryProjectNotFoundError(`底本不存在: ${libraryBookId}`);
  const chapters = book.fetchable
    ? await fetchFoundationChapters(foundationUrlOf(libraryBookId), book.title)
    : await loadFoundationChapters(book.assetKey);
  if (!chapters) throw new Error('这本书还没有可读取的正文');
  return { book, chapters };
}

function foundationUrlOf(libraryBookId: string): string {
  const entry = getLearningV2ReadingCatalog().find((item) => item.id === libraryBookId);
  return String(entry?.url || '');
}

/**
 * 用平台底本建改编项目：正文完全由服务端从内置全文读取。
 *
 * ★ 为什么不复用 from-library：那条入口的正文来自客户端，只适合用户自有书稿。
 *   底本正文在服务端，让客户端上传等于把公版书交给客户端拼装，既多传一遍 4MB 正文，
 *   又给伪造入口留口子。
 */
export async function createStoryProjectFromFoundation(
  userId: string | null | undefined,
  input: { libraryBookId: string; title: string; logline?: string; genre?: string },
  chapters: StoryFoundationChapter[],
): Promise<StoryProject> {
  const book = listStoryFoundationBooks().find((item) => item.libraryBookId === input.libraryBookId);
  if (!book) throw new StoryProjectNotFoundError(`底本不存在: ${input.libraryBookId}`);
  if (!book.canAdapt) {
    throw new StoryLibraryImportNotAllowedError(`这本书只允许引用，不允许复制正文`);
  }
  return createStoryProjectFromLibrary(userId, {
    title: String(input.title || '').trim(),
    genre: input.genre || '改编',
    logline: input.logline || '',
    source: {
      libraryBookId: book.libraryBookId,
      title: book.title,
      author: book.author,
      sourceId: book.libraryBookId,
      sourceName: book.sourceName,
      license: book.license,
      access: 'public-domain',
      usageMode: 'fulltext-import',
      ...(book.edition ? { contentVersion: book.edition } : {}),
    },
    chapters: chapters.map((chapter, index) => ({
      libraryChapterId: `${book.assetKey}:${index + 1}`,
      title: chapter.title,
      content: chapter.content,
    })),
  });
}

export function publishStoryProject(
  userId: string | null | undefined,
  projectId: string,
  input: PublishStoryProjectInput,
): StoryLibraryBookSnapshot {
  const project = getProjectOrThrow(userId, projectId);
  assertRevision(project, input.expectedRevision);
  if (input.rightsDeclaration?.confirmedByUser !== true) {
    throw new Error('发布前必须确认原创或授权声明');
  }
  const title = String(input.title || '').trim();
  const synopsis = String(input.synopsis || '').trim();
  if (!title) throw new Error('发布书名必填');
  if (!synopsis) throw new Error('发布简介必填');

  const hasImportedSource = project.sources.some((source) => (
    source.usageMode !== 'reference-only' && source.importedChapterIds.length > 0
  ));
  if (hasImportedSource && input.rightsDeclaration.basis === 'original') {
    throw new Error('改编项目必须确认公版或已授权改编来源');
  }

  const chapters: StoryPublishedChapter[] = project.chapters.flatMap((chapter) => {
    const stored = getStoryChapter(userId, project.id, chapter.id);
    if (!stored.content.trim()) return [];
    return [{
      id: chapter.id,
      no: chapter.no,
      title: chapter.title,
      content: stored.content,
      wordCount: chapter.wordCount,
    }];
  });
  if (!chapters.length) throw new Error('发布至少需要一个非空章节');

  const now = Date.now();
  const revision = (project.publication?.revision || 0) + 1;
  const libraryBookId = project.publication?.libraryBookId || `library-${crypto.randomUUID()}`;
  const publicationId = `publication-${crypto.randomUUID()}`;
  const publication = {
    id: publicationId,
    libraryBookId,
    revision,
    sourceRevision: project.revision,
    visibility: input.visibility,
    status: 'published' as const,
    title: title.slice(0, 240),
    synopsis: synopsis.slice(0, 20_000),
    tags: Array.from(new Set((input.tags || [])
      .map((tag) => String(tag || '').trim())
      .filter(Boolean)))
      .slice(0, 20),
    author: String(input.author || '本机作者').trim().slice(0, 160) || '本机作者',
    ...(input.coverAssetId ? { coverAssetId: String(input.coverAssetId).slice(0, 160) } : {}),
    rightsDeclaration: {
      confirmedByUser: true,
      basis: input.rightsDeclaration.basis,
      ...(input.rightsDeclaration.note ? { note: String(input.rightsDeclaration.note).slice(0, 2_000) } : {}),
    },
    allowDerivativeAdaptation: input.allowDerivativeAdaptation === true,
    publishedAt: now,
    updatedAt: now,
  };
  const snapshot: StoryLibraryBookSnapshot = {
    publication,
    projectId: project.id,
    chapters,
  };
  atomicWrite(publicationFile(userId, project.id, publicationId), `${JSON.stringify(snapshot, null, 2)}\n`);

  const nextProject = normalizeStoryProject({
    ...project,
    status: 'completed',
    revision: project.revision + 1,
    publication,
    updatedAt: now,
  });
  if (!nextProject) throw new Error('小说项目结构非法');
  writeProject(userId, nextProject);
  return snapshot;
}

function toLibraryBookSummary(
  project: StoryProject,
  snapshot: StoryLibraryBookSnapshot,
): StoryLibraryBookSummary {
  const publication = snapshot.publication;
  return {
    publicationId: publication.id,
    libraryBookId: publication.libraryBookId,
    projectId: project.id,
    title: publication.title,
    synopsis: publication.synopsis,
    author: publication.author,
    tags: publication.tags,
    visibility: publication.visibility,
    revision: publication.revision,
    sourceRevision: publication.sourceRevision,
    chapterCount: snapshot.chapters.length,
    wordCount: snapshot.chapters.reduce((total, chapter) => total + chapter.wordCount, 0),
    ...(publication.publishedAt ? { publishedAt: publication.publishedAt } : {}),
    updatedAt: publication.updatedAt,
  };
}

/** 作者自己的书架：private、unlisted、public 都要能管理。 */
export function listStoryLibraryBooks(userId: string | null | undefined): StoryLibraryBookSummary[] {
  return listStoryProjects(userId)
    .flatMap((project) => {
      const publication = project.publication;
      if (!publication) return [];
      const snapshot = readPublicationFile(publicationFile(userId, project.id, publication.id));
      return snapshot ? [toLibraryBookSummary(project, snapshot)] : [];
    })
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, 500);
}

export interface PublicStoryLibraryQuery {
  keyword?: string;
  tag?: string;
  limit?: number;
  before?: number;
}

/** 跨账号公共目录：只收录已发布的 public 修订。 */
export function listPublicStoryLibraryBooks(
  query: PublicStoryLibraryQuery = {},
): StoryLibraryBookSummary[] {
  const keyword = String(query.keyword || '').trim().toLocaleLowerCase();
  const tag = String(query.tag || '').trim();
  const requestedLimit = Number(query.limit);
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
    ? Math.min(200, Math.floor(requestedLimit))
    : 100;
  const before = Number(query.before);
  return allStoryUserIds()
    .flatMap((userId) => listStoryProjects(userId).flatMap((project) => {
      const publication = project.publication;
      if (!publication || publication.status !== 'published' || publication.visibility !== 'public') return [];
      const snapshot = readPublicationFile(publicationFile(userId, project.id, publication.id));
      return snapshot ? [toLibraryBookSummary(project, snapshot)] : [];
    }))
    .filter((book) => !keyword || [book.title, book.author, book.synopsis]
      .join(' ').toLocaleLowerCase().includes(keyword))
    .filter((book) => !tag || book.tags.includes(tag))
    .filter((book) => !Number.isFinite(before) || before <= 0
      || (book.publishedAt || book.updatedAt) < before)
    .sort((left, right) => (
      (right.publishedAt || right.updatedAt) - (left.publishedAt || left.updatedAt)
      || left.publicationId.localeCompare(right.publicationId)
    ))
    .slice(0, limit);
}

/**
 * 按链接读取发布快照：public / unlisted 任何账号可访问，private 仅作者本人。
 * 通过扫描服务端全部用户目录实现，不依赖客户端提交归属信息。
 */
export function getPublishedStoryBook(
  userId: string | null | undefined,
  publicationId: string,
): StoryLibraryBookSnapshot {
  const segment = safeSegment(publicationId, 'publicationId');
  const root = projectsRootDir();
  for (const owner of allStoryUserIds()) {
    const ownerRoot = path.join(root, owner);
    for (const projectDirEntry of fs.readdirSync(ownerRoot, { withFileTypes: true })) {
      if (!projectDirEntry.isDirectory()) continue;
      const snapshot = readPublicationFile(
        path.join(ownerRoot, projectDirEntry.name, 'publications', `${segment}.json`),
      );
      if (!snapshot?.publication || snapshot.publication.id !== publicationId) continue;
      const isOwner = owner === safeUserId(userId);
      if (snapshot.publication.visibility === 'private' && !isOwner) {
        throw new StoryProjectNotFoundError(`图书馆发布记录不存在: ${publicationId}`);
      }
      return snapshot;
    }
  }
  throw new StoryProjectNotFoundError(`图书馆发布记录不存在: ${publicationId}`);
}

export function listStoryPublications(
  userId: string | null | undefined,
  projectId: string,
): StoryLibraryBookSnapshot[] {
  const dir = path.join(projectDir(userId, projectId), 'publications');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => {
      const snapshot = readPublicationFile(path.join(dir, name));
      return snapshot ? [snapshot] : [];
    })
    .sort((left, right) => right.publication.revision - left.publication.revision);
}

export function unpublishStoryPublication(
  userId: string | null | undefined,
  projectId: string,
  publicationId: string,
): StoryLibraryBookSnapshot {
  const file = publicationFile(userId, projectId, publicationId);
  const snapshot = readPublicationFile(file);
  if (!snapshot) throw new StoryProjectNotFoundError(`图书馆发布记录不存在: ${publicationId}`);
  const updated: StoryLibraryBookSnapshot = {
    ...snapshot,
    publication: {
      ...snapshot.publication,
      status: 'unpublished',
      updatedAt: Date.now(),
    },
  };
  atomicWrite(file, `${JSON.stringify(updated, null, 2)}\n`);
  const project = getProjectOrThrow(userId, projectId);
  if (project.publication?.id === publicationId) {
    writeProject(userId, {
      ...project,
      publication: updated.publication,
      revision: project.revision + 1,
      updatedAt: Date.now(),
    });
  }
  return updated;
}

export function retryStoryPublication(
  userId: string | null | undefined,
  projectId: string,
  publicationId: string,
): StoryLibraryBookSnapshot {
  const snapshot = readPublicationFile(publicationFile(userId, projectId, publicationId));
  if (!snapshot) throw new StoryProjectNotFoundError(`图书馆发布记录不存在: ${publicationId}`);
  const project = getProjectOrThrow(userId, projectId);
  return publishStoryProject(userId, projectId, {
    expectedRevision: project.revision,
    title: snapshot.publication.title,
    synopsis: snapshot.publication.synopsis,
    tags: snapshot.publication.tags,
    visibility: snapshot.publication.visibility,
    rightsDeclaration: snapshot.publication.rightsDeclaration,
    allowDerivativeAdaptation: snapshot.publication.allowDerivativeAdaptation,
    ...(snapshot.publication.coverAssetId ? { coverAssetId: snapshot.publication.coverAssetId } : {}),
  });
}

export function moveStoryChapter(
  userId: string | null | undefined,
  projectId: string,
  chapterId: string,
  direction: 'up' | 'down',
  expectedRevision: number,
): StoryProject {
  const project = getProjectOrThrow(userId, projectId);
  assertRevision(project, expectedRevision);
  chapterMeta(project, chapterId);
  const index = project.chapters.findIndex((chapter) => chapter.id === chapterId);
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target < 0 || target >= project.chapters.length) throw new Error('章节已在边界');
  const chapters = [...project.chapters];
  [chapters[index], chapters[target]] = [chapters[target], chapters[index]];
  const normalized = chapters.map((chapter, position) => ({ ...chapter, no: position + 1 }));
  const next = normalizeStoryProject({
    ...project,
    revision: project.revision + 1,
    updatedAt: Date.now(),
    chapters: normalized,
  });
  if (!next) throw new Error('小说项目结构非法');
  return writeProject(userId, next);
}

export function addStoryChapter(
  userId: string | null | undefined,
  projectId: string,
  expectedRevision: number,
): { project: StoryProject; chapter: StoryChapterMeta } {
  const project = getProjectOrThrow(userId, projectId);
  assertRevision(project, expectedRevision);
  const now = Date.now();
  const no = Math.max(0, ...project.chapters.map((chapter) => chapter.no)) + 1;
  const chapter: StoryChapterMeta = {
    id: `chapter-${crypto.randomUUID()}`,
    no,
    title: `第${no}章`,
    status: 'draft',
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  const nextProject = normalizeStoryProject({
    ...project,
    revision: project.revision + 1,
    updatedAt: now,
    selectedChapterId: chapter.id,
    chapters: [...project.chapters, chapter],
  });
  if (!nextProject) throw new Error('小说项目结构非法');
  atomicWrite(chapterFile(userId, projectId, chapter.id), '');
  return { project: writeProject(userId, nextProject), chapter };
}

export function deleteStoryChapter(
  userId: string | null | undefined,
  projectId: string,
  chapterId: string,
  expectedRevision: number,
): StoryProject {
  const project = getProjectOrThrow(userId, projectId);
  assertRevision(project, expectedRevision);
  chapterMeta(project, chapterId);
  if (project.chapters.length <= 1) throw new Error('至少保留一个章节');
  const chapters = project.chapters.filter((chapter) => chapter.id !== chapterId);
  const nextProject = normalizeStoryProject({
    ...project,
    revision: project.revision + 1,
    updatedAt: Date.now(),
    selectedChapterId: project.selectedChapterId === chapterId ? chapters[0].id : project.selectedChapterId,
    chapters,
  });
  if (!nextProject) throw new Error('小说项目结构非法');
  try {
    fs.rmSync(chapterFile(userId, projectId, chapterId), { force: true });
  } catch {
    // Metadata is authoritative; a stale chapter file can be cleaned later.
  }
  return writeProject(userId, nextProject);
}

export function deleteStoryProject(userId: string | null | undefined, projectId: string): void {
  const dir = projectDir(userId, projectId);
  if (!fs.existsSync(dir)) return;
  fs.rmSync(dir, { recursive: true, force: true });
}

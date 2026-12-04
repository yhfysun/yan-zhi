import { Router, type Request, type Response } from 'express';
import type {
  CreateStoryProjectFromLibraryInput,
  NewStoryProjectInput,
  PublishStoryProjectInput,
  StoryLibraryAccess,
  StoryLibraryUsageMode,
  StoryLibraryVisibility,
  StoryProjectKind,
  StoryRightsBasis,
} from '@yan-zhi/shared';
import { authMiddleware } from '../../auth.js';
import {
  StoryChapterNotFoundError,
  StoryLibraryImportNotAllowedError,
  StoryProjectConflictError,
  StoryProjectNotFoundError,
  addStoryChapter,
  createStoryProject,
  createStoryProjectFromExample,
  createStoryProjectFromLibrary,
  deleteStoryChapter,
  deleteStoryProject,
  getStoryChapter,
  getStoryChapterVersion,
  getStoryProject,
  getPublishedStoryBook,
  listStoryChapterVersions,
  listStoryProjects,
  listStoryLibraryBooks,
  listPublicStoryLibraryBooks,
  listStoryPublications,
  moveStoryChapter,
  publishStoryProject,
  registerOwnedStoryLibrarySource,
  restoreStoryChapterVersion,
  retryStoryPublication,
  unpublishStoryPublication,
  saveStoryChapter,
  saveStoryProject,
} from '../../services/story-store.js';
import {
  getStoryPipelineJob,
  startStoryPipelineJob,
} from '../../services/story-pipeline-jobs.js';
import {
  createStoryProjectFromFoundation,
  listStoryFoundationBooks,
  readStoryFoundationBook,
} from '../../services/story-store.js';

function userIdOf(req: Request): string {
  return req.user?.userId || 'guest';
}

function sendStoreError(res: Response, error: unknown): Response {
  if (error instanceof StoryProjectConflictError) {
    return res.status(409).json({
      error: error.message,
      code: error.code,
      ...(error.serverState ? { serverState: error.serverState } : {}),
    });
  }
  if (error instanceof StoryProjectNotFoundError) {
    return res.status(404).json({ error: error.message, code: error.code });
  }
  if (error instanceof StoryChapterNotFoundError) {
    return res.status(404).json({ error: error.message, code: error.code });
  }
  if (error instanceof StoryLibraryImportNotAllowedError) {
    return res.status(403).json({
      error: error.message,
      code: error.code,
      ...(error.sourceUrl ? {
        action: { type: 'open_official_source', url: error.sourceUrl },
      } : {}),
    });
  }
  return res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
}

function kindOf(value: unknown): StoryProjectKind | undefined {
  return value === 'long-novel'
    || value === 'short-story'
    || value === 'imported-novel'
    || value === 'library-adaptation'
    ? value
    : undefined;
}

function libraryAccessOf(value: unknown): StoryLibraryAccess {
  return value === 'public-domain'
    || value === 'open-license'
    || value === 'owned'
    || value === 'authorized'
    ? value
    : 'platform';
}

function libraryUsageOf(value: unknown): StoryLibraryUsageMode {
  return value === 'fulltext-import' || value === 'excerpt-import'
    ? value
    : 'reference-only';
}

function publicationVisibilityOf(value: unknown): StoryLibraryVisibility {
  return value === 'public' || value === 'unlisted' ? value : 'private';
}

function rightsBasisOf(value: unknown): StoryRightsBasis {
  return value === 'public-domain' || value === 'authorized-adaptation'
    ? value
    : 'original';
}

export function createNovelStudioRouter(): Router {
  const router = Router();
  router.use(authMiddleware);

  router.get('/projects', (req, res) => {
    try {
      return res.json({ projects: listStoryProjects(userIdOf(req)) });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/projects', (req, res) => {
    try {
      const title = String(req.body?.title || '').trim();
      if (!title) return res.status(400).json({ error: 'title 必填' });
      const input: NewStoryProjectInput = {
        title,
        kind: kindOf(req.body?.kind),
        genre: req.body?.genre ? String(req.body.genre) : undefined,
        logline: req.body?.logline ? String(req.body.logline) : undefined,
        audience: req.body?.audience ? String(req.body.audience) : undefined,
        platform: req.body?.platform ? String(req.body.platform) : undefined,
        language: req.body?.language === 'en' ? 'en' : 'zh',
        targetChapters: Number(req.body?.targetChapters) || undefined,
        targetChapterWords: Number(req.body?.targetChapterWords) || undefined,
      };
      return res.status(201).json({ project: createStoryProject(userIdOf(req), input) });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/projects/from-library', (req, res) => {
    try {
      const body = req.body as {
        title?: unknown;
        genre?: unknown;
        logline?: unknown;
        source?: Record<string, unknown>;
        chapters?: Array<Record<string, unknown>>;
      };
      const title = String(body.title || '').trim();
      const source = body.source || {};
      if (!title) return res.status(400).json({ error: 'title 必填' });
      if (!String(source.libraryBookId || '').trim() || !String(source.title || '').trim()) {
        return res.status(400).json({ error: '图书馆来源缺少书目标识或书名' });
      }
      const input: CreateStoryProjectFromLibraryInput = {
        title,
        genre: body.genre ? String(body.genre) : undefined,
        logline: body.logline ? String(body.logline) : undefined,
        source: {
          libraryBookId: String(source.libraryBookId || ''),
          title: String(source.title || ''),
          author: String(source.author || ''),
          sourceName: String(source.sourceName || '图书馆'),
          license: String(source.license || '来源许可待确认'),
          access: libraryAccessOf(source.access),
          usageMode: libraryUsageOf(source.usageMode),
          ...(source.sourceId ? { sourceId: String(source.sourceId) } : {}),
          ...(source.sourceUrl ? { sourceUrl: String(source.sourceUrl) } : {}),
          ...(source.contentVersion ? { contentVersion: String(source.contentVersion) } : {}),
        },
        chapters: Array.isArray(body.chapters)
          ? body.chapters.map((chapter) => ({
            ...(chapter.libraryChapterId ? { libraryChapterId: String(chapter.libraryChapterId) } : {}),
            title: String(chapter.title || ''),
            content: String(chapter.content || ''),
          }))
          : [],
      };
      return res.status(201).json({
        project: createStoryProjectFromLibrary(userIdOf(req), input),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/projects/from-example', (req, res) => {
    try {
      const exampleId = String(req.body?.exampleId || '').trim();
      if (!exampleId) return res.status(400).json({ error: 'exampleId 必填' });
      return res.status(201).json({
        project: createStoryProjectFromExample(userIdOf(req), exampleId),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.get('/projects/:projectId', (req, res) => {
    try {
      const project = getStoryProject(userIdOf(req), req.params.projectId);
      if (!project) return res.status(404).json({ error: '小说项目不存在', code: 'STORY_PROJECT_NOT_FOUND' });
      return res.json({ project });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.put('/projects/:projectId', (req, res) => {
    try {
      const expectedRevision = Number(req.body?.expectedRevision);
      if (!Number.isInteger(expectedRevision)) {
        return res.status(400).json({ error: 'expectedRevision 必须是整数' });
      }
      const body = req.body as Record<string, unknown>;
      const input: Record<string, unknown> = {};
      for (const key of ['title', 'brief', 'bible', 'controls', 'memory', 'reviews']) {
        if (body[key] !== undefined) input[key] = body[key];
      }
      return res.json({
        project: saveStoryProject(userIdOf(req), { ...input, id: req.params.projectId }, expectedRevision),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.delete('/projects/:projectId', (req, res) => {
    try {
      deleteStoryProject(userIdOf(req), req.params.projectId);
      return res.status(204).end();
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/projects/:projectId/publications', (req, res) => {
    try {
      const expectedRevision = Number(req.body?.expectedRevision);
      if (!Number.isInteger(expectedRevision)) {
        return res.status(400).json({ error: 'expectedRevision 必须是整数' });
      }
      const input: PublishStoryProjectInput = {
        expectedRevision,
        title: String(req.body?.title || ''),
        synopsis: String(req.body?.synopsis || ''),
        ...(req.body?.author ? { author: String(req.body.author) } : {}),
        tags: Array.isArray(req.body?.tags)
          ? req.body.tags.map((tag: unknown) => String(tag || '')).filter(Boolean)
          : [],
        visibility: publicationVisibilityOf(req.body?.visibility),
        rightsDeclaration: {
          confirmedByUser: req.body?.rightsDeclaration?.confirmedByUser === true,
          basis: rightsBasisOf(req.body?.rightsDeclaration?.basis),
          ...(req.body?.rightsDeclaration?.note
            ? { note: String(req.body.rightsDeclaration.note) }
            : {}),
        },
        allowDerivativeAdaptation: req.body?.allowDerivativeAdaptation === true,
        ...(req.body?.coverAssetId ? { coverAssetId: String(req.body.coverAssetId) } : {}),
      };
      return res.status(201).json({
        snapshot: publishStoryProject(userIdOf(req), req.params.projectId, input),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.get('/projects/:projectId/publications', (req, res) => {
    try {
      return res.json({ publications: listStoryPublications(userIdOf(req), req.params.projectId) });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/projects/:projectId/publications/:publicationId/unpublish', (req, res) => {
    try {
      return res.json({
        snapshot: unpublishStoryPublication(userIdOf(req), req.params.projectId, req.params.publicationId),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/projects/:projectId/publications/:publicationId/retry', (req, res) => {
    try {
      return res.status(201).json({
        snapshot: retryStoryPublication(userIdOf(req), req.params.projectId, req.params.publicationId),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/projects/:projectId/chapters/:chapterId/move', (req, res) => {
    try {
      const expectedRevision = Number(req.body?.expectedRevision);
      if (!Number.isInteger(expectedRevision)) {
        return res.status(400).json({ error: 'expectedRevision 必须是整数' });
      }
      return res.json({
        project: moveStoryChapter(
          userIdOf(req),
          req.params.projectId,
          req.params.chapterId,
          req.body?.direction === 'down' ? 'down' : 'up',
          expectedRevision,
        ),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/projects/:projectId/chapters', (req, res) => {
    try {
      const expectedRevision = Number(req.body?.expectedRevision);
      if (!Number.isInteger(expectedRevision)) {
        return res.status(400).json({ error: 'expectedRevision 必须是整数' });
      }
      return res.status(201).json(addStoryChapter(
        userIdOf(req),
        req.params.projectId,
        expectedRevision,
      ));
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.get('/projects/:projectId/chapters/:chapterId', (req, res) => {
    try {
      return res.json({
        chapter: getStoryChapter(userIdOf(req), req.params.projectId, req.params.chapterId),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.put('/projects/:projectId/chapters/:chapterId', (req, res) => {
    try {
      const expectedRevision = Number(req.body?.expectedRevision);
      if (!Number.isInteger(expectedRevision)) {
        return res.status(400).json({ error: 'expectedRevision 必须是整数' });
      }
      return res.json(saveStoryChapter(
        userIdOf(req),
        req.params.projectId,
        req.params.chapterId,
        {
          content: String(req.body?.content ?? ''),
          title: req.body?.title ? String(req.body.title) : undefined,
          status: req.body?.status,
          expectedRevision,
        },
      ));
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.get('/foundations', (req, res) => {
    return res.json({ books: listStoryFoundationBooks() });
  });

  router.get('/foundations/:libraryBookId', async (req, res) => {
    try {
      const { book, chapters } = await readStoryFoundationBook(req.params.libraryBookId);
      return res.json({ book, chapters });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/foundations/:libraryBookId/projects', async (req, res) => {
    try {
      const title = String(req.body?.title || '').trim();
      if (!title) return res.status(400).json({ error: 'title 必填' });
      const { chapters } = await readStoryFoundationBook(req.params.libraryBookId);
      const project = await createStoryProjectFromFoundation(userIdOf(req), {
        libraryBookId: req.params.libraryBookId,
        title,
        ...(req.body?.logline ? { logline: String(req.body.logline) } : {}),
        ...(req.body?.genre ? { genre: String(req.body.genre) } : {}),
      }, chapters);
      return res.status(201).json({ project });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/projects/:projectId/chapters/:chapterId/generate', (req, res) => {
    try {
      const job = startStoryPipelineJob(
        userIdOf(req),
        req.params.projectId,
        req.params.chapterId,
      );
      return res.status(202).json({ job });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.get('/generation-jobs/:jobId', (req, res) => {
    const job = getStoryPipelineJob(userIdOf(req), req.params.jobId);
    if (!job) return res.status(404).json({ error: '生成任务不存在', code: 'STORY_JOB_NOT_FOUND' });
    return res.json({ job });
  });

  router.get('/projects/:projectId/chapters/:chapterId/versions', (req, res) => {
    try {
      return res.json({
        versions: listStoryChapterVersions(
          userIdOf(req),
          req.params.projectId,
          req.params.chapterId,
        ),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.get('/projects/:projectId/chapters/:chapterId/versions/:version', (req, res) => {
    try {
      return res.json({
        version: getStoryChapterVersion(
          userIdOf(req),
          req.params.projectId,
          req.params.chapterId,
          Number(req.params.version),
        ),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/projects/:projectId/chapters/:chapterId/restore', (req, res) => {
    try {
      const expectedRevision = Number(req.body?.expectedRevision);
      if (!Number.isInteger(expectedRevision)) {
        return res.status(400).json({ error: 'expectedRevision 必须是整数' });
      }
      return res.json(restoreStoryChapterVersion(
        userIdOf(req),
        req.params.projectId,
        req.params.chapterId,
        Number(req.body?.version),
        expectedRevision,
      ));
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.delete('/projects/:projectId/chapters/:chapterId', (req, res) => {
    try {
      const expectedRevision = Number(req.body?.expectedRevision ?? req.query.expectedRevision);
      if (!Number.isInteger(expectedRevision)) {
        return res.status(400).json({ error: 'expectedRevision 必须是整数' });
      }
      return res.json({
        project: deleteStoryChapter(
          userIdOf(req),
          req.params.projectId,
          req.params.chapterId,
          expectedRevision,
        ),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.post('/library/local-sources', (req, res) => {
    try {
      const record = registerOwnedStoryLibrarySource(userIdOf(req), {
        libraryBookId: String(req.body?.libraryBookId || ''),
        title: String(req.body?.title || ''),
        author: String(req.body?.author || ''),
        contentHash: String(req.body?.contentHash || ''),
      });
      return res.status(201).json({ source: record });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.get('/library/public', (req, res) => {
    try {
      const query = req.query as Record<string, unknown>;
      return res.json({
        books: listPublicStoryLibraryBooks({
          keyword: typeof query.q === 'string' ? query.q : undefined,
          tag: typeof query.tag === 'string' ? query.tag : undefined,
          limit: query.limit === undefined ? undefined : Number(query.limit),
          before: query.before === undefined ? undefined : Number(query.before),
        }),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.get('/library/publications', (req, res) => {
    try {
      return res.json({ books: listStoryLibraryBooks(userIdOf(req)) });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  router.get('/library/publications/:publicationId', (req, res) => {
    try {
      return res.json({
        snapshot: getPublishedStoryBook(userIdOf(req), req.params.publicationId),
      });
    } catch (error) {
      return sendStoreError(res, error);
    }
  });

  return router;
}


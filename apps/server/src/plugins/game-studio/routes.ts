import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { authMiddleware } from '../../auth.js';
import {
  GameStoreError,
  createGameProject,
  deleteGameProject,
  getGameProject,
  findGameProjectIdByRequestId,
  getGameRevision,
  getGameTemplate,
  listGameBuilds,
  listGameProjects,
  listGameReleaseOperations,
  listGameRevisions,
  listGameEvidence,
  listGameTemplates,
  listAllGamePublications,
} from '../../services/game-project-store.js';
import {
  deleteProjectWorkspace,
  listProjectFiles,
  readProjectTextFile,
} from '../../services/game-workspace-store.js';
import {
  restoreProjectRevision,
  writeProjectRevision,
} from '../../services/game-revision-service.js';
import type { GameProjectManifest, GameTemplateProvenance } from '@yan-zhi/shared';
import { validateAndRecordGameProject } from '../../services/game-validator.js';
import { runGroundTruth } from '../../services/game-groundtruth-service.js';
import { runGameVerification } from '../../services/game-verify-service.js';
import { runAgentArena, readGameEnvManifest } from '../../services/game-env-service.js';
import { assessGameLocalization } from '../../services/game-localization-service.js';
import { runPlaytest, runSimulation, captureCover, recordTrailer } from '../../services/game-qa-service.js';
import { auditGameAssets } from '../../services/game-asset-audit-service.js';
import { exportGamePackageOnSurface } from '../../services/game-export-service.js';
import { detectExternalEngines, buildExternalGame } from '../../services/game-external-engine.js';
import { uploadGameTarget } from '../../services/game-release-adapter.js';
import { importExternalGameProjectOnSurface } from '../../services/game-project-import-service.js';
import { testGameTargetAds } from '../../services/game-ad-service.js';
import { openGameProjectInEngine } from '../../services/game-editor-launcher.js';
import {
  detectGameToolchains,
  listGameProjectTargets,
  patchGameProjectTarget,
} from '../../services/game-target-service.js';
import {
  autoConfigureGameTargetFromConnections,
  connectGamePlatform,
  deleteGamePlatformConnection,
  disconnectGamePlatform,
  getGamePlatformConnection,
  listGamePlatformConnections,
  replaceGamePlatformResources,
} from '../../services/game-platform-service.js';
import { insertGameEvidence } from '../../services/game-project-store.js';
import { createBlankCanvas2DScaffold, createBlankGodot2DScaffold, createBlankUnityScaffold, createBlankUnrealScaffold, createBlankCocosScaffold, manifestJson } from './scaffold.js';
import { gamePreviewServer, enableGameShare, disableGameShare } from './preview.js';
import { currentDeviceExecution } from '../../services/device-execution.js';

// 兼容既有导入面：插件 deactivate 从这里拿单例
export { gamePreviewServer };
import {
  installGameTemplate,
  listTemplateFiles,
  readTemplateFile,
} from '../../services/game-template-store.js';
import { createVocabQuestProject } from './vocab-quest-build.js';

/** GameStoreError → 统一错误结构（plan.md §3.3：{ error: { code, message, details?, retryable } }） */
function sendStoreError(res: Response, error: unknown): void {
  if (error instanceof GameStoreError) {
    const status = error.code === 'VERSION_CONFLICT'
      || error.code === 'DUPLICATE_REQUEST'
      || error.code === 'DUPLICATE_GAME_REF'
      || error.code === 'PREREQ_MISSING'
      || error.code === 'RESOURCE_AMBIGUOUS'
      ? 409
      : error.code === 'NOT_FOUND' ? 404
      : error.code.startsWith('FORBIDDEN') ? 403
      : error.code === 'CONFIRMATION_REQUIRED' ? 428
      : 400;
    res.status(status).json({
      error: { code: error.code, message: error.message, details: error.details, retryable: error.retryable },
    });
    return;
  }
  res.status(500).json({
    error: { code: 'INTERNAL', message: (error as Error)?.message || '内部错误', retryable: false },
  });
}

function userIdOf(req: Request): string {
  return String((req as Request & { user?: { userId?: string } }).user?.userId || 'guest');
}

function requireProjectParam(req: Request, res: Response): string | null {
  const projectId = String(req.params.id || '');
  if (!projectId) {
    res.status(400).json({ error: { code: 'INVALID_INPUT', message: '缺少工程 ID', retryable: false } });
    return null;
  }
  return projectId;
}

/**
 * 游戏工作室后端路由（挂载于 /api/plugin/game-studio，经登录态与设备能力中间件）。
 * 阶段 2 起提供真实工程能力：创建（脚手架）/ 列表 / 读取 / 版本写入 / 恢复 / 删除 / 预览。
 */
export function createGameStudioRouter(): Router {
  const router = Router();
  router.use(authMiddleware);

  // 网络版只开放工程/版本/文件/校验等控制面能力（文件存受控工作区）；
  // 仍依赖本机引擎、浏览器、FFmpeg 或服务器文件复制的动作继续 fail-closed。
  router.use((req: Request, res: Response, next: NextFunction) => {
    if (!currentDeviceExecution()) { next(); return; }
    const p = String(req.path || '').replace(/\/+$/, '') || '/';
    const denied = (req.method === 'POST' && p === '/templates')
      || p === '/toolchains'
      || p === '/external-engines'
      || p.startsWith('/preview/')
      || /\/projects\/[^/]+\/(playtest|simulate|ground-truth|verify|arena|cover|trailer|build|open-editor|share|share\/stop)$/.test(p)
      || /\/projects\/[^/]+\/targets\/[^/]+\/(upload|ad-mock-test)$/.test(p);
    if (!denied) { next(); return; }
    res.status(501).json({
      error: {
        code: 'HOSTED_DEVICE_ACTION_NOT_MIGRATED',
        message: '该动作仍需要本机引擎/浏览器/FFmpeg/文件工具链；网络版不会回落到 Web 后端宿主机执行。',
        retryable: false,
      },
    });
  });

  router.get('/status', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      building: false,
      features: { projects: true, editor: true, preview: true, targets: true, toolchains: true, platformConnections: true, evidence: false, publish: true },
      message: '工程、多引擎构建、账号连接与开发版上传已接入；提审和正式上线仍按平台要求确认',
    });
  });

  // ===== 平台账号连接中心：凭据只加密入库，列表永不留回显明文 =====
  router.get('/platform/connections', (req: Request, res: Response) => {
    try {
      res.json({ connections: listGamePlatformConnections(userIdOf(req)) });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/platform/connections', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Parameters<typeof connectGamePlatform>[0];
      const connection = connectGamePlatform({
        ...body,
        userId: userIdOf(req),
      });
      res.status(201).json({ connection });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.patch('/platform/connections/:connectionId', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Omit<Parameters<typeof connectGamePlatform>[0], 'userId' | 'connectionId' | 'platform'>;
      const existing = getGamePlatformConnection(userIdOf(req), String(req.params.connectionId || ''));
      res.json({
        connection: connectGamePlatform({
          ...body,
          userId: userIdOf(req),
          connectionId: existing.id,
          platform: existing.platform,
        }),
      });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.put('/platform/connections/:connectionId/resources', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { resources?: Parameters<typeof replaceGamePlatformResources>[2] };
      res.json({
        connection: replaceGamePlatformResources(
          userIdOf(req),
          String(req.params.connectionId || ''),
          Array.isArray(body.resources) ? body.resources : [],
        ),
      });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/platform/connections/:connectionId/disconnect', (req: Request, res: Response) => {
    try {
      res.json({
        disconnected: disconnectGamePlatform(userIdOf(req), String(req.params.connectionId || '')),
      });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.delete('/platform/connections/:connectionId', (req: Request, res: Response) => {
    try {
      res.json({
        removed: deleteGamePlatformConnection(userIdOf(req), String(req.params.connectionId || '')),
      });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.get('/projects', (req: Request, res: Response) => {
    try {
      res.json({ projects: listGameProjects(userIdOf(req)) });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        title?: string;
        orientation?: 'landscape' | 'portrait';
        gameRef?: string | null;
        engine?: 'canvas' | 'godot' | 'unity' | 'unreal' | 'cocos';
        targets?: GameProjectManifest['targets'];
      };
      const ENGINE_IDS = ['canvas', 'godot', 'unity', 'unreal', 'cocos'] as const;
      type EngineId = typeof ENGINE_IDS[number];
      const engine: EngineId = (ENGINE_IDS as readonly string[]).includes(body.engine as string) ? (body.engine as EngineId) : 'canvas';
      const runtimeOf: Record<EngineId, GameProjectManifest['runtime']> = { canvas: 'canvas2d', godot: 'external-godot', unity: 'external-unity', unreal: 'external-unreal', cocos: 'external-cocos' };
      const manifest = createGameProject({
        title: String(body.title || '').trim(),
        runtime: runtimeOf[engine],
        engine: engine as GameProjectManifest['engine'],
        targets: body.targets,
        orientation: body.orientation === 'portrait' ? 'portrait' : 'landscape',
        gameRef: body.gameRef,
        userId: userIdOf(req),
      });
      try {
        // 脚手架作为 revision 1 提交；失败则回收 DB 行，不留半成品工程
        const m = { ...manifest, currentRevision: 1, updatedAt: manifest.createdAt };
        const files = engine === 'godot' ? createBlankGodot2DScaffold({ manifest: m })
          : engine === 'unity' ? createBlankUnityScaffold({ manifest: m })
          : engine === 'unreal' ? createBlankUnrealScaffold({ manifest: m })
          : engine === 'cocos' ? createBlankCocosScaffold({ manifest: m })
          : createBlankCanvas2DScaffold({ manifest: m });
        const result = writeProjectRevision({
          projectId: manifest.id,
          expectedRevision: 0,
          summary: engine === 'canvas' ? '创建空白 Canvas 2D 工程' : `创建 ${engine} 工程脚手架`,
          files,
          requestId: typeof (req.headers['x-request-id'] || '') === 'string' ? String(req.headers['x-request-id']) : null,
        });
        res.status(201).json({ project: getGameProject(manifest.id), revision: result.revision });
      } catch (error) {
        deleteProjectWorkspace(manifest.id);
        deleteGameProject(manifest.id);
        throw error;
      }
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/import', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        sourcePath?: string;
        title?: string;
        orientation?: 'landscape' | 'portrait';
        engine?: 'godot' | 'cocos';
      };
      const imported = await importExternalGameProjectOnSurface({
        sourcePath: String(body.sourcePath || ''),
        title: body.title,
        orientation: body.orientation,
        engine: body.engine,
        userId: userIdOf(req),
        requestId: typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : undefined,
      });
      res.status(201).json(imported);
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.get('/projects/:id', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const project = getGameProject(projectId);
      if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
      res.json({
        project,
        files: listProjectFiles(projectId),
        revisions: listGameRevisions(projectId).slice(0, 50),
        recentEvidence: listGameEvidence(projectId, { limit: 20 }),
      });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.get('/toolchains', (_req: Request, res: Response) => {
    try {
      res.json(detectGameToolchains());
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.get('/projects/:id/targets', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json(listGameProjectTargets(projectId));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.patch('/projects/:id/targets/:targetId', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const body = (req.body || {}) as {
        status?: Parameters<typeof patchGameProjectTarget>[2]['status'];
        profile?: Parameters<typeof patchGameProjectTarget>[2]['profile'];
      };
      res.json(patchGameProjectTarget(projectId, String(req.params.targetId || ''), {
        ...(body.status ? { status: body.status } : {}),
        ...(body.profile ? { profile: body.profile } : {}),
      }));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/targets/:targetId/auto-configure', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json(autoConfigureGameTargetFromConnections(
        projectId,
        String(req.params.targetId || '') as Parameters<typeof autoConfigureGameTargetFromConnections>[1],
        userIdOf(req),
      ));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/targets/:targetId/ad-mock-test', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json(await testGameTargetAds(projectId, String(req.params.targetId || '')));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.get('/projects/:id/releases', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      if (!getGameProject(projectId)) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
      res.json({
        builds: listGameBuilds(projectId, 50),
        operations: listGameReleaseOperations(projectId, 100),
      });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.get('/projects/:id/files/*', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const relPath = String(req.params[0] || '');
      const content = readProjectTextFile(projectId, relPath);
      res.json({ path: relPath, content });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.put('/projects/:id/files', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const body = (req.body || {}) as {
        expectedRevision?: number;
        summary?: string;
        requestId?: string;
        files?: Array<{ path: string; content: string }>;
      };
      const result = writeProjectRevision({
        projectId,
        expectedRevision: Number(body.expectedRevision),
        summary: String(body.summary || '编辑源码'),
        files: (body.files || []).map((f) => ({ path: f.path, content: String(f.content ?? '') })),
        requestId: body.requestId || null,
      });
      res.json(result);
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // ===== 无头试玩与确定性仿真（Task 6.2/6.3）：结果作为证据入库 =====
  router.post('/projects/:id/playtest', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const body = (req.body || {}) as { clients?: number };
      const evidence = await runPlaytest({ projectId, clients: body.clients });
      res.json(evidence);
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/simulate', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const body = (req.body || {}) as { seed?: number };
      const evidence = await runSimulation({ projectId, seed: body.seed });
      res.json(evidence);
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/ground-truth', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const body = (req.body || {}) as { seed?: number };
      res.json(await runGroundTruth({ projectId, seed: body.seed }));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // ===== 聚合验收（对标 ga verify）：一次跑六道检查并产出可审计报告 =====
  router.post('/projects/:id/verify', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const body = (req.body || {}) as { seed?: number };
      res.json(await runGameVerification({ projectId, seed: body.seed }));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // ===== 人机共用训练环境：校验 design/env.json 声明 + 跑 Agent 擂台（random/greedy/informed + heldout mastery）=====
  router.get('/projects/:id/env', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json({ manifest: readGameEnvManifest(projectId) });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/arena', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json(await runAgentArena({ projectId }));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // ===== 双语发布门（只读检测：zh-CN / en）=====
  router.get('/projects/:id/localization', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json(assessGameLocalization(projectId));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.get('/projects/:id/asset-audit', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json(auditGameAssets(projectId));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/cover', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json(await captureCover({ projectId }));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/trailer', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const body = (req.body || {}) as { durationSec?: number };
      res.json(await recordTrailer({ projectId, durationSec: body.durationSec }));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // ===== 本地游戏库（Task 8.2）=====
  // ===== 外部引擎（Task 9.1-9.3）：官方安装检测 + 命令行构建（未检出时明确阻断）=====
  router.get('/external-engines', (_req: Request, res: Response) => {
    try {
      res.json(detectExternalEngines());
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/build', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const body = (req.body || {}) as {
        target?: string;
        targetId?: Parameters<typeof buildExternalGame>[0]['targetId'];
        preset?: string;
      };
      res.json(await buildExternalGame({
        projectId,
        target: body.target,
        targetId: body.targetId,
        preset: body.preset,
      }));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/open-editor', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json(openGameProjectInEngine(projectId));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/targets/:targetId/upload', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const body = (req.body || {}) as {
        confirm?: boolean;
        buildId?: string;
        version?: string;
        description?: string;
        steamUsername?: string;
      };
      res.json(await uploadGameTarget({
        projectId,
        targetId: String(req.params.targetId || '') as Parameters<typeof uploadGameTarget>[0]['targetId'],
        confirm: body.confirm === true,
        buildId: body.buildId,
        version: body.version,
        description: body.description,
        steamUsername: body.steamUsername,
        userId: userIdOf(req),
      }));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.get('/publications', (req: Request, res: Response) => {
    try {
      res.json({ publications: listAllGamePublications(Number(req.query.limit) || 100) });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // ===== 分享（Task 8.3）：令牌门禁 loopback 分享，主动开启/随时停止 =====
  router.post('/projects/:id/share', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const share = await enableGameShare(projectId);
      res.json({ url: share.url, token: share.token, projectId });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/share/stop', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json({ stopped: disableGameShare(projectId) });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // ===== 发布交付（Task 8.1/8.2）：质量门槛 → 独立包 → 构建与发布记录 =====
  router.post('/projects/:id/export', async (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json(await exportGamePackageOnSurface(projectId));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.get('/projects/:id/revisions', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json({ revisions: listGameRevisions(projectId) });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.post('/projects/:id/revisions/restore', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const body = (req.body || {}) as { expectedRevision?: number; revision?: number; requestId?: string };
      const result = restoreProjectRevision({
        projectId,
        expectedRevision: Number(body.expectedRevision),
        revision: Number(body.revision),
        requestId: body.requestId || null,
      });
      res.json(result);
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.delete('/projects/:id', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      const project = getGameProject(projectId);
      if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
      if (project.userId !== userIdOf(req)) {
        throw new GameStoreError('FORBIDDEN', '只能删除自己的工程');
      }
      // 先删文件树再删行：文件删除失败时不留下"有行无文件"的悬空工程
      deleteProjectWorkspace(projectId);
      const removed = deleteGameProject(projectId);
      res.json({ removed });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // ===== 静态校验（Task 6.1）：结果作为 validate 证据入库，绑定当前 revision =====
  router.post('/projects/:id/validate', (req: Request, res: Response) => {
    try {
      const projectId = requireProjectParam(req, res);
      if (!projectId) return;
      res.json(validateAndRecordGameProject(projectId));
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // ===== 模板库（Task 4.1/4.2）：只读模板 + Remix 独立复制 =====

  router.get('/templates', (_req: Request, res: Response) => {
    try {
      res.json({ templates: listGameTemplates({ enabledOnly: false }) });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // 移植模板自带的封面图（cover.webp），供模板库卡片直接展示
  router.get('/templates/:id/cover', (req: Request, res: Response) => {
    try {
      const templateId = String(req.params.id || '');
      const record = getGameTemplate(templateId);
      if (!record) throw new GameStoreError('NOT_FOUND', `模板不存在：${templateId}`);
      const buffer = readTemplateFile(templateId, 'cover.webp');
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(buffer);
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  /** 安装模板（移植脚本/内置种子用）：provenance 三要素与入口文件缺一即拒绝 */
  router.post('/templates', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        id?: string;
        title?: string;
        description?: string;
        runtime?: GameProjectManifest['runtime'];
        orientation?: GameProjectManifest['orientation'];
        entry?: string;
        builtin?: boolean;
        provenance?: GameTemplateProvenance;
        files?: Array<{ path: string; content: string }>;
      };
      const record = installGameTemplate({
        id: typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined,
        title: String(body.title || '').trim(),
        description: body.description,
        runtime: body.runtime || 'canvas2d',
        orientation: body.orientation,
        entry: body.entry,
        builtin: body.builtin === true,
        provenance: body.provenance as GameTemplateProvenance,
        files: (body.files || []).map((f) => ({ path: f.path, content: String(f.content ?? '') })),
      });
      res.status(201).json({ template: record, files: listTemplateFiles(record.id) });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  router.get('/templates/:id/files/*', (req: Request, res: Response) => {
    try {
      const templateId = String(req.params.id || '');
      const relPath = String(req.params[0] || '');
      const buffer = readTemplateFile(templateId, relPath);
      const isText = !/\.(png|jpe?g|gif|webp|ico|mp3|ogg|wav|m4a|mp4|webm|glb|gltf|bin|wasm|woff2?|ttf|otf)$/i.test(relPath);
      res.json({ path: relPath, text: isText, content: isText ? buffer.toString('utf8') : buffer.toString('base64') });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  /** Remix（Task 4.2）：从只读模板复制出独立工程（新 ID / revision 1 / provenance 随工程） */
  router.post('/templates/:id/remix', (req: Request, res: Response) => {
    try {
      const templateId = String(req.params.id || '');
      const tpl = getGameTemplate(templateId);
      if (!tpl) throw new GameStoreError('NOT_FOUND', `模板不存在：${templateId}`);
      const body = (req.body || {}) as { title?: string };
      const requestId = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : null;

      // 幂等重试：同一 request id 已复制过该模板 → 直接返回既有工程，不再建第二个
      if (requestId) {
        const existingId = findGameProjectIdByRequestId(requestId);
        const existing = existingId ? getGameProject(existingId) : null;
        if (existing?.templateId === tpl.id) {
          res.status(201).json({ project: existing, revision: getGameRevision(existing.id, existing.currentRevision) });
          return;
        }
      }

      const manifest = createGameProject({
        title: String(body.title || '').trim() || `${tpl.title} Remix`,
        runtime: tpl.runtime,
        orientation: tpl.orientation,
        entry: tpl.entry,
        templateId: tpl.id,
        provenance: {
          source: `template:${tpl.id}`,
          license: tpl.provenance.license,
          author: tpl.provenance.author,
          modifications: `Remix 自模板「${tpl.title}」（原来源：${tpl.provenance.source}）`,
        },
        userId: userIdOf(req),
      });
      try {
        // 模板文件（game.json 除外）+ 新工程 game.json，作为 revision 1
        const templateFiles = listTemplateFiles(tpl.id)
          .filter((f) => f.path !== 'game.json')
          .map((f) => ({ path: f.path, content: readTemplateFile(tpl.id, f.path) }));
        const result = writeProjectRevision({
          projectId: manifest.id,
          expectedRevision: 0,
          summary: `Remix 自模板 ${tpl.title}（${tpl.provenance.source}）`,
          files: [
            { path: 'game.json', content: manifestJson({ ...manifest, currentRevision: 1, updatedAt: manifest.createdAt }) },
            ...templateFiles,
          ],
          requestId,
        });
        res.status(201).json({ project: getGameProject(manifest.id), revision: result.revision });
      } catch (error) {
        deleteProjectWorkspace(manifest.id);
        deleteGameProject(manifest.id);
        throw error;
      }
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // ===== 单词闯关：词表 → 可玩工程（学习教育） =====
  // 接口与后端工具 game_vocab_quest_build 共用 createVocabQuestProject：结构化 words 或原始 text 均可，
  // 缺音标/例句/词根自动补占位，词数需≥3；产物为独立游戏工程，可试玩/验收/导出分享。
  router.post('/vocab-quest/build', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        words?: unknown; text?: unknown; title?: unknown; description?: unknown; perLevel?: unknown; passRatio?: unknown;
      };
      const created = createVocabQuestProject(
        {
          words: Array.isArray(body.words) ? (body.words as never) : undefined,
          text: typeof body.text === 'string' ? body.text : undefined,
          title: typeof body.title === 'string' ? body.title : undefined,
          description: typeof body.description === 'string' ? body.description : undefined,
          perLevel: body.perLevel,
          passRatio: body.passRatio,
        },
        userIdOf(req),
      );
      res.status(201).json({ project: created.project, revision: created.revision, wordCount: created.wordCount });
    } catch (error) {
      sendStoreError(res, error);
    }
  });

  // 预览运行器（Task 2.2）：独立 loopback 端口 = 独立 origin，宿主与游戏互不可见。
router.get('/preview/status', (_req: Request, res: Response) => {
  res.json(gamePreviewServer.status());
});

router.post('/preview/start', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as { projectId?: string; templateId?: string };
    const templateId = String(body.templateId || '');
    if (templateId) {
      const template = getGameTemplate(templateId);
      if (!template) throw new GameStoreError('NOT_FOUND', `模板不存在：${templateId}`);
      const status = await gamePreviewServer.ensureRunning();
      res.json({ ...status, url: `${status.origin}/t/${templateId}/?preview=1` });
      return;
    }
    const projectId = String(body.projectId || '');
    const project = getGameProject(projectId);
    if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${projectId}`);
    const status = await gamePreviewServer.ensureRunning();
    res.json({ ...status, url: `${status.origin}/p/${projectId}/?rev=${project.currentRevision}` });
  } catch (error) {
    sendStoreError(res, error);
  }
});

router.post('/preview/stop', async (_req: Request, res: Response) => {
  await gamePreviewServer.stop();
  res.json({ running: false });
});

  return router;
}

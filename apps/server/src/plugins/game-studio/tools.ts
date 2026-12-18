// 游戏制作人智能体原生工具面（tasks/game-studio-self-developed/plan.md Task 5.1/5.2）
//
// 对齐 OpenGame 的 12 工具能力面（game-projects.ts 的公开契约），但全部原生实现，
// 不连任何第三方 MCP。纪律（plan.md Task 5.1 验收）：
//   - 所有写工具必须携带 projectId / expectedRevision / requestId；
//   - 不提供任意文件系统路径访问（路径全部收口在 GameWorkspaceStore）；
//   - 工具返回结构化结果与真实产物路径；"写入成功"绝不等价于"游戏可玩"（validate/playtest 说了算）。
import type { PluginContext } from '@yan-zhi/core';
import {
  GameStoreError,
  createGameProject,
  deleteGameProject,
  getGameProject,
  listGameProjects,
  listGameRevisions,
  registerGameAsset,
  listGameAssets,
  listGameAssetsMissingProvenance,
  listGameAssetsMissingAiDisclosure,
} from '../../services/game-project-store.js';
import { listProjectFiles, readProjectTextFile, readProjectFile } from '../../services/game-workspace-store.js';
import { checkSteamBuildVdf } from '../../services/steam-build-check.js';
import { checkAssetsLedger } from '../../services/game-assets-ledger.js';
import { writeProjectRevision } from '../../services/game-revision-service.js';
import { validateAndRecordGameProject } from '../../services/game-validator.js';
import { exportGamePackageOnSurface } from '../../services/game-export-service.js';
import { detectExternalEngines, buildExternalGame } from '../../services/game-external-engine.js';
import {
  runPlaytest,
  runSimulation,
  captureCover,
  recordTrailer,
} from '../../services/game-qa-service.js';
import { runGroundTruth } from '../../services/game-groundtruth-service.js';
import { runGameVerification } from '../../services/game-verify-service.js';
import { runAgentArena } from '../../services/game-env-service.js';
import { createBlankCanvas2DScaffold, createBlankGodot2DScaffold, createBlankUnityScaffold, createBlankUnrealScaffold, createBlankCocosScaffold } from './scaffold.js';
import { listGameTemplates, getGameTemplate } from '../../services/game-project-store.js';
import { listTemplateFiles, readTemplateFile } from '../../services/game-template-store.js';
import {
  detectGameToolchains,
  listGameProjectTargets,
  patchGameProjectTarget,
} from '../../services/game-target-service.js';
import {
  autoConfigureGameTargetFromConnections,
  listGamePlatformConnections,
  replaceGamePlatformResources,
} from '../../services/game-platform-service.js';
import { uploadGameTarget } from '../../services/game-release-adapter.js';
import { importExternalGameProjectOnSurface } from '../../services/game-project-import-service.js';
import { testGameTargetAds } from '../../services/game-ad-service.js';

type McpResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

function textResult(data: unknown, isError = false): McpResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], ...(isError ? { isError: true } : {}) };
}

/** 统一错误形状：Agent 能拿到 code / message / details / retryable 并决定重试或上报 */
function errorResult(error: unknown): McpResult {
  if (error instanceof GameStoreError) {
    return textResult({
      error: { code: error.code, message: error.message, details: error.details, retryable: error.retryable },
    }, true);
  }
  return textResult({
    error: { code: 'INTERNAL', message: (error as Error)?.message ?? String(error), retryable: false },
  }, true);
}

function optionalStr(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * 注册游戏工程工具。写工具的 expectedRevision 语义：
 * 先 game_project_get 拿 currentRevision → 带着它写入 → 409 冲突时重新 get 再改。
 */
export function registerGameProjectTools(ctx: PluginContext): void {
  // ===== 读取面 =====
  ctx.registerTool({
    name: 'game_project_list',
    description: '列出全部游戏工程（含当前 revision 与状态）',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => textResult({ projects: listGameProjects() }),
  });

  ctx.registerTool({
    name: 'game_project_get',
    description: '读取游戏工程的清单、文件清单、版本历史与最近质量证据',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string', description: '工程 ID（gp_ 前缀）' } },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        const project = getGameProject(String(args.projectId));
        if (!project) throw new GameStoreError('NOT_FOUND', `工程不存在：${args.projectId}`);
        return textResult({
          project,
          files: listProjectFiles(project.id),
          revisions: listGameRevisions(project.id).slice(0, 20),
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_read_file',
    description: '读取游戏工程内的文本文件（源码/设计文档）',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        path: { type: 'string', description: '工程内相对路径，如 src/main.js' },
      },
      required: ['projectId', 'path'],
    },
    execute: async (args) => {
      try {
        const path = optionalStr(args.path);
        if (!path) throw new GameStoreError('INVALID_INPUT', 'path 不能为空');
        return textResult({ path, content: readProjectTextFile(String(args.projectId), path) });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  // ===== 写入面（全部走版本服务：乐观锁 + 幂等 + 快照） =====
  ctx.registerTool({
    name: 'game_project_create',
    description: '创建游戏工程（默认 Canvas 2D；engine=godot/unity/unreal/cocos 时生成可在对应官方编辑器打开、可被 game_target_build 驱动的最小骨架）',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '工程名称' },
        engine: { type: 'string', enum: ['canvas', 'godot', 'unity', 'unreal', 'cocos'], description: '引擎，默认 canvas' },
        orientation: { type: 'string', enum: ['landscape', 'portrait'], description: '画幅，默认 landscape' },
        gameRef: { type: 'string', description: '知识游戏稳定绑定（可选，[a-z0-9][a-z0-9._-]* ≤64，全局唯一；重复绑定返回 409）' },
        requestId: { type: 'string', description: '幂等请求 ID' },
      },
      required: ['title'],
    },
    execute: async (args) => {
      try {
        const ENGINE_IDS = ['canvas', 'godot', 'unity', 'unreal', 'cocos'] as const;
        type EngineId = typeof ENGINE_IDS[number];
        const engine: EngineId = (ENGINE_IDS as readonly string[]).includes(String(args.engine)) ? (args.engine as EngineId) : 'canvas';
        const runtimeOf: Record<EngineId, string> = { canvas: 'canvas2d', godot: 'external-godot', unity: 'external-unity', unreal: 'external-unreal', cocos: 'external-cocos' };
        const manifest = createGameProject({
          title: String(args.title || ''),
          runtime: runtimeOf[engine] as any,
          engine,
          orientation: args.orientation === 'portrait' ? 'portrait' : 'landscape',
          gameRef: typeof args.gameRef === 'string' ? args.gameRef : null,
          userId: 'guest',
        });
        try {
          const m = { ...manifest, currentRevision: 1, updatedAt: manifest.createdAt };
          const files = engine === 'godot' ? createBlankGodot2DScaffold({ manifest: m })
            : engine === 'unity' ? createBlankUnityScaffold({ manifest: m })
            : engine === 'unreal' ? createBlankUnrealScaffold({ manifest: m })
            : engine === 'cocos' ? createBlankCocosScaffold({ manifest: m })
            : createBlankCanvas2DScaffold({ manifest: m });
          const result = writeProjectRevision({
            projectId: manifest.id,
            expectedRevision: 0,
            summary: engine === 'canvas' ? '创建空白工程' : `创建 ${engine} 工程脚手架`,
            files,
            requestId: optionalStr(args.requestId) ?? null,
          });
          return textResult({ project: getGameProject(manifest.id), revision: result.revision });
        } catch (error) {
          deleteGameProject(manifest.id);
          throw error;
        }
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_import',
    description: '把用户明确指定的本机 Cocos Creator / Godot 工程导入受版本管理的工作区。只复制源码和资源，跳过缓存/构建/.git/私钥文件；后续 AI 修改、版本和构建都针对同一份导入工程',
    inputSchema: {
      type: 'object',
      properties: {
        sourcePath: { type: 'string', description: '用户已授权导入的本机绝对路径' },
        title: { type: 'string', description: '可选工程名；不传则读取工程配置' },
        orientation: { type: 'string', enum: ['landscape', 'portrait'] },
        engine: { type: 'string', enum: ['godot', 'cocos'], description: '可选校验项；与检测结果不一致时拒绝导入' },
        requestId: { type: 'string' },
      },
      required: ['sourcePath'],
    },
    execute: async (args, toolCtx) => {
      try {
        return textResult(await importExternalGameProjectOnSurface({
          sourcePath: String(args.sourcePath || ''),
          title: optionalStr(args.title),
          orientation: args.orientation === 'portrait' ? 'portrait' : args.orientation === 'landscape' ? 'landscape' : undefined,
          engine: args.engine === 'godot' || args.engine === 'cocos' ? args.engine : undefined,
          userId: toolCtx?.userId || 'guest',
          requestId: optionalStr(args.requestId),
        }));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_write_files',
    description: '批量写入游戏工程源码并提交不可变版本。必须先 game_project_get 获取 currentRevision 作为 expectedRevision；失败时读取返回的 diagnostics 修复后重试',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        expectedRevision: { type: 'number', description: '乐观锁：调用时的 currentRevision' },
        summary: { type: 'string', description: '本次修改摘要' },
        requestId: { type: 'string', description: '幂等请求 ID（推荐，避免重试产生重复版本）' },
        files: {
          type: 'array',
          description: '要写入的文本文件（最多 100 个 / 单文件 8MiB）',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, content: { type: 'string' } },
            required: ['path', 'content'],
          },
        },
      },
      required: ['projectId', 'expectedRevision', 'files'],
    },
    execute: async (args) => {
      try {
        const files = Array.isArray(args.files)
          ? (args.files as Array<{ path: unknown; content: unknown }>).map((f) => ({
              path: String(f.path ?? ''),
              content: String(f.content ?? ''),
            }))
          : [];
        const result = writeProjectRevision({
          projectId: String(args.projectId),
          expectedRevision: Number(args.expectedRevision),
          summary: optionalStr(args.summary) ?? '修改源码',
          requestId: optionalStr(args.requestId) ?? null,
          files,
        });
        return textResult({
          created: result.created,
          revision: result.revision,
          reminder: '写入成功不等于游戏可玩：请执行 game_project_validate，必要时 playtest',
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_template_list',
    description: '列出可用的游戏模板（Remix 来源，含许可记录）',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => textResult({ templates: listGameTemplates({ enabledOnly: true }) }),
  });

  ctx.registerTool({
    name: 'game_template_remix',
    description: '从模板复制独立工程（新 ID / revision 1 / 来源与许可随工程）',
    inputSchema: {
      type: 'object',
      properties: {
        templateId: { type: 'string' },
        title: { type: 'string', description: '新工程名称' },
        requestId: { type: 'string' },
      },
      required: ['templateId', 'title'],
    },
    execute: async (args) => {
      try {
        const tpl = getGameTemplate(String(args.templateId));
        if (!tpl) throw new GameStoreError('NOT_FOUND', `模板不存在：${args.templateId}`);
        const manifest = createGameProject({
          title: String(args.title || ''),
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
          userId: 'guest',
        });
        try {
          const files = listTemplateFiles(tpl.id)
            .filter((f) => f.path !== 'game.json')
            .map((f) => ({ path: f.path, content: readTemplateFile(tpl.id, f.path).toString('utf8') }));
          const result = writeProjectRevision({
            projectId: manifest.id,
            expectedRevision: 0,
            summary: `Remix 自模板 ${tpl.title}`,
            requestId: optionalStr(args.requestId) ?? null,
            files,
          });
          return textResult({ project: getGameProject(manifest.id), revision: result.revision });
        } catch (error) {
          deleteGameProject(manifest.id);
          throw error;
        }
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  // ===== 质量面（每个都产出证据，Agent 不得把写入成功谎报为通过） =====
  ctx.registerTool({
    name: 'game_project_validate',
    description: '静态校验游戏工程（入口/资源/禁外链/语法），结果入库为证据；返回逐条诊断与修复建议',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(validateAndRecordGameProject(String(args.projectId)));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_ground_truth',
    description: '验证 design/knowledge.json 中每条 skill 规则是否真实影响胜负：运行 informed 与 mis:K 策略并写入证据报告',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        seed: { type: 'number', description: '基础种子；默认从 42 派生三组固定种子' },
      },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(await runGroundTruth({
          projectId: String(args.projectId),
          seed: args.seed === undefined ? undefined : Number(args.seed),
        }));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_verify',
    description: '聚合验收（对标 ga verify）：一次跑六道检查——能玩(playtest+静态)、新人看得懂(beginner·可 pending)、好看(cover 软门)、公平(fairness·可 pending)、规则决定结果(groundTruth)、可复现(simulate)。报告写入 evidence/verify/report.json。只有已实装硬门决定通过，pending 项不冒充通过',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        seed: { type: 'number', description: '基础种子，透传给 groundTruth/simulate' },
      },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(await runGameVerification({
          projectId: String(args.projectId),
          seed: args.seed === undefined ? undefined : Number(args.seed),
        }));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_arena',
    description: '运行人机共用训练环境擂台：加载 design/env.json 声明，以 random/greedy/informed 三种策略无头驱动游戏，计算留出集 mastery（informed 须显著胜过基线）和 20–80% 有效难度区间，报告落 evidence/arena/report.json',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        seed: { type: 'number', description: '基础种子；env manifest 内已声明分档 seeds，此字段为覆盖用' },
      },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(await runAgentArena({
          projectId: String(args.projectId),
        }));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_playtest',
    description: '无头浏览器试玩（1-4 并发客户端，按画幅视口），采集控制台错误与资源失败并截图留证',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        clients: { type: 'number', description: '并发客户端数 1-4，默认 1' },
      },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(await runPlaytest({ projectId: String(args.projectId), clients: Number(args.clients) || 1 }));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_simulate',
    description: '确定性仿真（需游戏暴露 window.__yzGameTestHooks）；无钩子会如实返回不支持',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        seed: { type: 'number', description: '仿真种子，默认 42' },
      },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(await runSimulation({ projectId: String(args.projectId), seed: Number(args.seed) || 42 }));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_capture_cover',
    description: '从真实运行画面捕获封面（截取 canvas，写入 assets/cover.png 并登记素材）',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(await captureCover({ projectId: String(args.projectId) }));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_record_trailer',
    description: '录制真实游戏画面并经 FFmpeg 生成 MP4 预告片（evidence/trailer/）',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        durationSec: { type: 'number', description: '录制秒数 3-30，默认 12' },
      },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(await recordTrailer({ projectId: String(args.projectId), durationSec: Number(args.durationSec) || 12 }));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_export',
    description: '导出独立游戏包（ZIP）：先过质量门槛（校验+素材许可审计），产物含 CREDITS 与内容哈希清单，解压即可独立运行',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(await exportGamePackageOnSurface(String(args.projectId)));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  // 素材台账写入面（DB game_asset）。没有这个入口，listGameAssetsMissingAiDisclosure
  // 与发布闸门里的 AI 披露审计就永远是空结果 —— 等于写了不生效。
  ctx.registerTool({
    name: 'game_asset_register',
    description:
      '把素材登记进素材台账（game_asset）：来源/许可/作者/改动说明，以及 AI 生成标记与 AI 披露说明。新增任何外部素材、或使用了 AI 生成的素材，都必须调用它登记——发布闸门会按这张表拦「来源缺失」与「AI 素材未披露」。path 必须是工程内真实存在的文件；只登记引用信息，不传密码/Cookie',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        assets: {
          type: 'array',
          description: '要登记的素材项，可一次批量',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string', description: '工程相对路径，如 assets/player.png' },
              kind: { type: 'string', enum: ['image', 'audio', 'font', 'model', 'video', 'other'] },
              source: { type: 'string', description: '来源：URL / 自制 / 素材包名 / 上游仓库名' },
              license: { type: 'string', description: '许可证，如 CC0、Apache-2.0、自有版权' },
              author: { type: 'string' },
              modifications: { type: 'string', description: '对原素材做了什么改动' },
              aiGenerated: { type: 'boolean', description: '是否由 AI 生成/绘制（Steam 上架需披露）' },
              aiDisclosure: {
                type: 'string',
                description: 'aiGenerated=true 时必填：用的什么模型/工具、预生成还是运行时实时生成、玩家可见性',
              },
            },
            required: ['path'],
          },
        },
      },
      required: ['projectId', 'assets'],
    },
    execute: async (args) => {
      try {
        const projectId = String(args.projectId);
        const items = Array.isArray(args.assets) ? (args.assets as Array<Record<string, unknown>>) : [];
        if (!items.length) {
          return textResult({ ok: false, error: { code: 'INVALID_INPUT', message: 'assets 不能为空' } });
        }
        const sizeOf = new Map(
          listProjectFiles(projectId).map((f) => [String(f.path).replace(/\\/g, '/'), Number(f.size) || 0]),
        );
        const registered: Array<Record<string, unknown>> = [];
        const rejected: Array<{ path: string; reason: string }> = [];
        for (const item of items) {
          const rel = String(item?.path || '').trim().replace(/\\/g, '/');
          if (!rel || rel.includes('..') || rel.startsWith('/')) {
            rejected.push({ path: rel, reason: '非法路径（必须是工程内相对路径）' });
            continue;
          }
          if (!sizeOf.has(rel)) {
            rejected.push({ path: rel, reason: '工程内不存在该文件（先 game_project_write_files 落盘再登记）' });
            continue;
          }
          const aiGenerated = item.aiGenerated === true;
          const aiDisclosure = String(item.aiDisclosure || '').trim();
          if (aiGenerated && !aiDisclosure) {
            rejected.push({
              path: rel,
              reason: 'aiGenerated=true 必须同时给 aiDisclosure（模型/工具、预生成或实时生成、玩家可见性）',
            });
            continue;
          }
          const kind = ['image', 'audio', 'font', 'model', 'video', 'other'].includes(String(item.kind))
            ? (String(item.kind) as 'image')
            : undefined;
          const record = registerGameAsset({
            projectId,
            path: rel,
            kind,
            size: sizeOf.get(rel),
            // 留空就存 null，让 listGameAssetsMissingProvenance 真能拦；
            // 填「未说明」之类的占位会把空登记骗过闸门 = 假生效。
            provenance: {
              source: String(item.source || '').trim() || (aiGenerated ? 'AI 生成' : ''),
              license: String(item.license || '').trim(),
              author: String(item.author || '').trim(),
              modifications: String(item.modifications || '').trim() || undefined,
              aiGenerated,
              aiDisclosure: aiDisclosure || undefined,
            },
          });
          registered.push({
            path: record.path,
            kind: record.kind,
            size: record.size,
            source: record.provenance?.source ?? null,
            license: record.provenance?.license ?? null,
            aiGenerated: record.provenance?.aiGenerated === true,
          });
        }
        const missingProvenance = listGameAssetsMissingProvenance(projectId);
        const missingAiDisclosure = listGameAssetsMissingAiDisclosure(projectId);
        return textResult({
          ok: rejected.length === 0,
          registered,
          rejected,
          remaining: {
            missingProvenance: missingProvenance.map((a) => a.path),
            missingAiDisclosure: missingAiDisclosure.map((a) => a.path),
          },
          note: '台账已登记后仍要用 game_project_export / game_target_upload 过闸门；DB 登记与 design/assets.csv 是两套登记面，任一登记即算已登记',
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_asset_audit',
    description:
      '素材台账自查（只读，与发布闸门口径完全一致）：DB 侧缺来源/许可、AI 素材未披露；CSV 侧（design/assets.csv）孤儿素材、假透明（标了 transparent 但 PNG 实际无 alpha 通道，或有通道却每像素全不透明＝烤了背景）。发布/提审前先跑它，把缺项列成给用户看的清单',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        const projectId = String(args.projectId);
        const files = listProjectFiles(projectId);
        const dbAssets = listGameAssets(projectId);
        const dbRegisteredPaths = new Set(dbAssets.map((a) => String(a.path).replace(/\\/g, '/')));
        let csvText: string | null = null;
        try {
          csvText = readProjectTextFile(projectId, 'design/assets.csv');
        } catch {
          csvText = null;
        }
        const ledgerDiags = checkAssetsLedger({
          csvText,
          assetFilePaths: files.map((f) => f.path),
          dbRegisteredPaths,
          readPng: (p) => {
            try {
              return readProjectFile(projectId, p);
            } catch {
              return null;
            }
          },
        });
        return textResult({
          ok: true,
          db: {
            registered: dbAssets.length,
            missingProvenance: listGameAssetsMissingProvenance(projectId).map((a) => a.path),
            missingAiDisclosure: listGameAssetsMissingAiDisclosure(projectId).map((a) => a.path),
          },
          csv: { exists: csvText !== null, diagnostics: ledgerDiags },
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_steam_build_check',
    description: 'Steam 上传前的 AppBuild VDF 静态预检（移植 check_steam_build.py 核心）：查 AppID/DepotID 数值、Depots 是否为空、depot 脚本是否存在、DepotID 与键是否一致、ContentRoot/FileMapping。默认扫描工程内 evidence/releases/**/app_build.vdf，也可指定 path。只读，不跑 steamcmd、不上传',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        path: { type: 'string', description: '可选：指定 app_build.vdf 的工程相对路径；不传则自动扫描' },
      },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        const projectId = String(args.projectId);
        const files = listProjectFiles(projectId).map((f) => f.path.replace(/\\/g, '/'));
        const target = args.path
          ? String(args.path)
          : files.find((p) => /(^|\/)app_build\.vdf$/i.test(p));
        if (!target) {
          return textResult({ ok: false, problems: [{ code: 'app-build-vdf-not-found', message: '工程内未找到 app_build.vdf（可先 game_target_upload 生成，或用 path 指定）' }] });
        }
        const dir = target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : '';
        const appText = readProjectTextFile(projectId, target);
        // depot 脚本与 app_build.vdf 同目录；用文件名解析回工程路径读取
        const result = checkSteamBuildVdf(appText, (fileName) => {
          const rel = dir ? `${dir}/${fileName}` : fileName;
          return files.includes(rel) ? readProjectTextFile(projectId, rel) : null;
        });
        return textResult({ ...result, checkedFile: target });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'external_engines_detect',
    description: '检测本机已官方安装的 Unity / Unreal / Cocos Creator / Godot 编辑器（只读检测，绝不安装引擎）',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => {
      try {
        return textResult(detectExternalEngines());
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_toolchain_detect',
    description: '检测本机游戏引擎与发布工具链：Unity/Unreal/Cocos Creator/Godot、微信开发者工具、支付宝 minidev CLI、steamcmd。只读，不安装软件、不伪造可用状态',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => {
      try {
        return textResult(detectGameToolchains());
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_target_list',
    description: '列出游戏工程可用的多发布目标与当前配置状态（Web、微信小游戏、支付宝小游戏、Steam Windows/Linux/macOS），包含引擎支持级别与说明',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(listGameProjectTargets(String(args.projectId)));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_target_configure',
    description: '配置游戏发布目标（AppID/凭据引用、方向、分包、广告位、Steam AppID/Depot/分支等）。只能保存 not-configured/configured；构建、上传、提审、上线状态必须由真实执行流程推进，模型不能直接写入',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        targetId: { type: 'string', enum: ['web', 'wechat-minigame', 'alipay-minigame', 'steam-windows', 'steam-linux', 'steam-macos'] },
        status: {
          type: 'string',
          enum: ['not-configured', 'configured'],
          description: '仅配置态；执行态由真实构建/上传结果写入',
        },
        profile: { type: 'object', description: '目标配置；凭据只传引用（appIdRef/adUnitIdRef），不传密码、Cookie、token 或私钥明文' },
      },
      required: ['projectId', 'targetId'],
    },
    execute: async (args) => {
      try {
        return textResult(patchGameProjectTarget(
          String(args.projectId),
          String(args.targetId),
          {
            ...(typeof args.status === 'string' ? { status: args.status as any } : {}),
            ...(args.profile && typeof args.profile === 'object' ? { profile: args.profile as any } : {}),
          },
        ));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_build',
    description: '构建外部引擎工程（Cocos/Godot/Unity/Unreal）：调用官方命令行，记录日志、产物哈希与发布操作。Godot 默认 Steam Windows，Cocos 默认微信小游戏；可用 targetId 指定目标',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        targetId: { type: 'string', enum: ['web', 'wechat-minigame', 'alipay-minigame', 'steam-windows', 'steam-linux', 'steam-macos'] },
        target: { type: 'string', description: 'Unity/Unreal 旧构建目标（StandaloneWindows64 / Shipping）' },
        preset: { type: 'string', description: 'Godot 导出预设名（可选）' },
      },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(await buildExternalGame({
          projectId: String(args.projectId),
          target: optionalStr(args.target),
          targetId: optionalStr(args.targetId) as any,
          preset: optionalStr(args.preset),
        }));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_target_upload',
    description: '上传当前 revision 的构建到平台开发版：微信走官方开发者工具 CLI，支付宝走官方 minidev CLI，Steam 生成 VDF 并通过 steamcmd 上传到非 default 测试分支。必须 confirm=true；不冒充提审或正式上线',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        targetId: { type: 'string', enum: ['wechat-minigame', 'steam-windows', 'steam-linux', 'steam-macos', 'alipay-minigame'] },
        confirm: { type: 'boolean', description: '用户已明确确认将上传到哪个目标账号/分支；不传或 false 一律拒绝' },
        buildId: { type: 'string', description: '可选；不传时使用当前 revision 最新的 passed 构建' },
        version: { type: 'string', description: '微信上传版本号（默认 0.1.<revision>）' },
        description: { type: 'string' },
        steamUsername: { type: 'string', description: 'Steam 构建账号用户名（不传则取已连接 Steam 账号元数据）' },
      },
      required: ['projectId', 'targetId', 'confirm'],
    },
    execute: async (args, toolCtx) => {
      try {
        return textResult(await uploadGameTarget({
          projectId: String(args.projectId),
          targetId: String(args.targetId) as any,
          confirm: args.confirm === true,
          buildId: optionalStr(args.buildId),
          version: optionalStr(args.version),
          description: optionalStr(args.description),
          steamUsername: optionalStr(args.steamUsername),
          userId: toolCtx?.userId || 'guest',
        }));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_platform_connection_list',
    description: '列出当前用户已连接的微信小游戏、支付宝小游戏、Steamworks 账号及其缓存的 AppID/广告位/Steam App-Depot 资源；永不返回密钥、Cookie 或 Token 明文',
    inputSchema: {
      type: 'object',
      properties: {
        includeDisconnected: { type: 'boolean', description: '是否包含已断开连接（默认 false）' },
      },
    },
    execute: async (args, toolCtx) => {
      try {
        const list = listGamePlatformConnections(toolCtx?.userId || 'guest');
        return textResult({
          connections: args.includeDisconnected === true ? list : list.filter((item) => item.status !== 'disconnected'),
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_platform_resource_sync',
    description: '把已登录平台页面/官方工具发现的 AppID、小游戏、广告位、Steam App/Depot 写入本地缓存，供目标自动配置。禁止传入密码、Cookie、Token 或私钥',
    inputSchema: {
      type: 'object',
      properties: {
        connectionId: { type: 'string' },
        resources: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['minigame', 'app', 'depot', 'ad-unit', 'subject', 'unknown'] },
              externalId: { type: 'string' },
              name: { type: 'string' },
              status: { type: 'string' },
              metadata: { type: 'object' },
            },
            required: ['type', 'externalId'],
          },
        },
      },
      required: ['connectionId', 'resources'],
    },
    execute: async (args, toolCtx) => {
      try {
        return textResult({
          connection: replaceGamePlatformResources(
            toolCtx?.userId || 'guest',
            String(args.connectionId),
            Array.isArray(args.resources) ? args.resources as any : [],
          ),
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_target_auto_configure',
    description: '从已连接的平台账号缓存自动匹配并写入目标配置：唯一小游戏/App 自动选中，广告位与 Steam Depot 自动带入；多个候选时返回清单要求选择，不替用户猜',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        targetId: { type: 'string', enum: ['wechat-minigame', 'alipay-minigame', 'steam-windows', 'steam-linux', 'steam-macos'] },
      },
      required: ['projectId', 'targetId'],
    },
    execute: async (args, toolCtx) => {
      try {
        return textResult(autoConfigureGameTargetFromConnections(
          String(args.projectId),
          String(args.targetId) as any,
          toolCtx?.userId || 'guest',
        ));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_ad_mock_test',
    description: '对已配置的广告位运行本地 AdBridge Mock：验证激励视频/插屏/Banner 的展示、关闭和奖励事件，不发真实广告请求；Steam 明确返回不走广告桥',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        targetId: { type: 'string', enum: ['web', 'wechat-minigame', 'alipay-minigame', 'steam-windows', 'steam-linux', 'steam-macos'] },
      },
      required: ['projectId', 'targetId'],
    },
    execute: async (args) => {
      try {
        return textResult(await testGameTargetAds(String(args.projectId), String(args.targetId)));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'game_project_delete',
    description: '删除游戏工程（工作区文件与全部记录一并清除，不可恢复）',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        const projectId = String(args.projectId);
        const { deleteProjectWorkspace } = await import('../../services/game-workspace-store.js');
        deleteProjectWorkspace(projectId);
        return textResult({ removed: deleteGameProject(projectId) });
      } catch (error) {
        return errorResult(error);
      }
    },
  });
}

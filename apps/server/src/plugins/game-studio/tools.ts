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
} from '../../services/game-project-store.js';
import { listProjectFiles, readProjectTextFile } from '../../services/game-workspace-store.js';
import { writeProjectRevision } from '../../services/game-revision-service.js';
import { validateAndRecordGameProject } from '../../services/game-validator.js';
import { exportGamePackage } from '../../services/game-export-service.js';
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
import { createBlankCanvas2DScaffold } from './scaffold.js';
import { listGameTemplates, getGameTemplate } from '../../services/game-project-store.js';
import { listTemplateFiles, readTemplateFile } from '../../services/game-template-store.js';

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
    description: '创建空白 Canvas 2D 游戏工程（生成可运行最小工程与设计文档脚手架）',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '工程名称' },
        orientation: { type: 'string', enum: ['landscape', 'portrait'], description: '画幅，默认 landscape' },
        gameRef: { type: 'string', description: '知识游戏稳定绑定（可选，[a-z0-9][a-z0-9._-]* ≤64，全局唯一；重复绑定返回 409）' },
        requestId: { type: 'string', description: '幂等请求 ID' },
      },
      required: ['title'],
    },
    execute: async (args) => {
      try {
        const manifest = createGameProject({
          title: String(args.title || ''),
          runtime: 'canvas2d',
          orientation: args.orientation === 'portrait' ? 'portrait' : 'landscape',
          gameRef: typeof args.gameRef === 'string' ? args.gameRef : null,
          userId: 'guest',
        });
        try {
          const result = writeProjectRevision({
            projectId: manifest.id,
            expectedRevision: 0,
            summary: '创建空白工程',
            files: createBlankCanvas2DScaffold({ manifest: { ...manifest, currentRevision: 1, updatedAt: manifest.createdAt } }),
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
        return textResult(exportGamePackage(String(args.projectId)));
      } catch (error) {
        return errorResult(error);
      }
    },
  });

  ctx.registerTool({
    name: 'external_engines_detect',
    description: '检测本机已官方安装的 Unity / Unreal 编辑器（只读检测，绝不安装引擎）',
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
    name: 'game_project_build',
    description: '构建外部引擎工程（Unity/Unreal）：调用官方命令行，日志落证据目录；编辑器未安装或路径无效时明确阻断',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        target: { type: 'string', description: '构建目标（默认 StandaloneWindows64 / Shipping）' },
      },
      required: ['projectId'],
    },
    execute: async (args) => {
      try {
        return textResult(await buildExternalGame({ projectId: String(args.projectId), target: optionalStr(args.target) }));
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

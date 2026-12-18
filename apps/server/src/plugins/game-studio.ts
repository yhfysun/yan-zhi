import { applyBuiltinSeed } from '../host-bridge.js';
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { createGameStudioRouter, gamePreviewServer } from './game-studio/routes.js';
import { GAME_DESIGNER_AGENT_ID, gameDesignerAgentDefs, gameStudioScene } from './game-studio/seed.js';
import { registerGameProjectTools } from './game-studio/tools.js';
import { ensureBuiltinGameTemplates } from './game-studio/builtin-templates.js';
import { registerVocabQuestTool } from './game-studio/vocab-quest-build.js';

export const GAME_STUDIO_ID = 'game-studio';

export const gameStudioManifest: PluginManifest = {
  id: GAME_STUDIO_ID,
  name: '游戏工作室',
  version: '0.1.0',
  category: '操作',
  description: '从创意或 Cocos/Godot 工程制作游戏：多引擎构建、平台账号连接、微信/支付宝/Steam 目标与开发版发布。与顶栏 AI 代玩是两个独立功能。',
  permissions: ['fs', 'network'],
  contributes: {
    tools: [
      'game_project_list', 'game_project_get', 'game_project_read_file',
      'game_project_create', 'game_project_import', 'game_project_write_files',
      'game_template_list', 'game_template_remix',
      'game_project_validate', 'game_project_ground_truth', 'game_project_playtest', 'game_project_simulate',
      'game_project_capture_cover', 'game_project_record_trailer', 'game_project_export', 'game_project_build', 'external_engines_detect', 'game_project_delete',
      'game_toolchain_detect', 'game_target_list', 'game_target_configure', 'game_target_upload',
      'game_platform_connection_list', 'game_platform_resource_sync', 'game_target_auto_configure',
      'game_ad_mock_test',
      'game_vocab_quest_build',
    ],
    mode: {
      key: 'game-studio',
      label: '游戏工作室',
      desc: '模板 Remix · 游戏源码 · 自动测试 · 封面预告片 · 发布',
      icon: 'VideoPlay',
      route: '/game-studio',
      fallbackAgent: GAME_DESIGNER_AGENT_ID,
      desktopOnly: true,
      chatPlacement: 'side',
    },
    routes: [
      { path: '/game-studio', name: 'game-studio', component: 'views/GameStudioWorkbench.vue' },
    ],
  },
};

/**
 * 第三方 OpenGame sidecar 运行时已于 2026-12-01 下架（Task 0.1）。
 * 插件保留模式注册与游戏制作人智能体种子；阶段 1 起在此接入
 * 自研 GameProjectService（tasks/game-studio-self-developed/plan.md）。
 */
const gameStudioModule: PluginModule = {
  activate(ctx) {
    applyBuiltinSeed({
      agents: gameDesignerAgentDefs,
      scenes: [gameStudioScene],
    });
    // 阶段 5：游戏制作人智能体的原生工具面（创建/读取/写入/校验/试玩/仿真/封面/预告片/Remix）
    registerGameProjectTools(ctx);
    // 学习教育：词表一键生成「单词闯关」工程，供 AI 代玩在对话里调用（read_word → 本工具 → 可玩工程）
    registerVocabQuestTool(ctx);
    ctx.registerBackendRoute((app: unknown) => {
      const target = app as { use: (handler: unknown) => void };
      target.use(createGameStudioRouter());
    });
    // 开机幂等装配内置游戏模板（如「单词闯关」），让 game_template_list 直接可见、可 Remix。
    // 该函数内部已逐项 try/catch，不会抛错阻断插件激活。
    try {
      const r = ensureBuiltinGameTemplates();
      if (r.installed.length) console.log(`[game-studio] 内置模板装配：新增 ${r.installed.length} 个`);
      if (r.errors.length) console.warn(`[game-studio] 内置模板装配部分失败：${r.errors.join('; ')}`);
    } catch (e) {
      console.warn('[game-studio] 内置模板装配异常（不影响插件其余功能）：', (e as Error)?.message || e);
    }
  },
  async deactivate() {
    // 退出不残留子进程/监听（plan.md Task 10.1 前置约束）
    await gamePreviewServer.stop();
  },
};

export { gameStudioModule };

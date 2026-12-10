// Game Pilot · 插件入口（方案第四节：服务端插件，仅 Pro 桌面端）
//
// 首发场景是游戏工作室「AI 试玩员」：自动试玩自有模板、走主流程、暴露卡点、产出 QA 证据。
// 消费级桌面代玩是实验能力，本插件不提供面向普通用户的默认入口。
import type { PluginContext, PluginManifest, PluginModule } from '@yan-zhi/core';
import { createGamePilotRouter, gamePilot } from './game-pilot/routes.js';
import { registerGamePilotTools } from './game-pilot/tools.js';

export const GAME_PILOT_ID = 'game-pilot';

export const gamePilotManifest: PluginManifest = {
  id: GAME_PILOT_ID,
  name: 'Game Pilot',
  version: '0.1.0',
  category: '操作',
  description: '游戏工作室 AI 试玩员：绑定游戏窗口、按目标自动试玩、产出 QA 证据。仅 Pro 桌面端，默认关闭。',
  permissions: ['fs', 'network'],
  contributes: {
    tools: [
      'game_pilot_windows', 'game_pilot_create', 'game_pilot_preflight',
      'game_pilot_start', 'game_pilot_status', 'game_pilot_pause',
      'game_pilot_takeover', 'game_pilot_return', 'game_pilot_stop', 'game_pilot_panic',
    ],
  },
};

const gamePilotModule: PluginModule = {
  activate(ctx: PluginContext) {
    registerGamePilotTools(ctx);
    ctx.registerBackendRoute((app: unknown) => {
      // 宿主已按 /api/plugin/<pluginId> 挂载，插件内不要再加前缀
      const target = app as { use: (handler: unknown) => void };
      target.use(createGamePilotRouter());
    });
  },
  async deactivate() {
    // 退出不残留按键、输入租约与常驻通道进程
    await gamePilot.shutdown();
  },
};

export { gamePilotModule };

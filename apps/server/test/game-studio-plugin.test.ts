import { describe, expect, it } from 'vitest';
import { validateManifest } from '@yan-zhi/core';
import { PLUGIN_VIEW_LOADERS } from '../../../packages/ui/src/generated/build-modes';
import {
  GAME_STUDIO_ID,
  gameStudioManifest,
  gameStudioModule,
} from '../src/plugins/game-studio.js';

describe('game-studio 模式插件', () => {
  it('使用独立 mode key，不与现有 AI 代玩的浏览器游戏窗混用', () => {
    expect(() => validateManifest(gameStudioManifest)).not.toThrow();
    expect(gameStudioManifest.id).toBe(GAME_STUDIO_ID);
    expect(gameStudioManifest.contributes?.mode).toMatchObject({
      key: 'game-studio',
      label: '游戏工作室',
      route: '/game-studio',
      fallbackAgent: 'a_builtin_game_designer',
      desktopOnly: true,
    });
  });

  it('前端路由可由构建期插件视图装载器解析', () => {
    const route = gameStudioManifest.contributes?.routes?.find((item) => item.path === '/game-studio');
    expect(route).toBeTruthy();
    expect(PLUGIN_VIEW_LOADERS[route!.component]).toBeTypeOf('function');
  });

  it('激活时注册运行时路由并补种游戏制作人', async () => {
    const setups: Array<(app: unknown) => void> = [];
    const ctx = {
      id: GAME_STUDIO_ID,
      log: () => {},
      adapter: {},
      config: {},
      storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
      registerTool: () => ({ dispose: () => {} }),
      registerBackendRoute: (setup: (app: unknown) => void) => {
        setups.push(setup);
        return { dispose: () => {} };
      },
      registerWebSocket: () => ({ dispose: () => {} }),
    };

    gameStudioModule.activate(ctx as never);

    expect(setups).toHaveLength(1);
    const mounted: unknown[] = [];
    setups[0]({ use: (handler: unknown) => mounted.push(handler) });
    expect(mounted).toHaveLength(1);
  });
});

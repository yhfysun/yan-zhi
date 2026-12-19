// AI 导演独立模式插件守门（2026-12-02）。
// 钉住三件事：
//   1) manifest 合法且声明 contributes.mode（key=director / route=/director / desktopOnly）；
//   2) contributes.routes 的组件能被构建期 PLUGIN_VIEW_LOADERS 解析（否则页面空白）；
//   3) P1a 是纯声明式插件：不注册后端路由、不改会话数据；drama 接口暂由 clip-mode 提供。
import { describe, it, expect } from 'vitest';
import { validateManifest } from '@yan-zhi/core';
import { PLUGIN_VIEW_LOADERS, BUILD_MODE_DEFS } from '../../../packages/ui/src/generated/build-modes';
import { directorModeManifest, directorModeModule, DIRECTOR_MODE_ID } from '../src/plugins/director-mode.js';
import { AI_DIRECTOR_AGENT_ID, MEDIA_PRODUCER_AGENT_ID, mediaStudioAgentDefs } from '../src/plugins/director-mode/seed.js';

describe('director-mode 插件清单', () => {
  it('manifest 通过校验且 id/mode 对齐', () => {
    expect(() => validateManifest(directorModeManifest)).not.toThrow();
    expect(directorModeManifest.id).toBe(DIRECTOR_MODE_ID);
    expect(directorModeManifest.contributes?.mode).toMatchObject({
      key: 'director',
      route: '/director',
      icon: 'Film',
      desktopOnly: true,
      fallbackAgent: 'a_builtin_media_producer',
    });
  });

  it('用户可见名称为多媒体工作室，主智能体与 AI 导演专家分离', () => {
    expect(directorModeManifest.name).toBe('多媒体工作室');
    expect(directorModeManifest.contributes?.mode?.label).toBe('多媒体工作室');
    const ids = mediaStudioAgentDefs.map((agent) => agent.id);
    expect(ids).toEqual([MEDIA_PRODUCER_AGENT_ID, AI_DIRECTOR_AGENT_ID]);
    const producer = mediaStudioAgentDefs.find((agent) => agent.id === MEDIA_PRODUCER_AGENT_ID)!;
    const director = mediaStudioAgentDefs.find((agent) => agent.id === AI_DIRECTOR_AGENT_ID)!;
    expect(producer.agent_kind).toBe('main');
    expect(director.agent_kind).toBe('sub');
    expect(String(producer.sub_agent_ids)).toContain(AI_DIRECTOR_AGENT_ID);
  });

  it('contributes.routes 的组件必须在前端插件视图装载表里', () => {
    const routes = directorModeManifest.contributes?.routes || [];
    expect(routes.map((r) => r.path)).toContain('/director');
    for (const r of routes) {
      expect(typeof r.component).toBe('string');
      expect(
        PLUGIN_VIEW_LOADERS[r.component as string],
        `${r.component} 不在 PLUGIN_VIEW_LOADERS —— 运行时会解析到空组件（页面空白）`,
      ).toBeTypeOf('function');
    }
  });

  it('director 与 clip 是两个独立模式 key（导演不再寄生在剪辑里）', () => {
    const keys = BUILD_MODE_DEFS.map((d) => d.key);
    expect(keys).toContain('director');
    expect(keys).toContain('clip');
    const def = BUILD_MODE_DEFS.find((d) => d.key === 'director');
    expect(def?.pluginId).toBe('director-mode');
  });
});

describe('director-mode 激活', () => {
  it('P1a 纯声明式：不注册后端路由、不触碰会话数据', async () => {
    const setups: Array<(app: unknown) => void> = [];
    const ctx = {
      id: DIRECTOR_MODE_ID,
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
    await directorModeModule.activate(ctx as never);
    expect(setups).toHaveLength(0);
  });
});

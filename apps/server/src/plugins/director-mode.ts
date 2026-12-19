/**
 * 多媒体工作室插件（2026-12-02 原 AI 导演模式，2026-12-19 调整为多媒体工作室）。
 *
 * 背景：此前「AI 导演 / 短剧制片台」只是 ClipWorkbench.vue 里的一个 Teleport 浮层，
 * 剪辑台被迫同时承担时间轴与制片两套职责。用户拍板：导演必须是与 clip/dev/wf
 * 平级的**独立模式**（见 tasks/3d-previz/plan-director-mode-and-character-2026-12-02.md）。
 *
 * 用户可见名称为「多媒体工作室」；内部 key / 路由保留 director 兼容既有会话、插件和深链。
 * 插件激活时种入主智能体「多媒体制作人」与导演专家「AI 导演」；
 * 短剧/漫剧制片台作为工作室里的一个创作类型，剪辑模式继续保持独立。
 *
 * ★ 模式 = 能力开关：打包未选 director-mode 就不带视图与入口；停用只让入口消失，
 *   剧集项目与会话数据不随插件走（与 dev/clip 同口径）。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { applyBuiltinSeed } from '../host-bridge.js';
import { mediaStudioAgentDefs } from './director-mode/seed.js';

export const DIRECTOR_MODE_ID = 'director-mode';

export const directorModeManifest: PluginManifest = {
  id: DIRECTOR_MODE_ID,
  name: '多媒体工作室',
  version: '0.1.0',
  category: '操作',
  description:
    '多媒体创作工作台：短剧/漫剧、口播、图片、音频与视频创作；由多媒体制作人牵头，AI 导演负责分镜与镜头调度。'
    + '短剧项目与镜头产物与独立剪辑模式共用同一份数据。',
  permissions: ['fs', 'network', 'shell'],
  contributes: {
    mode: {
      key: 'director',
      label: '多媒体工作室',
      icon: 'Film',
      route: '/director',
      desktopOnly: true,
      fallbackAgent: 'a_builtin_media_producer',
    },
    routes: [
      { path: '/director', name: 'director', component: 'views/DramaWorkbench.vue' },
    ],
  },
};

const directorModeModule: PluginModule = {
  activate() {
    applyBuiltinSeed({ agents: mediaStudioAgentDefs });
    /* 路由仍由 manifest.contributes 声明；drama 接口继续由 clip-mode 插件提供。 */
  },
};

export { directorModeModule };

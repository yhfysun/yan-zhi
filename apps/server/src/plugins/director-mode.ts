/**
 * AI 导演模式插件（2026-12-02）。
 *
 * 背景：此前「AI 导演 / 短剧制片台」只是 ClipWorkbench.vue 里的一个 Teleport 浮层，
 * 剪辑台被迫同时承担时间轴与制片两套职责。用户拍板：导演必须是与 clip/dev/wf
 * 平级的**独立模式**（见 tasks/3d-previz/plan-director-mode-and-character-2026-12-02.md）。
 *
 * 本插件当前切片（P1a）：贡献 mode 元数据 + /director 路由，前端走独立工作台视图。
 * P1b 再把 drama-projects / drama-production / 3d-library 路由与智能体种子
 * 从 clip-mode 物理迁出；在那之前复用剪辑师智能体（其工具面已含 drama_project /
 * api_video_generate），保证现有派发链路零回归。
 *
 * ★ 模式 = 能力开关：打包未选 director-mode 就不带视图与入口；停用只让入口消失，
 *   剧集项目与会话数据不随插件走（与 dev/clip 同口径）。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';

export const DIRECTOR_MODE_ID = 'director-mode';

export const directorModeManifest: PluginManifest = {
  id: DIRECTOR_MODE_ID,
  name: 'AI 导演模式',
  version: '0.1.0',
  category: '操作',
  description:
    '短剧制片工作台：作品库、剧集分镜、角色与场景资产、导演站位、3D 演播台、逐镜视频生产与审片。'
    + '「AI 导演」入口打开 /director；剧集项目与镜头产物与剪辑模式共用同一份数据。',
  permissions: ['fs', 'network', 'shell'],
  contributes: {
    mode: {
      key: 'director',
      label: 'AI 导演',
      icon: 'Film',
      route: '/director',
      desktopOnly: true,
      // P1b 前复用剪辑师智能体（工具面已含 drama_project / api_video_generate）
      fallbackAgent: 'a_builtin_clip_agent',
    },
    routes: [
      { path: '/director', name: 'director', component: 'views/DramaWorkbench.vue' },
    ],
  },
};

const directorModeModule: PluginModule = {
  activate() {
    /* P1a 纯声明式：模式与路由都来自 manifest.contributes，无后端接口注册。 */
  },
};

export { directorModeModule };

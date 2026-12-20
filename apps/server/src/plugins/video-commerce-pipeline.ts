/**
 * 电商带货视频流水线插件（2026-12-19，融入 ClipForge）。
 *
 * 后端：/api/plugin/video-commerce-pipeline/* 脚本/出片/文案/批量接口（services/video-commerce-pipeline.ts 编排）。
 * 模式元数据：贡献 video-commerce 模式入口，兜底智能体 = 带货视频编导。
 *
 * ★ 与 clip-mode / director-mode / shop-ops 的分工：
 *   本插件只做「商品→脚本→成片」的确定性流水线编排，渲染引擎复用 clip-mode 的
 *   clip_project 工具，配音复用 edge-tts，免费素材复用 openverse，商品数据复用 shop_product。
 *   不复制 ClipForge 源码（AGPL-3.0）。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { videoCommerceAgentDefs } from './video-commerce-pipeline/seed.js';
import { applyBuiltinSeed } from '../host-bridge.js';
import videoCommerceRoutes from '../routes/video-commerce.js';

export const VIDEO_COMMERCE_ID = 'video-commerce-pipeline';

export const videoCommerceManifest: PluginManifest = {
  id: VIDEO_COMMERCE_ID,
  name: '带货视频流水线',
  version: '0.1.0',
  category: '操作',
  description:
    '电商带货短视频一键流水线：商品图/链接/描述 → 卖点提炼 → 种草脚本（脚本闸门确认后才扣费）→ '
    + '免费快剪（openverse 真实素材 + Edge TTS，0 元）或 AI 成片（模型池，按秒计费）→ '
    + '配音字幕 BGM → 多平台比例导出 + 标题/话题/文案一键生成。带货形式支持智能推荐/真人口播/情景短剧/图文混剪。',
  permissions: ['shell', 'fs', 'network'],
  contributes: {
    mode: {
      key: 'video-commerce',
      label: '带货视频',
      icon: 'ShoppingCart',
      route: '/video-commerce',
      fallbackAgent: 'a_builtin_commerce_video_agent',
    },
    routes: [
      { path: '/video-commerce', name: 'video-commerce', component: 'views/VideoCommerceWorkbench.vue' },
    ],
  },
};

const videoCommerceModule: PluginModule = {
  activate(ctx) {
    applyBuiltinSeed({ agents: videoCommerceAgentDefs });
    ctx.registerBackendRoute((app: unknown) => {
      const r = app as { use: (h: unknown) => void };
      r.use(videoCommerceRoutes);
    });
  },
};

export { videoCommerceModule };

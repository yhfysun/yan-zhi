/**
 * 智造设计独立模式。
 *
 * 阶段 A 只接评审工作台：模式、路由、AI 设计场景与静态 PBR/HDRI/GLTF 资源。
 * 几何内核仍是可编辑的三维演示语义，不把程序化网格包装成 BIM/B-Rep 实体。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { applyBuiltinSeed } from '../host-bridge.js';
import designShowcaseRouter from '../routes/design-showcase.js';
import { designStudioScene } from './design-studio/seed.js';

export const DESIGN_STUDIO_ID = 'design-studio';

export const designStudioManifest: PluginManifest = {
  id: DESIGN_STUDIO_ID,
  name: '智造设计',
  version: '0.1.0',
  category: '设计',
  description: '住宅建筑设计工作台：平面布置、真实 PBR/HDRI/GLTF 3D 视口、AI 变更审阅、工程线稿、表达与住宅图纸导出。',
  contributes: {
    mode: {
      key: 'design-studio',
      label: '智造设计',
      desc: '住宅平面布置 · 3D 看房 · 工程线稿 · 提示词 JSON 与出图',
      icon: 'Grid',
      route: '/design-studio',
      fallbackAgent: 'a_builtin_design_agent',
      chatPlacement: 'side',
    },
    routes: [
      { path: '/design-studio', name: 'design-studio', component: 'views/DesignStudioWorkbench.vue' },
    ],
  },
};

const designStudioModule: PluginModule = {
  activate(ctx) {
    applyBuiltinSeed({ scenes: [designStudioScene] });
    ctx.registerBackendRoute((app: unknown) => {
      (app as { use: (path: string, router: unknown) => void }).use('/showcase', designShowcaseRouter);
    });
  },
};

export { designStudioModule };

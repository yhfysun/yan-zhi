/**
 * 智造设计独立模式。
 *
 * 阶段 A 只接评审工作台：模式、路由、AI 设计场景与静态 PBR/HDRI/GLTF 资源。
 * 几何内核仍是可编辑的三维演示语义，不把程序化网格包装成 BIM/B-Rep 实体。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { applyBuiltinSeed } from '../host-bridge.js';
import { designStudioScene } from './design-studio/seed.js';

export const DESIGN_STUDIO_ID = 'design-studio';

export const designStudioManifest: PluginManifest = {
  id: DESIGN_STUDIO_ID,
  name: '智造设计',
  version: '0.1.0',
  category: '设计',
  description: '空间、室内、结构与机械设计工作台：真实 PBR/HDRI/GLTF 视口、模型检查器、AI 变更审阅、图纸与项目快照导出。',
  contributes: {
    mode: {
      key: 'design-studio',
      label: '智造设计',
      desc: '空间室内结构 · 机械工程图 · PBR 视口 · AI 提案与导出',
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
  activate() {
    applyBuiltinSeed({ scenes: [designStudioScene] });
  },
};

export { designStudioModule };

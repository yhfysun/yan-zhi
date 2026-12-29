/**
 * 建模工作室（Pro / 桌面与 Web）。
 *
 * 与数控工作室共用自由建模文档，但这里是完整创作工作面：对象栈、点线面、
 * 生成器、修改器、人物体块和资产导出。数控工作室只保留打印导向的快捷入口。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { applyBuiltinSeed } from '../host-bridge.js';
import { modelingStudioScene } from './modeling-studio/seed.js';
import { MODELING_MATERIAL_TOOLS } from './modeling-studio/material-tools.js';

export const MODELING_STUDIO_ID = 'modeling-studio';

export const modelingStudioManifest: PluginManifest = {
  id: MODELING_STUDIO_ID,
  name: '建模工作室',
  version: '0.1.0',
  category: '创作',
  description: '独立 3D 建模工作台：自由造型、草图约束、配置、OCCT 工程零件、钣金、放样/扫描、装配配合、派生工程图、C4D 风格材质贴图与程序纹理、STEP/STL 与版本提案；AI 可经材质提案工具协作。',
  contributes: {
    mode: {
      key: 'modeling-studio',
      label: '建模工作室',
      desc: '自由建模 · 草图约束 · 装配 · 工程图 · 钣金 · 曲面',
      icon: 'Box',
      route: '/modeling-studio',
      fallbackAgent: 'a_builtin_design_agent',
      chatPlacement: 'side',
    },
    routes: [
      { path: '/modeling-studio', name: 'modeling-studio', component: 'views/ModelingStudioWorkbench.vue' },
    ],
  },
};

const modelingStudioModule: PluginModule = {
  activate(ctx) {
    applyBuiltinSeed({ scenes: [modelingStudioScene] });
    for (const tool of MODELING_MATERIAL_TOOLS) ctx.registerTool(tool);
  },
};

export { modelingStudioModule };

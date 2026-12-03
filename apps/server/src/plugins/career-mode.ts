/**
 * 求职工作台模式。
 *
 * 页面数据首版保存在前端本地工作区；插件只负责模式、路由与求职场景提示词，
 * 不提供自动投递、自动邮件或平台账号能力。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { applyBuiltinSeed } from '../host-bridge.js';
import { careerModeScene } from './career-mode/seed.js';
import { createCareerRouter } from '../career/routes.js';

export const CAREER_MODE_ID = 'career-mode';

export const careerModeManifest: PluginManifest = {
  id: CAREER_MODE_ID,
  name: '求职工作台',
  version: '0.1.0',
  category: '职业',
  description: '候选人视角的岗位漏斗、履历证据匹配、定向材料与面试复盘。默认只生成草稿，不自动投递或发送。',
  contributes: {
    mode: {
      key: 'career',
      label: '求职工作台',
      desc: '岗位筛选 · 证据匹配 · 定制简历 · 面试复盘',
      icon: 'Suitcase',
      route: '/career',
      fallbackAgent: 'a_default_assistant',
      chatPlacement: 'side',
    },
    routes: [
      { path: '/career', name: 'career', component: 'views/CareerWorkbench.vue' },
    ],
  },
};

const careerModeModule: PluginModule = {
  activate(ctx) {
    applyBuiltinSeed({ scenes: [careerModeScene] });
    ctx.registerBackendRoute((app: unknown) => {
      const target = app as { use: (router: unknown) => void };
      target.use(createCareerRouter());
    });
  },
};

export { careerModeModule };

import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { createNovelStudioRouter } from './novel-studio/routes.js';

export const NOVEL_STUDIO_ID = 'novel-studio';

export const novelStudioManifest: PluginManifest = {
  id: NOVEL_STUDIO_ID,
  name: '小说工作室',
  version: '0.1.0',
  category: '创作',
  description: '独立小说创作工作台：作品库、章节编辑、长期记忆与图书馆联动。',
  permissions: ['fs', 'network'],
  contributes: {
    mode: {
      key: 'novel',
      label: '小说工作室',
      desc: '长篇小说 · 章节写作 · 故事记忆 · 图书来源与发布',
      icon: 'EditPen',
      route: '/novel',
      fallbackAgent: 'a_builtin_novel_agent',
      chatPlacement: 'side',
    },
    routes: [
      { path: '/novel', name: 'novel', component: 'views/NovelWorkbench.vue' },
    ],
  },
};

const novelStudioModule: PluginModule = {
  activate(ctx) {
    ctx.registerBackendRoute((app: unknown) => {
      const target = app as { use: (handler: unknown) => void };
      target.use(createNovelStudioRouter());
    });
  },
};

export { novelStudioModule };

import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { createNovelStudioRouter } from './novel-studio/routes.js';
import { buildNovelChapterTools } from './novel-studio/tools.js';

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
    // 作者助手要能真正改稿：没有这两个工具，模型只能「聊」小说、正文不会变。
    for (const tool of buildNovelChapterTools()) ctx.registerTool(tool);
  },
};

export { novelStudioModule };

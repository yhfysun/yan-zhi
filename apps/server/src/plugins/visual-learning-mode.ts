/**
 * 视觉学习模式插件。
 *
 * 独立于学习模式：面向数学、物理、医学等科目的图形化与三维学习场景。
 * 插件只贡献顶层模式、页面入口和运行时元数据，场景数据留在共享包内。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';

export const VISUAL_LEARNING_MODE_ID = 'visual-learning-mode';

export const visualLearningModeManifest: PluginManifest = {
  id: VISUAL_LEARNING_MODE_ID,
  name: '视觉学习模式',
  version: '0.1.0',
  category: '学习',
  description: '独立顶层模式：数学参数图像、物理运动与电磁场、医学三维图鉴，以及按科目扩展的视觉学习场景。',
  contributes: {
    mode: {
      key: 'visual-learning',
      label: '视觉学习模式',
      icon: 'DataAnalysis',
      route: '/visual-learning',
      fallbackAgent: 'a_default_assistant',
      chatPlacement: 'side',
    },
    routes: [
      {
        path: '/visual-learning',
        name: 'visual-learning',
        component: 'views/VisualLearningWorkbench.vue',
      },
    ],
  },
};

const visualLearningModeModule: PluginModule = {
  activate() {
    /* 纯声明式：场景与渲染器由共享数据包和前端白名单提供。 */
  },
};

export { visualLearningModeModule };

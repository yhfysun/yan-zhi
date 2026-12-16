import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = readFileSync(
  fileURLToPath(new URL('./GameStudioWorkbench.vue', import.meta.url)),
  'utf8',
);

describe('GameStudioWorkbench（项目中心）', () => {
  it('作为游戏工作室入口，并与现有 AI 代玩明确区分', () => {
    expect(source).toContain('游戏工作室');
    expect(source).toContain('AI 代玩');
    expect(source).toContain('制作自己的游戏');
  });

  it('项目中心来自真实数据：创建、列表、刷新、删除走真实 API', () => {
    expect(source).toContain("/plugin/game-studio/projects'");
    expect(source).toContain('/plugin/game-studio/preview/start');
    expect(source).toContain('api.delete');
    expect(source).toContain('refresh');
    // 无模拟数据：不出现写死的假工程名/假列表
    expect(source).not.toMatch(/const projects = \[\{/);
  });

  it('空 / 加载 / 错误三态齐备，且错误可重试', () => {
    expect(source).toContain('gs-empty');
    expect(source).toContain('正在读取工程');
    expect(source).toContain('读取工程失败');
    expect(source).toContain('重试');
  });

  it('预览走独立预览窗（隔离 origin），不引用第三方 OpenGame 运行时', () => {
    expect(source).toContain('预览运行');
    expect(source).not.toContain('openGameStudioWindow');
    expect(source).not.toContain('OpenGame');
    expect(source).not.toContain('openmotion');
    expect(source).not.toContain('打开 Game Studio');
  });

  it('展示多引擎发布能力与导入入口，且不出现假发布死按钮', () => {
    expect(source).toContain('发布目标');
    expect(source).toContain('Web / 小游戏 / Steam');
    expect(source).toContain('导入 Cocos / Godot');
    expect(source).toContain('选择 Cocos / Godot 目录');
    expect(source).toContain('showOpenDir');
    expect(source).toContain('pickProjectDirectory');
    expect(source).not.toMatch(/el-button[^>]*>.*(校验|validate|simulate|playtest|发布)/);
  });

  it('深色直播卡按钮压过皮肤层背景贴图，避免再变回无字白块', () => {
    expect(source).toContain('class="gs-live-action"');
    expect(source).toContain('.gs-live-template-actions :deep(.el-button.gs-live-action');
    expect(source).toContain('background-image: none !important;');
  });

  it('不把代玩控制条和实时循环混入工作室主流程', () => {
    expect(source).not.toContain('GameControlBar');
    expect(source).not.toContain('browser_run_loop');
  });

  it('AI 制作人不再重复渲染整条标题头，状态和刷新收进紧凑命令栏', () => {
    expect(source).not.toContain('class="gs-ai-top"');
    expect(source).not.toContain('gs-ai-top-actions');
    expect(source).toContain('class="gs-ai-command-meta"');
    expect(source).toContain('refresh');
  });
});

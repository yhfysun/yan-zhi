import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../../../..');
const read = (rel: string) => readFileSync(resolve(root, 'packages/ui/src', rel), 'utf8');
const catalog = JSON.parse(readFileSync(resolve(root, 'build/modes.catalog.json'), 'utf8'));

/** 主视图存在固定宽度多栏布局的模式（按 2027-01-01 全量审计） */
const DRAGGABLE_MODES: Array<[string, string]> = [
  ['qa', 'views/plugin/QaWorkbench.vue'],
  ['director', 'views/DramaWorkbench.vue'],
  ['sec', 'views/plugin/SecConsole.vue'],
  ['rpa', 'views/AutomationWorkbench.vue'],
  ['cnc-studio', 'views/CncStudioWorkbench.vue'],
  ['embedded', 'views/EmbeddedWorkbench.vue'],
  ['electronics-studio', 'views/ElectronicsWorkbench.vue'],
  ['game-studio', 'views/GameStudioWorkbench.vue'],
];

describe('全模式分栏可拖动审计', () => {
  it('所有固定多栏模式均接入统一 SplitPane 拖动条', () => {
    for (const [mode, file] of DRAGGABLE_MODES) {
      expect(catalog.modes[mode], `模式清单缺少 ${mode}`).toBeTruthy();
      const src = read(file);
      expect(src, `${mode} 未接入 SplitPane`).toContain('<SplitPane');
      expect(src, `${mode} 缺少 storageKey`).toMatch(/storage-key="[a-z0-9-]+"/);
    }
  });

  it('测试模式主对话分栏、调试三分栏、运行记录、性能与安全面板均可拖动', () => {
    const qa = read('views/plugin/QaWorkbench.vue');
    expect(qa).toContain('storage-key="qa-chat-shell"');
    expect(qa).toContain('storage-key="qa-debug-left"');
    expect(qa).toContain('storage-key="qa-debug-evidence"');
    expect(qa).toContain('storage-key="qa-runs-list"');
    const perf = read('components/qa/QaPerformancePanel.vue');
    expect(perf).toContain('storage-key="qa-perf-layout"');
    const sec = read('components/qa/QaSecurityPanel.vue');
    expect(sec).toContain('storage-key="qa-security-jobs"');
  });

  it('视觉创作两栏与多媒体项目分类栏均可拖动', () => {
    expect(read('components/visual/VisualCreationWorkbench.vue')).toContain('storage-key="visual-workbench"');
    expect(read('views/DramaWorkbench.vue')).toContain('storage-key="director-category-rail"');
  });
});

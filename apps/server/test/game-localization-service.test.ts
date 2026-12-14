import { describe, expect, it } from 'vitest';
import { assessGameLocalization } from '../src/services/game-localization-service.js';
import { createGameProject, deleteGameProject } from '../src/services/game-project-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';

function seed(files: Array<{ path: string; content: string }>): string {
  const project = createGameProject({ title: 'l10n 测试', runtime: 'canvas2d', userId: 'guest' });
  writeProjectRevision({ projectId: project.id, expectedRevision: 0, summary: 'seed', files });
  return project.id;
}

describe('assessGameLocalization', () => {
  it('detects zh-CN only (scaffold default) and flags missing en', () => {
    const id = seed([{ path: 'index.html', content: '<html lang="zh-CN"><body>排序调度台</body></html>' }]);
    const r = assessGameLocalization(id);
    expect(r.zh).toBe(true);
    expect(r.en).toBe(false);
    expect(r.ready).toBe(false);
    expect(r.diagnostics.some((d) => d.code === 'L10N_EN_MISSING')).toBe(true);
    deleteGameProject(id);
  });

  it('ready when both zh and en locales present', () => {
    const id = seed([
      { path: 'index.html', content: '<html lang="zh-CN"><body>游戏</body></html>' },
      { path: 'locales/en.json', content: '{"title":"Game"}' },
      { path: 'locales/zh-CN.json', content: '{"title":"游戏"}' },
    ]);
    const r = assessGameLocalization(id);
    expect(r.zh).toBe(true);
    expect(r.en).toBe(true);
    expect(r.ready).toBe(true);
    expect(r.diagnostics).toHaveLength(0);
    deleteGameProject(id);
  });
});

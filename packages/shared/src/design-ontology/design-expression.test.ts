import { describe, expect, it } from 'vitest';
import {
  createDesignExpressionJob,
  designExpressionKindLabel,
  sanitizeDesignExpressionJobs,
} from './design-expression';

describe('智造设计表达任务', () => {
  it('创建任务时绑定项目、revision、配置与产物', () => {
    const job = createDesignExpressionJob({
      projectId: 'p1',
      sourceRevision: 7,
      kind: 'render-3d',
      title: ' 南立面黄昏 ',
      sourceView: '外观 · 当前视角',
      sourceType: 'line-art',
      promptTask: 'render-3d',
      promptConfig: { presetId: 'modern-villa', fidelity: 'strict' },
      compiledPrompt: 'prompt',
      sourceSvg: '<svg xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="10" y2="10"/></svg>',
      provider: 'gpt-image-2',
      status: 'done',
      artifacts: [{ name: '效果图.png', url: '/x.png', mimeType: 'image/png' }],
    }, new Date('2026-12-19T08:00:00.000Z'));
    expect(job.id).toMatch(/^expr-/);
    expect(job.sourceRevision).toBe(7);
    expect(job.title).toBe('南立面黄昏');
    expect(job.createdAt).toBe('2026-12-19T08:00:00.000Z');
    expect(job.artifacts[0].url).toBe('/x.png');
    expect(job.sourceSvg).toContain('<line');
    expect(designExpressionKindLabel('prompt-pack')).toBe('提示词包');
  });

  it('坏历史数据会被过滤和补齐，最多保留 30 条', () => {
    const items = sanitizeDesignExpressionJobs([
      null,
      { id: 'bad' },
      ...Array.from({ length: 35 }, (_, index) => ({
        id: `j${index}`,
        projectId: 'p1',
        sourceRevision: 1,
        kind: 'prompt-pack',
        sourceView: '外观',
        status: 'done',
        artifacts: [],
        createdAt: '2026-12-19T00:00:00.000Z',
      })),
    ]);
    expect(items).toHaveLength(30);
    expect(items[0].title).toBe('提示词包');
  });
});

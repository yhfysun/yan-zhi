// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest';
import { createDesignExpressionJob } from '@yan-zhi/shared';
import {
  loadDesignLineArtDraft,
  loadDesignExpressionJobs,
  saveDesignLineArtDraft,
  saveDesignExpressionJobs,
  upsertDesignExpressionJob,
} from './designStudioExpressionStore';

beforeEach(() => {
  localStorage.clear();
});

describe('designStudioExpressionStore', () => {
  it('按项目隔离保存，并按创建顺序新记录在前', () => {
    const first = createDesignExpressionJob({
      projectId: 'p1',
      sourceRevision: 1,
      kind: 'prompt-pack',
      title: '第一版',
      sourceView: '外观',
    }, new Date('2026-12-19T00:00:00Z'));
    const second = createDesignExpressionJob({
      projectId: 'p1',
      sourceRevision: 2,
      kind: 'render-3d',
      title: '第二版',
      sourceView: '外观',
    }, new Date('2026-12-19T00:01:00Z'));
    let jobs = upsertDesignExpressionJob('p1', [], first);
    jobs = upsertDesignExpressionJob('p1', jobs, second);
    expect(jobs.map((job) => job.title)).toEqual(['第二版', '第一版']);
    expect(loadDesignExpressionJobs('p1')).toHaveLength(2);
    expect(loadDesignExpressionJobs('p2')).toEqual([]);
  });

  it('最多保留 30 条，更新同 id 不重复', () => {
    const base = createDesignExpressionJob({
      projectId: 'p1',
      sourceRevision: 1,
      kind: 'prompt-pack',
      title: 'v1',
      sourceView: '外观',
    });
    const jobs = Array.from({ length: 35 }, (_, index) => ({ ...base, id: `j${index}` }));
    const saved = saveDesignExpressionJobs('p1', jobs);
    expect(saved).toHaveLength(30);
    const updated = upsertDesignExpressionJob('p1', saved, { ...saved[0], title: 'updated' });
    expect(updated).toHaveLength(30);
    expect(updated.filter((job) => job.id === saved[0].id)).toHaveLength(1);
    expect(updated[0].title).toBe('updated');
  });

  it('工程线稿草稿按项目、楼层、模式与 revision 绑定，切换后不串图', () => {
    const signature = { mode: 'elevation', floor: 'floor1', face: 'south', revision: 7 };
    saveDesignLineArtDraft('p1', signature, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(loadDesignLineArtDraft('p1', signature)).toContain('<svg');
    expect(loadDesignLineArtDraft('p1', { ...signature, revision: 8 })).toBe('');
    expect(loadDesignLineArtDraft('p2', signature)).toBe('');
  });
});

import { describe, it, expect } from 'vitest';
import {
  makeSopProvenance, withSopProvenance, readSopProvenance,
  recordSopReuse, shouldPromoteSop, computeSopReuseUpdates, SOP_REUSE_MIN_COUNT,
} from '../src/services/sop-reuse.js';

describe('A2 · L3 任务 SOP 固化复用回流', () => {
  it('新草稿初始计数为 0，不晋升', () => {
    const p = makeSopProvenance('task-A', { topic: 'workflow-发微信', now: 1000 });
    expect(p).toMatchObject({ sourceTaskId: 'task-A', firstSuccessAt: 1000, reuseCount: 0, savedTurnsEstimate: 0 });
    expect(shouldPromoteSop(p)).toBe(false);
  });

  it('同一任务幂等，不重复计数', () => {
    const base = withSopProvenance({}, makeSopProvenance('task-A', { topic: 'workflow-发微信', now: 1000 }));
    const once = recordSopReuse(base, 'task-A', 3);
    const twice = recordSopReuse(once, 'task-A', 3);
    expect(readSopProvenance(twice)).toEqual(readSopProvenance(base));
  });

  it('不同任务复用累计，达到阈值且省轮次 >0 才标 promoted', () => {
    let overview: unknown = withSopProvenance({}, makeSopProvenance('task-A', { topic: 'workflow-发微信', now: 1000 }));
    overview = recordSopReuse(overview, 'task-B', 1);
    expect(shouldPromoteSop(readSopProvenance(overview))).toBe(false);
    overview = recordSopReuse(overview, 'task-C', 2);
    const p = readSopProvenance(overview);
    expect(p?.reuseCount).toBe(SOP_REUSE_MIN_COUNT);
    expect(p?.savedTurnsEstimate).toBe(3);
    expect(p?.promoted).toBe(true);
    expect(shouldPromoteSop(p)).toBe(true);
  });

  it('复用次数够但 savedTurns=0 不晋升（防止垃圾 SOP 堆积）', () => {
    let overview: unknown = withSopProvenance({}, makeSopProvenance('task-A', { topic: 't' }));
    overview = recordSopReuse(overview, 'task-B', 0);
    overview = recordSopReuse(overview, 'task-C', 0);
    expect(readSopProvenance(overview)?.promoted).toBeUndefined();
    expect(shouldPromoteSop(readSopProvenance(overview))).toBe(false);
  });

  it('任务收尾只回流 topic 命中且非自身生成的草稿', () => {
    const drafts = [
      { id: 'd1', title: '发微信技能', overview: withSopProvenance({}, makeSopProvenance('task-A', { topic: 'workflow-发微信' })) },
      { id: 'd2', title: '打包技能', overview: withSopProvenance({}, makeSopProvenance('task-X', { topic: 'dev-打包' })) },
      { id: 'd3', title: '无元数据草稿', overview: { nameZh: '手动草稿' } },
    ];
    const updates = computeSopReuseUpdates(drafts, {
      taskId: 'task-B', topics: ['workflow-发微信'], savedTurns: 1,
    });
    expect(updates.map((u) => u.id)).toEqual(['d1']);
    expect(readSopProvenance(updates[0].overview)?.reuseCount).toBe(1);
    // 同任务重复回流依然幂等
    expect(computeSopReuseUpdates(drafts, { taskId: 'task-B', topics: ['workflow-发微信'] })).toHaveLength(1);
  });

  it('保留原 overview 其他字段，不破坏蒸馏工作台数据', () => {
    const overview = withSopProvenance({ nameZh: '发微信', triggers: ['微信'] }, makeSopProvenance('task-A', { topic: 't' }));
    const next = recordSopReuse(overview, 'task-B', 1);
    expect(next.nameZh).toBe('发微信');
    expect(next.triggers).toEqual(['微信']);
  });
});

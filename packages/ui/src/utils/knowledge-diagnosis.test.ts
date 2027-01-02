import { describe, it, expect } from 'vitest';
import { buildLocalPrereqGraph, runAdaptiveDiagnosis, type KnowledgeTopic, type DiagnosisQuestion } from './knowledge-diagnosis';

const topics: KnowledgeTopic[] = [
  { id: 'base', name: '完全平方公式', stage: '七年级', prerequisites: [] },
  { id: 'mid', name: '直接开平方法', stage: '八年级', prerequisites: [{ id: 'base', hard: true }] },
  { id: 'target', name: '配方法', stage: '九年级', prerequisites: [{ id: 'mid', hard: true }, { id: 'soft', hard: false }] },
  { id: 'soft', name: '因式分解', stage: '八年级', prerequisites: [] },
  { id: 'next', name: '求根公式', stage: '九年级', prerequisites: [{ id: 'target', hard: true }] },
];
const questions: DiagnosisQuestion[] = topics.flatMap((t) => [
  { id: `${t.id}-1`, topicId: t.id, level: '基础' as const },
  { id: `${t.id}-2`, topicId: t.id, level: '标准' as const },
]);

describe('knowledge-diagnosis 知识图谱与自适应诊断', () => {
  it('局部先修图默认向上 2 层、向下 1 层', () => {
    const g = buildLocalPrereqGraph('target', topics);
    expect(g.ancestors).toContain('mid');
    expect(g.ancestors).toContain('base');
    expect(g.descendants).toEqual(['next']);
  });

  it('第 1 题答对即剪枝全部先修，只问 1 题', () => {
    const answers: string[] = [];
    const r = runAdaptiveDiagnosis('target', topics, questions, (q) => { answers.push(q.id); return true; });
    expect(answers).toEqual(['target-1']);
    expect(r.statuses.target).toBe('mastered');
    expect(r.stats.answered).toBe(1);
    expect(r.rootCauses).toEqual([]);
  });

  it('两题都错沿硬先修回溯，找到最底层薄弱根因', () => {
    const wrong = new Set(['target-1', 'target-2', 'mid-1', 'mid-2', 'base-1', 'base-2']);
    const r = runAdaptiveDiagnosis('target', topics, questions, (q) => !wrong.has(q.id));
    expect(r.statuses.target).toBe('weak');
    expect(r.statuses.mid).toBe('weak');
    expect(r.statuses.base).toBe('weak');
    expect(r.rootCauses).toEqual(['base']);
    expect(r.learningPath[0]).toBe('base');
  });

  it('一错一对标不稳，不回溯先修', () => {
    const r = runAdaptiveDiagnosis('target', topics, questions, (q) => q.id === 'target-2');
    expect(r.statuses.target).toBe('shaky');
    expect(r.stats.answered).toBe(2);
    expect(r.rootCauses).toEqual([]);
  });
});

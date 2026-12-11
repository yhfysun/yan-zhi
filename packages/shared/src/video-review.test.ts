import { describe, expect, it } from 'vitest';
import { toAgentInstructions, validateVideoReviewSelection, type VideoReviewSelection } from './video-review';

function note(id: number, overrides: Record<string, unknown> = {}) {
  return { id, sceneId: 'scene-1', timeSec: 3.5, kind: 'box', geometry: [0.1, 0.2, 0.4, 0.5], text: `第 ${id} 条备注`, ...overrides };
}
function selection(notes: unknown[]): VideoReviewSelection {
  return { schemaVersion: 1, target: 'novel-ep-1', notes: notes as any };
}

describe('video review · selection.json 校验', () => {
  it('合法批注通过并按编号排序', () => {
    const result = validateVideoReviewSelection(selection([note(2), note(1)]));
    expect(result.ok).toBe(true);
    expect(result.selection?.notes.map((n) => n.id)).toEqual([1, 2]);
  });

  it('★★ 编号重复 → 整体拒绝（Agent 不能拿到两条 #1）', () => {
    const result = validateVideoReviewSelection(selection([note(1), note(1)]));
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('id 重复'))).toBe(true);
    expect(result.selection).toBeNull();
  });

  it('★ 编号必须从 1 起且为整数', () => {
    expect(validateVideoReviewSelection(selection([note(0)])).ok).toBe(false);
    expect(validateVideoReviewSelection(selection([note(1.5)])).ok).toBe(false);
  });

  it('空备注 / 空场景 / 负时间 → 拒绝', () => {
    expect(validateVideoReviewSelection(selection([note(1, { text: '   ' })])).ok).toBe(false);
    expect(validateVideoReviewSelection(selection([note(1, { sceneId: '' })])).ok).toBe(false);
    expect(validateVideoReviewSelection(selection([note(1, { timeSec: -1 })])).ok).toBe(false);
  });

  it('box 必须 4 个归一化坐标；draw 至少 2 点', () => {
    expect(validateVideoReviewSelection(selection([note(1, { geometry: [0.1, 0.2] })])).ok).toBe(false);
    expect(validateVideoReviewSelection(selection([note(1, { geometry: [1.5, 0.2, 0.3, 0.4] })])).ok).toBe(false);
    expect(validateVideoReviewSelection(selection([note(1, { kind: 'draw', geometry: [0.1, 0.2] })])).ok).toBe(true);
  });

  it('★ range 的 endSec 必须 > timeSec', () => {
    expect(validateVideoReviewSelection(selection([note(1, { kind: 'range', endSec: 2 })])).ok).toBe(false);
    expect(validateVideoReviewSelection(selection([note(1, { kind: 'range', endSec: 8 })])).ok).toBe(true);
  });

  it('schemaVersion / target 非法 → 拒绝', () => {
    expect(validateVideoReviewSelection({ schemaVersion: 2, target: 'x', notes: [note(1)] }).ok).toBe(false);
    expect(validateVideoReviewSelection(selection([note(1)]) as any).ok).toBe(true);
    expect(validateVideoReviewSelection({ schemaVersion: 1, target: '', notes: [note(1)] }).ok).toBe(false);
  });

  it('非对象输入 / 空 notes → 拒绝', () => {
    expect(validateVideoReviewSelection(null).ok).toBe(false);
    expect(validateVideoReviewSelection(selection([])).ok).toBe(false);
  });
});

describe('video review · 按编号消费', () => {
  it('★★ 严格按编号产出 Agent 指令，每条只改一处', () => {
    const valid = validateVideoReviewSelection(selection([note(3), note(1), note(2)]));
    expect(valid.ok).toBe(true);
    const instructions = toAgentInstructions(valid.selection!);
    expect(instructions.map((i) => i.id)).toEqual([1, 2, 3]);
    expect(instructions[0].instruction).toContain('批注 #1');
    expect(instructions[0].instruction).toContain('只修改这一处');
    expect(instructions[0].instruction).toContain('第 1 条备注');
  });

  it('range 指令带时间区间', () => {
    const valid = validateVideoReviewSelection(selection([note(1, { kind: 'range', timeSec: 2, endSec: 5 })]));
    const [first] = toAgentInstructions(valid.selection!);
    expect(first.instruction).toContain('2.00s–5.00s');
  });

  it('编号不连续也按实际编号消费（不补空号）', () => {
    const valid = validateVideoReviewSelection(selection([note(5), note(2)]));
    expect(toAgentInstructions(valid.selection!).map((i) => i.id)).toEqual([2, 5]);
  });
});

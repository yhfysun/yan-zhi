import { describe, expect, it } from 'vitest';
import { computeTrajGaps } from './traj-timeline';

// 2026-12-31 用户实报回归：「等待时间都重叠了和工具执行时间」——
// 旧实现把工具执行窗（生成调用结束 → 结果落库）一律画进等待泳道。
// 本文件锁死归类口径：工具执行 → 工具泳道（exec 块）；等待泳道只剩空闲/等待用户。

const fmtTime = (ts: number) => 'T' + ts;
const fmtDur = (ms: number) => ms + 'ms';
const BASE = { t0: 0, span: 40000, minGapMs: 15000, minToolMs: 5000, fmtTime, fmtDur };

describe('computeTrajGaps（时间轴间隙归类）', () => {
  it('工具步：生成结束→结果落库归「工具执行」，其后才是等待用户', () => {
    const list = [
      { id: 'a', type: 'tool', createdAt: 1000, durationMs: 500, toolCalls: [{ resultAt: 9000 }] },
      { id: 'b', type: 'user', createdAt: 40000 },
    ];
    const r = computeTrajGaps(list, BASE);
    // 工具执行窗 [1500, 9000]
    expect(r.exec.length).toBe(1);
    expect(r.exec[0].id).toBe('a');
    expect(r.exec[0].tip).toContain('工具执行');
    expect(r.exec[0].left).toBeCloseTo((1500 / 40000) * 100, 5);
    expect(r.exec[0].width).toBeCloseTo((7500 / 40000) * 100, 5);
    // 等待窗 [9000, 40000]：next 是 user → 等待用户输入
    expect(r.gaps.length).toBe(1);
    expect(r.gaps[0].waitingUser).toBe(true);
    expect(r.gaps[0].ms).toBe(31000);
    expect(r.gaps[0].tip).toContain('等待用户输入');
    expect(r.gaps[0].left).toBeCloseTo((9000 / 40000) * 100, 5);
    // 执行窗和等待窗不得重叠（左边界相接）
    expect(r.gaps[0].left).toBeCloseTo(r.exec[0].left + r.exec[0].width, 5);
  });

  it('旧会话无 resultAt：整段近似为工具执行，不再误标「等待」', () => {
    const list = [
      { id: 'a', type: 'tool', createdAt: 100, toolCalls: [{ resultAt: null }] },
      { id: 'b', type: 'assistant', createdAt: 60000 },
    ];
    const r = computeTrajGaps(list, { ...BASE, span: 60000 });
    expect(r.exec.length).toBe(1);
    expect(r.gaps.length).toBe(0);
  });

  it('非工具步：整段空闲归「空闲」（next 非 user 时）', () => {
    const list = [
      { id: 'a', type: 'assistant', createdAt: 0, durationMs: 500 },
      { id: 'b', type: 'tool', createdAt: 30000, toolCalls: [] },
      { id: 'c', type: 'assistant', createdAt: 65000, durationMs: 100 },
    ];
    const r = computeTrajGaps(list, { ...BASE, span: 65100 });
    expect(r.exec.length).toBe(0);
    expect(r.gaps.length).toBe(2);
    expect(r.gaps[0].waitingUser).toBe(false);
    expect(r.gaps[0].tip).toContain('空闲');
    expect(r.gaps[1].ms).toBe(35000);
  });

  it('低于阈值不产生块（minToolMs / minGapMs）', () => {
    const list = [
      { id: 'a', type: 'tool', createdAt: 0, durationMs: 500, toolCalls: [{ resultAt: 4000 }] },
      { id: 'b', type: 'assistant', createdAt: 5000 },
    ];
    const r = computeTrajGaps(list, BASE);
    expect(r.exec.length).toBe(0); // 执行 3500 < 5000
    expect(r.gaps.length).toBe(0); // 空闲 1000 < 15000
  });

  it('多工具调用取最晚 resultAt；位置钳在 0~100% 内', () => {
    const list = [
      { id: 'a', type: 'tool', createdAt: 0, durationMs: 100, toolCalls: [{ resultAt: 6000 }, { resultAt: 9000 }] },
      { id: 'b', type: 'assistant', createdAt: 10000 },
    ];
    const r = computeTrajGaps(list, BASE);
    expect(r.exec.length).toBe(1);
    expect(r.exec[0].tip).toContain('T9000'); // 结束时刻取最晚的结果落库时间
    expect(r.exec[0].left).toBeGreaterThanOrEqual(0);
    expect(r.exec[0].left + r.exec[0].width).toBeLessThanOrEqual(100);
  });
});

import { describe, it, expect } from 'vitest';
import { buildPromoFunnel } from './promo-funnel';

describe('promo-funnel 转化漏斗', () => {
  it('按真实状态字段统计各阶段与相对转化率', () => {
    const stages = buildPromoFunnel({
      chats: [{ status: 'qualified' }, { status: 'qualified' }, { status: 'open' }, { status: 'closed' }],
      requests: [{ status: 'new' }, { status: 'contacted' }, { status: 'proposal' }, { status: 'closed' }],
    });
    expect(stages.map((s) => s.count)).toEqual([4, 2, 4, 3, 2, 1]);
    expect(stages[0].conversion).toBeNull();
    expect(stages[1].conversion).toBe(50);
    expect(stages[2].conversion).toBe(200);
  });

  it('空数据时全零且不产生 NaN', () => {
    const stages = buildPromoFunnel({ chats: [], requests: [] });
    expect(stages.every((s) => s.count === 0)).toBe(true);
    expect(stages.every((s) => s.conversion === null)).toBe(true);
  });
});

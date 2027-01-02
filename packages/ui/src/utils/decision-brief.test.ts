import { describe, it, expect } from 'vitest';
import { parseDecisionBrief, DISCLAIMER, signalLabel } from './decision-brief';

describe('decision-brief 决策简报', () => {
  it('解析结构化行、风险催化与大盘复盘', () => {
    const src = [
      '# 收盘简报',
      '600519 | buy | 82 | 业绩稳健',
      'hk00700 | watch | 58',
      'AAPL | sell | 37',
      '风险：监管问询传闻',
      '催化：行业景气度上调',
      '大盘：上证 +0.85%',
    ].join('\n');
    const brief = parseDecisionBrief(src);
    expect(brief).not.toBeNull();
    expect(brief!.title).toBe('收盘简报');
    expect(brief!.items).toHaveLength(3);
    expect(brief!.items[0].score).toBe(82);
    expect(brief!.risks).toEqual(['监管问询传闻']);
    expect(brief!.catalysts).toEqual(['行业景气度上调']);
    expect(brief!.marketReview).toContain('上证');
    expect(DISCLAIMER).toContain('不构成投资建议');
    expect(signalLabel('buy')).toBe('买入观察');
  });

  it('无结构化行时返回 null，绝不造假数据', () => {
    expect(parseDecisionBrief('普通回答，没有结构化行')).toBeNull();
  });
});

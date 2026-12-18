import { describe, it, expect } from 'vitest';
import {
  buildKlineAnalysisPrompt,
  buildKlineTechnicalSnapshot,
  buildRuleBasedKlineAnalysis,
  parseKlineAnalysisContent,
  type AnalysisBar,
} from '../src/services/sentiment-analysis.js';

function makeBars(count = 25): AnalysisBar[] {
  return Array.from({ length: count }, (_, index) => ({
    date: new Date(Date.UTC(2026, 10, 1 + index)).toISOString().slice(0, 10),
    open: 100 + index,
    high: 102 + index,
    low: 99 + index,
    close: 101 + index,
    volume: 1000 + index * 100,
  }));
}

describe('K 线智能研判纯逻辑', () => {
  it('技术快照：MA、量比、阶段涨跌与 20 日区间均来自 K 线', () => {
    const snapshot = buildKlineTechnicalSnapshot(makeBars());
    expect(snapshot.latestDate).toBe('2026-11-25');
    expect(snapshot.latestClose).toBe(125);
    expect(snapshot.ma5).toBe(123);
    expect(snapshot.ma10).toBe(120.5);
    expect(snapshot.ma20).toBe(115.5);
    expect(snapshot.volume).toBe(3400);
    expect(snapshot.volumeRatio).toBeCloseTo(3400 / 3100, 2);
    expect(snapshot.fiveDayReturnPct).toBeCloseTo(4.17, 2);
    expect(snapshot.support20).toBe(104);
    expect(snapshot.resistance20).toBe(126);
    expect(snapshot.barCount).toBe(25);
  });

  it('无 K 线时明确报错', () => {
    expect(() => buildKlineTechnicalSnapshot([])).toThrow('暂无 K 线数据');
  });

  it('规则降级：均线多头 + 放量 + 积极资讯得到偏强参考，并带风险与免责声明', () => {
    const technical = buildKlineTechnicalSnapshot(makeBars());
    const result = buildRuleBasedKlineAnalysis({
      companyId: 'co_demo',
      companyName: '示例公司',
      stockCode: 'sh600000',
      stockName: '示例股份',
      technical,
      sentiment: { windowDays: 30, positive: 5, neutral: 1, negative: 0, total: 6 },
    });
    expect(result.bias).toBe('bullish');
    expect(result.source).toBe('rules');
    expect(result.horizon).toBe('next_trading_day');
    expect(result.summary).toContain('下一交易日');
    expect(result.reasons.length).toBeGreaterThanOrEqual(2);
    expect(result.risks.length).toBeGreaterThanOrEqual(2);
    expect(result.risks.join(' ')).toContain('不代表未来结果');
    expect(result.disclaimer).toContain('仅供参考');
    expect(result.disclaimer).toContain('不构成任何投资建议');
  });

  it('LLM 提示词携带技术事实、新闻情绪和禁止目标价/买卖指令约束', () => {
    const technical = buildKlineTechnicalSnapshot(makeBars());
    const base = buildRuleBasedKlineAnalysis({
      companyId: 'co_demo',
      companyName: '示例公司',
      stockCode: 'sh600000',
      stockName: '示例股份',
      technical,
      sentiment: { windowDays: 30, positive: 2, neutral: 1, negative: 1, total: 4 },
    });
    const prompt = buildKlineAnalysisPrompt(base, [
      { title: '公司发布季度报告', sentiment: 'positive', publishedAt: Date.now() },
    ]);
    expect(prompt).toContain('sh600000');
    expect(prompt).toContain('MA5/MA10/MA20');
    expect(prompt).toContain('公司发布季度报告');
    expect(prompt).toContain('不得承诺涨跌');
    expect(prompt).toContain('不得给目标价');
    expect(prompt).toContain('结论失效条件');
  });

  it('解析 LLM JSON：允许代码围栏，过滤越界列表与无效枚举', () => {
    const parsed = parseKlineAnalysisContent(`\`\`\`json
{
  "bias": "neutral",
  "confidence": "medium",
  "summary": "短线信号交织，下一交易日可能以震荡整理为主，需观察量能变化。",
  "reasons": ["价格位于均线附近", "成交量接近近期均值", "", "第三条", "第五条应被截断"],
  "risks": ["若跌破阶段低点则判断失效", "突发消息可能改变短线走势"]
}
\`\`\``);
    expect(parsed).toEqual({
      bias: 'neutral',
      confidence: 'medium',
      summary: '短线信号交织，下一交易日可能以震荡整理为主，需观察量能变化。',
      reasons: ['价格位于均线附近', '成交量接近近期均值', '第三条', '第五条应被截断'],
      risks: ['若跌破阶段低点则判断失效', '突发消息可能改变短线走势'],
    });
    expect(parseKlineAnalysisContent('{"bias":"up","confidence":"high"}')).toBeNull();
    expect(parseKlineAnalysisContent('不是 JSON')).toBeNull();
  });
});

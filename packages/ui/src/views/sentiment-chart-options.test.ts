import { describe, it, expect } from 'vitest';
import {
  buildSentimentDistributionOption,
  buildSentimentRateOption,
  buildSentimentTrendOption,
  SENTIMENT_KEYS,
  SENTIMENT_LABELS,
  type SentimentTrendPoint,
} from './sentiment-chart-options';

const POINTS: SentimentTrendPoint[] = [
  { date: '2026-12-13', positive: 2, neutral: 3, negative: 1 },
  { date: '2026-12-14', positive: 5, neutral: 1, negative: 0 },
  { date: '2026-12-15', positive: 0, neutral: 2, negative: 4 },
];

describe('舆情图表 option（纯函数守门）', () => {
  it('趋势图：x 日期 / y 条数 / 三类堆叠柱 / 图例 / 双 dataZoom / tooltip 明细', () => {
    const opt: any = buildSentimentTrendOption(POINTS);
    expect(opt.xAxis.type).toBe('category');
    expect(opt.xAxis.name).toBe('日期');
    expect(opt.xAxis.data).toEqual(POINTS.map((p) => p.date));
    expect(opt.yAxis.type).toBe('value');
    expect(opt.yAxis.name).toBe('条数');
    expect(opt.yAxis.minInterval).toBe(1);
    expect(opt.legend.data).toEqual(SENTIMENT_KEYS.map((k) => SENTIMENT_LABELS[k]));
    expect(opt.dataZoom.map((z: any) => z.type)).toEqual(['inside', 'slider']);
    expect(opt.series).toHaveLength(3);
    expect(opt.series.every((s: any) => s.type === 'bar' && s.stack === 'sentiment')).toBe(true);
    expect(opt.series.map((s: any) => s.data)).toEqual([[2, 5, 0], [3, 1, 2], [1, 0, 4]]);

    const html = opt.tooltip.formatter([{ dataIndex: 1 }]);
    expect(html).toContain('2026-12-14');
    expect(html).toContain('合计');
    expect(html).toContain('6 条');
  });

  it('★ 变异守门：趋势图不能退化成无坐标轴的色块（三个系列必须各自带数据）', () => {
    const opt: any = buildSentimentTrendOption(POINTS);
    const names = opt.series.map((s: any) => s.name);
    expect(names).toEqual(['积极', '中性', '消极']);
    for (const k of SENTIMENT_KEYS) {
      const idx = names.indexOf(SENTIMENT_LABELS[k]);
      expect(opt.series[idx].data).toEqual(POINTS.map((p) => p[k]));
    }
    expect(opt.grid.containLabel).toBe(true);
  });

  it('占比图：环形三类 + 总计 + 数量/百分比标签', () => {
    const opt: any = buildSentimentDistributionOption({ positive: 7, neutral: 6, negative: 2 });
    expect(opt.series[0].type).toBe('pie');
    expect(opt.series[0].radius).toEqual(['46%', '68%']);
    expect(opt.series[0].data).toEqual([
      { name: '积极', value: 7 }, { name: '中性', value: 6 }, { name: '消极', value: 2 },
    ]);
    expect(opt.graphic[0].style.text).toBe('15');
    expect(opt.series[0].label.formatter({ name: '积极', value: 7 })).toContain('46.7%');
  });

  it('走势图：y 轴 0~100% + 50% 中性基准线 + 积极倾向计算正确', () => {
    const opt: any = buildSentimentRateOption(POINTS);
    expect(opt.yAxis.min).toBe(0);
    expect(opt.yAxis.max).toBe(100);
    expect(opt.yAxis.axisLabel.formatter).toBe('{value}%');
    expect(opt.series[0].type).toBe('line');
    expect(opt.series[0].markLine.data).toEqual([{ yAxis: 50 }]);
    expect(opt.series[0].data).toEqual([58.3, 91.7, 16.7]);
  });

  it('空数据不崩：空趋势 / 全零占比都不抛错，且饼图无 graphic', () => {
    expect(() => buildSentimentTrendOption([])).not.toThrow();
    expect(() => buildSentimentRateOption([])).not.toThrow();
    const pie: any = buildSentimentDistributionOption({ positive: 0, neutral: 0, negative: 0 });
    expect(pie.graphic).toEqual([]);
    expect(pie.series[0].label.formatter({ name: '积极', value: 0 })).toContain('0.0%');
  });

  it('暗色主题：坐标轴/提示框文字换成浅色，不出现亮底深字', () => {
    const light: any = buildSentimentTrendOption(POINTS, false);
    const dark: any = buildSentimentTrendOption(POINTS, true);
    expect(dark.xAxis.axisLabel.color).not.toBe(light.xAxis.axisLabel.color);
    expect(dark.tooltip.backgroundColor).not.toBe(light.tooltip.backgroundColor);
  });
});

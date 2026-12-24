// 图表取值口径：x=维度、y=数值指标（文本列不能当度量）。
import { describe, it, expect } from 'vitest';
import { auditChartDesign, inferMeasureColumns, pickColumns } from './build-chart-dsl';

const env = {
  columns: ['智能体', '类型', '调用次数', '成本元'],
  rows: [
    ['小说推文助手', 'harness', 6016, 117.55],
    ['抖音运营助手', 'agent', 339, 2.1],
  ],
};

describe('inferMeasureColumns', () => {
  it('只把数值列认成指标', () => {
    expect(inferMeasureColumns(env.columns, env.rows)).toEqual(['调用次数', '成本元']);
  });

  it('数字字符串也算；整列空值不算', () => {
    expect(inferMeasureColumns(['a', 'b', 'c'], [['12', null, 'x'], ['3', '', 'y']])).toEqual(['a']);
  });
});

describe('auditChartDesign', () => {
  it('提醒错误的图表类型与过载设计', () => {
    const warnings = auditChartDesign({
      title: '图表',
      kind: 'pie',
      measures: ['销量', '利润'],
      series: '地区',
      rowCount: 12,
      percent: true,
    });
    expect(warnings).toEqual(expect.arrayContaining([
      '标题过于笼统，应说明对象和指标',
      '饼图只适合一个占比指标',
      '饼图类别超过 8 项，建议改用排序柱状图',
      '饼图再按第二维度拆系列会难以比较，建议合并或改图',
    ]));
  });

  it('合理的单指标柱状图不产生提醒', () => {
    expect(auditChartDesign({
      title: '各渠道月度销售额',
      kind: 'bar',
      measures: ['销售额'],
      rowCount: 5,
    })).toEqual([]);
  });
});

describe('pickColumns', () => {
  it('缺省：x 取第一个非数值列（维度），y 取第一个数值列（指标）', () => {
    expect(pickColumns(env, undefined, undefined)).toEqual({ dim: '智能体', measures: ['调用次数'] });
  });

  it('显式给数值列当 y → 保留顺序（多系列）', () => {
    expect(pickColumns(env, '类型', ['成本元', '调用次数'])).toEqual({ dim: '类型', measures: ['成本元', '调用次数'] });
  });

  it('把文本列当 y → 直接报错并给出可选数值列（不再画一排 1）', () => {
    expect(() => pickColumns(env, '智能体', ['类型'])).toThrow(/不是数值列.*调用次数/);
  });

  it('没有数值列 → measures 为空，由调用方报错', () => {
    expect(pickColumns({ columns: ['a', 'b'], rows: [['x', 'y']] }, undefined, undefined)).toEqual({ dim: 'a', measures: [] });
  });
});

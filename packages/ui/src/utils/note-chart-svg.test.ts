import { describe, expect, it } from 'vitest';
import { makeNoteTableData, setNoteCell, setNoteChartKind, setNotePieSeries } from './note-table-block';
import { buildNoteChartSvg } from './note-chart-svg';

function sample() {
  let d = makeNoteTableData('line');
  d = setNoteCell(d, 0, 0, '甲');
  d = setNoteCell(d, 1, 0, '乙');
  d = setNoteCell(d, 2, 0, '丙');
  return d;
}

describe('note-chart-svg 单图多系列', () => {
  it('折线只有一张 svg，两条系列线 + 两个图例', () => {
    const svg = buildNoteChartSvg(sample());
    expect(svg.match(/<svg\b/g)).toHaveLength(1);
    expect(svg.match(/stroke-width="2\.4"/g)).toHaveLength(2);
    expect(svg).toContain('系列 1');
    expect(svg).toContain('系列 2');
    expect(svg).toContain('甲');
    expect(svg).toContain('乙');
    expect(svg).toContain('丙');
  });

  it('柱状一张图里按类别并列两个系列的圆角柱', () => {
    const svg = buildNoteChartSvg(setNoteChartKind(sample(), 'bar'));
    expect(svg.match(/<svg\b/g)).toHaveLength(1);
    expect(svg.match(/<path d="M [\d.]+ [\d.]+ L/g)).toHaveLength(6); // 3 类 × 2 系列
    expect(svg).toContain('系列 1');
    expect(svg).toContain('系列 2');
  });

  it('饼图是实心扇形，环形图带内孔和合计，可切换系列', () => {
    const pie = buildNoteChartSvg(setNoteChartKind(sample(), 'pie'));
    expect(pie.match(/<svg\b/g)).toHaveLength(1);
    expect(pie).not.toContain('<circle cx="132" cy="130" r="36"');
    expect(pie).toContain('M 132 130 L '); // 圆心到弧的实心扇形
    expect(pie).toContain('26.1%');

    const swapped = buildNoteChartSvg(setNotePieSeries(setNoteChartKind(sample(), 'pie'), 2));
    expect(swapped).toContain('系列 2');
    expect(swapped).toContain('18.2%'); // 8 / 44

    const donut = buildNoteChartSvg(setNoteChartKind(sample(), 'donut'));
    expect(donut).toContain('A 48 48 0'); // 环形内弧
    expect(donut).toContain('合计');
  });

  it('单元格文本经 XML 转义，不注入标签', () => {
    let d = sample();
    d = setNoteCell(d, 0, 0, '<img onerror=alert(1)>');
    const svg = buildNoteChartSvg(d);
    expect(svg).not.toContain('<img');
    expect(svg).toContain('&lt;img onerror=alert(1)&gt;');
  });
});

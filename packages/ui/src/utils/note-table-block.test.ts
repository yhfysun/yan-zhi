import { describe, expect, it } from 'vitest';
import { parseSyntax } from '@antv/infographic';
import {
  addNoteColumn,
  addNoteRow,
  buildNoteInfographicSyntax,
  deleteNoteColumn,
  deleteNoteRow,
  makeNoteTableData,
  makeNoteTableFence,
  parseNoteCellNumber,
  parseNoteTableData,
  serializeNoteTableData,
  setNoteCell,
  setNoteChartKind,
  setNoteColumn,
  extractNoteChartBlocks,
  stripNoteChartBlocks,
} from './note-table-block';

describe('note-table-block 可编辑表格与信息图数据', () => {
  it('默认表格 3 列 2 空行，序列化/反序列化可逆', () => {
    const d = makeNoteTableData('table');
    expect(d.columns).toEqual(['列 1', '列 2', '列 3']);
    expect(d.rows).toHaveLength(2);
    expect(parseNoteTableData(serializeNoteTableData(d))).toEqual(d);
    expect(parseNoteTableData('{坏数据')).toEqual(d);
  });

  it('加行/加列/删行/删列保持行列对齐，至少保留 1 行 1 列', () => {
    let d = makeNoteTableData('table');
    d = setNoteCell(d, 0, 0, 'A');
    d = addNoteRow(d);
    d = addNoteColumn(d);
    expect(d.columns).toHaveLength(4);
    expect(d.rows).toHaveLength(3);
    expect(d.rows.every((r) => r.length === 4)).toBe(true);
    expect(d.rows[0][0]).toBe('A');
    d = setNoteColumn(d, 3, '列 X');
    expect(d.columns[3]).toBe('列 X');
    d = deleteNoteRow(d, 1);
    expect(d.rows).toHaveLength(2);
    d = deleteNoteColumn(d, 3);
    expect(d.columns).toHaveLength(3);
    expect(d.rows.every((r) => r.length === 3)).toBe(true);
    const one = deleteNoteRow(deleteNoteColumn(makeNoteTableData('table'), 0), 0);
    expect(one.columns).toHaveLength(2);
    expect(one.rows).toHaveLength(1);
  });

  it('数值解析容忍千分位/货币/百分号', () => {
    expect(parseNoteCellNumber('12')).toBe(12);
    expect(parseNoteCellNumber('1,234.5')).toBe(1234.5);
    expect(parseNoteCellNumber('¥ 98%')).toBe(98);
    expect(parseNoteCellNumber('abc')).toBeNull();
    expect(parseNoteCellNumber('  ')).toBeNull();
  });

  it('折线 / 柱状 / 饼图语法可被 AntV Infographic 真实解析器零错误解析', () => {
    const base = makeNoteTableData('table');
    const d = setNoteCell(setNoteCell(setNoteCell(base, 0, 0, '甲'), 0, 1, '12'), 0, 2, '8');
    const d2 = setNoteCell(setNoteCell(setNoteCell(d, 1, 0, '乙'), 1, 1, '19'), 1, 2, '14');
    for (const kind of ['line', 'bar', 'pie'] as const) {
      const syntaxes = buildNoteInfographicSyntax(setNoteChartKind(d2, kind));
      expect(syntaxes.length).toBe(kind === 'pie' ? 1 : 2);
      for (const s of syntaxes) {
        const parsed = parseSyntax(s);
        expect(parsed.errors).toEqual([]);
        expect(parsed.options.data?.items).toHaveLength(2);
        expect(parsed.options.template).toContain('chart-');
      }
    }
    expect(buildNoteInfographicSyntax(setNoteChartKind(d2, 'line')).some((s) => s.startsWith('infographic chart-line'))).toBe(true);
    expect(buildNoteInfographicSyntax(setNoteChartKind(d2, 'bar')).some((s) => s.startsWith('infographic chart-column'))).toBe(true);
    expect(buildNoteInfographicSyntax(setNoteChartKind(d2, 'pie'))[0]).toContain('chart-pie-donut');
  });

  it('空数值表不产出垃圾图表语法', () => {
    expect(buildNoteInfographicSyntax(makeNoteTableData('table'))).toEqual([]);
    expect(buildNoteInfographicSyntax(setNoteChartKind(makeNoteTableData('table'), 'pie'))).toEqual([]);
  });

  it('插入围栏片段能被笔记块切分还原成 chart 块', () => {
    expect(makeNoteTableFence('bar')).toContain('```chart');
    expect(makeNoteTableFence('bar')).toContain('"chart":"bar"');
  });

  it('聊天围栏抽取与剥离：正文不露源码，多块按序返回', () => {
    const md = `先看数据\n${makeNoteTableFence('line')}\n结论见下\n${makeNoteTableFence('pie')}\n完`;
    const blocks = extractNoteChartBlocks(md);
    expect(blocks).toHaveLength(2);
    expect(JSON.parse(blocks[0]).chart).toBe('line');
    expect(JSON.parse(blocks[1]).chart).toBe('pie');
    const clean = stripNoteChartBlocks(md);
    expect(clean).not.toContain('```chart');
    expect(clean).toContain('先看数据');
    expect(clean).toContain('结论见下');
    expect(clean).toContain('完');
  });
});

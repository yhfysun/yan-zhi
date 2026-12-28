import { describe, expect, it } from 'vitest';
import {
  fillOfficeTemplateDefaults,
  normalizeOfficeTemplateValues,
  officeTemplateKindFromPath,
  toPublicOfficeTemplate,
  type OfficeTemplateField,
} from './office-templates';

const fields: OfficeTemplateField[] = [
  { key: 'title', label: '标题', type: 'text', required: true },
  { key: 'amount', label: '金额', type: 'number', required: true },
  { key: 'date', label: '日期', type: 'date', required: true },
  {
    key: 'items',
    label: '明细',
    type: 'table',
    required: true,
    columns: [
      { key: 'name', label: '名称' },
      { key: 'qty', label: '数量', type: 'number' },
    ],
  },
];

describe('office template contract', () => {
  it('规范化字段并过滤空表格行', () => {
    const result = normalizeOfficeTemplateValues({ fields }, {
      title: '  测试文档  ',
      amount: '1,200.5',
      date: '2026-12-28',
      items: [
        { name: ' 服务费 ', qty: '3' },
        { name: '', qty: '' },
      ],
    });
    expect(result.errors).toEqual([]);
    expect(result.values).toEqual({
      title: '测试文档',
      amount: 1200.5,
      date: '2026-12-28',
      items: [{ name: '服务费', qty: 3 }],
    });
  });

  it('必填缺失和非法数字返回可读错误', () => {
    const result = normalizeOfficeTemplateValues({ fields }, { amount: 'abc', items: [] });
    expect(result.errors).toEqual(expect.arrayContaining(['请填写标题', '金额需要填写数字', '明细至少填写一行']));
  });

  it('默认值填充日期并支持公开模板投影', () => {
    const defaults = fillOfficeTemplateDefaults({ fields }, new Date('2026-12-28T00:00:00Z'));
    expect(defaults.date).toBe('2026-12-28');
    expect(defaults.items).toEqual([]);

    const publicItem = toPublicOfficeTemplate({
      id: 'x',
      kind: 'doc',
      name: '示例',
      category: '测试',
      summary: '摘要',
      tags: ['标签'],
      accent: '#123456',
      source: 'builtin',
      fields,
      renderSpec: { engine: 'doc', layout: 'modern', accent: '#123456', blocks: [] },
    });
    expect('renderSpec' in publicItem).toBe(false);
    expect(publicItem.fields).toHaveLength(4);
  });

  it('扩展名只识别宏无关的 Office 文档', () => {
    expect(officeTemplateKindFromPath('a.DOCX')).toBe('doc');
    expect(officeTemplateKindFromPath('b.xlsx')).toBe('sheet');
    expect(officeTemplateKindFromPath('c.pptx')).toBe('slides');
    expect(officeTemplateKindFromPath('d.docm')).toBeNull();
  });
});

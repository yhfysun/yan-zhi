import { describe, expect, it } from 'vitest';
import { getBuiltinOfficeTemplate, getBuiltinOfficeTemplates } from './office-template-catalog';

describe('office template catalog', () => {
  const templates = getBuiltinOfficeTemplates();

  it('提供覆盖 Word / Excel / PPT 的内置模板', () => {
    expect(templates.length).toBeGreaterThanOrEqual(17);
    expect(new Set(templates.map((item) => item.kind))).toEqual(new Set(['doc', 'sheet', 'slides']));
    expect(templates.filter((item) => item.kind === 'doc')).toHaveLength(8);
    expect(templates.filter((item) => item.kind === 'sheet')).toHaveLength(5);
    expect(templates.filter((item) => item.kind === 'slides')).toHaveLength(4);
  });

  it('ID、字段 key、表格列 key 均不重复且渲染引擎与类型一致', () => {
    const ids = new Set<string>();
    for (const template of templates) {
      expect(ids.has(template.id), `重复模板 ID: ${template.id}`).toBe(false);
      ids.add(template.id);
      expect(template.name.trim()).toBeTruthy();
      expect(template.summary.trim()).toBeTruthy();
      expect(template.tags.length).toBeGreaterThan(0);

      const fieldKeys = new Set<string>();
      for (const field of template.fields) {
        expect(fieldKeys.has(field.key), `${template.id} 字段重复: ${field.key}`).toBe(false);
        fieldKeys.add(field.key);
        if (field.type === 'table') {
          expect(field.columns?.length, `${template.id}.${field.key} 缺列定义`).toBeGreaterThan(0);
          const columnKeys = new Set<string>();
          for (const column of field.columns || []) {
            expect(column.key).toMatch(/^[A-Za-z0-9_]+$/);
            expect(columnKeys.has(column.key), `${template.id}.${field.key} 列重复: ${column.key}`).toBe(false);
            columnKeys.add(column.key);
          }
        }
        if (field.type === 'select') {
          expect(field.options?.length, `${template.id}.${field.key} 缺选项`).toBeGreaterThan(0);
        }
      }
      expect(template.renderSpec.engine).toBe(template.kind);
      expect(getBuiltinOfficeTemplate(template.id)?.name).toBe(template.name);
    }
  });

  it('关键模板具备明确的必填字段和版式内容', () => {
    const notice = getBuiltinOfficeTemplate('doc-gov-notice');
    expect(notice?.fields.filter((field) => field.required).map((field) => field.key)).toEqual(
      expect.arrayContaining(['issuer', 'title', 'recipients', 'body', 'issuerDate']),
    );
    const expense = getBuiltinOfficeTemplate('sheet-expense');
    expect(expense?.renderSpec.engine).toBe('sheet');
    if (expense?.renderSpec.engine === 'sheet') {
      expect(expense.renderSpec.summary?.length).toBeGreaterThan(0);
      expect(expense.renderSpec.table.columns.some((column) => column.key === 'amount')).toBe(true);
    }
    const report = getBuiltinOfficeTemplate('slides-work-report');
    if (report?.renderSpec.engine === 'slides') {
      expect(report.renderSpec.slides.map((slide) => slide.layout)).toEqual(
        expect.arrayContaining(['cover', 'metrics', 'table', 'closing']),
      );
    }
  });
});

import { describe, it, expect } from 'vitest';
import { COMPOSITION_CATEGORIES, COMPOSITION_CATALOG, searchCompositions, buildCompositionPrompt } from './composition-catalog';

describe('composition-catalog 构图参考库', () => {
  it('覆盖 8 个一级分类且编号唯一', () => {
    expect(COMPOSITION_CATEGORIES).toHaveLength(8);
    const codes = COMPOSITION_CATALOG.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(COMPOSITION_CATALOG.every((c) => COMPOSITION_CATEGORIES.includes(c.category as any))).toBe(true);
  });

  it('支持按编号、名称与分类检索', () => {
    expect(searchCompositions('001').map((c) => c.name)).toEqual(['三分法构图']);
    expect(searchCompositions('负空间').length).toBeGreaterThan(0);
    expect(searchCompositions('', '网页 UI').every((c) => c.category === '网页 UI')).toBe(true);
  });

  it('注入提示词含编号与防占位声明', () => {
    const prompt = buildCompositionPrompt([1, 13]);
    expect(prompt).toContain('001');
    expect(prompt).toContain('三分法构图');
    expect(prompt).toContain('013');
    expect(prompt).toContain('仅以实际生成图作为结果');
    expect(buildCompositionPrompt([])).toBe('');
  });
});

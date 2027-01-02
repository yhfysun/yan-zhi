import { describe, it, expect } from 'vitest';
import { COMMERCE_STEPS, COMMERCE_SHOT_TYPES, COMMERCE_VIDEO_TEMPLATES, buildCommerceWorkflow } from './commerce-workflow';

describe('commerce-workflow 出海工作流模板', () => {
  it('固定 7 步且顺序连续', () => {
    expect(COMMERCE_STEPS).toHaveLength(7);
    expect(COMMERCE_STEPS.map((s) => s.index)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(COMMERCE_STEPS.every((s) => s.label && s.detail && s.tools.length > 0)).toBe(true);
  });

  it('4 种商品套图与 8 种营销模板', () => {
    expect(COMMERCE_SHOT_TYPES).toHaveLength(4);
    expect(COMMERCE_VIDEO_TEMPLATES).toHaveLength(8);
  });

  it('支持按步骤裁剪模板', () => {
    expect(buildCommerceWorkflow(['select', 'shots']).map((s) => s.key)).toEqual(['select', 'shots']);
    expect(buildCommerceWorkflow()).toHaveLength(7);
  });
});

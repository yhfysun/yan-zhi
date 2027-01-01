import { describe, expect, it } from 'vitest';
import { compileVisualModulePrompt, compileVisualPlan, type VisualBrandFacts, type VisualMediaCapabilities } from '../src/services/visual-prompt-compiler.js';
import { getVisualTemplate } from '../src/services/visual-template-catalog.js';
import type { VisualModule } from '@yan-zhi/shared';

const template = getVisualTemplate('tpl_visual_detail')!;
const capabilities: VisualMediaCapabilities = {
  hasImageModel: true,
  supportsImageToImage: true,
  sourceImagePath: 'D:/tmp/product.png',
  model: 'qwen-image-3.0-pro',
  platformId: 'p1',
};

describe('视觉创作选择式提示词编译器', () => {
  it('事实占位符按已确认 brief 填充，未填事实留空并给 UNVERIFIED_FACT 警告', () => {
    const result = compileVisualPlan({
      projectId: 'vp_1',
      template,
      modules: template.modules,
      brief: { productName: '速溶咖啡', sellingPoints: ['3 秒冷溶'] },
      capabilities,
    });
    expect(result.errors).toEqual([]);
    expect(result.plan.modules[0].title).toBe('速溶咖啡');
    expect(result.plan.modules[0].body).toBe('3 秒冷溶');
    expect(result.plan.modules[1].body).not.toContain('{{sellingPoint2}}');
    expect(result.warnings.some((w) => w.code === 'UNVERIFIED_FACT')).toBe(true);
  });

  it('模块选择变化只影响对应模块，不改变其它模块的标题与版式', () => {
    const base = compileVisualPlan({
      projectId: 'vp_1', template, modules: template.modules,
      brief: { productName: '咖啡', sellingPoints: ['冷溶'] }, capabilities,
    });
    const changed = template.modules.map((m) => m.id === 'feature'
      ? { ...m, title: '自定义卖点', layoutSpec: { ...m.layoutSpec, titleSize: 42 } }
      : m);
    const next = compileVisualPlan({
      projectId: 'vp_1', template, modules: changed,
      brief: { productName: '咖啡', sellingPoints: ['冷溶'] }, capabilities,
    });
    expect(next.plan.modules.find((m) => m.id === 'feature')?.title).toBe('自定义卖点');
    expect(next.plan.modules.find((m) => m.id === 'feature')?.layoutSpec.titleSize).toBe(42);
    for (const id of ['hero', 'scenario', 'step', 'spec', 'cta']) {
      expect(next.plan.modules.find((m) => m.id === id)?.title)
        .toBe(base.plan.modules.find((m) => m.id === id)?.title);
    }
  });

  it('BrandKit 禁用宣称不进入生成 prompt，并给出 blocking 警告', () => {
    const brand: VisualBrandFacts = {
      projectId: 'shop_1', revision: 3, brandName: 'YANZHI', forbiddenClaims: ['全网第一'],
    };
    const modules: VisualModule[] = [{
      ...template.modules[1],
      body: '全网第一，3 秒冷溶。',
    }];
    const result = compileVisualPlan({
      projectId: 'vp_1', template, modules,
      brief: { productName: '咖啡', sellingPoints: ['冷溶'] },
      brand, capabilities,
    });
    expect(result.plan.modules[0].body).not.toContain('全网第一');
    expect(result.warnings.some((w) => w.code === 'FORBIDDEN_CLAIM' && w.severity === 'blocking')).toBe(true);
    expect(result.plan.brandRevision).toBe(3);
    expect(result.calls[0].prompt).not.toContain('全网第一');
  });

  it('无生图模型时降级为 layout-only，仍产出可渲染计划', () => {
    const result = compileVisualPlan({
      projectId: 'vp_1', template, modules: template.modules,
      brief: { productName: '咖啡', sellingPoints: ['冷溶'] },
      capabilities: { hasImageModel: false, supportsImageToImage: false },
    });
    expect(result.warnings.some((w) => w.code === 'NO_IMAGE_MODEL')).toBe(true);
    expect(result.plan.modules.every((m) => m.renderMode === 'layout-only')).toBe(true);
    expect(result.calls.every((c) => c.tool === 'layout-only')).toBe(true);
  });

  it('不支持图生图时给出商品外观风险，不承诺保留原包装', () => {
    const result = compileVisualPlan({
      projectId: 'vp_1', template, modules: [template.modules[0]],
      brief: { productName: '咖啡', sellingPoints: ['冷溶'], sourceImagePath: 'D:/tmp/product.png' },
      capabilities: { hasImageModel: true, supportsImageToImage: false, sourceImagePath: 'D:/tmp/product.png' },
    });
    expect(result.warnings.some((w) => w.code === 'NO_IMAGE_CAPABILITY')).toBe(true);
    expect(result.warnings.some((w) => w.code === 'PRODUCT_APPEARANCE_RISK')).toBe(true);
    expect(result.calls[0].images).toBeUndefined();
  });

  it('视觉层 prompt 不含正文，且不生成可读字符', () => {
    const prompt = compileVisualModulePrompt({
      module: template.modules[0],
      title: '咖啡',
      body: '3 秒冷溶',
      style: template.style,
      capabilities,
    });
    expect(prompt).toContain('不生成任何文字');
    expect(prompt).not.toContain('3 秒冷溶');
    expect(prompt).toContain('参考随附商品图');
  });
});

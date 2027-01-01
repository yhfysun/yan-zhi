import { describe, expect, it } from 'vitest';
import { compileVisualPlan } from '../src/services/visual-prompt-compiler.js';
import { buildVisualDoyzDocument, buildVisualPresentationPlan, buildVisualVideoHandoff } from '../src/services/visual-delivery.js';
import { getVisualTemplate } from '../src/services/visual-template-catalog.js';
import type { VisualAsset, VisualProject } from '@yan-zhi/shared';

const project: VisualProject = {
  id: 'vp_delivery',
  userId: 'u_delivery',
  projectConversationId: 'vc_delivery',
  name: '咖啡详情页',
  brief: { productName: '速溶咖啡', sellingPoints: ['3 秒冷溶', '无蔗糖'] },
  selectedAssetIds: [],
  createdAt: 1,
  updatedAt: 1,
};
const plan = compileVisualPlan({
  projectId: project.id,
  template: getVisualTemplate('tpl_visual_detail')!,
  modules: getVisualTemplate('tpl_visual_detail')!.modules,
  brief: project.brief,
  capabilities: { hasImageModel: false, supportsImageToImage: false },
}).plan;
const assets: VisualAsset[] = [{
  id: 'va_hero',
  projectId: project.id,
  kind: 'export',
  role: 'poster',
  parentAssetIds: [],
  operation: 'compose',
  params: {},
  status: 'ready',
  filePath: 'D:/tmp/poster.png',
  name: '主视觉.png',
  createdAt: 1,
}];

describe('视觉跨形态交付', () => {
  it('PresentationPlan 覆盖封面、概览、模块与结论，不编造卖点', () => {
    const result = buildVisualPresentationPlan(project, plan, assets);
    expect(result.title).toBe('速溶咖啡');
    expect(result.slides[0].layout).toBe('cover');
    expect(result.slides[1].items).toEqual(['3 秒冷溶', '无蔗糖']);
    expect(result.slides.some((s) => s.layout === 'image' && s.imageAssetIds?.includes('va_hero'))).toBe(true);
    expect(result.slides.at(-1)?.title).toBe('结论与后续');
  });

  it('编译为合法 .doyz presentation，图片走 image block 而非截图', () => {
    const presentation = buildVisualPresentationPlan(project, plan, assets);
    const doc = buildVisualDoyzDocument(presentation, assets) as any;
    expect(doc.format).toBe('doyz');
    expect(doc.version).toBe(1);
    expect(doc.kind).toBe('presentation');
    expect(doc.slides.length).toBe(presentation.slides.length);
    const imageBlock = doc.slides.flatMap((s: any) => s.blocks).find((b: any) => b.type === 'image');
    expect(imageBlock).toMatchObject({ type: 'image', src: 'D:/tmp/poster.png', widthCm: 20 });
    expect(doc.slides.flatMap((s: any) => s.blocks).some((b: any) => b.type === 'heading')).toBe(true);
  });

  it('云首帧未开放时默认 static；本机 ComfyUI 就绪才允许 i2v', () => {
    const staticHandoff = buildVisualVideoHandoff({
      project, plan, assets,
      capabilities: { cloudFirstFrame: false, comfyuiReady: false },
    });
    expect(staticHandoff.motionMode).toBe('static');
    expect(staticHandoff.reason).toContain('静帧动效');
    expect(staticHandoff.product.name).toBe('速溶咖啡');
    expect(staticHandoff.product.imageUrl).toBe('D:/tmp/poster.png');

    const i2vHandoff = buildVisualVideoHandoff({
      project, plan, assets,
      capabilities: { cloudFirstFrame: false, comfyuiReady: true },
    });
    expect(i2vHandoff.motionMode).toBe('i2v');
    expect(i2vHandoff.reason).toBeUndefined();
  });
});

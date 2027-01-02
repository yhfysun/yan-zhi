// @vitest-environment jsdom
/**
 * 视觉创作工作台重设计守门测试：
 * 样板大预览、卖点多行输入、商品图上传、BrandKit 下拉、画布三视图、
 * 成本/调用次数闸门、资产历史、继续做入口与真实错误文案。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';

const state = vi.hoisted(() => ({
  failLoad: false,
  confirmPlanCalls: 0,
  callCount: 3,
}));

const thumb = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
const templates = [
  { id: 'tpl_visual_detail', version: 1, name: '电商详情页', summary: '首屏到 CTA', thumbnail: thumb, style: '清爽商务', mainColor: '#0F766E', suitableForChineseCopy: true, requiredAssetTypes: ['商品图'], license: '言智原创样板', canvas: { width: 750, height: 1200, unit: 'px' }, target: 'detail-page', modules: [] },
  { id: 'tpl_visual_poster', version: 1, name: '活动海报', summary: '活动主视觉', thumbnail: thumb, style: '深紫鎏金', mainColor: '#1E1B4B', suitableForChineseCopy: true, requiredAssetTypes: ['商品图'], license: '言智原创样板', canvas: { width: 900, height: 1200, unit: 'px' }, target: 'poster', modules: [] },
];
const plan = {
  id: 'vplan_1', projectId: 'vp_1', templateId: 'tpl_visual_detail', templateVersion: 1,
  target: 'detail-page', delivery: 'both', canvas: { width: 750, height: 1200, unit: 'px' },
  modules: [{ id: 'hero', type: 'hero', order: 0, title: '咖啡', body: '3 秒冷溶', layoutSpec: {}, assetSlots: [], renderMode: 'layout-only' }],
  warnings: [{ code: 'NO_IMAGE_MODEL', message: '当前账号没有可用生图模型', severity: 'warning' }],
  createdAt: 1,
};
const assets = [
  { id: 'va_1', projectId: 'vp_1', kind: 'generated', role: 'module-image', operation: 'text-to-image', parentAssetIds: [], params: { moduleId: 'hero' }, status: 'ready', model: '本机 z-image-turbo', engine: undefined, filePath: 'D:/tmp/a.png', name: '首屏.png', createdAt: 1 },
  { id: 'va_2', projectId: 'vp_1', kind: 'export', role: 'page', operation: 'render', parentAssetIds: [], params: {}, status: 'ready', filePath: 'D:/tmp/p1.png', name: '逐页-hero.png', createdAt: 2 },
  { id: 'va_3', projectId: 'vp_1', kind: 'export', role: 'long', operation: 'render', parentAssetIds: [], params: {}, status: 'ready', filePath: 'D:/tmp/long.png', name: '详情页长图.png', createdAt: 3 },
];

vi.mock('../../api/visual-studio', () => ({
  visualStudioApi: {
    capabilities: vi.fn(async () => {
      if (state.failLoad) throw new Error('模型平台连接失败');
      return { capabilities: { hasImageModel: true, supportsImageToImage: false, model: '本机 z-image-turbo' }, comfyui: { status: 'not_connected', detail: '未连接' } };
    }),
    templates: vi.fn(async () => templates),
    projects: vi.fn(async () => [{ id: 'vp_1', userId: 'guest', projectConversationId: 'vc_1', name: '咖啡详情页', brief: { productName: '咖啡', sellingPoints: ['3 秒冷溶'] }, selectedAssetIds: [], createdAt: 1, updatedAt: 1 }]),
    brandKits: vi.fn(async () => [{ projectId: 'bk_1', brandName: '咖啡品牌', revision: 3 }]),
    getProject: vi.fn(async () => ({ project: { id: 'vp_1', userId: 'guest', projectConversationId: 'vc_1', name: '咖啡详情页', brief: { productName: '咖啡', sellingPoints: ['3 秒冷溶'] }, selectedAssetIds: [], currentPlanId: 'vplan_1', createdAt: 1, updatedAt: 1 }, plan, calls: Array.from({ length: state.callCount }, (_, i) => ({ moduleId: `m${i}`, tool: 'api_image_generate' })), planStatus: 'draft', assets, brandKit: null })),
    compilePlan: vi.fn(async () => ({ plan, calls: Array.from({ length: state.callCount }, (_, i) => ({ moduleId: `m${i}`, tool: 'api_image_generate' })), warnings: plan.warnings, capabilities: { hasImageModel: true, supportsImageToImage: false } })),
    confirmPlan: vi.fn(async () => { state.confirmPlanCalls += 1; return { plan, confirmed: true }; }),
    updateProject: vi.fn(async () => ({})),
    generate: vi.fn(async () => ({ plan, assets, errors: [], pageFiles: [{ moduleId: 'hero', filePath: 'D:/tmp/p1.png' }] })),
    addAsset: vi.fn(async () => assets[0]),
    setAssetStatus: vi.fn(async () => assets[0]),
    exportPptx: vi.fn(async () => ({ pptxPath: 'D:/tmp/a.pptx', doyzPath: 'D:/tmp/a.doyz' })),
    videoHandoff: vi.fn(async () => ({ product: { name: '咖啡' }, motionMode: 'static', reason: '云端图生视频首帧未开放' })),
    assetDataUrl: vi.fn(async () => thumb),
  },
}));

import VisualCreationWorkbench from './VisualCreationWorkbench.vue';

let app: App | null = null;
let host: HTMLElement | null = null;

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(VisualCreationWorkbench);
  app.mount(host);
  return host;
}

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
  state.failLoad = false;
  state.confirmPlanCalls = 0;
});

describe('视觉创作工作台重设计守门', () => {
  it('样板大预览、卖点多行、商品图上传、BrandKit 下拉与计划闸门齐备，未确认禁止执行', async () => {
    state.callCount = 3;
    const el = mount();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    const text = el.textContent || '';
    expect(el.querySelectorAll('.vcw-tpl img').length).toBe(2);
    expect(text).toContain('言智原创样板');
    expect(text).toContain('预计生图 3 次');
    expect(text).toContain('待确认');
    expect(text).toContain('本机 z-image-turbo');
    expect(text).toContain('导出 PPT');
    expect(text).toContain('送入视频');
    expect(text).toContain('当前账号没有可用生图模型');
    // 卖点必须是 textarea（每行一条），不再是单行 input
    const sellingLabel = [...el.querySelectorAll('label')].find((l) => l.textContent?.includes('已确认卖点'));
    expect(sellingLabel?.querySelector('textarea')).toBeTruthy();
    // BrandKit 下拉必须有真实选项
    const brandSelect = [...el.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.textContent?.includes('咖啡品牌')));
    expect(brandSelect).toBeTruthy();
    // 商品图上传按钮存在
    expect(text).toContain('上传商品图');
    const buttons = [...el.querySelectorAll('button')];
    const generateBtn = buttons.find((b) => b.textContent?.includes('执行生成'));
    expect(generateBtn?.disabled).toBe(true);
    const confirmBtn = buttons.find((b) => b.textContent?.includes('确认方案'));
    confirmBtn?.click();
    await nextTick();
    expect(state.confirmPlanCalls).toBe(1);
  });

  it('画布三视图与资产库真实参数/选版/仅重试入口齐备', async () => {
    const el = mount();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(el.querySelectorAll('.vcw-subtabs [role="tab"]').length).toBe(3);
    expect(el.querySelectorAll('.vcw-preview-list img').length).toBeGreaterThan(0);
    const assetTab = [...el.querySelectorAll<HTMLButtonElement>('.vcw-subtabs button')].find((b) => b.textContent?.includes('资产库'));
    assetTab?.click();
    await nextTick();
    expect(el.querySelectorAll('.vcw-asset').length).toBeGreaterThan(0);
    expect(el.textContent).toContain('本机 z-image-turbo');
    expect(el.textContent).toContain('仅重试本模块');
  });

  it('模型平台失败时显示真实错误，不渲染占位样板或伪装成功', async () => {
    state.failLoad = true;
    const el = mount();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(el.querySelector('.vcw-banner.is-error')?.textContent).toContain('模型平台连接失败');
    expect(el.querySelectorAll('.vcw-tpl img').length).toBe(0);
  });
});

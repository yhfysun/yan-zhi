// @vitest-environment jsdom
/** 分类项目台与新建向导守门测试：筛选固定顶部、列表独立滚动、分类专属向导。 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';

const state = vi.hoisted(() => ({
  createCalls: [] as Array<Record<string, unknown>>,
  compileCalls: 0,
}));

const thumb = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';

vi.mock('../../api/visual-studio', () => ({
  mediaProjectsApi: {
    list: vi.fn(async (category: string) => category === 'image' ? [
      { id: 'vp_1', category: 'image', name: '咖啡详情页', status: 'in-progress', meta: '样板：清爽商务', updatedAt: 3, conversationId: 'vc_1' },
    ] : []),
    create: vi.fn(async (payload: Record<string, unknown>) => {
      state.createCalls.push(payload);
      return { id: 'mc_1', ...payload, meta: '', updatedAt: 1, conversationId: 'mc_1' };
    }),
  },
  visualStudioApi: {
    templates: vi.fn(async () => [{
      id: 'tpl_1', version: 1, name: '清爽商务', summary: '详情页', thumbnail: thumb, style: '清爽商务',
      mainColor: '#0F766E', suitableForChineseCopy: true, requiredAssetTypes: ['商品图'], license: '言智原创样板',
      canvas: { width: 750, height: 1200, unit: 'px' }, target: 'detail-page', modules: [],
    }]),
    createProject: vi.fn(async (payload: Record<string, unknown>) => {
      state.createCalls.push(payload);
      return { id: 'vp_new', userId: 'guest', projectConversationId: 'vc_new', name: String(payload.name), brief: payload.brief, selectedAssetIds: [], createdAt: 1, updatedAt: 1 };
    }),
    addAsset: vi.fn(async () => ({})),
    compilePlan: vi.fn(async () => { state.compileCalls += 1; return {}; }),
  },
}));

import MediaProjectRail from './MediaProjectRail.vue';
import MediaProjectWizard from './MediaProjectWizard.vue';

let app: App | null = null;
let host: HTMLElement | null = null;

function mount(component: any, props: Record<string, unknown>) {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(component, props);
  app.mount(host);
  return host;
}

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
  state.createCalls = [];
  state.compileCalls = 0;
});

describe('分类项目台与新建向导', () => {
  it('筛选固定在顶部、列表独立滚动、展示真实项目与新建入口', async () => {
    const el = mount(MediaProjectRail, { category: 'image', activeId: 'vp_1' });
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(el.querySelector('.mpr-head .mpr-search')).toBeTruthy();
    expect(el.querySelector('.mpr-list')).toBeTruthy();
    expect(el.querySelector('.mpr-new')?.textContent).toContain('新建项目');
    expect(el.querySelectorAll('.mpr-item').length).toBe(1);
    expect(el.querySelector('.mpr-item')?.textContent).toContain('咖啡详情页');
  });

  it('视觉向导包含样板大预览、卖点多行输入、上传按钮与交付类型，创建后自动编译初版方案', async () => {
    const el = mount(MediaProjectWizard, { category: 'image', open: true });
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(el.querySelector('.mpw-tpl img')).toBeTruthy();
    expect(el.textContent).toContain('上传商品图');
    const sellingLabel = [...el.querySelectorAll('label')].find((l) => l.textContent?.includes('已确认卖点'));
    expect(sellingLabel?.querySelector('textarea')).toBeTruthy();
    const createBtn = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('创建项目'));
    createBtn?.click();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(state.createCalls.length).toBe(1);
    expect(state.compileCalls).toBe(1);
  });

  it('口播/音频/视频向导按分类创建项目而非共用空表单', async () => {
    const el = mount(MediaProjectWizard, { category: 'script', open: true });
    await nextTick();
    expect(el.textContent).toContain('新建口播 / 解说');
    expect(el.textContent).toContain('选题与内容要求');
    const createBtn = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('创建项目'));
    createBtn?.click();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(state.createCalls[0]?.category).toBe('script');
  });
});

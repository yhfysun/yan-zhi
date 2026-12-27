// @vitest-environment jsdom
// 短剧制片台外壳（2026-12-02 重做后）
//
// 本测试只锁「业务契约 + 外壳结构」，不锁具体样式值：
//   · 业务：种子作品可打开、资产可编辑并持久化、派发链路、导演队列控制
//   · 外壳：普通流式（无 fixed / 无浮层 header / 无对话框角色）、两级导航、全 token 化
// 样式级守门在 packages/ui/test/dramaTokens.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import DramaProductionStudio from './DramaProductionStudio.vue';
import { api } from '../../api/client';
import { createSeedDramaProjects } from '@yan-zhi/shared';

const SOURCE = readFileSync(resolve(__dirname, 'DramaProductionStudio.vue'), 'utf8');

vi.mock('../../api/client', () => ({
  api: {
    get: vi.fn(async () => ({ data: { projects: [] } })),
    post: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: { projects: [] } })),
  },
}));

let app: App | null = null;
let host: HTMLElement | null = null;

if (!(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
  vi.restoreAllMocks();
});

async function mountStudio() {
  const onClose = vi.fn();
  const onStartProduction = vi.fn();
  const onOpenProduction = vi.fn();
  const webConnectors = [
    {
      id: 'doubao-web',
      name: '豆包网页版',
      models: [{ id: 'dm-1', modelId: 'doubao-seed', name: '豆包 Seed', type: 'llm' }],
    },
    {
      id: 'workbuddy-web',
      name: 'WorkBuddy 网页版',
      models: [{ id: 'wm-1', modelId: 'workbuddy-main', name: 'WorkBuddy 主模型', type: 'llm' }],
    },
  ];
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(DramaProductionStudio, { onClose, onStartProduction, onOpenProduction, webConnectors });
  app.use(createPinia());
  app.mount(host);
  await nextTick();
  return { host, onClose, onStartProduction, onOpenProduction };
}

const clickButton = async (scope: HTMLElement, label: string) => {
  const button = [...scope.querySelectorAll('button')]
    .find((item) => item.textContent?.includes(label)) as HTMLButtonElement | undefined;
  expect(button, `未找到按钮：${label}`).toBeTruthy();
  button!.click();
  await nextTick();
};

describe('DramaProductionStudio · 外壳', () => {
  it('是普通流式工作区：没有浮层定位、没有固定 header、没有 dialog 角色', () => {
    const rootRule = SOURCE.slice(SOURCE.indexOf('\n.ds {'), SOURCE.indexOf('.ds:focus'));
    expect(rootRule).not.toContain('position: fixed');
    expect(rootRule).not.toContain('top: var(--titlebar-h');
    expect(rootRule).toContain('background: var(--surface-canvas)');

    // 整个 style 段不许出现 fixed
    const style = SOURCE.slice(SOURCE.indexOf('<style scoped>'));
    expect(style).not.toContain('position: fixed');
  });

  it('删除剪辑台浮层残留：无「返回剪辑台」「关闭短剧制片台」「yz-drama-studio-open」', () => {
    // 只看模板与脚本段：注释里可以写「删掉了返回剪辑台」这类说明
    const code = SOURCE.slice(SOURCE.indexOf('<template>'), SOURCE.indexOf('<style scoped>'));
    expect(code).not.toContain('返回剪辑台');
    expect(code).not.toContain('关闭短剧制片台');
    expect(code).not.toContain('yz-drama-studio-open');
    expect(code).not.toContain("querySelector<HTMLElement>('.clip-page')");
    // 根节点不再是 dialog
    expect(code).not.toContain(":role=\"embedded ? 'region' : 'dialog'\"");
    expect(code).toContain('role="region"');
  });

  it('类名迁到 .ds-*，无 .drs-* 残留', () => {
    expect(SOURCE).not.toMatch(/\.drs-/);
    expect(SOURCE).not.toMatch(/class="drs-/);
    expect(SOURCE).toContain('class="ds"');
  });
});

describe('DramaProductionStudio · 两级导航', () => {
  it('作品库层：无面包屑，直接展示作品墙与新建入口', async () => {
    const mounted = await mountStudio();
    expect(mounted.host.textContent).toContain('作品库');
    expect(mounted.host.textContent).toContain('雾隐镇的来客');
    expect(mounted.host.querySelector('.ds-work')).toBeTruthy();
    // 一级界面不应有返回作品库的面包屑
    expect(mounted.host.querySelector('.ds-crumb')).toBeNull();
  });

  it('作品库待处理镜头可直接进入分集生产位置', async () => {
    const mounted = await mountStudio();
    const pending = mounted.host.querySelector('.ds-pending-row') as HTMLButtonElement;
    expect(pending).toBeTruthy();
    pending.click();
    await nextTick();
    await nextTick();
    expect(mounted.host.querySelector('.ds-project')).toBeTruthy();
    const active = mounted.host.querySelector('.ds-stages button.is-active');
    expect(active?.textContent).toContain('分集');
  });

  it('作品内层：面包屑 + 四个阶段页签，面包屑可回到作品库', async () => {
    const mounted = await mountStudio();
    (mounted.host.querySelector('.ds-work') as HTMLElement).click();
    await nextTick();

    expect(mounted.host.querySelector('.ds-crumb')).toBeTruthy();
    const back = mounted.host.querySelector('.ds-crumb-back') as HTMLButtonElement;
    expect(back.textContent).toContain('作品库');

    const stages = [...mounted.host.querySelectorAll('.ds-stages button')].map((item) => item.textContent || '');
    expect(stages.some((text) => text.includes('剧本'))).toBe(true);
    expect(stages.some((text) => text.includes('资产'))).toBe(true);
    expect(stages.some((text) => text.includes('提案'))).toBe(true);
    expect(stages.some((text) => text.includes('分集'))).toBe(true);
    expect(mounted.host.querySelector('.dsb-board')).toBeTruthy();

    // 返回作品库：面包屑消失、作品墙重现
    back.click();
    await nextTick();
    expect(mounted.host.querySelector('.ds-crumb')).toBeNull();
    expect(mounted.host.querySelector('.ds-work')).toBeTruthy();
  });

  it('阶段页签切换写回 activeStage 选中态', async () => {
    const mounted = await mountStudio();
    (mounted.host.querySelector('.ds-work') as HTMLElement).click();
    await nextTick();

    await clickButton(mounted.host, '资产');
    const active = mounted.host.querySelectorAll('.ds-stages button.is-active');
    expect(active.length).toBe(1);
    expect(active[0].textContent).toContain('资产');
  });

  it('作品内展示岗位卡流水线看板，点击岗位派活切到对应阶段', async () => {
    const mounted = await mountStudio();
    (mounted.host.querySelector('.ds-work') as HTMLElement).click();
    await nextTick();

    const cards = [...mounted.host.querySelectorAll('.dcb-card')];
    expect(cards).toHaveLength(6);
    expect(mounted.host.textContent).toContain('岗位流水线');
    expect(mounted.host.textContent).toContain('派活');
    // 桌面端走等距 3D 大楼布局：3 层楼 + 6 个岗位站
    expect(mounted.host.querySelectorAll('.dcb-floor')).toHaveLength(3);
    expect(mounted.host.querySelectorAll('.dcb-station')).toHaveLength(6);

    const image = mounted.host.querySelector('[data-crew="image"]') as HTMLButtonElement;
    expect(image).toBeTruthy();
    image.click();
    await nextTick();
    const active = mounted.host.querySelector('.ds-stages button.is-active');
    expect(active?.textContent).toContain('分集');
  });

  it('the optional creative canvas opens inside the project and returns to the stage workspace', async () => {
    const mounted = await mountStudio();
    (mounted.host.querySelector('.ds-work') as HTMLElement).click();
    await nextTick();

    await clickButton(mounted.host, '创作画布');
    await nextTick();
    expect(mounted.host.querySelector('.dccv')).toBeTruthy();
    expect(mounted.host.textContent).toContain('节点库');
    expect(mounted.host.textContent).toContain('运行准备步骤');
    expect(mounted.host.querySelector('.ds-stages')).toBeNull();

    await clickButton(mounted.host, '制作台');
    await nextTick();
    expect(mounted.host.querySelector('.dccv')).toBeNull();
    expect(mounted.host.querySelector('.ds-stages')).toBeTruthy();
  });
});

describe('DramaProductionStudio · 业务链路（不得因外壳重做而破坏）', () => {
  it('编辑资产并持久化：activeStage 与角色锚点', async () => {
    const mounted = await mountStudio();
    (mounted.host.querySelector('.ds-work') as HTMLElement).click();
    await nextTick();

    await clickButton(mounted.host, '资产');

    expect(mounted.host.textContent).toContain('角色资产');
    expect(mounted.host.textContent).toContain('建模依据');
    expect(mounted.host.textContent).toContain('角色 3D 模型');
    expect(mounted.host.textContent).toContain('导入真实模型');
    expect(mounted.host.textContent).toContain('未接入场景模型');

    const modelBasis = [...mounted.host.querySelectorAll('.das-model-copy textarea')][0] as HTMLTextAreaElement;
    modelBasis.value = '二十八岁男性，短黑发，左眉浅疤，深灰旧夹克；身高约 180cm。';
    modelBasis.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    const anchor = mounted.host.querySelector('.das-detail > .das-field textarea') as HTMLTextAreaElement;
    anchor.value = '二十八岁男性，短黑发，左眉浅疤，深灰旧夹克。';
    anchor.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();

    const saved = JSON.parse(localStorage.getItem('yz:drama-projects:v1') || '[]');
    expect(saved[0].activeStage).toBe('assets');
    expect(saved[0].characters[0].baseAnchor).toContain('左眉浅疤');
    expect(saved[0].characters[0].modelAsset.basis).toContain('身高约 180cm');
    expect(saved[0].characters[0].modelAsset.assetId).toBe('');
  });

  it('派发锁定生产包到真实导演链路', async () => {
    const mounted = await mountStudio();
    (mounted.host.querySelector('.ds-work') as HTMLElement).click();
    await nextTick();
    await clickButton(mounted.host, '提案');

    const start = [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('启动真实生产')) as HTMLButtonElement;
    expect(start.disabled).toBe(false);
    start.click();
    expect(mounted.onStartProduction).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'drama-wuyin-town',
      episodeId: 'wuyin-ep-1',
      handoffId: expect.stringMatching(/^handoff-/),
      title: '雾隐镇的来客',
      episodeTitle: expect.stringContaining('雾中的车票'),
      tier: 'balanced',
      estimatedCost: expect.any(Number),
      productionPack: expect.stringContaining('yan-zhi-drama-prompt-pack'),
      channel: 'agent',
    }));
    const saved = JSON.parse(localStorage.getItem('yz:drama-projects:v1') || '[]');
    expect(saved[0].productionHandoff).toEqual(expect.objectContaining({
      episodeId: 'wuyin-ep-1',
      channel: 'agent',
      status: 'dispatching',
    }));
  });

  it('展示持久化的导演队列并接通暂停控制', async () => {
    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (String(url).includes('/background-jobs/drama-production')) {
        return {
          data: {
            jobs: [{
              jobId: 'job_bg_drama_1',
              kind: 'drama_production',
              status: 'running',
              title: '短剧制片',
              conversationId: 'conv-director',
              progress: 50,
              result: { costCny: 3.2, completedShots: 2, totalShots: 4, outputCount: 3 },
              controlCapabilities: { pause: true, resume: false, cancel: true },
            }],
          },
        } as any;
      }
      return { data: { projects: [] } } as any;
    });
    vi.mocked(api.post).mockResolvedValue({ data: { ok: true } } as any);
    const seeded = createSeedDramaProjects();
    seeded[0].productionHandoff = {
      id: 'handoff-1',
      episodeId: 'wuyin-ep-1',
      channel: 'agent',
      tier: 'balanced',
      estimatedCost: 8,
      status: 'producing',
      jobId: 'job_bg_drama_1',
      conversationId: 'conv-director',
      createdAt: 1,
      updatedAt: 1,
    };
    localStorage.setItem('yz:drama-projects:v1', JSON.stringify(seeded));
    const mounted = await mountStudio();
    (mounted.host.querySelector('.ds-work') as HTMLElement).click();
    await nextTick();
    await nextTick();
    await nextTick();

    await clickButton(mounted.host, '生产与审片');

    expect(mounted.host.textContent).toContain('导演正在生产');
    expect(mounted.host.textContent).toContain('已用 ¥3.20');
    const pause = [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('暂停')) as HTMLButtonElement;
    pause.click();
    expect(api.post).toHaveBeenCalledWith('/background-jobs/job_bg_drama_1/control', { operation: 'pause' });
  });

  it('可把锁定生产包派发给已配置的网页模型连接器', async () => {
    const mounted = await mountStudio();
    (mounted.host.querySelector('.ds-work') as HTMLElement).click();
    await nextTick();
    await clickButton(mounted.host, '提案');

    const web = [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('网页模型')) as HTMLButtonElement;
    web.click();
    expect(mounted.onStartProduction).toHaveBeenLastCalledWith(expect.objectContaining({
      title: '雾隐镇的来客',
      channel: 'web',
      webConnectorId: 'doubao-web',
      webModelRowId: 'dm-1',
      productionPack: expect.stringContaining('yan-zhi-drama-prompt-pack'),
    }));
  });

  it('导出方案：面包屑条的导出按钮触发 JSON 下载', async () => {
    const mounted = await mountStudio();
    (mounted.host.querySelector('.ds-work') as HTMLElement).click();
    await nextTick();

    const createObjectURL = vi.fn(() => 'blob:mock');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await clickButton(mounted.host, '导出方案');
    expect(anchorClick).toHaveBeenCalled();
    expect(createObjectURL).toHaveBeenCalled();
  });
});

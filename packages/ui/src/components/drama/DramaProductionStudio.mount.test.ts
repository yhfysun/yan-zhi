// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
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
  app = createApp(DramaProductionStudio, { onClose, onStartProduction, webConnectors });
  app.mount(host);
  await nextTick();
  return { host, onClose, onStartProduction };
}

describe('DramaProductionStudio', () => {
  it('uses an opaque work surface below the app titlebar', () => {
    const rootRule = SOURCE.slice(
      SOURCE.indexOf('.drama-studio {'),
      SOURCE.indexOf('.drama-studio:focus'),
    );
    expect(rootRule).toContain('top: var(--titlebar-h, 56px)');
    expect(rootRule).toContain('var(--el-bg-color-overlay, #f7f8fa) 96%');
    expect(rootRule).not.toContain('background: var(--el-bg-color-page)');

    const topRule = SOURCE.slice(SOURCE.indexOf('.drs-top {'), SOURCE.indexOf('.drs-back,'));
    expect(topRule).toContain('var(--el-bg-color-overlay, #f7f8fa) 97%');
    expect(topRule).not.toContain('background: var(--el-bg-color);');
  });

  it('opens a seeded work and exposes the four production stages', async () => {
    const mounted = await mountStudio();
    expect(mounted.host.textContent).toContain('短剧作品');
    expect(mounted.host.textContent).toContain('雾隐镇的来客');

    (mounted.host.querySelector('.drs-work') as HTMLElement).click();
    await nextTick();

    expect(mounted.host.textContent).toContain('剧本');
    expect(mounted.host.textContent).toContain('资产');
    expect(mounted.host.textContent).toContain('提案');
    expect(mounted.host.textContent).toContain('分集');
    expect(mounted.host.querySelector('.dsb-board')).toBeTruthy();
  });

  it('hides and isolates the underlying clip page while open, then restores it', async () => {
    const underlay = document.createElement('section');
    underlay.className = 'clip-page';
    document.body.appendChild(underlay);

    await mountStudio();
    expect(document.body.classList.contains('yz-drama-studio-open')).toBe(true);
    expect(underlay.getAttribute('aria-hidden')).toBe('true');
    expect(underlay.hasAttribute('inert')).toBe(true);

    app?.unmount();
    app = null;
    expect(document.body.classList.contains('yz-drama-studio-open')).toBe(false);
    expect(underlay.hasAttribute('aria-hidden')).toBe(false);
    expect(underlay.hasAttribute('inert')).toBe(false);
  });

  it('edits assets and persists the active stage and character anchor', async () => {
    const mounted = await mountStudio();
    (mounted.host.querySelector('.drs-work') as HTMLElement).click();
    await nextTick();

    const assetsTab = [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('资产')) as HTMLButtonElement;
    assetsTab.click();
    await nextTick();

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

  it('closes through the top-level exit control', async () => {
    const mounted = await mountStudio();
    const close = mounted.host.querySelector('[aria-label="关闭短剧制片台"]') as HTMLButtonElement;
    close.click();
    expect(mounted.onClose).toHaveBeenCalledTimes(1);
  });

  it('dispatches a locked episode production pack to the real director flow', async () => {
    const mounted = await mountStudio();
    (mounted.host.querySelector('.drs-work') as HTMLElement).click();
    await nextTick();
    const proposalTab = [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('提案')) as HTMLButtonElement;
    proposalTab.click();
    await nextTick();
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

  it('shows the persisted director queue and wires pause control', async () => {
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
    (mounted.host.querySelector('.drs-work') as HTMLElement).click();
    await nextTick();
    await nextTick();
    await nextTick();
    const episodesTab = [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('生产与审片')) as HTMLButtonElement;
    episodesTab.click();
    await nextTick();

    expect(mounted.host.textContent).toContain('导演正在生产');
    expect(mounted.host.textContent).toContain('已用 ¥3.20');
    const pause = [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('暂停')) as HTMLButtonElement;
    pause.click();
    expect(api.post).toHaveBeenCalledWith('/background-jobs/job_bg_drama_1/control', { operation: 'pause' });
  });

  it('can dispatch the locked production pack to a configured web model connector', async () => {
    const mounted = await mountStudio();
    (mounted.host.querySelector('.drs-work') as HTMLElement).click();
    await nextTick();
    const proposalTab = [...mounted.host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('提案')) as HTMLButtonElement;
    proposalTab.click();
    await nextTick();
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
});

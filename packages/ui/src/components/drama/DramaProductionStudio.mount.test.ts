// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import DramaProductionStudio from './DramaProductionStudio.vue';

const SOURCE = readFileSync(resolve(__dirname, 'DramaProductionStudio.vue'), 'utf8');

vi.mock('../../api/client', () => ({
  api: {
    get: vi.fn(async () => ({ data: { projects: [] } })),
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
    const anchor = mounted.host.querySelector('.das-detail textarea') as HTMLTextAreaElement;
    anchor.value = '二十八岁男性，短黑发，左眉浅疤，深灰旧夹克。';
    anchor.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();

    const saved = JSON.parse(localStorage.getItem('yz:drama-projects:v1') || '[]');
    expect(saved[0].activeStage).toBe('assets');
    expect(saved[0].characters[0].baseAnchor).toContain('左眉浅疤');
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
      title: '雾隐镇的来客',
      episodeTitle: expect.stringContaining('雾中的车票'),
      tier: 'balanced',
      estimatedCost: expect.any(Number),
      productionPack: expect.stringContaining('yan-zhi-drama-prompt-pack'),
      channel: 'agent',
    }));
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

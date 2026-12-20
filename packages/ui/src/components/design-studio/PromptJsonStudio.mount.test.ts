// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import PromptJsonStudio from './PromptJsonStudio.vue';

let app: App | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
  localStorage.clear();
});

async function mountStudio(): Promise<HTMLDivElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(PromptJsonStudio, {
    projectId: 'prompt-project',
    projectTitle: '测试住宅',
    revision: 3,
    sourceView: '住宅方案',
  });
  app.mount(host);
  await nextTick();
  return host;
}

function button(root: HTMLElement, text: string): HTMLButtonElement {
  const target = Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
    .find((item) => item.textContent?.includes(text));
  expect(target, `找不到按钮：${text}`).toBeTruthy();
  return target!;
}

describe('PromptJsonStudio', () => {
  it('复刻参考站的固定分组、27 个预设、预览图与本地 JSON', async () => {
    const root = await mountStudio();
    expect(root.querySelector('.ps-topbar')).toBeTruthy();
    expect(root.querySelector('.ps-reset')).toBeTruthy();
    expect(root.querySelector('.ps-preview-copy')).toBeNull();
    expect(root.querySelectorAll('.ps-group-tabs button')).toHaveLength(4);
    expect(root.querySelectorAll('.ps-preset-bar button')).toHaveLength(16);
    expect(button(root, '家装设计').textContent).toContain('16');
    expect(button(root, '工装设计').textContent).toContain('5');
    expect(button(root, '景观设计').textContent).toContain('4');
    expect(button(root, '建筑设计').textContent).toContain('2');

    const images = Array.from(root.querySelectorAll<HTMLImageElement>('.ps-preview-images img'));
    expect(images).toHaveLength(2);
    expect(images.every((image) => image.getAttribute('src')?.includes('/design-studio/prompt-studio/'))).toBe(true);

    const preview = root.querySelector<HTMLElement>('.ps-json-preview')!;
    const nested = JSON.parse(preview.textContent || '{}');
    expect(Object.keys(nested)).toContain('图生图任务指令');
    expect(nested['图生图任务指令']['图生图任务']).toBe('将sketchup软件模型截图转真实摄影照片');
    expect(Object.keys(nested['图生图任务指令']).length).toBeGreaterThanOrEqual(2);

    const taskSelect = root.querySelector<HTMLInputElement>(
      '[data-field="图生图任务"] input[type="radio"]',
    );
    expect(taskSelect).toBeTruthy();

    button(root, '工装设计').click();
    await nextTick();
    expect(root.querySelectorAll('.ps-preset-bar button')).toHaveLength(5);
    expect(root.textContent).toContain('工装设计');
  });
});

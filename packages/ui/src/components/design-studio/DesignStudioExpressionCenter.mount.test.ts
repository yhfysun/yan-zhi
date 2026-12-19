// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import DesignStudioExpressionCenter from './DesignStudioExpressionCenter.vue';

let app: App | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
  localStorage.clear();
});

async function mountCenter() {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(DesignStudioExpressionCenter, {
    projectId: 'p1',
    projectTitle: '测试住宅',
    revision: 7,
    domain: 'architecture',
    floor: 'floor1',
    sourceView: '建筑空间 · exterior',
    initialKind: 'render-3d',
    captureViewport: () => 'data:image/png;base64,AAA',
  });
  app.config.globalProperties.$emit = () => {};
  app.mount(host);
  await nextTick();
  return host;
}

function clickButton(root: HTMLElement, text: string): void {
  const button = Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.includes(text));
  expect(button, `找不到按钮：${text}`).toBeTruthy();
  button!.click();
}

describe('DesignStudioExpressionCenter', () => {
  it('展示四个表达出口，切换提示词包后可生成并复制', async () => {
    const root = await mountCenter();
    expect(root.textContent).toContain('表达中心');
    expect(root.textContent).toContain('工程线稿');
    expect(root.textContent).toContain('风格化 2D');
    expect(root.textContent).toContain('3D 效果图');
    expect(root.textContent).toContain('提示词包');

    clickButton(root, '提示词包');
    await nextTick();
    expect(root.textContent).toContain('复制给外部模型');
    expect(root.textContent).toContain('生成并复制提示词');
    expect(root.textContent).toContain('绑定 rev 7');
    const promptBox = root.querySelector<HTMLTextAreaElement>('.expr-prompt-box');
    expect(promptBox).toBeTruthy();
    promptBox!.value = '用户手工编辑后的最终提示词';
    promptBox!.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(root.textContent).toContain('已进入手工编辑模式');
    expect(promptBox!.value).toBe('用户手工编辑后的最终提示词');
  });

  it('工程线稿模式提供确定性 SVG/PNG 与两类生图基准入口', async () => {
    const root = await mountCenter();
    clickButton(root, '工程线稿');
    await nextTick();
    expect(root.textContent).toContain('导出 SVG');
    expect(root.textContent).toContain('导出 PNG');
    expect(root.textContent).toContain('作为 3D 效果图基准');
    expect(root.textContent).toContain('作为风格化 2D 基准');
    expect(root.querySelector('.expr-svg-preview svg')).toBeTruthy();
  });
});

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

describe('DesignStudioExpressionCenter', () => {
  it('只保留完整的提示词 JSON 工作台，不再展示三个未闭环入口', async () => {
    const root = await mountCenter();
    expect(root.textContent).toContain('提示词 JSON');
    expect(root.textContent).toContain('家装设计');
    expect(root.textContent).not.toContain('工程线稿');
    expect(root.textContent).not.toContain('风格化 2D');
    expect(root.textContent).not.toContain('3D 效果图');
    expect(root.querySelector('.ps-topbar')).toBeTruthy();
    expect(root.querySelector('.ps-reset')).toBeTruthy();
    expect(root.querySelectorAll('.ps-preview-images img')).toHaveLength(2);
    expect(root.querySelector('.ps-json-preview')).toBeTruthy();
    expect(root.querySelector('.expr-svg-preview')).toBeNull();
  });

  it('旧的初始类型参数不会再把用户带到已下线的入口', async () => {
    const root = await mountCenter();
    expect(root.querySelector('.prompt-studio')).toBeTruthy();
    expect(root.querySelectorAll('.expr-kinds button')).toHaveLength(1);
  });
});

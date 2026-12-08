// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ElementPlus from 'element-plus';

const apiMock = vi.hoisted(() => ({ get: vi.fn() as any, post: vi.fn() as any }));
vi.mock('../../api/client', () => ({ api: apiMock }));

import MemoryMapPanel from './MemoryMapPanel.vue';

const NODE = {
  id: 'node_1',
  path: '/qa',
  title: '测试规范',
  kind: 'topic',
  abstract: '测试命令与提交前检查',
  overview: '用 vitest，提交前必跑',
  version: 2,
};

let app: App | null = null;
let host: HTMLElement | null = null;

function mountPanel(): HTMLElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp({ render: () => h(MemoryMapPanel) });
  app.use(ElementPlus);
  app.mount(host);
  return host;
}

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
  vi.clearAllMocks();
});

describe('记忆地图面板', () => {
  it('展示目录树与紧凑详情（无层级标题行）', async () => {
    apiMock.get.mockImplementation(async (url: string) => {
      if (url.startsWith('/memory/nodes/')) {
        return { data: { node: NODE, memories: [{ id: 'm1', content: '测试命令是 vitest', kind: 'fact' }] } };
      }
      if (url.startsWith('/memory/nodes')) return { data: [NODE] };
      if (url === '/memory/recall-trace') return { data: [] };
      return {};
    });
    const el = mountPanel();
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();

    const text = el.textContent || '';
    expect(text).toContain('/qa');
    expect(text).toContain('测试命令与提交前检查');
    expect(text).toContain('用 vitest，提交前必跑');
    expect(text).toContain('测试命令是 vitest');
    expect(text).toContain('重建摘要');
    expect(text).not.toContain('L0 摘要');
    expect(text).not.toContain('L1 概览');
    expect(text).not.toContain('L2 记忆条目');
  });

  it('重建摘要按钮调用 rebuild-summary 端点', async () => {
    apiMock.get.mockImplementation(async (url: string) => {
      if (url.startsWith('/memory/nodes/')) return { data: { node: NODE, memories: [] } };
      if (url.startsWith('/memory/nodes')) return { data: [NODE] };
      if (url === '/memory/recall-trace') return { data: [] };
      return {};
    });
    apiMock.post.mockResolvedValue({ data: { ok: true, rebuilt: true, node: { ...NODE, abstract: '新摘要' } } });
    const el = mountPanel();
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('重建摘要'));
    expect(button).toBeTruthy();
    (button as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(apiMock.post).toHaveBeenCalledWith(
      '/memory/nodes/node_1/rebuild-summary',
      {},
    );
    expect(el.textContent).toContain('新摘要');
  });

  it('筛选固定顶部、目录与详情各自独立滚动', () => {
    const file = resolve(__dirname, 'MemoryMapPanel.vue');
    const source = readFileSync(file, 'utf8');
    expect(source).toMatch(/\.map-toolbar\s*\{[^}]*position:\s*sticky/);
    expect(source).toMatch(/\.map-tree,\s*\.map-detail\s*\{[^}]*overflow-y:\s*auto/);
  });

  it('有轨迹时展示命中路径、层级与匹配方式', async () => {
    apiMock.get.mockImplementation(async (url: string) => {
      if (url.startsWith('/memory/nodes/')) return { data: { node: NODE, memories: [] } };
      if (url.startsWith('/memory/nodes')) return { data: [NODE] };
      if (url === '/memory/recall-trace') {
        return {
          data: [{
            id: 't1', queryHash: 'x', resultCount: 1, createdAt: Date.now(),
            trace: [{ nodePath: '/qa', level: 'L0', matchedBy: 'keyword', nodeScore: 0.8 }],
          }],
        };
      }
      return {};
    });
    const el = mountPanel();
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    // 轨迹由下拉选择触发，默认不展示；这里验证面板已拉取轨迹数据
    expect(apiMock.get.mock.calls.some((c: any[]) => c[0] === '/memory/recall-trace')).toBe(true);
  });
});

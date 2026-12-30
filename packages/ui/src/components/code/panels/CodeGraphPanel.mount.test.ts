// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from 'vue';
import { createPinia } from 'pinia';

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../../../api/client', () => ({
  api: {
    get: (...args: any[]) => getMock(...args),
    post: (...args: any[]) => postMock(...args),
  },
}));

vi.mock('@vue-flow/core', async () => {
  const { defineComponent, h } = await import('vue');
  return {
    VueFlow: defineComponent({
      name: 'VueFlow',
      props: ['nodes', 'edges'],
      setup(props, { slots }) {
        return () => h('div', { class: 'vue-flow-mock' }, (props.nodes || []).map((node: any) => (
          slots['node-code']?.({ id: node.id, data: node.data, label: node.label })
        )));
      },
    }),
    useVueFlow: () => ({ fitView: vi.fn().mockResolvedValue(true) }),
  };
});

import CodeGraphPanel from './CodeGraphPanel.vue';

const ROOT = 'C:/repo/demo';
let app: App | null = null;
let host: HTMLDivElement | null = null;

function graphPayload() {
  return {
    mode: 'symbol',
    focusLabel: 'doSync',
    focusFilePath: 'src/panel.ts',
    totalNodes: 3,
    totalEdges: 2,
    truncated: false,
    nodes: [
      { id: 'caller', label: 'buttonClick', kind: 'function', filePath: 'src/a.ts', line: 1, role: 'caller' },
      { id: 'focus', label: 'doSync', kind: 'function', filePath: 'src/panel.ts', line: 2, role: 'focus' },
      { id: 'callee', label: 'apiPost', kind: 'function', filePath: 'src/api.ts', line: 3, role: 'callee' },
    ],
    edges: [
      { id: 'e1', source: 'caller', target: 'focus', kind: 'calls', label: '调用' },
      { id: 'e2', source: 'focus', target: 'callee', kind: 'calls', label: '调用' },
    ],
  };
}

async function mountPanel(): Promise<HTMLDivElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(CodeGraphPanel);
  app.use(createPinia());
  app.mount(host);
  await vi.waitFor(() => expect(getMock.mock.calls.some(([url]) => String(url).includes('/codegraph/graph'))).toBe(true));
  return host;
}

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  localStorage.clear();
  localStorage.setItem('yz:code:projectDir', ROOT);
  getMock.mockImplementation(async (url: string) => {
    if (url === '/codegraph/capability') {
      return { data: { available: true, file: 'npx', prefix: [], viaNpx: true } };
    }
    if (url.startsWith('/codegraph/status')) {
      return {
        data: {
          ok: true,
          data: {
            initialized: true,
            inactive: false,
            fileCount: 10,
            nodeCount: 20,
            edgeCount: 30,
            languages: ['typescript'],
            pendingChanges: { added: 0, modified: 0, removed: 0, total: 0 },
            worktreeMismatch: false,
          },
        },
      };
    }
    if (url.startsWith('/codegraph/graph')) {
      return { data: { ok: true, data: graphPayload() } };
    }
    return { data: {} };
  });
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  app = null;
  host = null;
});

describe('CodeGraphPanel', () => {
  it('全 0 增量不显示待同步，图谱节点真实渲染', async () => {
    const root = await mountPanel();
    await vi.waitFor(() => expect(root.querySelectorAll('.cg-node')).toHaveLength(3));
    expect(root.textContent).not.toContain('待同步：');
    expect(root.textContent).toContain('buttonClick');
    expect(root.textContent).toContain('doSync');
    expect(root.textContent).toContain('apiPost');
    expect(root.textContent).toContain('3 个节点 · 2 条关系');
  });

  it('同步失败显示服务端真实原因并提供重试，不静默吞错', async () => {
    postMock.mockResolvedValueOnce({ error: 'codegraph 索引被占用', status: 400 });
    const root = await mountPanel();
    const syncButton = Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent?.includes('同步增量'));
    expect(syncButton).toBeTruthy();
    syncButton!.click();
    await vi.waitFor(() => expect(root.querySelector('.cg-error')?.textContent).toContain('codegraph 索引被占用'));
    expect(postMock).toHaveBeenCalledWith('/codegraph/sync', { dir: ROOT });
  });

  it('调用图谱支持全屏切换与 ESC 退出', async () => {
    const root = await mountPanel();
    const fsButton = Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.getAttribute('aria-label') === '全屏查看调用图谱');
    expect(fsButton).toBeTruthy();
    fsButton!.click();
    await vi.waitFor(() => expect(root.querySelector('.cg-flow-shell.is-fullscreen')).toBeTruthy());
    expect(root.querySelector('.cg-fs-close')).toBeTruthy();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await vi.waitFor(() => expect(root.querySelector('.cg-flow-shell.is-fullscreen')).toBeNull());
  });
});

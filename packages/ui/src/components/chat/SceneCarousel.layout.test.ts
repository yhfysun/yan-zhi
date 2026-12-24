// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type SetupContext } from 'vue';
import SceneCarousel from './SceneCarousel.vue';

const Icon = { render: () => null };

function scenes(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    key: `s${i}`,
    label: `场景 ${i + 1}`,
    icon: Icon,
    color: '#2563eb',
    desc: `第 ${i + 1} 个场景说明`,
    agentId: 'a1',
    examples: ['示例'],
  }));
}

async function mount(count: number, width = 680) {
  document.body.innerHTML = '';
  const host = document.createElement('div');
  document.body.appendChild(host);
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () {
    return {
      x: 0, y: 0, top: 0, left: 0, right: width, bottom: 120,
      width, height: 120, toJSON: () => ({}),
    } as DOMRect;
  };
  const app = createApp({
    render: () => h(SceneCarousel as never, {
      scenes: scenes(count),
      activeKey: 's0',
      agentLabel: () => '助手',
    }),
  });
  app.component('el-icon', {
    setup(_props: Record<string, unknown>, { slots }: SetupContext) {
      return () => h('span', slots.default?.());
    },
  });
  app.mount(host);
  for (let i = 0; i < 4; i++) await nextTick();
  return {
    app,
    restore: () => { HTMLElement.prototype.getBoundingClientRect = originalRect; },
  };
}

beforeEach(() => {
  class ResizeObserverMock {
    constructor(private cb: ResizeObserverCallback) {}
    observe(target: Element) {
      this.cb([{ target, contentRect: { width: 680 } } as ResizeObserverEntry], this as never);
    }
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  HTMLElement.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SceneCarousel 多场景布局', () => {
  it('680px + 17 个场景：自动使用平铺横向轮播，不渲染重叠的 3D 圆环', async () => {
    const { app, restore } = await mount(17);
    expect(document.querySelector('.sc-stage')).toBeNull();
    expect(document.querySelector('.sc-strip')).toBeTruthy();
    expect(document.querySelectorAll('.sc-strip-card')).toHaveLength(17);
    app.unmount();
    restore();
  });

  it('680px + 6 个场景：圆环放得下，仍保留 3D 轮播', async () => {
    const { app, restore } = await mount(6);
    expect(document.querySelector('.sc-stage')).toBeTruthy();
    expect(document.querySelector('.sc-strip')).toBeNull();
    expect(document.querySelectorAll('.sc-card')).toHaveLength(6);
    app.unmount();
    restore();
  });
});

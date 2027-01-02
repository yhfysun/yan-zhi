// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import SplitPane from './SplitPane.vue';

let app: App | null = null;
const host = document.createElement('div');

async function mountSplit(props: Record<string, any>): Promise<HTMLElement> {
  app = createApp({
    render: () => h(SplitPane as any, props, {
      first: () => h('div', { class: 'pane-first' }, 'first'),
      second: () => h('div', { class: 'pane-second' }, 'second'),
    }),
  });
  app.mount(host);
  await nextTick();
  return host;
}

function mouse(type: string, x: number, y = 0): void {
  document.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }));
}

beforeEach(() => {
  document.body.appendChild(host);
  localStorage.clear();
});

afterEach(() => {
  app?.unmount();
  host.remove();
  app = null;
});

describe('通用可拖动分栏 SplitPane', () => {
  it('渲染分隔条与两栏，并暴露无障碍分离属性', async () => {
    const el = await mountSplit({ storageKey: 'test-basic', defaultSize: 300, min: 180, max: 600 });
    const handle = el.querySelector('.yz-split-handle') as HTMLElement;
    expect(handle).toBeTruthy();
    expect(handle.getAttribute('role')).toBe('separator');
    expect(handle.getAttribute('aria-orientation')).toBe('vertical');
    expect(handle.getAttribute('aria-valuenow')).toBe('300');
    expect((el.querySelector('.yz-split-first') as HTMLElement).style.width).toBe('300px');
    expect(el.querySelector('.pane-first')?.textContent).toBe('first');
    expect(el.querySelector('.pane-second')?.textContent).toBe('second');
  });

  it('拖动改变第一栏宽度并持久化，双击重置默认值', async () => {
    const el = await mountSplit({ storageKey: 'test-drag', defaultSize: 300, min: 180, max: 600 });
    const handle = el.querySelector('.yz-split-handle') as HTMLElement;
    handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 300, button: 0 }));
    mouse('mousemove', 380);
    mouse('mouseup', 380);
    await nextTick();
    expect((el.querySelector('.yz-split-first') as HTMLElement).style.width).toBe('380px');
    expect(JSON.parse(localStorage.getItem('yz_split_test-drag') || '{}').size).toBe(380);

    handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await nextTick();
    expect((el.querySelector('.yz-split-first') as HTMLElement).style.width).toBe('300px');
  });

  it('支持方向键微调与折叠', async () => {
    const el = await mountSplit({ storageKey: 'test-key', defaultSize: 300, min: 180, max: 600, collapsible: true });
    const handle = el.querySelector('.yz-split-handle') as HTMLElement;
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await nextTick();
    expect((el.querySelector('.yz-split-first') as HTMLElement).style.width).toBe('316px');

    const fold = el.querySelector('.yz-split-fold') as HTMLButtonElement;
    fold.click();
    await nextTick();
    expect((el.querySelector('.yz-split-first') as HTMLElement).style.display).toBe('none');
  });

  it('disabled 时不渲染拖动条，reverse 控制第二栏宽度', async () => {
    const el = await mountSplit({ storageKey: 'test-off', defaultSize: 300, disabled: true });
    expect(el.querySelector('.yz-split-handle')).toBeNull();

    app?.unmount();
    host.innerHTML = '';
    const el2 = await mountSplit({ storageKey: 'test-reverse', defaultSize: 320, reverse: true });
    expect((el2.querySelector('.yz-split-second') as HTMLElement).style.width).toBe('320px');
    const handle = el2.querySelector('.yz-split-handle') as HTMLElement;
    handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 500, button: 0 }));
    mouse('mousemove', 450); // 左移 50px → 第二栏增宽 50px
    mouse('mouseup', 450);
    await nextTick();
    expect((el2.querySelector('.yz-split-second') as HTMLElement).style.width).toBe('370px');
  });
});

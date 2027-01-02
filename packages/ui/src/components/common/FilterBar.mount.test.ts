// @vitest-environment jsdom
// FilterBar 契约测试（批次 3，2027-01-02）
//   ① 默认插槽渲染筛选控件
//   ② actions / summary 具名插槽渲染
//   ③ 未传任何插槽时仍可渲染不报错
//   ④ sticky / compact 开关映射到根节点类名
import { createApp, nextTick, h, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import FilterBar from './FilterBar.vue';

describe('FilterBar', () => {
  let app: App | null = null;
  let host: HTMLElement;
  beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); });
  afterEach(() => { app?.unmount(); app = null; host.remove(); });

  it('默认插槽渲染筛选控件', async () => {
    app = createApp({
      render: () => h(FilterBar, null, {
        default: () => h('select', { class: 'fb-sel' }, [h('option', '全部')]),
      }),
    });
    app.mount(host);
    await nextTick();
    expect(host.querySelector('.yz-filterbar')).toBeTruthy();
    expect(host.querySelector('.fb-main .fb-sel')).toBeTruthy();
    expect(host.querySelector('.fb-actions')).toBeNull();
    expect(host.querySelector('.fb-summary')).toBeNull();
  });

  it('actions 与 summary 具名插槽渲染', async () => {
    app = createApp({
      render: () => h(FilterBar, null, {
        default: () => h('input', { class: 'fb-input' }),
        summary: () => h('span', { class: 'fb-count' }, '共 3 条'),
        actions: () => h('button', { class: 'fb-btn' }, '新建'),
      }),
    });
    app.mount(host);
    await nextTick();
    expect(host.querySelector('.fb-input')).toBeTruthy();
    expect(host.querySelector('.fb-summary .fb-count')?.textContent).toBe('共 3 条');
    expect(host.querySelector('.fb-actions .fb-btn')?.textContent).toBe('新建');
  });

  it('未传任何插槽时仍可渲染不报错', async () => {
    app = createApp({ render: () => h(FilterBar) });
    app.mount(host);
    await nextTick();
    const bar = host.querySelector('.yz-filterbar');
    expect(bar).toBeTruthy();
    expect(bar!.getAttribute('role')).toBe('search');
    expect(host.querySelector('.fb-main')).toBeTruthy();
    expect(host.querySelector('.fb-actions')).toBeNull();
    expect(host.querySelector('.fb-summary')).toBeNull();
    expect(host.textContent?.trim()).toBe('');
  });

  it('默认吸顶；sticky=false / compact 映射到根节点类名', async () => {
    app = createApp({ render: () => h(FilterBar) });
    app.mount(host);
    await nextTick();
    const bar = host.querySelector('.yz-filterbar')!;
    expect(bar.classList.contains('is-sticky')).toBe(true);
    expect(bar.classList.contains('is-compact')).toBe(false);
    app.unmount();

    app = createApp({ render: () => h(FilterBar, { sticky: false, compact: true }) });
    app.mount(host);
    await nextTick();
    const bar2 = host.querySelector('.yz-filterbar')!;
    expect(bar2.classList.contains('is-sticky')).toBe(false);
    expect(bar2.classList.contains('is-compact')).toBe(true);
  });
});

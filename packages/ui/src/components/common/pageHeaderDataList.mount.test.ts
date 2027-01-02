// @vitest-environment jsdom
// PageHeader + DataList 契约测试（批次 3，2027-01-02）
import { createApp, nextTick, h, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import PageHeader from './PageHeader.vue';
import DataList from './DataList.vue';

describe('PageHeader', () => {
  let app: App | null = null;
  let host: HTMLElement;
  beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); });
  afterEach(() => { app?.unmount(); app = null; host.remove(); });

  it('标题 + 副题 + 动作插槽渲染', async () => {
    app = createApp({
      render: () => h(PageHeader, { title: '任务台', subtitle: '今日 3 项' }, { actions: () => h('button', { class: 'ph-btn' }, '新建') }),
    });
    app.mount(host);
    await nextTick();
    expect(host.textContent).toContain('任务台');
    expect(host.textContent).toContain('今日 3 项');
    expect(host.querySelector('.ph-btn')?.textContent).toBe('新建');
  });

  it('无 toolbar 插槽时不渲染工具条行', async () => {
    app = createApp({ render: () => h(PageHeader, { title: 'X' }) });
    app.mount(host);
    await nextTick();
    expect(host.querySelector('.ph-toolbar')).toBeNull();
  });
});

describe('DataList', () => {
  let app: App | null = null;
  let host: HTMLElement;
  beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); });
  afterEach(() => { app?.unmount(); app = null; host.remove(); });

  interface Row { id: string; name: string }

  it('渲染行插槽内容，点击行发出 row-click', async () => {
    const clicked: Array<[Row, number]> = [];
    const rows: Row[] = [{ id: 'a', name: '写周报' }, { id: 'b', name: '导报表' }];
    app = createApp({
      render: () => h(DataList<Row>, {
        rows,
        rowKey: (r: Row) => r.id,
        onRowClick: (r: Row, i: number) => clicked.push([r, i]),
      }, {
        row: ({ row }: { row: Row }) => h('span', row.name),
      }),
    });
    app.mount(host);
    await nextTick();
    const items = host.querySelectorAll('.dl-row');
    expect(items.length).toBe(2);
    expect(items[0].textContent).toBe('写周报');
    (items[1] as HTMLElement).click();
    await nextTick();
    expect(clicked.length).toBe(1);
    expect(clicked[0][0].id).toBe('b');
    expect(clicked[0][1]).toBe(1);
  });

  it('rows 为空时渲染空态（复用 EmptyState，不造第二套）', async () => {
    app = createApp({ render: () => h(DataList<Row>, { rows: [] as Row[] }) });
    app.mount(host);
    await nextTick();
    expect(host.querySelector('.dl-row')).toBeNull();
    expect(host.textContent!.trim().length).toBeGreaterThan(0);
  });

  it('loading 态显示加载中', async () => {
    app = createApp({ render: () => h(DataList<Row>, { rows: [] as Row[], loading: true }) });
    app.mount(host);
    await nextTick();
    expect(host.textContent).toContain('加载中');
  });

  it('键盘 ↑↓ 移动 aria-selected，Enter 触发 row-click', async () => {
    const clicked: string[] = [];
    const rows: Row[] = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
    app = createApp({
      render: () => h(DataList<Row>, {
        rows,
        onRowClick: (r: Row) => clicked.push(r.id),
      }, { row: ({ row }: { row: Row }) => h('span', row.name) }),
    });
    app.mount(host);
    await nextTick();
    const items = [...host.querySelectorAll<HTMLElement>('.dl-row')];
    expect(items[0].getAttribute('aria-selected')).toBe('true');
    items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await nextTick();
    items[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await nextTick();
    expect(clicked).toEqual(['b']);
  });
});

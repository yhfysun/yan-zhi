// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import NoteChartBlock from './NoteChartBlock.vue';
import { makeNoteTableData, serializeNoteTableData } from '../../utils/note-table-block';

const mounted: Array<{ unmount: () => void; host: HTMLElement }> = [];

function mountBlock(chart: 'table' | 'line' | 'bar' | 'pie' | 'donut' = 'table') {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const onUpdate = vi.fn();
  const app = createApp(NoteChartBlock as unknown as App, {
    modelValue: serializeNoteTableData(makeNoteTableData(chart)),
    'onUpdate:modelValue': onUpdate,
  });
  app.mount(host);
  mounted.push({ host, unmount: () => app.unmount() });
  return { host, onUpdate };
}

function dblclick(el: Element) {
  el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
}

function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value')?.set;
  if (setter) setter.call(input, value); else input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

afterEach(() => {
  for (const m of mounted) m.unmount();
  mounted.length = 0;
  document.body.innerHTML = '';
});

describe('NoteChartBlock 阅读态 / 双击编辑态', () => {
  it('默认阅读态不露编辑头、不露输入框、不露选中态', () => {
    const { host } = mountBlock('line');
    expect(host.querySelector('[data-editing="false"]')).toBeTruthy();
    expect(host.querySelector('[data-chart-bar]')).toBeNull();
    expect(host.querySelector('.ntb-table input')).toBeNull();
    expect(host.querySelectorAll('[data-chart-svg] svg')).toHaveLength(1);
    expect(host.querySelectorAll('[data-chart-svg] svg')[0].querySelectorAll('path[stroke-width="2.4"]')).toHaveLength(2);
  });

  it('双击才进入编辑态，出现类型切换与行列增删，点完成退出', async () => {
    const { host } = mountBlock('table');
    expect(host.querySelector('[data-chart-bar]')).toBeNull();
    // 阅读态表格双击也能进入编辑态
    dblclick(host.querySelector('.ntb-table td')!);
    await nextTick();
    expect(host.querySelector('[data-editing="true"]')).toBeTruthy();
    expect(host.querySelectorAll('[data-table-act]')).toHaveLength(4);
    expect(host.querySelectorAll('.ntb-table input')).toHaveLength(9); // 3 列 × (1 表头 + 2 行)
    (host.querySelector('[data-chart-done]') as HTMLElement).click();
    await nextTick();
    expect(host.querySelector('[data-editing="false"]')).toBeTruthy();
    expect(host.querySelector('[data-chart-bar]')).toBeNull();
  });

  it('编辑态加行/加列/删行/删列实时写回表格数据', async () => {
    const { host, onUpdate } = mountBlock('table');
    dblclick(host.querySelector('[data-note-chart-block]')!);
    await nextTick();
    expect(host.querySelectorAll('.ntb-table tbody tr')).toHaveLength(2);
    expect(host.querySelectorAll('.ntb-table thead th')).toHaveLength(3);

    (host.querySelector('[data-table-act="addRow"]') as HTMLElement).click();
    await nextTick();
    expect(host.querySelectorAll('.ntb-table tbody tr')).toHaveLength(3);
    (host.querySelector('[data-table-act="addCol"]') as HTMLElement).click();
    await nextTick();
    expect(host.querySelectorAll('.ntb-table thead th')).toHaveLength(4);
    expect(host.querySelectorAll('.ntb-table tbody tr:first-child td')).toHaveLength(4);

    (host.querySelector('[data-table-act="delRow"]') as HTMLElement).click();
    await nextTick();
    expect(host.querySelectorAll('.ntb-table tbody tr')).toHaveLength(2);
    (host.querySelector('[data-table-act="delCol"]') as HTMLElement).click();
    await nextTick();
    expect(host.querySelectorAll('.ntb-table thead th')).toHaveLength(3);
    const last = JSON.parse(onUpdate.mock.calls[onUpdate.mock.calls.length - 1][0]);
    expect(last.columns).toHaveLength(3);
    expect(last.rows).toHaveLength(2);
  });

  it('改单元格数值实时刷新单张图表，可切柱状/饼图/环形图', async () => {
    const { host, onUpdate } = mountBlock('line');
    dblclick(host.querySelector('[data-note-chart-block]')!);
    await nextTick();
    setInput(host.querySelector('[aria-label="第 1 行第 2 列"]') as HTMLInputElement, '42');
    await nextTick();
    expect(host.querySelectorAll('[data-chart-svg] svg')).toHaveLength(1);
    expect(host.querySelector('[data-chart-svg]')!.innerHTML).toContain('42');

    (host.querySelector('[data-chart-kind="bar"]') as HTMLElement).click();
    await nextTick();
    expect(host.querySelector('[data-chart-svg]')!.innerHTML).toContain('Q '); // 圆角柱
    (host.querySelector('[data-chart-kind="pie"]') as HTMLElement).click();
    await nextTick();
    expect(host.querySelector('[data-chart-svg]')!.innerHTML).toContain('M 132 130 L '); // 实心饼
    expect(host.querySelector('[data-chart-svg]')!.innerHTML).not.toContain('合计');
    (host.querySelector('[data-chart-kind="donut"]') as HTMLElement).click();
    await nextTick();
    expect(host.querySelector('[data-chart-svg]')!.innerHTML).toContain('合计'); // 环形
  });

  it('饼/环多系列可一键切换展示列，且写入数据持久化', async () => {
    const { host, onUpdate } = mountBlock('pie');
    const pills = host.querySelectorAll('[data-pie-series] button');
    expect(pills).toHaveLength(2);
    expect(host.querySelector('[data-chart-svg]')!.innerHTML).toContain('26.1%');
    (pills[1] as HTMLElement).click();
    await nextTick();
    expect(host.querySelector('[data-chart-svg]')!.innerHTML).toContain('18.2%');
    const last = JSON.parse(onUpdate.mock.calls[onUpdate.mock.calls.length - 1][0]);
    expect(last.pieSeries).toBe(2);
    // 点系列切换不应误触双击进入编辑态
    expect(host.querySelector('[data-editing="false"]')).toBeTruthy();
  });
});

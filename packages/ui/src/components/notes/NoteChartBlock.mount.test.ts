// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';

vi.mock('../chat/InfographicBlock.vue', () => ({
  __esModule: true,
  default: {
    name: 'InfographicBlockStub',
    props: { syntax: String, height: Number, bare: Boolean },
    setup: (props: any) => () => h('div', { class: 'stub-infographic', 'data-syntax': props.syntax }, 'svg'),
  },
}));

import NoteChartBlock from './NoteChartBlock.vue';
import { makeNoteTableData, serializeNoteTableData } from '../../utils/note-table-block';

const mounted: Array<{ unmount: () => void; host: HTMLElement }> = [];

function mountBlock() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const onUpdate = vi.fn();
  const app = createApp(NoteChartBlock as unknown as App, {
    modelValue: serializeNoteTableData(makeNoteTableData('table')),
    'onUpdate:modelValue': onUpdate,
  });
  app.mount(host);
  mounted.push({ host, unmount: () => app.unmount() });
  return { host, onUpdate };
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

describe('NoteChartBlock 可编辑表格与信息图', () => {
  it('加行/加列/删行/删列实时写回表格数据', async () => {
    const { host, onUpdate } = mountBlock();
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

  it('改单元格数值后切到折线/柱状/饼图，图表语法立刻包含新值', async () => {
    const { host } = mountBlock();
    const cell = host.querySelector('[aria-label="第 1 行第 1 列"]') as HTMLInputElement;
    const num = host.querySelector('[aria-label="第 1 行第 2 列"]') as HTMLInputElement;
    setInput(cell, '甲');
    setInput(num, '42');
    await nextTick();
    (host.querySelector('[data-chart-kind="line"]') as HTMLElement).click();
    await vi.waitFor(() => expect(host.querySelector('.stub-infographic')).toBeTruthy());
    const syntax = (host.querySelector('.stub-infographic') as HTMLElement).dataset.syntax || '';
    expect(syntax).toContain('infographic chart-line-plain-text');
    expect(syntax).toContain('label 甲');
    expect(syntax).toContain('value 42');

    (host.querySelector('[data-chart-kind="bar"]') as HTMLElement).click();
    await nextTick();
    expect((host.querySelector('.stub-infographic') as HTMLElement).dataset.syntax).toContain('chart-column-simple');
    (host.querySelector('[data-chart-kind="pie"]') as HTMLElement).click();
    await nextTick();
    expect((host.querySelector('.stub-infographic') as HTMLElement).dataset.syntax).toContain('chart-pie-donut');
  });
});

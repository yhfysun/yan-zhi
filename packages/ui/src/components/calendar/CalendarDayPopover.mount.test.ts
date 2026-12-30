// @vitest-environment jsdom
/** 当天活动浮层（CalendarDayPopover）：按任务分类展示、hover 裁剪与点击详情。 */
import { describe, expect, it } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import CalendarDayPopover from './CalendarDayPopover.vue';
import type { DayActivity } from './calendar-core';

const DAY: DayActivity = {
  day: '2026-12-26',
  total: 6,
  groups: [
    {
      category: 'schedule', label: '日程安排', count: 2,
      items: [
        { id: 's1', title: '产品评审', time: new Date(2026, 11, 26, 10, 0).getTime(), ref: { type: 'calendar-event', id: 'e1' } },
        { id: 's2', title: '交周报', time: new Date(2026, 11, 26, 15, 30).getTime(), ref: { type: 'note', id: 'n1' } },
      ],
    },
    {
      category: 'task:novel_rewrite', label: '小说改写', count: 3,
      items: [
        { id: 'c1', title: '第4章改写', time: new Date(2026, 11, 26, 11, 0).getTime(), ref: { type: 'conversation', id: 'cv1' } },
        { id: 'c2', title: '一致性检查', time: new Date(2026, 11, 26, 14, 0).getTime(), ref: { type: 'conversation', id: 'cv2' } },
        { id: 'c3', title: '交付：第4章.md', time: new Date(2026, 11, 26, 16, 0).getTime(), ref: { type: 'file', id: 'f1' } },
      ],
    },
    {
      category: 'learning', label: '学习', count: 1,
      items: [
        { id: 'l1', title: '单词练习 · 3 次', time: new Date(2026, 11, 26, 20, 0).getTime(), ref: { type: 'learning', id: 'ls1' } },
      ],
    },
  ],
};

async function mount(options: {
  mode?: 'hover' | 'detail';
  activity?: DayActivity | null;
  anchor?: HTMLElement | null;
  onOpenRef?: (r: any) => void;
} = {}) {
  document.body.innerHTML = '';
  const host = document.createElement('div');
  document.body.appendChild(host);
  let emittedRef: any = null;
  let closed = false;
  const app = createApp({
    render: () => h(CalendarDayPopover as never, {
      visible: true,
      day: '2026-12-26',
      activity: options.activity === undefined ? DAY : options.activity,
      anchor: options.anchor || null,
      mode: options.mode || 'hover',
      now: new Date(2026, 11, 26, 21, 0).getTime(),
      onOpenRef: (r: any) => { emittedRef = r; options.onOpenRef?.(r); },
      onClose: () => { closed = true; },
    }),
  });
  app.mount(host);
  await nextTick();
  return { app, getRef: () => emittedRef, isClosed: () => closed };
}

describe('CalendarDayPopover · 按任务分类展示', () => {
  it('hover 气泡显示日期头与分类分组，并裁剪每组条目', async () => {
    const { app } = await mount({ mode: 'hover' });
    const panel = document.body.querySelector('.cad-panel') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.querySelector('.cad-date')?.textContent).toContain('2026年12月26日 星期六');
    expect([...panel.querySelectorAll('.cad-group-label')].map((n) => n.textContent)).toEqual([
      '日程安排', '小说改写', '学习',
    ]);
    // hover 模式每组最多 2 条，「小说改写」第 3 条折叠进「另有 N 项」
    expect(panel.querySelectorAll('.cad-group')[1].querySelectorAll('.cad-item').length).toBe(2);
    expect(panel.querySelector('.cad-more')?.textContent).toContain('另有 1 项');
    app.unmount();
  });

  it('详情模式展开全部分组与条目，点击条目抛出 open-ref 并关闭', async () => {
    const { app, getRef, isClosed } = await mount({ mode: 'detail' });
    const panel = document.body.querySelector('.cad-panel') as HTMLElement;
    expect(panel.classList.contains('is-detail')).toBe(true);
    expect(panel.querySelectorAll('.cad-item').length).toBe(6);
    (panel.querySelectorAll('.cad-item')[2] as HTMLButtonElement).click();
    await nextTick();
    expect(getRef()).toMatchObject({ type: 'conversation', id: 'cv1' });
    expect(isClosed()).toBe(true);
    app.unmount();
  });

  it('无活动日显示空态，不渲染分组', async () => {
    const { app } = await mount({ activity: null });
    expect(document.body.querySelector('.cad-empty')?.textContent).toContain('这天还没有安排或操作记录');
    expect(document.body.querySelectorAll('.cad-group').length).toBe(0);
    app.unmount();
  });

  it('hover 气泡紧贴日期格下方 6px，不再固定偏移到浮层顶部', async () => {
    const anchor = document.createElement('button');
    anchor.getBoundingClientRect = () => ({
      left: 300, top: 300, right: 340, bottom: 329, width: 40, height: 29, x: 300, y: 300, toJSON: () => ({}),
    }) as DOMRect;
    const { app } = await mount({ anchor });
    const panel = document.body.querySelector('.cad-panel') as HTMLElement;
    expect(parseFloat(panel.style.top)).toBe(335); // bottom 329 + 6
    expect(parseFloat(panel.style.left)).toBe(172); // 居中于 100..140，宽 296 → 172
    app.unmount();
  });
});

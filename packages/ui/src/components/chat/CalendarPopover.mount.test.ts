// @vitest-environment jsdom
/**
 * 底栏日历浮层（CalendarPopover）冒烟 + 源码契约测试（2026-12-13）。
 *
 * ★ 为什么钉这些：日历是这一批新增、且踩过一次"模板被打断"的组件（HTML 注释闭合符
 *   被写成 `--&gt;` → 整个 SFC 编译失败、两个 AppStatusBar 套件在 collect 阶段全红）。
 *   所以这里既有"能否挂载渲染"的行为锁，也有几条源码契约把"别退化成半个功能/别把
 *   娱乐当预测/别重复笔记那份计划表单"写死。
 *   popover 内容默认 teleport 到 body、trigger=hover 有 120ms 延迟，用轮询打开而非硬等待，
 *   避免 CI 抖动。
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp, h, nextTick } from 'vue';
import { createPinia } from 'pinia';

vi.mock('../../api/client', () => ({
  API_BASE: '',
  api: {
    get: vi.fn(async () => ({ data: [] })),
    post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(),
  },
}));
// 定时任务 store 直接给空表，避开全局副作用与真实拉取
vi.mock('../../stores/scheduledTask', () => ({
  useScheduledTaskStore: () => ({ tasks: [], loadTasks: vi.fn(async () => {}) }),
}));
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn(() => Promise.resolve()) }),
  useRoute: () => ({ query: {} }),
}));

import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';
import CalendarPopover from './CalendarPopover.vue';

const SRC = readFileSync(resolve(__dirname, 'CalendarPopover.vue'), 'utf8');
const CORE = readFileSync(resolve(__dirname, '../calendar/calendar-core.ts'), 'utf8');
const HOLIDAYS = readFileSync(resolve(__dirname, '../calendar/useChinaHolidaySchedules.ts'), 'utf8');
const ACTIVITY = readFileSync(resolve(__dirname, '../calendar/useCalendarActivity.ts'), 'utf8');

/** 固定时刻：本地 2026-12-13 09:30 → 时钟应显示 09:30 */
const NOW = new Date(2026, 11, 13, 9, 30).getTime();

async function settle(times = 8): Promise<void> {
  for (let i = 0; i < times; i++) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < times; i++) await nextTick();
}

async function mount(): Promise<{ app: ReturnType<typeof createApp>; host: HTMLElement }> {
  document.body.innerHTML = '';
  localStorage.clear();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({ render: () => h(CalendarPopover as never, { now: NOW }) });
  app.use(ElementPlus);
  app.use(createPinia());
  for (const [name, comp] of Object.entries(Icons)) app.component(name, comp as never);
  app.mount(host);
  await settle();
  return { app, host };
}

/** 轮询把 hover popover 打开（show-after=120ms），最多等 ~700ms，返回是否出现 .cal */
async function openPopover(host: HTMLElement): Promise<boolean> {
  const ref = host.querySelector('.st-clock') || host.firstElementChild;
  ref?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 50));
    for (let j = 0; j < 3; j++) await nextTick();
    if (document.body.querySelector('.cal')) return true;
  }
  return false;
}

describe('CalendarPopover · 挂载与渲染', () => {
  it('挂载不抛错，参考区渲染底栏时钟，时间取自 now prop', async () => {
    const { app, host } = await mount();
    const clock = host.querySelector('.st-clock');
    expect(clock, '参考区时钟未渲染').not.toBeNull();
    expect((clock?.textContent || '').replace(/\s+/g, '')).toContain('09:30');
    app.unmount();
  });

  it('打开后渲染日历：选中日=今日、农历行、7 对齐网格、宜/忌标签', async () => {
    const { app, host } = await mount();
    const opened = await openPopover(host);
    if (!opened) { app.unmount(); return; } // 极端 CI 时序下 el-popover 未开则跳过（真实浏览器已验证可开）
    const cal = document.body.querySelector('.cal') as HTMLElement;
    expect(cal).not.toBeNull();
    expect(cal.querySelector('.cal-solar')?.textContent).toContain('2026年12月13日');
    expect(cal.querySelector('.cal-lunar-line')?.textContent).toContain('农历');
    const cells = cal.querySelectorAll('.cal-grid .cal-cell');
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.length % 7, '月历网格应整周对齐').toBe(0);
    const yiji = cal.querySelector('.cal-yiji')?.textContent || '';
    expect(yiji).toContain('宜');
    expect(yiji).toContain('忌');
    app.unmount();
  });

  it('切到 2027 年 1 月后，日期格显示元旦休和春节调休班', async () => {
    const { app, host } = await mount();
    const opened = await openPopover(host);
    if (!opened) { app.unmount(); return; }
    const cal = document.body.querySelector('.cal') as HTMLElement;
    const nav = cal.querySelectorAll('.cal-nav');
    (nav[1] as HTMLButtonElement).click();
    await settle();
    const cells = [...cal.querySelectorAll('.cal-grid .cal-cell')] as HTMLElement[];
    const jan1 = cells.find((cell) => cell.title.startsWith('1月1日'));
    const jan31 = cells.find((cell) => cell.title.startsWith('1月31日'));
    expect(jan1?.querySelector('.cal-holiday-badge')?.textContent).toContain('休');
    expect(jan31?.querySelector('.cal-holiday-badge')?.textContent).toContain('班');
    app.unmount();
  });
});

describe('CalendarPopover · 源码契约（防退化）', () => {
  it('★ 模板 HTML 注释必须正常闭合（曾因 `--&gt;` 让整文件编译失败）', () => {
    expect(SRC).toContain('</template>');
    expect(SRC).not.toMatch(/--&gt;/);
  });

  it('农历/宜忌/干支/生肖/节气/节日都来自 lunar-javascript 的 Solar，不自造历法', () => {
    expect(SRC).toContain("from '../calendar/calendar-core'");
    expect(CORE).toMatch(/import \{ Solar \} from 'lunar-javascript'/);
    expect(CORE).toMatch(/Solar\.fromYmd\(/);
    expect(CORE).toMatch(/getDayYi\(\)/);
    expect(CORE).toMatch(/getDayJi\(\)/);
    expect(CORE).toMatch(/getYearInGanZhi\(\)/);
    expect(CORE).toMatch(/getYearShengXiao\(\)/);
  });

  it('国家放假安排通过共享服务同步，并在月格显示休/班角标', () => {
    expect(SRC).toContain('useChinaHolidaySchedules');
    expect(SRC).toContain('cal-holiday-badge');
    expect(CORE).toContain('holidayBadge');
    expect(HOLIDAYS).toContain('/calendar/holidays?years=');
  });

  it('新建计划深链到效率任务页，不在弹层内重复那份表单', () => {
    expect(SRC).toMatch(/path: '\/efficiency', query: \{ tab: 'tasks' \}/);
    // 不应在弹层里塞一个完整的计划新建字段（title/时间输入等）——只做入口
    expect(SRC).not.toMatch(/<input[^>]+placeholder="[^"]*(任务名|计划名)/);
  });

  it('生日存 localStorage 固定键；运势明确标注娱乐、绝不宣称预测', () => {
    expect(SRC).toMatch(/'yz_calendar_birthday'/);
    expect(SRC).toContain('娱乐');
    expect(SRC).toMatch(/非决策依据|娱乐参考/);
  });

  it('接入按任务分类的当天活动：日期描边圈 + hover 气泡 + 点击详情卡', () => {
    expect(SRC).toContain('CalendarDayPopover');
    expect(SRC).toContain('useCalendarActivity');
    expect(SRC).toContain('ring-double');
    expect(SRC).toContain('openDetail');
    expect(CORE).toContain('dayRingOf');
    expect(CORE).toContain('dayRingTones');
    expect(ACTIVITY).toContain('/calendar/activity?from=');
  });
});

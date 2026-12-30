import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8');
const efficiency = read('./Efficiency.vue');
const notes = read('./Notes.vue');
const taskBoard = read('./TaskBoard.vue');
const calendar = read('../components/efficiency/CalendarSection.vue');
const ledger = read('../components/efficiency/LedgerSection.vue');
const time = read('../components/wellbeing/TimeTrackingSection.vue');
const weather = read('../components/wellbeing/WeatherCard.vue');
const calendarPopover = read('../components/chat/CalendarPopover.vue');
const settings = read('./Settings.vue');
const tokens = read('../styles/tokens.css');
const skin = read('../styles/skin.css');
const noteTemplate = read('../components/notes/NoteTemplateStudio.vue');
const noteFieldComposer = read('../components/notes/NoteFieldComposer.vue');
const noteDictionaryEditor = read('../components/notes/NoteDictionaryEditor.vue');
const noteAnalytics = read('../components/notes/NoteAnalyticsSheet.vue');
const noteDirectory = read('../components/notes/NoteDirectorySheet.vue');
const noteQuickCreate = read('../components/notes/NoteQuickCreate.vue');

describe('效率中心主题、布局与交互回归', () => {
  it('不再在页面局部写死整套深色变量，皮肤与深浅主题统一跟随全局 token', () => {
    for (const source of [efficiency, calendar, ledger, time, weather]) {
      expect(source).not.toContain('--yz-text, #e6ecf8');
      expect(source).not.toContain('--color-text: #e6ecf8');
    }
    expect(efficiency).toContain(':global(html[data-skin="on"] .efficiency-page)');
    expect(efficiency).not.toContain(':global(html[data-skin="on"]) .efficiency-page');
    expect(time).toContain(':global(html[data-skin="on"] .tt-sheet-mask)');
    expect(time).not.toContain(':global(html[data-skin="on"]) .tt-sheet-mask');
    expect(notes).toContain('--skin-surface-raised');
    expect(taskBoard).toContain('background: transparent;');
  });

  it('右下角时钟日历内嵌紧凑天气，并可进入完整日历天气页', () => {
    expect(calendarPopover).toContain('<WeatherCard compact');
    expect(calendarPopover).toContain("query: { tab: 'calendar', weather: '1' }");
    expect(weather).toContain('visibleDaily');
    expect(weather).toContain("emit('open-calendar')");
    expect(weather).toContain('locateAndAdd(true)');
    expect(weather).toContain('class="weather-compact-line"');
    expect(weather).toContain(':not(.weather-compact-line)');
    expect(weather).not.toContain('weather-open-calendar');
  });

  it('底栏日历浮层使用单屏紧凑布局，600px 高窗口不撑满整列', () => {
    expect(calendarPopover).toMatch(/\.cal-cell\s*\{[^}]*height:\s*29px/);
    expect(calendarPopover).toContain('visiblePreviewPlans');
    expect(calendarPopover).toContain('hiddenPreviewCount');
    expect(calendarPopover).toMatch(/padding:\s*8px 10px !important/);
  });

  it('整页日历与底栏浮层共用国家放假安排的休/班角标', () => {
    expect(calendar).toContain('useChinaHolidaySchedules');
    expect(calendarPopover).toContain('useChinaHolidaySchedules');
    expect(calendar).toContain('cal-holiday-badge');
    expect(calendarPopover).toContain('cal-holiday-badge');
  });

  it('时间页为均衡双栏布局；桌面居中弹窗、移动端底部抽屉', () => {
    expect(time).toMatch(/\.tt-grid\s*\{[\s\S]*?grid-template-rows:\s*auto minmax\(0, 1fr\);/);
    expect(time).toMatch(/\.tt-aside\s*\{[\s\S]*?"summary settings"[\s\S]*?"week week";/);
    expect(time).toMatch(/\.tt-sheet-mask\s*\{[\s\S]*?align-items:\s*center;/);
    expect(time).toMatch(/@media \(max-width: 680px\)[\s\S]*?\.tt-sheet-mask\s*\{[\s\S]*?align-items:\s*flex-end;/);
    expect(time).toMatch(/\.tt-cat-chips\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*100%;/);
  });

  it('时间与账本支持自定义分类/账户，并持久化到后端', () => {
    expect(time).toContain('allCategories');
    expect(time).toContain('saveCustomCategory');
    expect(time).toContain('timeCategories');
    expect(ledger.match(/allow-create/g)?.length || 0).toBeGreaterThanOrEqual(3);
    expect(ledger).toContain('ledger-actions');
    expect(ledger).toContain('onSyncCommand');
  });

  it('休息提醒仅保留一个开关，设置页与时间页共用同一状态', () => {
    expect(time).not.toContain('AI 换着说');
    expect(time).not.toContain('提示间隔');
    expect(time).toContain('store.preferences.enabled');
    expect(settings).toContain('wellbeingStore.preferences.enabled');
    expect(settings).toContain("wellbeingStore.savePreferences({ enabled: value === true })");
  });

  it('笔记分类只在标题右侧保留添加入口，避免列表里重复占位', () => {
    expect(notes).not.toContain('class="np-add-cat"');
    expect(notes).toContain('aria-label="新建分类"');
  });

  it('两处日历共用按任务分类的 hover 气泡与详情卡，并同步活动缓存', () => {
    for (const src of [calendar, calendarPopover]) {
      expect(src).toContain('CalendarDayPopover');
      expect(src).toContain('useCalendarActivity');
      expect(src).toContain('ring-double');
      expect(src).toContain('openDetail');
      expect(src).toContain('--cad-ring-1');
    }
    expect(calendar).toContain('invalidateActivity');
    expect(calendarPopover).toContain(':persistent="true"');
  });

  it('自绘弹窗统一使用不透明模态表面，皮肤不会把弹窗本体变透明', () => {
    expect(tokens).toContain('--surface-modal: var(--color-bg);');
    expect(skin).toContain('--surface-modal: var(--skin-surface-raised, var(--skin-surface, var(--color-bg)));');
    expect(noteTemplate).toMatch(/\.nts-shell\s*\{[\s\S]*?background:\s*var\(--surface-modal\);/);
    expect(noteTemplate).toMatch(/\.nts-shell\s*\{[\s\S]*?box-shadow:\s*var\(--overlay-shadow\);/);
    expect(ledger).toMatch(/\.imp-panel\s*\{[\s\S]*?background:\s*var\(--surface-modal\);/);
    expect(time).toMatch(/\.tt-sheet\s*\{[\s\S]*?background:\s*var\(--surface-modal\);/);
    for (const modal of [
      noteFieldComposer,
      noteDictionaryEditor,
      noteAnalytics,
      noteDirectory,
      noteQuickCreate,
    ]) {
      expect(modal).toContain('background: var(--surface-modal);');
    }
    expect(notes).toMatch(/\.nmd-sheet\s*\{[\s\S]*?background:\s*var\(--surface-modal\);/);
  });
});

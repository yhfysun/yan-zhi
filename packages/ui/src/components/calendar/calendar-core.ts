// 日历共享内核（纯函数）：公历/农历月格、星座、相对日文案。
// 被 CalendarPopover（顶栏浮层）与 CalendarSection（效率中心整页）共用，杜绝两套历法实现。
import { Solar } from 'lunar-javascript';

export const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

export function pad2(n: number): string { return String(n).padStart(2, '0'); }
export function dayKeyOf(d: Date): string { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
export function keyOfTs(ts: number): string { return dayKeyOf(new Date(ts)); }
export function keyToYmd(key: string): [number, number, number] { const [y, m, d] = key.split('-').map(Number); return [y, m, d]; }

// 星座（lunar-javascript 无此字段，按标准公历区间）
export function constellationOf(m: number, d: number): string {
  if (!(m >= 1 && m <= 12)) return '';
  const arr: [number, string][] = [[19, '摩羯'], [18, '水瓶'], [20, '双鱼'], [19, '白羊'], [20, '金牛'], [21, '双子'], [22, '巨蟹'], [22, '狮子'], [22, '处女'], [22, '天秤'], [21, '天蝎'], [21, '射手'], [21, '摩羯']];
  return arr[m - 1][1] + '座';
}

// 相对今天的友好文案：今天/明天/后天/昨天/前天，否则 N 天前/后
export function relativeText(key: string, nowTs: number): string {
  const [y, m, d] = keyToYmd(key);
  const target = new Date(y, m - 1, d).getTime();
  const base = new Date(new Date(nowTs).getFullYear(), new Date(nowTs).getMonth(), new Date(nowTs).getDate()).getTime();
  const diff = Math.round((target - base) / 86400000);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff === -1) return '昨天';
  if (diff === -2) return '前天';
  return diff > 0 ? `${diff} 天后` : `${-diff} 天前`;
}

export interface DayMeta { lunarLabel: string; labelClass: string; solarText: string; weekText: string; lunarText: string; ganZhiText: string; shengXiao: string; jieQi: string; festivals: string[]; yi: string[]; ji: string[]; }

// 某一天的农历/宜忌/节日/节气（供头部与格子标注）
export function dayMeta(key: string): DayMeta {
  const [sy, sm, sd] = keyToYmd(key);
  const s = Solar.fromYmd(sy, sm, sd);
  const lu = s.getLunar();
  const festivals = [...s.getFestivals(), ...lu.getFestivals()];
  const cn = lu.getDayInChinese();
  const lunarShort = cn === '初一' ? lu.getMonthInChinese() + '月' : cn;
  let lunarLabel = lunarShort; let labelClass = 'is-lunar';
  if (festivals.length) { lunarLabel = festivals[0]; labelClass = 'is-fest'; }
  else if (lu.getJieQi()) { lunarLabel = lu.getJieQi(); labelClass = 'is-jieqi'; }
  return {
    lunarLabel, labelClass,
    solarText: `${sy}年${sm}月${sd}日`,
    weekText: '星期' + WEEKDAYS[new Date(sy, sm - 1, sd).getDay()],
    lunarText: `${lu.getYearInChinese()}年 ${lu.getMonthInChinese()}月${cn}`,
    ganZhiText: `${lu.getYearInGanZhi()}年 ${lu.getDayInGanZhi()}日`,
    shengXiao: lu.getYearShengXiao(),
    jieQi: lu.getJieQi() || '',
    festivals,
    yi: lu.getDayYi(),
    ji: lu.getDayJi(),
  };
}

export interface Cell { key: string; day: number; m: number; inMonth: boolean; isToday: boolean; lunarLabel: string; labelClass: string; hasPlan: boolean; hasTask: boolean; hasEvent: boolean; dots: string; titleText: string; }
export interface Mark { hasPlan?: boolean; hasTask?: boolean; hasEvent?: boolean; planText?: string; taskText?: string; eventText?: string; }

// 月历网格（日首，补齐整周）。marksByDay 提供每格角标与悬浮提示。
export function buildMonthCells(y: number, m: number, todayKey: string, marksByDay: Map<string, Mark>): Cell[] {
  const first = new Date(y, m, 1);
  const start = first.getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const cells: Cell[] = [];
  const out = (d: Date): Cell => ({ key: dayKeyOf(d), day: d.getDate(), m: d.getMonth() + 1, inMonth: false, isToday: false, lunarLabel: '', labelClass: '', hasPlan: false, hasTask: false, hasEvent: false, dots: '', titleText: '' });
  for (let i = 0; i < start; i++) cells.push(out(new Date(y, m, i - start + 1)));
  for (let dd = 1; dd <= days; dd++) {
    const d = new Date(y, m, dd);
    const key = dayKeyOf(d);
    const meta = dayMeta(key);
    const mk = marksByDay.get(key) || {};
    const dots = [mk.hasEvent ? 'e' : '', mk.hasPlan ? 'p' : '', mk.hasTask ? 't' : ''].filter(Boolean).join('');
    const tp = [`${m + 1}月${dd}日 农历${meta.lunarLabel}`];
    if (meta.festivals.length) tp.push(meta.festivals.join(' '));
    if (meta.jieQi) tp.push(meta.jieQi);
    if (mk.eventText) tp.push('日程：' + mk.eventText);
    if (mk.planText) tp.push('计划：' + mk.planText);
    if (mk.taskText) tp.push('任务：' + mk.taskText);
    cells.push({ key, day: dd, m: m + 1, inMonth: true, isToday: key === todayKey, lunarLabel: meta.lunarLabel, labelClass: meta.labelClass, hasPlan: !!mk.hasPlan, hasTask: !!mk.hasTask, hasEvent: !!mk.hasEvent, dots, titleText: tp.join(' · ') });
  }
  let fill = cells.length;
  while (fill % 7 !== 0) { cells.push(out(new Date(y, m + 1, fill - start - days + 1))); fill++; }
  return cells;
}

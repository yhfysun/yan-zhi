import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeEvent, normalizeRecur, expandEvents, findConflicts, findFreeSlots, parseEventText, dueReminders, dayKey, toICS, fromICS,
} from './model.js';

const AT = new Date(2026, 11, 15, 0, 0, 0, 0).getTime(); // 2026-12-15（周二）本地
const at = (y, m, d, hh = 0, mm = 0) => new Date(y, m - 1, d, hh, mm, 0, 0).getTime();

test('normalizeEvent: 标题必填 / 缺省时长30分', () => {
  assert.equal(normalizeEvent({ title: '' , start: AT }).ok, false);
  const r = normalizeEvent({ title: '开会', start: at(2026, 12, 15, 14, 0) }, AT);
  assert.ok(r.ok);
  assert.equal(r.event.end - r.event.start, 30 * 60000);
});
test('normalizeEvent: 全天对齐整天 / 提醒晚于开始被夹', () => {
  const a = normalizeEvent({ title: '休', start: at(2026, 12, 15, 13, 0), allDay: true }, AT);
  assert.equal(a.event.start, a.event.start); // dayStart
  assert.equal(new Date(a.event.start).getHours(), 0);
  const b = normalizeEvent({ title: 'x', start: at(2026, 12, 16, 10, 0), remindAt: at(2026, 12, 16, 11, 0) }, AT);
  assert.equal(b.event.remindAt, b.event.start);
  assert.ok(b.warnings.length >= 1);
});
test('normalizeRecur: 非法频率→none, weekly默认星期null', () => {
  assert.deepEqual(normalizeRecur({ freq: 'bad' }), { freq: 'none' });
  assert.equal(normalizeRecur({ freq: 'weekly', interval: 2 }).interval, 2);
  assert.equal(normalizeRecur({ freq: 'weekly', weekdays: [9, 1, 3] }).weekdays.join(','), '1,3');
});

test('expand: 历史起点的每日事件不把区间外过去回填(下界夹取)', () => {
  const old = normalizeEvent({ title: '老日程', start: at(2020, 1, 1, 9, 0), recur: { freq: 'daily', interval: 1 } }, AT).event;
  const o = expandEvents([old], at(2026, 12, 14, 0, 0), at(2026, 12, 20, 0, 0));
  assert.equal(o.length, 7); // 仅 14..20，不回填到 2020
  assert.ok(o.every((x) => x.start >= at(2026, 12, 14, 0, 0)));
});

test('expand: 无重复只 1 次', () => {
  const ev = normalizeEvent({ title: 'A', start: at(2026, 12, 16, 9, 0) }, AT).event;
  const o = expandEvents([ev], at(2026, 12, 1, 0, 0), at(2026, 12, 31, 0, 0));
  assert.equal(o.length, 1);
  assert.equal(o[0].title, 'A');
});
test('expand: 每日重复在区间内展开多次', () => {
  const ev = normalizeEvent({ title: '打卡', start: at(2026, 12, 14, 8, 0), recur: { freq: 'daily', interval: 1 } }, AT).event;
  const o = expandEvents([ev], at(2026, 12, 14, 0, 0), at(2026, 12, 17, 0, 0));
  assert.equal(o.length, 4); // 14,15,16,17
});
test('expand: 每周一三五（间隔1周）', () => {
  const ev = normalizeEvent({ title: '站会', start: at(2026, 12, 14, 10, 0), recur: { freq: 'weekly', weekdays: [1, 3, 5] } }, AT).event; // 12/14 是周一
  const o = expandEvents([ev], at(2026, 12, 14, 0, 0), at(2026, 12, 28, 0, 0));
  // 14,16,18 / 21,23,25 / 28(周一，落在含端点区间内) → 7
  assert.equal(o.length, 7);
  assert.deepEqual([...new Set(o.map((x) => dayKey(x.start).slice(-2)))].sort(), ['14', '16', '18', '21', '23', '25', '28']);
});
test('expand: 每月同一天 短月夹到最后一天', () => {
  // 从 1/31 起每月一次，展开到 2 月：应落在 2/28(2026 非闰)
  const ev = normalizeEvent({ title: '月结', start: at(2026, 1, 31, 9, 0), recur: { freq: 'monthly', interval: 1 } }, at(2026, 1, 1, 0, 0)).event;
  const o = expandEvents([ev], at(2026, 1, 1, 0, 0), at(2026, 3, 1, 0, 0));
  const keys = o.map((x) => dayKey(x.start));
  assert.ok(keys.includes('2026-01-31'));
  assert.ok(keys.includes('2026-02-28'), 'expected 2026-02-28, got ' + keys.join(','));
});

test('findConflicts: 两个重叠计时事件算冲突, 全天不判', () => {
  const a = normalizeEvent({ title: 'A', start: at(2026, 12, 15, 10, 0), end: at(2026, 12, 15, 11, 0) }, AT).event;
  const b = normalizeEvent({ title: 'B', start: at(2026, 12, 15, 10, 30), end: at(2026, 12, 15, 11, 30) }, AT).event;
  const c = normalizeEvent({ title: 'C', start: at(2026, 12, 15, 14, 0), end: at(2026, 12, 15, 15, 0) }, AT).event;
  const r = findConflicts([a, b, c], { from: at(2026, 12, 15, 0, 0), to: at(2026, 12, 16, 0, 0) });
  assert.equal(r.count, 1);
  const allday = normalizeEvent({ title: 'D', start: at(2026, 12, 15, 0, 0), allDay: true }, AT).event;
  assert.equal(findConflicts([a, allday], { from: at(2026, 12, 15, 0, 0), to: at(2026, 12, 16, 0, 0) }).count, 0);
});

test('findFreeSlots: 一天里被占用后给出空档', () => {
  const busy = [{ start: at(2026, 12, 15, 9, 30), end: at(2026, 12, 15, 10, 30) }]; // 12/15 周二
  const r = findFreeSlots({ busys: busy, days: 1, slotMin: 60, workStart: 9 * 60, workEnd: 12 * 60, now: at(2026, 12, 15, 0, 0), skipWeekend: false });
  // 工作窗 9:00-12:00，占 9:30-10:30 → 空档 9:00-9:30(不够60) 与 10:30-11:30 → 至少一个整点段
  assert.ok(r.items.some((s) => s.start === at(2026, 12, 15, 10, 30)));
});

test('parseEventText: 明天下午3点开会1小时提前15分钟', () => {
  const r = parseEventText('明天下午3点开会1小时 提前15分钟', AT);
  assert.ok(r.ok);
  assert.equal(r.allDay, false);
  const sd = new Date(r.startTs);
  assert.equal(`${sd.getMonth() + 1}/${sd.getDate()}`, '12/16');
  assert.equal(sd.getHours(), 15);
  assert.equal(r.endTs - r.startTs, 3600000);
  assert.equal(r.remindAtTs, r.startTs - 15 * 60000);
  assert.ok(/开会/.test(r.title), 'title=' + r.title);
});
test('parseEventText: 下周三 全天（无钟点）', () => {
  const r = parseEventText('下周三出差', AT);
  assert.ok(r.ok);
  assert.equal(r.allDay, true);
  assert.equal(new Date(r.startTs).getDay(), 3); // 周三
});
test('parseEventText: 3点后 半小时', () => {
  const r = parseEventText('16:00 电话半小时', AT);
  assert.equal(new Date(r.startTs).getHours(), 16);
  assert.equal(r.endTs - r.startTs, 30 * 60000);
});

test('expand: 重复事件继承相同提前提醒量', () => {
  const ev = normalizeEvent({ title: '站会', start: at(2026, 12, 14, 10, 0), remindAt: at(2026, 12, 14, 9, 45), recur: { freq: 'daily', interval: 1 } }, AT).event;
  const o = expandEvents([ev], at(2026, 12, 14, 0, 0), at(2026, 12, 16, 0, 0));
  assert.equal(o.length, 3);
  for (const x of o) assert.equal(x.start - x.remindAt, 15 * 60000); // 每次都是提前15分
});

test('parseEventText: 下午2点(时段+钟点同时)标题不残留时段词', () => {
  const r = parseEventText('下周三下午2点评审 90分钟 提前10分钟', AT);
  assert.equal(r.allDay, false);
  assert.equal(r.endTs - r.startTs, 90 * 60000);
  assert.equal(new Date(r.startTs).getDay(), 3);
  assert.equal(new Date(r.startTs).getHours(), 14);
  assert.ok(!/下午/.test(r.title), 'title should drop 下午, got: ' + r.title);
  assert.ok(/评审/.test(r.title), 'title=' + r.title);
});

test('dueReminders: 过点且宽限内才到期', () => {
  const occ = [{ eventId: 'e1', occDay: '2026-12-16', title: 'x', start: at(2026, 12, 16, 10, 0), remindAt: at(2026, 12, 16, 9, 45) }];
  assert.equal(dueReminders(occ, at(2026, 12, 16, 9, 46), 36 * 3600000).length, 1);
  assert.equal(dueReminders(occ, at(2026, 12, 16, 9, 44)).length, 0); // 未到
});

test('toICS: 结构完整 + 定时用 UTC Z', () => {
  const ev = { id: 'e1', title: '评审', start: at(2026, 12, 16, 14, 0), end: at(2026, 12, 16, 15, 30), allDay: false, recur: { freq: 'none' } };
  const ics = toICS([ev], at(2026, 12, 15, 9, 0));
  assert.ok(ics.startsWith('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('END:VCALENDAR'));
  assert.ok(ics.includes('SUMMARY:评审'));
  assert.ok(/DTSTART:\d{8}T\d{6}Z/.test(ics));
});

test('toICS/fromICS: 定时事件往返保真', () => {
  const ev = { id: 'e2', title: '产品评审', start: at(2026, 12, 16, 14, 0), end: at(2026, 12, 16, 15, 30), allDay: false, recur: { freq: 'none' }, note: '带文档' };
  const back = fromICS(toICS([ev], at(2026, 12, 15, 9, 0)));
  assert.equal(back.length, 1);
  assert.equal(back[0].title, '产品评审');
  assert.equal(back[0].start, ev.start);
  assert.equal(back[0].end, ev.end);
  assert.equal(back[0].allDay, false);
});

test('toICS/fromICS: 每周重复 BYDAY 往返', () => {
  const ev = { id: 'e3', title: '周会', start: at(2026, 12, 14, 10, 0), end: at(2026, 12, 14, 11, 0), allDay: false, recur: { freq: 'weekly', interval: 1, weekdays: [1, 3, 5] } };
  const ics = toICS([ev], at(2026, 12, 15, 9, 0));
  assert.ok(ics.includes('RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR'));
  const back = fromICS(ics)[0];
  assert.equal(back.recur.freq, 'weekly');
  assert.deepEqual(back.recur.weekdays, [1, 3, 5]);
});

test('toICS/fromICS: 全天事件 DATE 往返', () => {
  const ev = { id: 'e4', title: '团建', start: at(2026, 12, 20, 0, 0), end: at(2026, 12, 20, 0, 0), allDay: true, recur: { freq: 'none' } };
  const ics = toICS([ev], at(2026, 12, 15, 9, 0));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261220'));
  const back = fromICS(ics)[0];
  assert.equal(back.allDay, true);
  assert.equal(back.title, '团建');
});

// 日历领域内核（纯函数、零依赖、离线可算、可单测）
// 口径与 ledger/model.js 一致：时间一律 epoch ms；重复用自有的简化 recur 结构（不引 rrule 库）。
// recur: { freq:'none'|'daily'|'weekly'|'monthly', interval?:number(>=1),
//          weekdays?:number[](0=周日..6=周六, 仅 weekly), byMonthDay?:number(1..31 或 -1=月末, 仅 monthly),
//          until?:epoch ms(可选, 含当日) }

const DAY = 86400000;
const MIN = 60000;

export function pad2(n) { return String(n).padStart(2, '0'); }
export function dayKey(ts) { const d = new Date(ts); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
export function dayStart(ts) { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
export function dayEnd(ts) { return dayStart(ts) + DAY; }
export function weekdayOf(ts) { return new Date(ts).getDay(); }
function monthsBetween(aTs, bTs) { const a = new Date(aTs), b = new Date(bTs); return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()); }

const RECUR_FREQS = ['none', 'daily', 'weekly', 'monthly'];
export function normalizeRecur(r) {
  if (!r || typeof r !== 'object') return { freq: 'none' };
  const freq = RECUR_FREQS.includes(r.freq) ? r.freq : 'none';
  if (freq === 'none') return { freq: 'none' };
  const interval = Math.max(1, Math.min(366, Number(r.interval) || 1));
  const out = { freq, interval };
  if (freq === 'weekly') {
    let wd = Array.isArray(r.weekdays) ? r.weekdays.map(Number).filter((x) => x >= 0 && x <= 6) : [];
    if (!wd.length) wd = null; // null → 跟随事件本身的星期
    out.weekdays = wd;
  }
  if (freq === 'monthly') {
    let bm = Number(r.byMonthDay) || 0;
    if (bm === 0 || bm < -1 || bm > 31) bm = null; // null → 跟随事件本身的日
    out.byMonthDay = bm;
  }
  if (r.until) { const u = Number(r.until); if (u > 0) out.until = u; }
  return out;
}

export function normalizeEvent(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '参数无效' };
  const title = String(raw.title || '').trim().slice(0, 200);
  if (!title) return { ok: false, error: '标题不能为空' };
  const allDay = !!raw.allDay;
  let start = Number(raw.start) || 0;
  if (!start) return { ok: false, error: '缺少开始时间' };
  if (allDay) start = dayStart(start);
  let end = Number(raw.end) || 0;
  if (allDay) {
    end = dayEnd(start);
  } else {
    if (!end || end <= start) end = start + 30 * MIN; // 默认 30 分钟
  }
  const warnings = [];
  let remindAt = Number(raw.remindAt) || 0;
  if (remindAt && remindAt > start) { remindAt = start; warnings.push('提醒时间晚于开始，已调整到开始时'); }
  const color = /^#[0-9a-fA-F]{6}$/.test(String(raw.color)) ? String(raw.color) : '#64748b';
  return {
    ok: true,
    warnings,
    event: {
      id: String(raw.id || genId()),
      title,
      start,
      end,
      allDay: allDay ? 1 : 0,
      recur: normalizeRecur(raw.recur),
      remindAt,
      color,
      note: String(raw.note || '').slice(0, 2000),
      createdAt: Number(raw.createdAt) || now,
      updatedAt: now,
    },
  };
}

function genId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

// 把单个事件在 [fromTs, toTs]（按天闭区间，含边界日）内展开成发生实例数组
function expandOne(ev, fromTs, toTs) {
  const occs = [];
  const fromDay = dayStart(fromTs);
  const toDay = dayStart(toTs);
  const span = ev.end - ev.start; // 保持时长
  const base = ev.recur || { freq: 'none' };
  if (base.freq === 'none' || !base.freq) {
    const d = dayStart(ev.allDay ? ev.start : ev.start);
    if (d >= fromDay && d <= toDay) occs.push(mkOcc(ev, ev.start, span));
    return occs;
  }
  const until = base.until ? dayStart(base.until) : Infinity;
  const hardCap = toDay; // 只展开到区间末
  const loopFrom = Math.max(dayStart(ev.start), fromDay); // 下界夹到查询区间，避免历史无限回填
  if (ev.allDay) {
    // 全天事件：从 start 那天起按规则落到每一天
    for (let cursor = loopFrom; cursor <= hardCap; cursor += DAY) {
      if (cursor > until) break;
      if (!matchRecurDay(base, ev.start, cursor)) continue;
      occs.push(mkOcc(ev, cursor, DAY - MIN));
      if (occs.length > 3000) break;
    }
    return occs;
  }
  const tod = ev.start - dayStart(ev.start); // 一天中的毫秒偏移
  for (let cursor = loopFrom; cursor <= hardCap; cursor += DAY) {
    if (cursor > until) break;
    if (!matchRecurDay(base, ev.start, cursor)) continue;
    const occStart = cursor + tod;
    occs.push(mkOcc(ev, occStart, span));
    if (occs.length > 3000) break;
  }
  return occs;
}

function matchRecurDay(base, startTs, cursorDay) {
  const interval = Math.max(1, Number(base.interval) || 1);
  if (cursorDay < dayStart(startTs)) return false;
  if (base.freq === 'daily') return (cursorDay - dayStart(startTs)) % (interval * DAY) === 0;
  if (base.freq === 'weekly') {
    const weeks = Math.floor((cursorDay - dayStart(startTs)) / (7 * DAY));
    if (weeks % interval !== 0) return false;
    const wd = base.weekdays && base.weekdays.length ? base.weekdays : [weekdayOf(startTs)];
    return wd.includes(weekdayOf(cursorDay));
  }
  if (base.freq === 'monthly') {
    const m = monthsBetween(startTs, cursorDay);
    if (m % interval !== 0) return false;
    const bm = base.byMonthDay != null ? base.byMonthDay : new Date(startTs).getDate();
    const cd = new Date(cursorDay);
    const daysInMonth = new Date(cd.getFullYear(), cd.getMonth() + 1, 0).getDate();
    if (bm === -1) return cd.getDate() === daysInMonth;
    if (cd.getDate() === Math.min(bm, daysInMonth)) return true; // 短月夹到当月最后一天
    return false;
  }
  return false;
}

function mkOcc(ev, occStart, span) {
  // 提醒相对事件开始的提前量固定，按每次发生还原
  const lead = ev.remindAt ? (ev.start - ev.remindAt) : 0;
  return {
    eventId: ev.id, title: ev.title, color: ev.color, allDay: !!ev.allDay,
    start: occStart, end: occStart + span, recurFreq: (ev.recur && ev.recur.freq) || 'none',
    occDay: dayKey(occStart), remindAt: lead ? occStart - lead : 0,
  };
}

export function expandEvents(events, fromTs, toTs) {
  const list = (events || []).flatMap((e) => expandOne(e, fromTs, toTs));
  list.sort((a, b) => (a.start - b.start) || a.title.localeCompare(b.title));
  return list;
}

// 冲突检测：仅计时事件区间重叠算冲突（全天事件不硬性判冲突）
export function findConflicts(events, opts = {}) {
  const fromTs = opts.from || dayStart(Date.now()) - 30 * DAY;
  const toTs = opts.to || dayStart(Date.now()) + 180 * DAY;
  const occs = expandEvents(events, fromTs, toTs).filter((o) => !o.allDay);
  const pairs = [];
  for (let i = 0; i < occs.length; i++) {
    for (let j = i + 1; j < occs.length; j++) {
      const a = occs[i], b = occs[j];
      if (a.eventId === b.eventId) continue; // 同一事件多次发生不算
      if (a.start < b.end && b.start < a.end) pairs.push([a, b]);
      if (b.start >= a.end) break; // 已按 start 排序，后续不会更早
    }
  }
  return { count: pairs.length, pairs: pairs.slice(0, 200) };
}

// 空闲时段检索：给定忙碌区间 + 工作时段，返回 [rangeStart, rangeStart+days] 内可排的整段
export function findFreeSlots(opts) {
  const busys = (opts.busys || []).filter((b) => b && b.start < b.end);
  const days = Math.max(1, Math.min(60, Number(opts.days) || 7));
  const slotMin = Math.max(15, Math.min(480, Number(opts.slotMin) || 60));
  const ws = Number(opts.workStart) != null ? opts.workStart : 9 * 60; // 分钟
  const we = Number(opts.workEnd) != null ? opts.workEnd : 18 * 60;
  const now = opts.now || Date.now();
  const skipWeekend = opts.skipWeekend !== false;
  const busysSorted = busys.slice().sort((a, b) => a.start - b.start);
  const slots = [];
  for (let d = 0; d < days; d++) {
    const dayTs = dayStart(now) + d * DAY;
    if (skipWeekend && [0, 6].includes(weekdayOf(dayTs))) continue;
    let cursor = dayTs + ws * MIN;
    const dayEndTs = dayTs + we * MIN;
    const dayBusy = busysSorted.filter((b) => b.start < dayEndTs && b.end > dayTs).sort((a, b) => a.start - b.start);
    for (const b of dayBusy) {
      if (b.start > cursor) pushSlot(slots, cursor, Math.min(b.start, dayEndTs), dayTs, ws, we, slotMin);
      cursor = Math.max(cursor, b.end);
      if (cursor >= dayEndTs) break;
    }
    if (cursor < dayEndTs) pushSlot(slots, cursor, dayEndTs, dayTs, ws, we, slotMin);
    if (slots.length >= 40) break;
  }
  return { items: slots.slice(0, 20), slotMin, days };
}
function pushSlot(out, s, e, dayTs, ws, we, slotMin) {
  let from = Math.max(s, dayTs + ws * MIN);
  const to = Math.min(e, dayTs + we * MIN);
  while (from + slotMin * MIN <= to) {
    out.push({ start: from, end: from + slotMin * MIN });
    from += slotMin * MIN;
    if (out.length >= 40) return;
  }
}

// —— 自然语言建事件（本地规则，离线；仿随手记 parse.js）——
const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function cnNum(s) {
  if (/^\d+$/.test(s)) return Number(s);
  if (s === '十') return 10;
  if (s.length === 2 && s[0] === '十') return 10 + (CN_NUM[s[1]] || 0);
  if (s.length === 2 && s[1] === '十') return (CN_NUM[s[0]] || 0) * 10;
  if (CN_NUM[s] != null) return CN_NUM[s];
  return null;
}
const WD = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 六: 6, 星期六: 6 };

export function parseEventText(text, now = Date.now()) {
  const src = String(text || '');
  if (!src.trim()) return { ok: false, error: '空文本' };
  let rest = src;
  const fields = { date: null, time: null, duration: null, remind: null };
  const base = new Date(now);
  let y = base.getFullYear(), m = base.getMonth(), d = base.getDate();
  let hasDate = false;

  const strip = (tok) => { rest = rest.split(tok).join(' '); };
  let md;
  // 相对日
  md = rest.match(/大前天|前天|昨天|昨日|大后天|后天|明天|明日|今天|今日/);
  if (md) {
    const map = { 大前天: -3, 前天: -2, 昨天: -1, 昨日: -1, 大后天: 3, 后天: 2, 明天: 1, 明日: 1, 今天: 0, 今日: 0 };
    d += map[md[0]]; hasDate = true; strip(md[0]);
  }
  // N天后 / N天前
  md = rest.match(/(\d+)\s*天(后|前|以后|之后|以前)/);
  if (md && !hasDate) { d += (/前/.test(md[2]) ? -1 : 1) * Number(md[1]); hasDate = true; strip(md[0]); }
  // 下周X / 这周X / 周X / 星期X / 礼拜X
  md = rest.match(/(下|本|这|明|前)?\s*(?:周|星期|礼拜)\s*([日天1-7一二三四五六])/);
  if (md) {
    const prefix = md[1] || '';
    const wdChar = md[2];
    let wd = /\d/.test(wdChar) ? (Number(wdChar) === 7 ? 0 : Number(wdChar)) : WD[wdChar];
    let cur = new Date(y, m, d);
    let delta = (wd - cur.getDay() + 7) % 7;
    if (prefix === '') { /* 本周X：含当天 */ }
    else if (prefix === '下' || prefix === '明') delta += 7;
    else if (prefix === '前') delta -= 7;
    else if (delta === 0) delta = 7;
    cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + delta);
    y = cur.getFullYear(); m = cur.getMonth(); d = cur.getDate(); hasDate = true;
    strip(md[0]);
  }
  // 完整年月日 / M月D日 / M/D / 裸 N号·N日
  md = rest.match(/\d{4}[-/年]\d{1,2}[-/月]\d{1,2}[日号]?/);
  if (md) { const g = md[0].match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/); y = +g[1]; m = +g[2] - 1; d = +g[3]; hasDate = true; strip(md[0]); }
  else {
    md = rest.match(/\d{1,2}\s*月\s*\d{1,2}\s*[日号]?/);
    if (md) { const g = md[0].match(/(\d{1,2})\s*月\s*(\d{1,2})/); m = +g[1] - 1; d = +g[2]; hasDate = true; strip(md[0]); }
    else {
      // 裸「18号 / 26日」→ 最近一个未来的该日（当月已过则顺延下月）
      md = rest.match(/(\d{1,2})\s*[号日](?!\d)/);
      if (md) {
        const target = Number(md[1]);
        if (target >= 1 && target <= 31) {
          const today0 = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate());
          let nd = new Date(y, m, target);
          if (nd < today0) nd = new Date(y, m + 1, target);
          y = nd.getFullYear(); m = nd.getMonth(); d = nd.getDate(); hasDate = true;
          strip(md[0]);
        }
      }
    }
  }

  // 时段词 + 钟点：上午/下午/中午/晚上 + N点[半|:mm]
  let hour = null, minute = 0;
  const meridiem = (rest.match(/上午|早上|中午|下午|晚上|傍晚|凌晨/) || [])[0] || null;
  let t = rest.match(/(\d{1,2}|[一二两三四五六七八九十]+)\s*[点:：]\s*(半|\d{1,2})?/);
  if (t) {
    let h = cnNum(t[1]);
    minute = t[2] === '半' ? 30 : t[2] ? Number(t[2]) : 0;
    if (h != null) {
      if ((meridiem === '下午' || meridiem === '晚上' || meridiem === '傍晚') && h < 12) h += 12;
      if (meridiem === '中午' && h < 11) h += 12; // 中午1点 → 13
      if (meridiem === '凌晨') {}
      hour = Math.min(23, Math.max(0, h));
      rest = rest.replace(t[0], ' ');
    }
  } else if (meridiem) {
    hour = { 上午: 9, 早上: 8, 中午: 12, 下午: 14, 晚上: 19, 傍晚: 18, 凌晨: 1 }[meridiem];
  }
  if (meridiem && hour != null) rest = rest.split(meridiem).join(' '); // 时段词命中后一并从标题剔除

  // 时长：1小时/两小时/半小时/90分钟/1h/30min/一个半小时
  let durMin = null;
  let dm = rest.match(/半\s*(?:个)?小时/);
  if (dm) { durMin = 30; rest = rest.replace(dm[0], ' '); }
  else {
    dm = rest.match(/(\d+|[一二两三四五六七八九十]+)\s*(?:个)?小时(?:半)?/);
    if (dm) {
      const h = cnNum(dm[1]); const extra = /半/.test(dm[0]) ? 30 : 0;
      durMin = (h || 1) * 60 + extra; rest = rest.replace(dm[0], ' ');
    } else {
      dm = rest.match(/(\d+|[一二两三四五六七八九十]+)\s*(?:分钟|分|min)/i);
      if (dm) { durMin = (cnNum(dm[1]) || 30); rest = rest.replace(dm[0], ' '); }
      else { dm = rest.match(/(\d+)\s*h/i); if (dm) { durMin = Number(dm[1]) * 60; rest = rest.replace(dm[0], ' '); } }
    }
  }

  // 提醒：提前N分钟/小时/天
  let remindLead = null;
  const rm = rest.match(/提\s*前\s*(半|\d+|[一二两三四五六七八九十]+)\s*(分钟|分|小时|天)/);
  if (rm) {
    const n = rm[1] === '半' ? 0.5 : cnNum(rm[1]);
    const unit = rm[2];
    remindLead = (unit === '天') ? n * 24 * 60 : (unit === '小时') ? n * 60 : n; // 分钟
    rest = rest.replace(rm[0], ' ');
  }

  rest = rest.replace(/\s+/g, ' ').trim();
  let title = rest.replace(/^[的，,、.\s]+|[，,、.\s]+$/g, '').trim();
  if (!title) title = src.trim().slice(0, 40); // 全是时间词时，标题回退原文

  const startDate = new Date(y, m, d, hour == null ? (hasDate ? 9 : 0) : hour, hour == null ? 0 : minute, 0, 0);
  const allDay = hour == null;
  const startTs = allDay ? dayStart(startDate.getTime()) : startDate.getTime();
  const endTs = allDay ? dayEnd(startTs) : startTs + (durMin != null ? durMin * MIN : 30 * MIN);
  const remindAtTs = remindLead != null ? Math.max(0, startTs - remindLead * MIN) : 0;

  return {
    ok: true,
    title, startTs, endTs, allDay,
    remindAtTs,
    fields: { date: hasDate || hour != null, time: hour != null, duration: durMin != null, remind: remindLead != null },
    confidence: (hasDate ? 0.4 : 0) + (hour != null ? 0.3 : 0) + (durMin != null ? 0.15 : 0) + (remindLead != null ? 0.15 : 0),
  };
}

// 提醒到期（用于聚合 drain）：remindAt<=now 且在宽限窗口内；由 service 端 fired 表去重
export function dueReminders(occs, now, graceMs = 36 * 3600 * 1000) {
  return (occs || [])
    .filter((o) => o.remindAt > 0 && o.remindAt <= now && now - o.remindAt <= graceMs)
    .map((o) => ({ id: `${o.eventId}:${o.occDay}`, eventId: o.eventId, occ: o.occDay, title: o.title, text: `${hhmm(o.start)} ${o.title}`, at: o.remindAt }));
}
function hhmm(ts) { const d = new Date(ts); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }

// ===== .ics 导入 / 导出（RFC 5545 常用子集，纯函数、离线可测）=====
const ICS_WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
function icsUtc(ms) { const d = new Date(ms); return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`; }
function icsDate(ms) { const d = new Date(ms); return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`; } // 全天事件按本地日历日
function icsEsc(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n'); }
function icsUnesc(s) { return String(s || '').replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\'); }
function icsToMs(s) {
  const d = String(s || '').trim();
  if (/^\d{8}$/.test(d)) return new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)).getTime(); // 全天=本地午夜
  const m = d.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6] || 0) : 0;
}
export function toICS(events, now = Date.now()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//yanzhi//Calendar//CN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const ev of (events || [])) {
    lines.push('BEGIN:VEVENT');
    lines.push('UID:' + (ev.id || ('cal' + now)));
    lines.push('DTSTAMP:' + icsUtc(now));
    if (ev.allDay) {
      lines.push('DTSTART;VALUE=DATE:' + icsDate(ev.start));
      lines.push('DTEND;VALUE=DATE:' + icsDate((ev.end > ev.start ? ev.end : ev.start) + 86400000)); // 全天 DTEND 取次日(排他)
    } else {
      lines.push('DTSTART:' + icsUtc(ev.start));
      lines.push('DTEND:' + icsUtc(ev.end));
    }
    lines.push('SUMMARY:' + icsEsc(ev.title || ''));
    if (ev.note) lines.push('DESCRIPTION:' + icsEsc(ev.note));
    const r = ev.recur || { freq: 'none' };
    if (r.freq && r.freq !== 'none') {
      let rr = 'FREQ=' + r.freq.toUpperCase();
      if (r.interval > 1) rr += ';INTERVAL=' + r.interval;
      if (r.freq === 'weekly' && Array.isArray(r.weekdays) && r.weekdays.length) rr += ';BYDAY=' + r.weekdays.map((w) => ICS_WD[w]).join(',');
      if (r.freq === 'monthly' && r.byMonthDay) rr += ';BYMONTHDAY=' + r.byMonthDay;
      if (r.until) rr += ';UNTIL=' + icsUtc(r.until + 86399000);
      lines.push('RRULE:' + rr);
    }
    if (ev.remindAt && ev.remindAt < ev.start) {
      const mins = Math.max(1, Math.round((ev.start - ev.remindAt) / 60000));
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEsc(ev.title || ''), 'TRIGGER:-PT' + mins + 'M', 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
export function fromICS(text) {
  const src = String(text || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, ''); // 折行还原
  const out = [];
  for (const chunk of src.split('BEGIN:VEVENT').slice(1)) {
    const body = chunk.split('END:VEVENT')[0];
    const get = (key) => { const m = body.match(new RegExp('^' + key + '[^:]*:([^\\r\\n]*)', 'm')); return m ? m[1].trim() : ''; };
    const dtstart = get('DTSTART'); const dtend = get('DTEND');
    const allDay = /VALUE=DATE/i.test(dtstart) || /^\d{8}$/.test(dtstart);
    const start = icsToMs(dtstart);
    if (!start) continue;
    let end = icsToMs(dtend);
    if (!end || end < start) end = allDay ? start : start + 3600000;
    const rr = get('RRULE');
    let recur = { freq: 'none' };
    if (rr) {
      const f = (rr.match(/FREQ=(\w+)/) || [])[1]; const fl = f ? f.toLowerCase() : 'none';
      if (['daily', 'weekly', 'monthly'].includes(fl)) {
        recur = { freq: fl };
        const iv = rr.match(/INTERVAL=(\d+)/); if (iv) recur.interval = +iv[1];
        if (fl === 'weekly') { const bd = rr.match(/BYDAY=([^;]+)/); if (bd) { const map = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }; recur.weekdays = bd[1].split(',').map((x) => map[x.trim().slice(-2)]).filter((x) => x != null); } }
        if (fl === 'monthly') { const bm = rr.match(/BYMONTHDAY=(\d+)/); if (bm) recur.byMonthDay = +bm[1]; }
        const un = rr.match(/UNTIL=(\d{8}T\d{6})/); if (un) recur.until = icsToMs(un[1]);
      }
    }
    out.push({ title: icsUnesc(get('SUMMARY')) || '（无标题）', start, end, allDay, recur, note: icsUnesc(get('DESCRIPTION')), remindAt: 0 });
  }
  return out;
}

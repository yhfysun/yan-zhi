// 随手记 · 图表（纯 SVG，零依赖，离线可跑）
//
// 为什么不用宿主 echarts：插件窗口是独立 HTML 页（/api/plugin-assets/…），
// 拿不到 SPA 里的 echarts 实例；把 echarts.simple.min.js 塞进插件要 489KB，
// 与「轻量离线账本」定位相悖。记账报表只需 4 种图形，自绘 12KB 足够，
// 且移动端 WebView / 断网 / 无 CDN 环境下都稳定。
// 数据口径全部来自后端 buildReport（单位＝分），这里只做展示换算。

const fmt = (cents) => {
  const v = Math.abs(Number(cents) || 0) / 100;
  if (v >= 10000) return (v / 10000).toFixed(v >= 1000000 ? 0 : 1) + '万';
  if (v >= 1000) return v.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return v.toFixed(v % 1 === 0 ? 0 : 2);
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const PAL = ['#f97316', '#0ea5e9', '#a855f7', '#16a34a', '#ec4899', '#ef4444', '#6366f1', '#d946ef', '#14b8a6', '#84cc16', '#f59e0b', '#64748b'];
const colorAt = (i, fallback) => fallback || PAL[i % PAL.length];

function mount(el, svg, emptyText) {
  if (!el) return;
  if (!svg) {
    el.innerHTML = `<div class="chart-empty">${esc(emptyText || '暂无数据')}</div>`;
    return;
  }
  el.innerHTML = svg;
}

/** 环形占比图 + 图例。items: [{key, cents, color}] */
export function donut(el, items, opts = {}) {
  const list = (items || []).filter((x) => x && Number(x.cents) > 0).slice(0, opts.max || 8);
  if (!list.length) return mount(el, '', opts.empty || '本期没有数据');
  const total = list.reduce((s, x) => s + x.cents, 0);
  const R = 54, C = 2 * Math.PI * R;
  let off = 0;
  const arcs = list.map((x, i) => {
    const frac = x.cents / total;
    const len = Math.max(frac * C - 1.5, 0.6);
    const seg = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${esc(x.color || colorAt(i))}" stroke-width="20"
      stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"
      transform="rotate(-90 70 70)"><title>${esc(x.key)} ${fmt(x.cents)}元 ${(frac * 100).toFixed(1)}%</title></circle>`;
    off += len + 1.5;
    return seg;
  }).join('');
  const legend = list.map((x, i) => {
    const pct = (x.cents / total * 100).toFixed(1);
    return `<div class="lg"><i style="background:${esc(x.color || colorAt(i))}"></i>
      <span class="ln">${esc(x.key)}</span><span class="lv">${fmt(x.cents)}</span><span class="lp">${pct}%</span></div>`;
  }).join('');
  mount(el, `<div class="donut-wrap">
    <svg viewBox="0 0 140 140" class="donut">${arcs}
      <text x="70" y="64" class="dt">${esc(opts.centerLabel || '合计')}</text>
      <text x="70" y="86" class="dv">${fmt(total)}</text>
    </svg>
    <div class="legend">${legend}</div>
  </div>`);
}

/** 每日柱状（收入/支出双列）。days: [{day, income, expense}] */
export function dailyBars(el, days, opts = {}) {
  const list = (days || []).filter((d) => d);
  if (!list.length) return mount(el, '', opts.empty || '本月暂无记录');
  const max = Math.max(1, ...list.map((d) => Math.max(d.income, d.expense)));
  const W = Math.max(320, list.length * 18), H = 126, PAD_B = 18, PAD_T = 12;
  const bh = (v) => (v / max) * (H - PAD_B - PAD_T);
  const step = W / list.length;
  let g = '';
  list.forEach((d, i) => {
    const x = i * step;
    const bw = Math.min(6, step / 3);
    const gap = 1.5;
    if (d.expense) g += `<rect x="${(x + step / 2 - bw - gap / 2).toFixed(1)}" y="${(H - PAD_B - bh(d.expense)).toFixed(1)}" width="${bw}" height="${bh(d.expense).toFixed(1)}" rx="2" fill="#f97316"><title>${d.day}日 支出 ${fmt(d.expense)}元</title></rect>`;
    if (d.income) g += `<rect x="${(x + step / 2 + gap / 2).toFixed(1)}" y="${(H - PAD_B - bh(d.income)).toFixed(1)}" width="${bw}" height="${bh(d.income).toFixed(1)}" rx="2" fill="#16a34a"><title>${d.day}日 收入 ${fmt(d.income)}元</title></rect>`;
    if (list.length <= 16 || d.day % 5 === 0 || d.day === 1) {
      g += `<text x="${(x + step / 2).toFixed(1)}" y="${H - 6}" class="ax">${d.day}</text>`;
    }
  });
  // 刻度字垂直居中对齐网格线（原来基线在 -3/+3 处，看着比线低半格）
  const grid = [0.5, 1].map((f) => {
    const y = (H - PAD_B - (H - PAD_B - PAD_T) * f).toFixed(1);
    return `<line x1="0" y1="${y}" x2="${W}" y2="${y}" class="gl"/><text x="2" y="${y}" dy="3.2" class="ax ax-y">${fmt(max * f)}</text>`;
  }).join('');
  // 不要 preserveAspectRatio="none"：CSS 把 .chart-w 固定成 height:118px + width:100%，
  // 而 viewBox 是 W×126，none 会让整张图（含刻度文字）按容器尺寸非等比硬拉伸 → 卡片越宽、
  // 「60.31」这类 Y 轴数字被横向拉扁变形。去掉后恢复默认等比缩放，文字不再变形。
  mount(el, `<div class="scrollx"><svg viewBox="0 0 ${W} ${H}" class="chart-w">${grid}
    <line x1="0" y1="${H - PAD_B}" x2="${W}" y2="${H - PAD_B}" class="ax-line"/>${g}</svg></div>
    <div class="hint">橙＝支出 绿＝收入 · 纵轴单位元</div>`);
}

/** 逐月趋势（折线 + 面积）。rows: [{month, income, expense, net}] */
export function monthlyTrend(el, rows, opts = {}) {
  const list = (rows || []).filter((r) => r);
  if (list.length < 2) return mount(el, '', opts.empty || '至少两个月记录才能看趋势');
  const W = 560, H = 144, PL = 34, PR = 10, PT = 10, PB = 26;
  const max = Math.max(1, ...list.map((r) => Math.max(r.income, r.expense)));
  const x = (i) => PL + (i * (W - PL - PR)) / (list.length - 1);
  const y = (v) => H - PB - (v / max) * (H - PB - PT);
  const line = (key, color) => {
    const pts = list.map((r, i) => `${x(i).toFixed(1)},${y(r[key]).toFixed(1)}`).join(' ');
    const area = `${PL},${H - PB} ${pts} ${(W - PR)},${H - PB}`;
    return `<polygon points="${area}" fill="${color}" opacity=".10"/><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2"/>`
      + list.map((r, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(r[key]).toFixed(1)}" r="2.6" fill="${color}"><title>${esc(r.month)} ${key === 'income' ? '收入' : '支出'} ${fmt(r[key])}元</title></circle>`).join('');
  };
  const grid = [0, 0.5, 1].map((f) => {
    const yy = y(max * f).toFixed(1);
    return `<line x1="${PL}" y1="${yy}" x2="${W - PR}" y2="${yy}" class="gl"/><text x="2" y="${yy}" dy="3.2" class="ax ax-y">${fmt(max * f)}</text>`;
  }).join('');
  const labels = list.map((r, i) => `<text x="${x(i).toFixed(1)}" y="${H - 6}" class="ax">${esc(String(r.month).slice(5))}月</text>`).join('');
  mount(el, `<svg viewBox="0 0 ${W} ${H}" class="chart-w">${grid}${line('expense', '#f97316')}${line('income', '#16a34a')}${labels}</svg>
    <div class="hint">橙＝支出 绿＝收入 · 近 ${list.length} 个月</div>`);
}

/** 横向条（账户余额 / 分类排行）。items: [{key|account, cents, color}] */
export function hbars(el, items, opts = {}) {
  const list = (items || []).filter(Boolean).slice(0, opts.max || 12);
  if (!list.length) return mount(el, '', opts.empty || '暂无数据');
  const max = Math.max(1, ...list.map((x) => Math.abs(Number(x.cents) || 0)));
  const name = (x) => x.key || x.account || x.tag || '未命名';
  const rows = list.map((x, i) => {
    const v = Number(x.cents) || 0;
    const w = Math.abs(v) / max * 100;
    // 负余额（刷爆信用卡/透支）用红色 + 前置减号：`${金额}−` 这种后缀写法会被读成文本截断
    const color = v < 0 ? '#ef4444' : (x.color || colorAt(i));
    return `<div class="hb"><span class="hn" title="${esc(name(x))}">${esc(name(x))}</span>
      <span class="ht"><i style="width:${w.toFixed(1)}%;background:${esc(color)}"></i></span>
      <span class="hv${v < 0 ? ' neg' : ''}">${v < 0 ? '-' : ''}${fmt(Math.abs(v))}</span></div>`;
  }).join('');
  mount(el, `<div class="hb-list">${rows}</div>`);
}

/** 预算进度条。rows: [{category, limit, used, ratio, over, warn}] */
export function budgetBars(el, rows, opts = {}) {
  const list = (rows || []).filter((r) => r);
  if (!list.length) return mount(el, '', opts.empty || '还没设预算，去「设置 · 预算」加一条');
  const body = list.map((r) => {
    const pct = Math.min(100, Math.round((r.ratio || 0) * 100));
    const cls = r.over ? 'over' : (r.warn ? 'warn' : '');
    return `<div class="bg">
      <div class="bgh"><span>${esc(r.category)}</span>
        <span class="bgv">${fmt(r.used)} / ${fmt(r.limit)}${r.over ? ' · 超 ' + fmt(r.used - r.limit) : ''}</span></div>
      <div class="bgt"><i class="${cls}" style="width:${pct}%"></i></div>
    </div>`;
  }).join('');
  mount(el, `<div class="bg-list">${body}</div>`);
}

/** 迷你 sparkline（KPI 卡里用）。values: number[] */
export function spark(el, values, opts = {}) {
  const list = (values || []).map(Number).filter((v) => Number.isFinite(v));
  if (list.length < 2) { if (el) el.innerHTML = ''; return; }
  const W = 96, H = 26, max = Math.max(...list), min = Math.min(...list);
  const span = max - min || 1;
  const pts = list.map((v, i) => `${(i * W / (list.length - 1)).toFixed(1)},${(H - 2 - ((v - min) / span) * (H - 4)).toFixed(1)}`).join(' ');
  if (el) el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="spark"><polyline points="${pts}" fill="none" stroke="${opts.color || '#7ea0ff'}" stroke-width="1.6"/></svg>`;
}

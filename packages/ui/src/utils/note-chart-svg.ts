/**
 * 笔记 / 对话里的统计图表渲染（单图多系列，纯 SVG，零图表库依赖）。
 *
 * AntV Infographic 的 chart-line / chart-column / chart-pie 结构只消费单条
 * `items` 数组（见 designs/structures/chart-line.js），无法在同一张图画多条线；
 * 且 chart-pie-donut 模板固定为环形。这里沿用其色板与视觉语言（细网格、
 * 平滑曲线 + 淡面积、圆角柱、清晰图例），产出一张支持多系列的干净 SVG。
 *
 * 纯函数、零 DOM 依赖，供组件与单测共用；所有文本经 XML 转义。
 */
import {
  parseNoteCellNumber,
  type NoteTableData,
} from './note-table-block';

export const NOTE_CHART_PALETTE = ['#3f8a67', '#4e88c7', '#d69a3a', '#9d6bb5', '#d16b6b', '#4aa8a0'];

export type NoteChartSeries = {
  col: number;
  name: string;
  values: Array<number | null>;
};

export type NoteChartModel = {
  labels: string[];
  series: NoteChartSeries[];
  pieIndex: number;
  pieValues: Array<{ label: string; value: number; col: number }>;
};

function clean(value: unknown, fallback: string): string {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim() || fallback;
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c] as string);
}

function n(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** 把表格数据整理成绘图模型：首列为类别，其余有数值的列都是系列 */
export function buildNoteChartModel(data: NoteTableData): NoteChartModel {
  const labels = data.rows.map((r, i) => clean(r[0], `项 ${i + 1}`));
  const series: NoteChartSeries[] = data.columns
    .map((name, ci) => ({
      col: ci,
      name: clean(name, `系列 ${ci}`),
      values: data.rows.map((r) => parseNoteCellNumber(r[ci] ?? '')),
    }))
    .filter((s) => s.col > 0 && s.values.some((v) => v !== null))
    .slice(0, 6);
  const firstNumeric = series[0]?.col ?? 1;
  const pieIndex = data.pieSeries && series.some((s) => s.col === data.pieSeries)
    ? data.pieSeries
    : firstNumeric;
  const pieSeries = series.find((s) => s.col === pieIndex);
  const pieValues = (pieSeries ? labels.map((label, i) => ({
    label,
    value: pieSeries.values[i] ?? 0,
    col: pieSeries.col,
  })) : []).filter((d) => d.value > 0);
  return { labels, series, pieIndex, pieValues };
}

function legend(series: NoteChartSeries[], y: number): string {
  return series.map((s, i) => {
    const x = 40 + i * 98;
    const color = NOTE_CHART_PALETTE[i % NOTE_CHART_PALETTE.length];
    return `<rect x="${x}" y="${y - 7}" width="9" height="9" rx="2" fill="${color}"/>`
      + `<text x="${x + 14}" y="${y + 1}" font-size="10.5" fill="#64748b">${esc(s.name.slice(0, 8))}</text>`;
  }).join('');
}

function cartesian(data: NoteTableData, model: NoteChartModel, isBar: boolean): string {
  const W = 460;
  const H = 250;
  const pad = { l: 38, r: 16, t: 30, b: 28 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const all = model.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  if (!all.length || !model.labels.length) return '';
  const rawMax = Math.max(...all, 0);
  const rawMin = Math.min(...all, 0);
  const yMax = rawMax > 0 ? rawMax * 1.12 : 1;
  const yMin = rawMin < 0 ? rawMin * 1.12 : 0;
  const span = yMax - yMin || 1;
  const yOf = (v: number) => pad.t + (yMax - v) / span * plotH;
  const zeroY = yOf(Math.max(yMin, 0));
  const xOf = (i: number) => pad.l + (i + 0.5) * plotW / model.labels.length;

  const grid = Array.from({ length: 5 }, (_, i) => {
    const val = yMin + span * i / 4;
    const y = yOf(val);
    return `<line x1="${pad.l}" y1="${n(y)}" x2="${W - pad.r}" y2="${n(y)}" stroke="#94a3b8" stroke-opacity="0.16"/>`
      + `<text x="${pad.l - 7}" y="${n(y + 3.5)}" text-anchor="end" font-size="9.5" fill="#94a3b8">${n(Math.round(val * 10) / 10)}</text>`;
  }).join('');

  const xLabels = model.labels.map((label, i) =>
    `<text x="${n(xOf(i))}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#64748b">${esc(label.slice(0, 6))}</text>`,
  ).join('');

  const showValues = model.labels.length * model.series.length <= 16;
  let shapes = '';

  if (isBar) {
    const groupW = plotW / model.labels.length;
    const gap = 3;
    const barW = Math.max(4, Math.min(28, (groupW - 12 - (model.series.length - 1) * gap) / model.series.length));
    const totalW = barW * model.series.length + gap * (model.series.length - 1);
    model.series.forEach((s, si) => {
      const color = NOTE_CHART_PALETTE[si % NOTE_CHART_PALETTE.length];
      s.values.forEach((v, i) => {
        if (v === null) return;
        const x = xOf(i) - totalW / 2 + si * (barW + gap);
        const y = Math.min(yOf(v), zeroY);
        const h = Math.max(1, Math.abs(yOf(v) - zeroY));
        const r = Math.min(3, barW / 3, h / 2);
        const path = `M ${n(x)} ${n(y + h)} L ${n(x)} ${n(y + r)} Q ${n(x)} ${n(y)} ${n(x + r)} ${n(y)}`
          + ` L ${n(x + barW - r)} ${n(y)} Q ${n(x + barW)} ${n(y)} ${n(x + barW)} ${n(y + r)}`
          + ` L ${n(x + barW)} ${n(y + h)} Z`;
        shapes += `<path d="${path}" fill="${color}" fill-opacity="0.9"><title>${esc(s.name)} · ${esc(model.labels[i])}: ${v}</title></path>`;
        if (showValues) shapes += `<text x="${n(x + barW / 2)}" y="${n(y - 4)}" text-anchor="middle" font-size="9" fill="${color}">${v}</text>`;
      });
    });
  } else {
    const smooth = (points: Array<{ x: number; y: number }>): string => {
      if (!points.length) return '';
      let d = `M ${n(points[0].x)} ${n(points[0].y)}`;
      for (let i = 0; i < points.length - 1; i++) {
        const p0 = points[i - 1] || points[i];
        const p1 = points[i];
        const p2 = points[i + 1];
        const p3 = points[i + 2] || p2;
        const c1x = p1.x + (p2.x - p0.x) / 6;
        const c1y = p1.y + (p2.y - p0.y) / 6;
        const c2x = p2.x - (p3.x - p1.x) / 6;
        const c2y = p2.y - (p3.y - p1.y) / 6;
        d += ` C ${n(c1x)} ${n(c1y)} ${n(c2x)} ${n(c2y)} ${n(p2.x)} ${n(p2.y)}`;
      }
      return d;
    };
    model.series.forEach((s, si) => {
      const color = NOTE_CHART_PALETTE[si % NOTE_CHART_PALETTE.length];
      // 连续段分别成线，空单元格自然断开
      let segment: Array<{ x: number; y: number }> = [];
      const flush = () => {
        if (segment.length < 2) { segment = []; return; }
        const d = smooth(segment);
        if (model.series.length === 1) {
          const gid = `ncs-area-${si}`;
          const area = `${d} L ${n(segment[segment.length - 1].x)} ${n(zeroY)} L ${n(segment[0].x)} ${n(zeroY)} Z`;
          shapes += `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">`
            + `<stop offset="0%" stop-color="${color}" stop-opacity="0.18"/>`
            + `<stop offset="100%" stop-color="${color}" stop-opacity="0.02"/></linearGradient></defs>`
            + `<path d="${area}" fill="url(#${gid})"/>`;
        }
        shapes += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
        segment = [];
      };
      s.values.forEach((v, i) => {
        if (v === null) { flush(); return; }
        const pt = { x: xOf(i), y: yOf(v) };
        segment.push(pt);
        shapes += `<circle cx="${n(pt.x)}" cy="${n(pt.y)}" r="3.4" fill="#fff" stroke="${color}" stroke-width="2">`
          + `<title>${esc(s.name)} · ${esc(model.labels[i])}: ${v}</title></circle>`;
        if (showValues) shapes += `<text x="${n(pt.x)}" y="${n(pt.y - 8)}" text-anchor="middle" font-size="9" fill="${color}">${v}</text>`;
      });
      flush();
    });
  }

  return `<svg class="ntb-svg" viewBox="0 0 ${W} ${H}" role="img" xmlns="http://www.w3.org/2000/svg">`
    + legend(model.series, 14)
    + grid
    + `<line x1="${pad.l}" y1="${n(zeroY)}" x2="${W - pad.r}" y2="${n(zeroY)}" stroke="#64748b" stroke-opacity="0.45"/>`
    + shapes
    + xLabels
    + '</svg>';
}

function polar(cx: number, cy: number, r: number, angle: number): [number, number] {
  return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
}

function pie(data: NoteTableData, model: NoteChartModel): string {
  const donut = data.chart === 'donut';
  const W = 460;
  const H = 250;
  const cx = 132;
  const cy = 130;
  const R = 84;
  const r = donut ? 48 : 0;
  const total = model.pieValues.reduce((s, d) => s + d.value, 0);
  if (!total) return '';
  let start = -Math.PI / 2;
  let arcs = '';
  let innerLabels = '';
  let legendRows = '';
  model.pieValues.forEach((d, i) => {
    const sweep = d.value / total * Math.PI * 2;
    const end = start + sweep;
    const color = NOTE_CHART_PALETTE[i % NOTE_CHART_PALETTE.length];
    const pct = Math.round(d.value / total * 1000) / 10;
    const large = sweep > Math.PI ? 1 : 0;
    const [x1, y1] = polar(cx, cy, R, start);
    const [x2, y2] = polar(cx, cy, R, end);
    if (sweep >= Math.PI * 2 - 0.0001) {
      arcs += donut
        ? `<circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="${color}" stroke-width="${R - r}"/>`
        : `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${color}"/>`;
    } else if (donut) {
      const [ix1, iy1] = polar(cx, cy, r, start);
      const [ix2, iy2] = polar(cx, cy, r, end);
      arcs += `<path d="M ${n(x1)} ${n(y1)} A ${R} ${R} 0 ${large} 1 ${n(x2)} ${n(y2)}`
        + ` L ${n(ix2)} ${n(iy2)} A ${r} ${r} 0 ${large} 0 ${n(ix1)} ${n(iy1)} Z" fill="${color}">`
        + `<title>${esc(d.label)}: ${d.value} (${pct}%)</title></path>`;
    } else {
      arcs += `<path d="M ${cx} ${cy} L ${n(x1)} ${n(y1)} A ${R} ${R} 0 ${large} 1 ${n(x2)} ${n(y2)} Z" fill="${color}">`
        + `<title>${esc(d.label)}: ${d.value} (${pct}%)</title></path>`;
    }
    if (pct >= 9) {
      const mid = start + sweep / 2;
      const [lx, ly] = polar(cx, cy, donut ? (R + r) / 2 : R * 0.66, mid);
      innerLabels += `<text x="${n(lx)}" y="${n(ly + 3)}" text-anchor="middle" font-size="10" font-weight="600" fill="#fff">${pct}%</text>`;
    }
    const ly = 52 + i * 24;
    legendRows += `<rect x="252" y="${ly - 8}" width="9" height="9" rx="2" fill="${color}"/>`
      + `<text x="266" y="${ly}" font-size="10.5" fill="#334155">${esc(d.label.slice(0, 7))}</text>`
      + `<text x="444" y="${ly}" text-anchor="end" font-size="10" fill="#64748b">${d.value} · ${pct}%</text>`;
    start = end;
  });
  const center = donut
    ? `<text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="10" fill="#94a3b8">合计</text>`
      + `<text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="14" font-weight="600" fill="#334155">${Math.round(total * 10) / 10}</text>`
    : '';
  return `<svg class="ntb-svg" viewBox="0 0 ${W} ${H}" role="img" xmlns="http://www.w3.org/2000/svg">`
    + `<desc>${esc(model.series.find((s) => s.col === model.pieIndex)?.name || '系列')}</desc>`
    + arcs + innerLabels + center + legendRows
    + '</svg>';
}

/** 产出单张干净 SVG（多系列折线 / 分组柱状 / 饼图 / 环形图） */
export function buildNoteChartSvg(data: NoteTableData): string {
  const model = buildNoteChartModel(data);
  if (data.chart === 'line') return cartesian(data, model, false);
  if (data.chart === 'bar') return cartesian(data, model, true);
  if (data.chart === 'pie' || data.chart === 'donut') return pie(data, model);
  return '';
}

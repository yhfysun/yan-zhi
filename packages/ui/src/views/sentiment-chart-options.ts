/**
 * 舆情图表 option 生成（纯函数，可单测）。
 *
 * 三张图：① 近 N 天情绪堆叠柱状图（x 日期 / y 条数）
 *        ② 情绪占比环形图（含百分比）
 *        ③ 每日积极占比折线（50% 基准线）
 *
 * ★ 不引 echarts 本体、不碰 DOM —— 只产出 EChartsOption，注册与渲染在 Sentiment.vue 里做。
 * ★ 亮/暗两套颜色显式给出：echarts 是 canvas，读不到 CSS 变量。
 */
import type { EChartsOption } from 'echarts';

export interface SentimentTrendPoint {
  date: string;
  positive: number;
  neutral: number;
  negative: number;
}

export type SentimentLabelKey = 'positive' | 'neutral' | 'negative';
export type SentimentCounts = Record<SentimentLabelKey, number>;

/** 与列表 el-tag 保持同一套语义色：积极绿 / 中性灰 / 消极红。 */
export const SENTIMENT_LABELS: Record<SentimentLabelKey, string> = {
  positive: '积极', neutral: '中性', negative: '消极',
};
export const SENTIMENT_COLORS: Record<SentimentLabelKey, string> = {
  positive: '#67c23a', neutral: '#909399', negative: '#f56c6c',
};
export const SENTIMENT_KEYS: SentimentLabelKey[] = ['positive', 'neutral', 'negative'];

interface Tokens {
  label: string;
  split: string;
  axis: string;
  tooltipBg: string;
  tooltipText: string;
  tooltipBorder: string;
}

function tokens(dark: boolean): Tokens {
  return dark
    ? { label: '#94a3b8', split: '#334155', axis: '#475569', tooltipBg: 'rgba(30,41,59,.96)', tooltipText: '#e2e8f0', tooltipBorder: '#475569' }
    : { label: '#64748b', split: '#eef2f7', axis: '#cbd5e1', tooltipBg: 'rgba(255,255,255,.98)', tooltipText: '#334155', tooltipBorder: '#e2e8f0' };
}

function tooltipBase(t: Tokens) {
  return {
    backgroundColor: t.tooltipBg,
    borderColor: t.tooltipBorder,
    borderWidth: 1,
    padding: [8, 10] as [number, number],
    textStyle: { color: t.tooltipText, fontSize: 12 },
    extraCssText: 'box-shadow: 0 8px 24px rgba(0,0,0,.12); border-radius: 8px;',
  };
}

const roundRect = { icon: 'roundRect', itemWidth: 10, itemHeight: 6, itemGap: 14 };

/** ① 近 N 天情绪堆叠柱状图：x 轴日期、y 轴条数、图例可点、tooltip 三类明细、可缩放。 */
export function buildSentimentTrendOption(points: SentimentTrendPoint[], dark = false): EChartsOption {
  const t = tokens(dark);
  const dates = points.map((p) => p.date);
  const total = (p: SentimentTrendPoint) => p.positive + p.neutral + p.negative;
  return {
    color: SENTIMENT_KEYS.map((k) => SENTIMENT_COLORS[k]),
    animationDuration: 400,
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(148,163,184,.10)' } },
      ...tooltipBase(t),
      formatter: (params: any) => {
        const list = Array.isArray(params) ? params : [params];
        const idx = Number(list[0]?.dataIndex ?? 0);
        const p = points[idx];
        if (!p) return '';
        const rows = SENTIMENT_KEYS.map((k) =>
          `<div style="display:flex;justify-content:space-between;gap:18px">` +
          `<span>${SENTIMENT_COLORS[k] ? `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${SENTIMENT_COLORS[k]};margin-right:6px"></span>` : ''}${SENTIMENT_LABELS[k]}</span>` +
          `<b>${p[k]} 条</b></div>`,
        ).join('');
        return `<div style="font-weight:600;margin-bottom:4px">${p.date}</div>${rows}` +
          `<div style="margin-top:4px;border-top:1px solid ${t.tooltipBorder};padding-top:4px">合计 <b>${total(p)} 条</b></div>`;
      },
    },
    legend: { ...roundRect, data: SENTIMENT_KEYS.map((k) => SENTIMENT_LABELS[k]), top: 0, right: 0, textStyle: { fontSize: 11, color: t.label } },
    grid: { left: 8, right: 16, top: 36, bottom: 58, containLabel: true },
    xAxis: {
      type: 'category',
      name: '日期',
      nameLocation: 'middle',
      nameGap: 30,
      nameTextStyle: { fontSize: 11, color: t.label },
      data: dates,
      axisLabel: { show: true, hideOverlap: true, rotate: dates.length > 10 ? 30 : 0, fontSize: 11, color: t.label },
      axisTick: { show: false },
      axisLine: { lineStyle: { color: t.axis } },
    },
    yAxis: {
      type: 'value',
      name: '条数',
      minInterval: 1,
      nameTextStyle: { fontSize: 11, color: t.label, align: 'left' },
      axisLabel: { fontSize: 11, color: t.label },
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: t.split, type: 'dashed' } },
    },
    dataZoom: [
      { type: 'inside', filterMode: 'none', zoomOnMouseWheel: true, moveOnMouseMove: true },
      { type: 'slider', height: 18, bottom: 8, borderColor: t.axis, fillerColor: 'rgba(64,158,255,.12)', handleStyle: { color: '#409eff' }, textStyle: { fontSize: 10, color: t.label } },
    ],
    series: SENTIMENT_KEYS.map((k) => ({
      name: SENTIMENT_LABELS[k],
      type: 'bar' as const,
      stack: 'sentiment',
      barMaxWidth: 34,
      emphasis: { focus: 'series' as const },
      data: points.map((p) => p[k]),
    })),
  };
}

/** ② 情绪占比：环形图，标签带数量与百分比。 */
export function buildSentimentDistributionOption(counts: SentimentCounts, dark = false): EChartsOption {
  const t = tokens(dark);
  const values = SENTIMENT_KEYS.map((k) => counts[k] || 0);
  const total = values.reduce((a, b) => a + b, 0);
  return {
    color: SENTIMENT_KEYS.map((k) => SENTIMENT_COLORS[k]),
    tooltip: {
      trigger: 'item',
      ...tooltipBase(t),
      formatter: (p: any) => {
        const v = Number(p?.value) || 0;
        return `${p?.name ?? ''}<br/><b>${v} 条 · ${total ? ((v / total) * 100).toFixed(1) : '0.0'}%</b>`;
      },
    },
    legend: { ...roundRect, bottom: 0, textStyle: { fontSize: 11, color: t.label } },
    graphic: (total
      ? [{
          type: 'text' as const, left: 'center', top: '40%',
          style: { text: `${total}`, fill: t.tooltipText, fontSize: 24, fontWeight: 700 as const, textAlign: 'center' as const },
        }, {
          type: 'text' as const, left: 'center', top: '52%',
          style: { text: '总计条数', fill: t.label, fontSize: 11, textAlign: 'center' as const },
        }]
      : []) as EChartsOption['graphic'],
    series: [{
      type: 'pie',
      radius: ['46%', '68%'],
      center: ['50%', '46%'],
      avoidLabelOverlap: true,
      minAngle: 2,
      itemStyle: { borderColor: dark ? '#1e293b' : '#fff', borderWidth: 2, borderRadius: 3 },
      label: {
        show: true,
        formatter: (p: any) => {
          const v = Number(p?.value) || 0;
          return `${p?.name ?? ''} ${v} 条\n${total ? ((v / total) * 100).toFixed(1) : '0.0'}%`;
        },
        fontSize: 11,
        color: t.label,
        lineHeight: 15,
      },
      labelLine: { length: 8, length2: 6, lineStyle: { color: t.axis } },
      data: SENTIMENT_KEYS.map((k) => ({ name: SENTIMENT_LABELS[k], value: counts[k] || 0 })),
    }],
  };
}

/** ③ 每日积极占比走势：0~100% y 轴 + 50% 基准线，直观看出情绪翻转。 */
export function buildSentimentRateOption(points: SentimentTrendPoint[], dark = false): EChartsOption {
  const t = tokens(dark);
  const rates = points.map((p) => {
    const total = p.positive + p.neutral + p.negative;
    return total ? Number((((p.positive - p.negative) / total + 1) / 2 * 100).toFixed(1)) : 50;
  });
  return {
    color: ['#409eff'],
    tooltip: {
      trigger: 'axis',
      ...tooltipBase(t),
      formatter: (params: any) => {
        const list = Array.isArray(params) ? params : [params];
        const idx = Number(list[0]?.dataIndex ?? 0);
        const p = points[idx];
        if (!p) return '';
        const total = p.positive + p.neutral + p.negative;
        return `${p.date}<br/>积极倾向 <b>${rates[idx]}%</b><br/>` +
          `<span style="color:#64748b">积极 ${p.positive} · 中性 ${p.neutral} · 消极 ${p.negative}（共 ${total} 条）</span>`;
      },
    },
    grid: { left: 8, right: 16, top: 28, bottom: 30, containLabel: true },
    xAxis: {
      type: 'category',
      name: '日期',
      nameLocation: 'end',
      data: points.map((p) => p.date),
      boundaryGap: false,
      axisLabel: { hideOverlap: true, rotate: points.length > 10 ? 30 : 0, fontSize: 11, color: t.label },
      axisTick: { show: false },
      axisLine: { lineStyle: { color: t.axis } },
    },
    yAxis: {
      type: 'value',
      name: '积极倾向（%）',
      min: 0, max: 100, interval: 25,
      nameTextStyle: { fontSize: 11, color: t.label, align: 'left' },
      axisLabel: { formatter: '{value}%', fontSize: 11, color: t.label },
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: t.split, type: 'dashed' } },
    },
    series: [{
      name: '积极倾向',
      type: 'line',
      smooth: 0.25,
      showSymbol: points.length <= 40,
      symbolSize: 6,
      connectNulls: true,
      data: rates,
      lineStyle: { width: 2, color: '#409eff' },
      areaStyle: { opacity: 0.12, color: '#409eff' },
      markLine: {
        silent: true,
        symbol: 'none',
        label: { formatter: '中性线 50%', fontSize: 10, color: t.label, position: 'insideEndTop' },
        lineStyle: { color: '#e6a23c', type: 'dashed', width: 1 },
        data: [{ yAxis: 50 }],
      },
    }],
  };
}

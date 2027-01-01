/**
 * 笔记可编辑表格 / 统计图表块（2027-01-01）。
 *
 * ` ```chart ` 围栏只是存储格式，永不暴露给用户编辑：
 * - 编辑器把围栏切成独立的「表格/图表」块，单元格直接改字改数值；
 * - 切换折线 / 柱状 / 饼图时直接复用同一张表的数据，改数值即刷新图表；
 * - 图表用仓库已有的 AntV Infographic（SVG 信息图，不引 ECharts）渲染；
 * - 序列化回同一份 markdown，刷新 / 切文档不丢数据。
 *
 * 纯函数、零 DOM / 零图表库依赖，供组件与单测共用。
 */
export type NoteChartKind = 'table' | 'line' | 'bar' | 'pie';

export type NoteTableData = {
  chart: NoteChartKind;
  columns: string[];
  rows: string[][];
};

export const NOTE_CHART_KINDS: NoteChartKind[] = ['table', 'line', 'bar', 'pie'];

export const NOTE_CHART_LABELS: Record<NoteChartKind, string> = {
  table: '表格',
  line: '折线',
  bar: '柱状',
  pie: '饼图',
};

/** 统计图表默认用中性演示数值，方便用户直接改数字，不使用真实业务数据 */
const DEMO_COLUMNS = ['类别', '系列 1', '系列 2'];
const DEMO_ROWS = [['甲', '12', '8'], ['乙', '19', '14'], ['丙', '15', '22']];

export function makeNoteTableData(chart: NoteChartKind = 'table'): NoteTableData {
  if (chart === 'table') {
    return {
      chart,
      columns: ['列 1', '列 2', '列 3'],
      rows: [['', '', ''], ['', '', '']],
    };
  }
  return {
    chart,
    columns: [...DEMO_COLUMNS],
    rows: DEMO_ROWS.map((r) => [...r]),
  };
}

/** 生成可插入文档正文的 ```chart 围栏片段 */
export function makeNoteTableFence(chart: NoteChartKind = 'table'): string {
  return `\n\`\`\`chart\n${serializeNoteTableData(makeNoteTableData(chart))}\n\`\`\`\n`;
}

export function serializeNoteTableData(data: NoteTableData): string {
  return JSON.stringify({
    chart: NOTE_CHART_KINDS.includes(data.chart) ? data.chart : 'table',
    columns: data.columns,
    rows: data.rows,
  });
}

/** 解析围栏内容；坏数据退化为默认表格，绝不把异常带进渲染 */
export function parseNoteTableData(raw: string): NoteTableData {
  try {
    const obj = JSON.parse(String(raw || ''));
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.columns) || !Array.isArray(obj.rows)) {
      return makeNoteTableData('table');
    }
    const columns = obj.columns.map((c: unknown) => String(c ?? ''));
    const rows = obj.rows.map((r: unknown) =>
      Array.isArray(r) ? columns.map((_: unknown, i: number) => String(r[i] ?? '')) : columns.map(() => ''),
    );
    const chart: NoteChartKind = NOTE_CHART_KINDS.includes(obj.chart) ? obj.chart : 'table';
    return { chart, columns: columns.length ? columns : ['列 1'], rows: rows.length ? rows : [columns.map(() => '')] };
  } catch {
    return makeNoteTableData('table');
  }
}

export function addNoteRow(data: NoteTableData): NoteTableData {
  return { ...data, rows: [...data.rows, data.columns.map(() => '')] };
}

export function addNoteColumn(data: NoteTableData): NoteTableData {
  const idx = data.columns.length + 1;
  return {
    ...data,
    columns: [...data.columns, `列 ${idx}`],
    rows: data.rows.map((r) => [...r, '']),
  };
}

export function deleteNoteRow(data: NoteTableData, index: number): NoteTableData {
  if (data.rows.length <= 1 || index < 0 || index >= data.rows.length) return data;
  return { ...data, rows: data.rows.filter((_, i) => i !== index) };
}

export function deleteNoteColumn(data: NoteTableData, index: number): NoteTableData {
  if (data.columns.length <= 1 || index < 0 || index >= data.columns.length) return data;
  return {
    ...data,
    columns: data.columns.filter((_, i) => i !== index),
    rows: data.rows.map((r) => r.filter((_, i) => i !== index)),
  };
}

export function setNoteCell(data: NoteTableData, row: number, col: number, value: string): NoteTableData {
  if (row < 0 || row >= data.rows.length || col < 0 || col >= data.columns.length) return data;
  return {
    ...data,
    rows: data.rows.map((r, i) => (i === row ? r.map((c, j) => (j === col ? value : c)) : r)),
  };
}

export function setNoteColumn(data: NoteTableData, col: number, value: string): NoteTableData {
  if (col < 0 || col >= data.columns.length) return data;
  return { ...data, columns: data.columns.map((c, i) => (i === col ? value : c)) };
}

export function setNoteChartKind(data: NoteTableData, chart: NoteChartKind): NoteTableData {
  return NOTE_CHART_KINDS.includes(chart) ? { ...data, chart } : data;
}

/** 单元格转数值：容忍千分位逗号、货币符号与百分号；空/非数字返回 null */
export function parseNoteCellNumber(value: string): number | null {
  const s = String(value ?? '').replace(/[,，\s¥$%]/g, '');
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export const NOTE_INFOGRAPHIC_PALETTE = '#3f8a67 #4e88c7 #d69a3a #9d6bb5 #d16b6b #4aa8a0';

const NOTE_INFOGRAPHIC_TEMPLATES: Record<'line' | 'bar' | 'pie', string> = {
  line: 'chart-line-plain-text',
  bar: 'chart-column-simple',
  pie: 'chart-pie-donut-plain-text',
};

/** 净化信息图语法里的单行文本，避免换行/制表破坏缩进结构 */
function cleanLabel(value: string, fallback: string): string {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim() || fallback;
}

/**
 * 把表格数据转成 AntV Infographic 语法（数组：每个数值列一张图，遵循「一图一主题」）。
 * 首列为类别标签，其余数值列为系列；饼图只取首个数值列。
 */
export function buildNoteInfographicSyntax(data: NoteTableData): string[] {
  if (data.chart === 'table' || data.columns.length < 2 || !data.rows.length) return [];
  const template = NOTE_INFOGRAPHIC_TEMPLATES[data.chart];
  if (!template) return [];
  const numericCols = data.columns
    .map((_, ci) => ci)
    .filter((ci) => ci > 0 && data.rows.some((r) => parseNoteCellNumber(r[ci] ?? '') !== null));
  const targetCols = data.chart === 'pie' ? numericCols.slice(0, 1) : numericCols.slice(0, 4);
  return targetCols.map((ci) => {
    const items = data.rows
      .map((r, ri) => {
        const value = parseNoteCellNumber(r[ci] ?? '');
        return value === null ? null : `    - label ${cleanLabel(r[0], `项 ${ri + 1}`)}\n      value ${value}`;
      })
      .filter(Boolean);
    if (!items.length) return '';
    const title = cleanLabel(data.columns[ci], `系列 ${ci}`);
    return `infographic ${template}\ndata\n  title ${title}\n  items\n${items.join('\n')}\ntheme\n  palette ${NOTE_INFOGRAPHIC_PALETTE}`;
  }).filter(Boolean);
}

const CHART_FENCE_RE = /```chart[ \t]*\r?\n([\s\S]*?)```/g;

/** 聊天消息：抽出 ```chart 围栏里的表格/图表数据，交给可编辑卡片就地渲染 */
export function extractNoteChartBlocks(markdown: string): string[] {
  const out: string[] = [];
  const src = String(markdown || '');
  CHART_FENCE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CHART_FENCE_RE.exec(src)) !== null) {
    const payload = m[1].trim();
    if (payload) out.push(payload);
  }
  return out;
}

/** 聊天消息：剥离 ```chart 围栏，避免源码裸露在正文 */
export function stripNoteChartBlocks(markdown: string): string {
  return String(markdown || '').replace(CHART_FENCE_RE, '');
}

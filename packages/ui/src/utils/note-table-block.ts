/**
 * 笔记可编辑表格 / 统计图表块（2027-01-01）。
 *
 * ` ```chart ` 围栏只是存储格式，永不暴露给用户编辑：
 * - 阅读态只呈现干净的表格或单张多系列图表，双击块才进入编辑模式；
 * - 编辑态单元格直接改字改数值，切换折线 / 柱状 / 饼图 / 环形图复用同一张表；
 * - 图表走同风格轻量 SVG（见 note-chart-svg.ts），一张图支持多条线 / 多组柱；
 * - 序列化回同一份 markdown，刷新 / 切文档不丢数据。
 *
 * 纯函数、零 DOM / 零图表库依赖，供组件与单测共用。
 */
export type NoteChartKind = 'table' | 'line' | 'bar' | 'pie' | 'donut';

export type NoteTableData = {
  chart: NoteChartKind;
  columns: string[];
  rows: string[][];
  /** 饼图 / 环形图当前展示的数值列索引（>=1），多列可切换 */
  pieSeries?: number;
};

export const NOTE_CHART_KINDS: NoteChartKind[] = ['table', 'line', 'bar', 'pie', 'donut'];

export const NOTE_CHART_LABELS: Record<NoteChartKind, string> = {
  table: '表格',
  line: '折线',
  bar: '柱状',
  pie: '饼图',
  donut: '环形图',
};

/** 插入菜单用完整名称（折线图 / 柱状图 / 饼图 / 环形图），避免「饼图图」 */
export function noteChartMenuLabel(kind: NoteChartKind): string {
  const label = NOTE_CHART_LABELS[kind];
  return label.endsWith('图') ? label : `${label}图`;
}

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
    ...(data.pieSeries ? { pieSeries: data.pieSeries } : {}),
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
    const pieSeries = Number.isInteger(obj.pieSeries) && obj.pieSeries >= 1 ? obj.pieSeries : undefined;
    return {
      chart,
      columns: columns.length ? columns : ['列 1'],
      rows: rows.length ? rows : [columns.map(() => '')],
      ...(pieSeries ? { pieSeries } : {}),
    };
  } catch {
    return makeNoteTableData('table');
  }
}

export function setNotePieSeries(data: NoteTableData, col: number): NoteTableData {
  return { ...data, pieSeries: col };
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

// 页面数据集服务（2026-12-19）。
//
// 把"爬取/手动/运行快照"的多行结构数据沉淀成可查询、可分页、可增量追加的一等实体。
// 设计见 页面资产-数据集聚合-...-方案-2026-12-19.md。
// 分页口径复用 services/tablePaging.ts（服务端 total 权威），与前端一致，避免整页重复。
import { createHash } from 'node:crypto';
import { v4 as uuid } from 'uuid';
import { PAGE_DATASET_DDL, PAGE_DATASET_ROW_DDL } from '@yan-zhi/core';
import { db } from '../db.js';
import { buildPagination, resolvePageParams } from './tablePaging.js';

export type DatasetSourceKind = 'browser' | 'manual' | 'run' | 'import';
export type DatasetColumnType = 'text' | 'number' | 'date';

export interface DatasetColumn {
  key: string;
  label?: string;
  type?: DatasetColumnType;
  masked?: boolean;
  primary?: boolean;   // 作为去重键（appendRows 幂等）
}

export interface DatasetMeta {
  id: string;
  userId: string | null;
  title: string;
  sourceKind: DatasetSourceKind;
  originAssetId?: string | null;
  originOperationId?: string | null;
  url?: string | null;
  columns: DatasetColumn[];
  rowCount: number;
  tags: string[];
  maxRows: number;
  createdAt: number;
  updatedAt: number;
}

export interface CreateDatasetInput {
  title: string;
  columns: DatasetColumn[];
  sourceKind?: DatasetSourceKind;
  originAssetId?: string | null;
  originOperationId?: string | null;
  url?: string | null;
  tags?: string[];
  maxRows?: number;
  rows?: Array<Record<string, unknown>>;
}

export interface AppendResult { added: number; skipped: number; dropped: number; total: number }

let ready = false;

export function ensureDatasetsSchema(): void {
  if (ready) return;
  db.exec(PAGE_DATASET_DDL);
  db.exec(PAGE_DATASET_ROW_DDL);
  ready = true;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

function rowToMeta(row: any): DatasetMeta {
  return {
    id: String(row.id),
    userId: row.user_id == null ? null : String(row.user_id),
    title: String(row.title || ''),
    sourceKind: String(row.source_kind || 'browser') as DatasetSourceKind,
    originAssetId: row.origin_asset_id == null ? null : String(row.origin_asset_id),
    originOperationId: row.origin_operation_id == null ? null : String(row.origin_operation_id),
    url: row.url == null ? null : String(row.url),
    columns: parseJson<DatasetColumn[]>(row.columns_json, []),
    rowCount: Number(row.row_count || 0),
    tags: parseJson<string[]>(row.tags_json, []),
    maxRows: Number(row.max_rows || 5000),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

function normalizeColumns(cols: unknown): DatasetColumn[] {
  if (!Array.isArray(cols)) return [];
  const out: DatasetColumn[] = [];
  const seen = new Set<string>();
  for (const c of cols) {
    const key = String((c as any)?.key || '').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      label: (c as any).label ? String((c as any).label) : key,
      type: (['text', 'number', 'date'].includes((c as any).type) ? (c as any).type : 'text') as DatasetColumnType,
      masked: (c as any).masked === true,
      primary: (c as any).primary === true,
    });
  }
  return out;
}

function canSee(row: any, userId: string): boolean {
  return row.user_id == null || String(row.user_id) === userId;
}

/** 归一化一行：只保留已声明列，按类型粗转（number 保留可解析数值，其余按原值字符串）。 */
function normalizeRow(columns: DatasetColumn[], raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const col of columns) {
    const v = raw?.[col.key];
    if (v === undefined || v === null) { out[col.key] = null; continue; }
    if (col.type === 'number') {
      const n = Number(v);
      out[col.key] = Number.isFinite(n) ? n : String(v);
    } else {
      out[col.key] = typeof v === 'object' ? JSON.stringify(v) : v;
    }
  }
  return out;
}

function rowHash(row: Record<string, unknown>, primary?: DatasetColumn): string {
  if (primary) return `${primary.key}=${String(row[primary.key] ?? '')}`;
  return createHash('sha1').update(JSON.stringify(row)).digest('hex');
}

export function createDataset(userId: string, input: CreateDatasetInput): DatasetMeta {
  ensureDatasetsSchema();
  const id = `pds_${uuid()}`;
  const columns = normalizeColumns(input.columns);
  if (!columns.length) throw new Error('DATASET_COLUMNS_REQUIRED: 至少需要一个列（key）');
  const title = String(input.title || '').trim();
  if (!title) throw new Error('DATASET_TITLE_REQUIRED');
  const now = Date.now();
  db.prepare(
    `INSERT INTO page_dataset
       (id, user_id, title, source_kind, origin_asset_id, origin_operation_id, url,
        columns_json, row_count, tags_json, max_rows, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?, ?,0,?,?,?,?)`,
  ).run(
    id, userId, title,
    (['browser', 'manual', 'run', 'import'].includes(String(input.sourceKind)) ? input.sourceKind : 'browser') as string,
    input.originAssetId ?? null, input.originOperationId ?? null, input.url ?? null,
    JSON.stringify(columns), '[]',
    Math.max(50, Math.floor(Number(input.maxRows) || 5000)),
    now, now,
  );
  const meta = getDatasetMeta(userId, id)!;
  if (Array.isArray(input.rows) && input.rows.length) appendRows(userId, id, input.rows);
  return getDatasetMeta(userId, id)!;
}

export function getDatasetMeta(userId: string, id: string): DatasetMeta | null {
  ensureDatasetsSchema();
  const row = db.prepare('SELECT * FROM page_dataset WHERE id = ?').get(id) as any;
  if (!row || !canSee(row, userId)) return null;
  return rowToMeta(row);
}

/** 增量追加行；主键列（primary）存在则按其去重（幂等）。返回 added/skipped/dropped/total。 */
export function appendRows(userId: string, id: string, rows: Array<Record<string, unknown>>): AppendResult {
  const meta = getDatasetMeta(userId, id);
  if (!meta) throw new Error(`DATASET_NOT_FOUND: ${id}`);
  if (!Array.isArray(rows) || !rows.length) return { added: 0, skipped: 0, dropped: 0, total: meta.rowCount };
  const primary = meta.columns.find((c) => c.primary);
  const existing = new Set<string>(
    (db.prepare(`SELECT row_json FROM page_dataset_row WHERE dataset_id = ?${primary ? '' : ' AND 1=1'}`).all(id) as any[])
      .map((r) => rowHash(normalizeRow(meta.columns, parseJson<Record<string, unknown>>(r.row_json, {})), primary)),
  );
  const maxSeq = Number((db.prepare('SELECT COALESCE(MAX(seq),0) m FROM page_dataset_row WHERE dataset_id = ?').get(id) as any).m || 0);
  let seq = maxSeq;
  let added = 0, skipped = 0;
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO page_dataset_row (id, dataset_id, seq, row_json, hash, created_at) VALUES (?,?,?,?,?,?)`,
  );
  db.transaction(() => {
    for (const rawRow of rows) {
      const norm = normalizeRow(meta.columns, rawRow || {});
      const h = rowHash(norm, primary);
      if (primary && existing.has(h)) { skipped += 1; continue; }
      existing.add(h);
      seq += 1;
      insert.run(`pdr_${uuid()}`, id, seq, JSON.stringify(norm), h, now);
      added += 1;
    }
  })();

  let dropped = 0;
  const totalNow = Number((db.prepare('SELECT COUNT(*) c FROM page_dataset_row WHERE dataset_id = ?').get(id) as any).c || 0);
  if (totalNow > meta.maxRows) {
    const over = totalNow - meta.maxRows;
    // 超上限：淘汰最旧 seq（保留最新 maxRows），明确回报丢弃数，不静默。
    db.prepare(
      `DELETE FROM page_dataset_row WHERE dataset_id = ? AND seq IN (
         SELECT seq FROM page_dataset_row WHERE dataset_id = ? ORDER BY seq ASC LIMIT ?
       )`,
    ).run(id, id, over);
    dropped = over;
  }
  const finalTotal = Number((db.prepare('SELECT COUNT(*) c FROM page_dataset_row WHERE dataset_id = ?').get(id) as any).c || 0);
  db.prepare('UPDATE page_dataset SET row_count = ?, updated_at = ? WHERE id = ?').run(finalTotal, Date.now(), id);
  return { added, skipped, dropped, total: finalTotal };
}

export interface DatasetQuery {
  page?: number;
  pageSize?: number;
  filter?: string;     // 关键字：命中任意单元格文本
  sortKey?: string;
  sortDir?: 'asc' | 'desc';
}

/** 取数据集 + 一页行（服务端 total 权威）+ 分页状态。 */
export function getDatasetPage(userId: string, id: string, q: DatasetQuery = {}) {
  const meta = getDatasetMeta(userId, id);
  if (!meta) throw new Error(`DATASET_NOT_FOUND: ${id}`);
  const { page, pageSize, offset } = resolvePageParams(q.page, q.pageSize);
  const filter = String(q.filter || '').trim().toLowerCase();

  const total = filter
    ? Number((db.prepare(
        `SELECT COUNT(*) c FROM page_dataset_row WHERE dataset_id = ? AND LOWER(row_json) LIKE ?`,
      ).get(id, `%${filter.replace(/[%_]/g, (m) => '\\' + m)}%`) as any).c || 0)
    : meta.rowCount;

  const sortCol = meta.columns.find((c) => c.key === q.sortKey && /^[A-Za-z0-9_]+$/.test(c.key));
  let orderBy = 'ORDER BY seq ASC';
  if (sortCol) {
    const dir = q.sortDir === 'desc' ? 'DESC' : 'ASC';
    // json_extract 路径：'$."key"'（key 已白名单）。数值列按 REAL 排；NULL 恒排最后。
    const path = `'$."${sortCol.key}"'`;
    const valExpr = sortCol.type === 'number' ? `CAST(json_extract(row_json, ${path}) AS REAL)` : `json_extract(row_json, ${path})`;
    orderBy = `ORDER BY CASE WHEN json_extract(row_json, ${path}) IS NULL THEN 1 ELSE 0 END, ${valExpr} ${dir}${sortCol.type === 'number' ? '' : ' COLLATE NOCASE'}, seq ASC`;
  }

  const whereSql = filter
    ? `dataset_id = ? AND LOWER(row_json) LIKE ?`
    : `dataset_id = ?`;
  const whereArgs = filter ? [id, `%${filter.replace(/[%_]/g, (m) => '\\' + m)}%`] : [id];
  const rows = (db.prepare(
    `SELECT row_json FROM page_dataset_row WHERE ${whereSql} ${orderBy} LIMIT ? OFFSET ?`,
  ).all(...whereArgs, pageSize, offset) as any[]).map((r) => {
    const obj = parseJson<Record<string, unknown>>(r.row_json, {});
    for (const c of meta.columns) if (c.masked && obj[c.key] != null) obj[c.key] = '***';
    return obj;
  });

  return {
    meta: { ...meta, rowCount: total, columns: meta.columns },
    rows,
    pagination: buildPagination(total, page, pageSize),
  };
}

export interface ListDatasetsResult {
  data: DatasetMeta[];
  pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

export function listDatasets(userId: string, opts: { query?: string; sourceKind?: string; page?: number; pageSize?: number } = {}): ListDatasetsResult {
  ensureDatasetsSchema();
  const { page, pageSize, offset } = resolvePageParams(opts.page || 1, opts.pageSize || 50, 200);
  const q = String(opts.query || '').trim().toLowerCase();
  const all = (db.prepare(
    `SELECT * FROM page_dataset WHERE user_id IS NULL OR user_id = ? ORDER BY updated_at DESC`,
  ).all(userId) as any[])
    .filter((row) => canSee(row, userId))
    .filter((row) => !opts.sourceKind || String(row.source_kind) === opts.sourceKind)
    .filter((row) => {
      if (!q) return true;
      return String(row.title).toLowerCase().includes(q)
        || String(row.url || '').toLowerCase().includes(q)
        || parseJson<string[]>(row.tags_json, []).some((t) => t.toLowerCase().includes(q));
    });
  const totalItems = all.length;
  return {
    data: all.slice(offset, offset + pageSize).map(rowToMeta),
    pagination: { page, pageSize, totalItems, totalPages: Math.max(1, Math.ceil(totalItems / pageSize)) },
  };
}

/** 从某次 page_asset_run 的结果固化成数据集（桥接，不重复抓取）。 */
export function datasetFromRun(
  userId: string,
  run: { id: string; assetId: string; result: unknown; url?: string },
  meta: { title?: string; columns?: DatasetColumn[] } = {},
): DatasetMeta {
  ensureDatasetsSchema();
  const parsed = typeof run.result === 'string' ? parseJson<any>(run.result, null) : run.result;
  let columns: DatasetColumn[] = meta.columns || [];
  let rows: Array<Record<string, unknown>> = [];
  if (Array.isArray(parsed)) {
    rows = parsed.filter((r) => r && typeof r === 'object');
    if (!columns.length) columns = Object.keys(rows[0] || {}).map((key) => ({ key, label: key }));
  } else if (parsed && Array.isArray(parsed.columns) && Array.isArray(parsed.rows)) {
    columns = parsed.columns.map((key: unknown) => ({ key: String(key), label: String(key) }));
    rows = parsed.rows.map((r: unknown[]) => Object.fromEntries(columns.map((c, i) => [c.key, (r as unknown[])[i]])));
  } else if (parsed && typeof parsed === 'object') {
    rows = [parsed];
    if (!columns.length) columns = Object.keys(parsed).map((key) => ({ key, label: key }));
  }
  if (!columns.length) throw new Error('DATASET_EMPTY_RESULT: 该运行结果无法解析为表格行');
  return createDataset(userId, {
    title: meta.title || `运行结果 ${run.id}`,
    columns,
    sourceKind: 'run',
    originAssetId: run.assetId,
    url: run.url ?? null,
    rows,
  });
}

export function deleteDataset(userId: string, id: string): void {
  ensureDatasetsSchema();
  const meta = getDatasetMeta(userId, id);
  if (!meta) throw new Error(`DATASET_NOT_FOUND: ${id}`);
  if (meta.userId !== userId) throw new Error(`DATASET_READ_ONLY: ${id} 非本人数据集`);
  db.prepare('DELETE FROM page_dataset_row WHERE dataset_id = ?').run(id);
  db.prepare('DELETE FROM page_dataset WHERE id = ?').run(id);
}

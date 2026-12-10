// 智造设计 · 户型资源库（SQLite 存储 + 检索）。
//
// 约定：
//   - 入库内容是"房间关系图"（graph_json），不存墙顶点；套用后仍走轮廓拉伸与江西规则检查。
//   - source_json 必须含授权字段（shared 层 validateDesignFloorplanInput 强制）。
//   - 记录按 user_id 隔离；检索先在 SQL 侧做尺寸/层数粗筛，再在 JS 侧做关键词与标签精筛。

import { db } from '../db.js';
import {
  matchesDesignFloorplanQuery,
  validateDesignFloorplanInput,
  type DesignFloorplanQuery,
  type DesignFloorplanRecord,
} from '@yan-zhi/shared';

interface FloorplanRow {
  id: string;
  user_id: string;
  name: string;
  width_mm: number;
  depth_mm: number;
  floors: number;
  tags_json: string;
  source_json: string;
  graph_json: string;
  preview: string | null;
  created_at: number;
  updated_at: number;
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToRecord(row: FloorplanRow): DesignFloorplanRecord | null {
  const validation = validateDesignFloorplanInput({
    id: row.id,
    name: row.name,
    widthMm: row.width_mm,
    depthMm: row.depth_mm,
    floors: row.floors,
    tags: parseJson<string[]>(row.tags_json, []),
    source: parseJson<Record<string, unknown>>(row.source_json, {}),
    graph: parseJson<unknown>(row.graph_json, null),
    preview: row.preview ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }, row.updated_at);
  return validation.record;
}

export const BUILTIN_DESIGN_USER_ID = 'builtin';

const BUILTIN_FLOORPLAN_INPUTS = [
  {
    id: 'fp_builtin_118',
    name: '赣南 118㎡ 两层三居',
    widthMm: 12000,
    depthMm: 10500,
    floors: 2,
    tags: ['推荐', '三居', '前院'],
    source: { kind: 'manual', license: '内置演示 · 可编辑', author: '设计组', reference: '内置推荐图纸' },
    graph: {
      floors: 2,
      nodes: [
        { id: 'living', kind: 'living', name: '客厅', floor: 1, targetAreaM2: 26 },
        { id: 'dining', kind: 'dining', name: '餐厨', floor: 1, targetAreaM2: 18 },
        { id: 'kitchen', kind: 'kitchen', name: '厨房', floor: 1, targetAreaM2: 9 },
        { id: 'bath1', kind: 'bathroom', name: '一层卫', floor: 1, targetAreaM2: 5 },
        { id: 'stair', kind: 'stair', name: '楼梯', floor: 1, targetAreaM2: 6 },
        { id: 'bed1', kind: 'bedroom', name: '主卧', floor: 2, targetAreaM2: 18 },
        { id: 'bed2', kind: 'bedroom', name: '次卧', floor: 2, targetAreaM2: 14 },
        { id: 'bath2', kind: 'bathroom', name: '二层卫', floor: 2, targetAreaM2: 5 },
      ],
      edges: [
        { from: 'living', to: 'dining', relation: 'connected' },
        { from: 'dining', to: 'kitchen', relation: 'adjacent' },
        { from: 'living', to: 'stair', relation: 'adjacent' },
        { from: 'stair', to: 'bed1', relation: 'connected' },
        { from: 'stair', to: 'bed2', relation: 'connected' },
      ],
    },
  },
  {
    id: 'fp_builtin_140',
    name: '赣南 140㎡ 三层四居',
    widthMm: 13200,
    depthMm: 12000,
    floors: 3,
    tags: ['推荐', '四居', '老人房'],
    source: { kind: 'manual', license: '内置演示 · 可编辑', author: '设计组', reference: '内置推荐图纸' },
    graph: {
      floors: 3,
      nodes: [
        { id: 'living', kind: 'living', name: '堂屋', floor: 1, targetAreaM2: 28 },
        { id: 'elder', kind: 'elderBedroom', name: '老人房', floor: 1, targetAreaM2: 15 },
        { id: 'kitchen', kind: 'kitchen', name: '厨房', floor: 1, targetAreaM2: 10 },
        { id: 'stair', kind: 'stair', name: '楼梯', floor: 1, targetAreaM2: 7 },
        { id: 'bed1', kind: 'bedroom', name: '主卧', floor: 2, targetAreaM2: 20 },
        { id: 'bed2', kind: 'bedroom', name: '次卧', floor: 2, targetAreaM2: 15 },
        { id: 'bath2', kind: 'bathroom', name: '二层卫', floor: 2, targetAreaM2: 6 },
        { id: 'terrace', kind: 'terrace', name: '露台', floor: 3, targetAreaM2: 16 },
      ],
      edges: [
        { from: 'living', to: 'elder', relation: 'adjacent' },
        { from: 'living', to: 'kitchen', relation: 'connected' },
        { from: 'living', to: 'stair', relation: 'adjacent' },
        { from: 'stair', to: 'bed1', relation: 'connected' },
        { from: 'stair', to: 'bed2', relation: 'connected' },
        { from: 'stair', to: 'terrace', relation: 'connected' },
      ],
    },
  },
  {
    id: 'fp_builtin_hot_modern',
    name: '现代简约两层网红宅',
    widthMm: 12600,
    depthMm: 9800,
    floors: 2,
    tags: ['网红案例', '现代简约', '大客厅'],
    source: { kind: 'image', license: '内置演示 · 可编辑', author: '案例整理', reference: '网红案例 · 现代简约' },
    graph: {
      floors: 2,
      nodes: [
        { id: 'living', kind: 'living', name: '大客厅', floor: 1, targetAreaM2: 34 },
        { id: 'dining', kind: 'dining', name: '餐厨', floor: 1, targetAreaM2: 16 },
        { id: 'kitchen', kind: 'kitchen', name: '开放厨房', floor: 1, targetAreaM2: 8 },
        { id: 'stair', kind: 'stair', name: '楼梯', floor: 1, targetAreaM2: 7 },
        { id: 'bed1', kind: 'bedroom', name: '主卧', floor: 2, targetAreaM2: 20 },
        { id: 'bath1', kind: 'bathroom', name: '卫生间', floor: 2, targetAreaM2: 6 },
      ],
      edges: [
        { from: 'living', to: 'dining', relation: 'connected' },
        { from: 'dining', to: 'kitchen', relation: 'adjacent' },
        { from: 'living', to: 'stair', relation: 'adjacent' },
        { from: 'stair', to: 'bed1', relation: 'connected' },
      ],
    },
  },
  {
    id: 'fp_builtin_hot_courtyard',
    name: '新中式三层院落宅',
    widthMm: 12800,
    depthMm: 11200,
    floors: 3,
    tags: ['网红案例', '新中式', '院落'],
    source: { kind: 'image', license: '内置演示 · 可编辑', author: '案例整理', reference: '网红案例 · 新中式院落' },
    graph: {
      floors: 3,
      nodes: [
        { id: 'living', kind: 'living', name: '堂屋', floor: 1, targetAreaM2: 26 },
        { id: 'kitchen', kind: 'kitchen', name: '厨房', floor: 1, targetAreaM2: 10 },
        { id: 'farmTool', kind: 'farmTool', name: '农具间', floor: 1, targetAreaM2: 8 },
        { id: 'stair', kind: 'stair', name: '楼梯', floor: 1, targetAreaM2: 7 },
        { id: 'bed1', kind: 'bedroom', name: '主卧', floor: 2, targetAreaM2: 20 },
        { id: 'bed2', kind: 'bedroom', name: '次卧', floor: 2, targetAreaM2: 15 },
        { id: 'terrace', kind: 'terrace', name: '露台', floor: 3, targetAreaM2: 18 },
      ],
      edges: [
        { from: 'living', to: 'kitchen', relation: 'connected' },
        { from: 'living', to: 'farmTool', relation: 'adjacent' },
        { from: 'living', to: 'stair', relation: 'adjacent' },
        { from: 'stair', to: 'bed1', relation: 'connected' },
        { from: 'stair', to: 'bed2', relation: 'connected' },
        { from: 'stair', to: 'terrace', relation: 'connected' },
      ],
    },
  },
];

function ensureBuiltinFloorplans(): void {
  const count = db
    .prepare(`SELECT COUNT(*) AS count FROM design_floorplan_library WHERE user_id = ?`)
    .get(BUILTIN_DESIGN_USER_ID) as { count: number };
  if (count.count > 0) return;
  for (const input of BUILTIN_FLOORPLAN_INPUTS) {
    const { record } = validateDesignFloorplanInput(input, Date.now());
    if (record) writeRecord(BUILTIN_DESIGN_USER_ID, record);
  }
}

function writeRecord(userId: string, record: DesignFloorplanRecord): void {
  db.prepare(
    `INSERT INTO design_floorplan_library
       (id, user_id, name, width_mm, depth_mm, floors, tags_json, source_json, graph_json, preview, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       width_mm = excluded.width_mm,
       depth_mm = excluded.depth_mm,
       floors = excluded.floors,
       tags_json = excluded.tags_json,
       source_json = excluded.source_json,
       graph_json = excluded.graph_json,
       preview = excluded.preview,
       updated_at = excluded.updated_at`,
  ).run(
    record.id,
    userId,
    record.name,
    record.widthMm,
    record.depthMm,
    record.floors,
    JSON.stringify(record.tags),
    JSON.stringify(record.source),
    JSON.stringify(record.graph),
    record.preview ?? null,
    record.createdAt,
    record.updatedAt,
  );
}

export interface FloorplanMutationResult {
  record: DesignFloorplanRecord | null;
  issues: string[];
}

export function createFloorplan(userId: string, input: unknown): FloorplanMutationResult {
  const { record, issues } = validateDesignFloorplanInput(input);
  if (!record) return { record: null, issues: issues.length ? issues : ['户型记录校验失败'] };
  writeRecord(userId, record);
  return { record, issues: [] };
}

export function updateFloorplan(userId: string, id: string, input: unknown): FloorplanMutationResult {
  const existing = getFloorplan(userId, id);
  if (!existing) return { record: null, issues: ['户型不存在或无权限'] };

  // 局部更新：以库中现有记录为底，只覆盖本次传入的字段
  const merged = {
    name: existing.name,
    widthMm: existing.widthMm,
    depthMm: existing.depthMm,
    floors: existing.floors,
    tags: existing.tags,
    source: existing.source,
    graph: existing.graph,
    preview: existing.preview,
    ...(input && typeof input === 'object' ? input : {}),
    id,
    createdAt: existing.createdAt,
  };
  const { record, issues } = validateDesignFloorplanInput(merged);
  if (!record) return { record: null, issues: issues.length ? issues : ['户型记录校验失败'] };
  writeRecord(userId, record);
  return { record, issues: [] };
}

export function getFloorplan(userId: string, id: string): DesignFloorplanRecord | null {
  const row = db
    .prepare('SELECT * FROM design_floorplan_library WHERE id = ? AND user_id = ?')
    .get(id, userId) as FloorplanRow | undefined;
  if (!row) return null;
  return rowToRecord(row);
}

export function deleteFloorplan(userId: string, id: string): boolean {
  const info = db
    .prepare('DELETE FROM design_floorplan_library WHERE id = ? AND user_id = ?')
    .run(id, userId);
  return info.changes > 0;
}

export function listFloorplans(userId: string, query: DesignFloorplanQuery = {}): DesignFloorplanRecord[] {
  const clauses = ['user_id IN (?, ?)'];
  const params: unknown[] = [userId, BUILTIN_DESIGN_USER_ID];
  if (Number.isFinite(query.floors)) {
    clauses.push('floors = ?');
    params.push(Number(query.floors));
  }
  if (Number.isFinite(query.minWidthMm)) {
    clauses.push('width_mm >= ?');
    params.push(Number(query.minWidthMm));
  }
  if (Number.isFinite(query.maxWidthMm)) {
    clauses.push('width_mm <= ?');
    params.push(Number(query.maxWidthMm));
  }
  if (Number.isFinite(query.minDepthMm)) {
    clauses.push('depth_mm >= ?');
    params.push(Number(query.minDepthMm));
  }
  if (Number.isFinite(query.maxDepthMm)) {
    clauses.push('depth_mm <= ?');
    params.push(Number(query.maxDepthMm));
  }

  const rows = db
    .prepare(
      `SELECT * FROM design_floorplan_library WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC LIMIT 500`,
    )
    .all(...params) as FloorplanRow[];

  const records: DesignFloorplanRecord[] = [];
  for (const row of rows) {
    const record = rowToRecord(row);
    if (!record) continue; // 脏数据（历史行）跳过，不让它污染检索结果
    if (matchesDesignFloorplanQuery(record, query)) records.push(record);
  }
  return records;
}

ensureBuiltinFloorplans();

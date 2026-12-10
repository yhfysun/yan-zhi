// 智造设计 · 户型资源库记录与检索契约（服务端 SQLite 与前端检索面板共用）。
//
// 约定（交接文档第五节 5）：必须保留来源与授权字段；入库内容是"房间关系图"，
// 不直接存墙顶点，套用后仍走现有轮廓拉伸与江西规则检查。

import type { DesignRoomGraph } from './design-room-graph';
import { validateDesignRoomGraph } from './design-room-graph';

export type DesignFloorplanSourceKind = 'manual' | 'image' | 'svg' | 'import';

export interface DesignFloorplanSource {
  kind: DesignFloorplanSourceKind;
  /** 来源链接或文件标识 */
  reference?: string;
  /** 授权说明（如 CC BY / 商用授权 / 自绘） */
  license?: string;
  author?: string;
}

export interface DesignFloorplanRecord {
  id: string;
  name: string;
  widthMm: number;
  depthMm: number;
  floors: number;
  /** 功能标签，如 三居 / 老人房 / 前院 */
  tags: string[];
  source: DesignFloorplanSource;
  graph: DesignRoomGraph;
  /** 可选预览（SVG 片段或图片 data URL） */
  preview?: string;
  createdAt: number;
  updatedAt: number;
}

export interface DesignFloorplanQuery {
  keyword?: string;
  minWidthMm?: number;
  maxWidthMm?: number;
  minDepthMm?: number;
  maxDepthMm?: number;
  floors?: number;
  tags?: string[];
}

const SOURCE_KINDS = new Set<string>(['manual', 'image', 'svg', 'import']);

function positiveInt(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export interface DesignFloorplanValidation {
  record: DesignFloorplanRecord | null;
  issues: string[];
}

/** 归一化并校验入库请求体；graph 自身的问题会并入 issues */
export function validateDesignFloorplanInput(
  value: unknown,
  now: number = Date.now(),
): DesignFloorplanValidation {
  const issues: string[] = [];
  if (!value || typeof value !== 'object') {
    return { record: null, issues: ['请求体必须是对象'] };
  }
  const raw = value as Record<string, unknown>;

  const name = text(raw.name);
  if (!name) issues.push('name 不能为空');

  const widthMm = positiveInt(raw.widthMm);
  const depthMm = positiveInt(raw.depthMm);
  if (widthMm == null) issues.push('widthMm 必须是正数（毫米）');
  if (depthMm == null) issues.push('depthMm 必须是正数（毫米）');

  const rawSource = (raw.source && typeof raw.source === 'object' ? raw.source : {}) as Record<string, unknown>;
  const sourceKind = text(rawSource.kind) || 'manual';
  if (!SOURCE_KINDS.has(sourceKind)) issues.push(`source.kind 非法：${sourceKind}`);
  const license = text(rawSource.license);
  if (!license) issues.push('source.license 不能为空（来源授权必须登记）');

  const graphValidation = validateDesignRoomGraph(raw.graph);
  for (const item of graphValidation.issues) {
    if (item.severity === 'error') issues.push(`graph: ${item.message}`);
  }
  if (!graphValidation.graph) {
    return { record: null, issues };
  }

  const floors = positiveInt(raw.floors) ?? graphValidation.graph.floors;
  const tags = Array.isArray(raw.tags)
    ? Array.from(new Set(raw.tags.map((item) => text(item)).filter(Boolean)))
    : [];

  if (issues.length) return { record: null, issues };

  const record: DesignFloorplanRecord = {
    id: text(raw.id) || `fp_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    widthMm: widthMm as number,
    depthMm: depthMm as number,
    floors,
    tags,
    source: {
      kind: sourceKind as DesignFloorplanSourceKind,
      ...(text(rawSource.reference) ? { reference: text(rawSource.reference) } : {}),
      license,
      ...(text(rawSource.author) ? { author: text(rawSource.author) } : {}),
    },
    graph: graphValidation.graph,
    ...(text(raw.preview) ? { preview: text(raw.preview) } : {}),
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : now,
    updatedAt: now,
  };
  return { record, issues };
}

function inRange(value: number, min?: number, max?: number): boolean {
  if (min != null && Number.isFinite(min) && value < min) return false;
  if (max != null && Number.isFinite(max) && value > max) return false;
  return true;
}

/** 检索命中判定：关键词匹配名称/标签，尺寸与层数按区间过滤，标签要求全部命中 */
export function matchesDesignFloorplanQuery(
  record: DesignFloorplanRecord,
  query: DesignFloorplanQuery,
): boolean {
  if (query.floors != null && Number.isFinite(query.floors) && record.floors !== query.floors) {
    return false;
  }
  if (!inRange(record.widthMm, query.minWidthMm, query.maxWidthMm)) return false;
  if (!inRange(record.depthMm, query.minDepthMm, query.maxDepthMm)) return false;

  if (query.tags?.length) {
    const owned = new Set(record.tags);
    if (!query.tags.every((tag) => owned.has(tag))) return false;
  }

  const keyword = text(query.keyword);
  if (keyword) {
    const haystack = [record.name, ...record.tags, record.source.author ?? '', record.source.reference ?? '']
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(keyword.toLowerCase())) return false;
  }
  return true;
}

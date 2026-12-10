// 智造设计 · 户型推荐与需求匹配（确定性评分）。
//
// 户型库记录仍以“房间关系图”为结构化事实；这里只做匹配与排序，
// 不生成几何，也不替代江西规则和平面求解器。

import type { DesignFloorplanQuery, DesignFloorplanRecord } from './design-floorplan-library';
import { matchesDesignFloorplanQuery } from './design-floorplan-library';
import type { JiangxiRoomKind } from './jiangxi-rules';

export interface DesignFloorplanRequirement {
  keyword?: string;
  minWidthMm?: number;
  maxWidthMm?: number;
  minDepthMm?: number;
  maxDepthMm?: number;
  floors?: number;
  tags?: string[];
  /** 软条件：缺失会显示在 gaps 中，但不直接把近似方案挡掉 */
  requiredRoomKinds?: JiangxiRoomKind[];
}

export interface DesignFloorplanMatch {
  record: DesignFloorplanRecord;
  /** 0~100 的确定性评分 */
  score: number;
  reasons: string[];
  gaps: string[];
  roomCounts: Partial<Record<JiangxiRoomKind, number>>;
}

const RECOMMENDED_TAG = '推荐';
const TRENDING_TAG = '网红案例';

export function isRecommendedDesignFloorplan(record: DesignFloorplanRecord): boolean {
  return record.tags.includes(RECOMMENDED_TAG);
}

export function isTrendingDesignFloorplan(record: DesignFloorplanRecord): boolean {
  return record.tags.includes(TRENDING_TAG);
}

function inDimensionRange(
  value: number,
  min?: number,
  max?: number,
): boolean {
  return (min == null || value >= min) && (max == null || value <= max);
}

function roomCounts(record: DesignFloorplanRecord): Partial<Record<JiangxiRoomKind, number>> {
  return record.graph.nodes.reduce<Partial<Record<JiangxiRoomKind, number>>>((counts, node) => {
    counts[node.kind] = (counts[node.kind] ?? 0) + 1;
    return counts;
  }, {});
}

/** 硬条件先走既有户型库检索契约，房间功能缺失只扣分并暴露 gap。 */
export function matchDesignFloorplans(
  records: readonly DesignFloorplanRecord[],
  requirement: DesignFloorplanRequirement = {},
  limit: number = 6,
): DesignFloorplanMatch[] {
  const query: DesignFloorplanQuery = {
    ...(requirement.keyword?.trim() ? { keyword: requirement.keyword.trim() } : {}),
    ...(Number.isFinite(requirement.minWidthMm) ? { minWidthMm: requirement.minWidthMm } : {}),
    ...(Number.isFinite(requirement.maxWidthMm) ? { maxWidthMm: requirement.maxWidthMm } : {}),
    ...(Number.isFinite(requirement.minDepthMm) ? { minDepthMm: requirement.minDepthMm } : {}),
    ...(Number.isFinite(requirement.maxDepthMm) ? { maxDepthMm: requirement.maxDepthMm } : {}),
    ...(Number.isFinite(requirement.floors) ? { floors: requirement.floors } : {}),
    ...(requirement.tags?.length ? { tags: requirement.tags.filter(Boolean) } : {}),
  };

  const matches: DesignFloorplanMatch[] = [];
  for (const record of records) {
    if (!matchesDesignFloorplanQuery(record, query)) continue;
    const counts = roomCounts(record);
    const reasons: string[] = [];
    const gaps: string[] = [];
    let score = 45;

    if (Number.isFinite(requirement.floors)) {
      score += 12;
      reasons.push(`${record.floors} 层`);
    }

    const hasWidth = Number.isFinite(requirement.minWidthMm) || Number.isFinite(requirement.maxWidthMm);
    const hasDepth = Number.isFinite(requirement.minDepthMm) || Number.isFinite(requirement.maxDepthMm);
    if (hasWidth || hasDepth) {
      score += 10;
      reasons.push(`${record.widthMm} × ${record.depthMm} mm`);
    } else {
      score += 4;
    }

    const matchedTags = (requirement.tags ?? []).filter((tag) => record.tags.includes(tag));
    score += matchedTags.length * 6;
    if (matchedTags.length) reasons.push(matchedTags.join(' / '));

    const requiredKinds = requirement.requiredRoomKinds ?? [];
    for (const kind of requiredKinds) {
      const count = counts[kind] ?? 0;
      if (count > 0) {
        score += 8;
        reasons.push(`${kind} × ${count}`);
      } else {
        gaps.push(kind);
      }
    }

    if (isRecommendedDesignFloorplan(record)) score += 5;
    if (isTrendingDesignFloorplan(record)) score += 5;

    matches.push({
      record,
      score: Math.max(0, Math.min(100, Math.round(score))),
      reasons,
      gaps,
      roomCounts: counts,
    });
  }

  return matches
    .sort((a, b) => b.score - a.score || b.record.updatedAt - a.record.updatedAt || a.record.id.localeCompare(b.record.id))
    .slice(0, Math.max(0, limit));
}

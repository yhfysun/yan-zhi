// 智造设计 · 出图前质量复核（确定性质检）
//
// 设计边界（对齐调研结论，避免"误报一次就废"）：
//   · 只作用于**已建模 / AI 生成的平面墙网**（PlanWall + PlanOpening），不作用于照片/扫描件的
//     栅格链路——栅格只产出房间矩形、没有墙网，无墙可查。视觉链路的估算误差不算质检错误。
//   · 只有能 100% 判定的问题升级为 error：断口、零长线、重复线、门窗挂空墙、描摹多段线。
//     墙厚这类规范偏差一律降为 advice（"建议确认"），不阻断出图。
//   · 每条 finding 携带可跳转的对象 ID（wall / opening），供报告 → 编辑器定位使用（点击跳转是 P0 验收项）。
//
// 单位 mm，坐标与 designStudioGeometry 一致（Y 向上，轴线端点）。纯函数、无 DOM、无副作用。

import type { PlanOpening, PlanWall } from './designStudioGeometry';
import { wallLength } from './designStudioGeometry';
import { allFloorIds } from './designStudioFloors';
import { planOpenings, planWalls } from './designStudioPlanStore';

export type QualityCheckKind =
  | 'zero-length' // 零长线：长度≈0 的退化墙
  | 'duplicate-wall' // 重复线：两段墙轴线重合
  | 'opening-orphan' // 门窗挂空墙：洞口引用的墙不存在
  | 'opening-out-of-range' // 门窗越界：洞口超出所在墙范围
  | 'dangling-end' // 断口：墙端悬空，未与其它墙相接（非角点）
  | 'traced-polyline' // 描摹多段线：大量共线短段，疑似栅格描摹未合并
  | 'wall-thickness'; // 墙厚建议确认（advice）

export type QualitySeverity = 'error' | 'advice';

/** 可跳转目标：编辑器按 type+id 选中并定位。 */
export interface QualityTarget {
  type: 'wall' | 'opening';
  id: string;
}

export interface QualityFinding {
  /** 稳定 id：由检查类型 + 关联对象 id 生成，几何不变则 id 不变（叠图/缓存复用）。 */
  id: string;
  kind: QualityCheckKind;
  severity: QualitySeverity;
  floor: string;
  title: string;
  message: string;
  /** 建议改法，供 UI"怎么处理"一栏。 */
  recommendation?: string;
  /** 点击定位：至少含 1 个对象。 */
  targets: QualityTarget[];
}

export interface QualityReport {
  floor: string;
  findings: QualityFinding[];
  errorCount: number;
  adviceCount: number;
  checkedWalls: number;
  checkedOpenings: number;
}

// —— 判定阈值 ——
/** 零长线：轴线长度小于此值即判退化。 */
const ZERO_LENGTH_MM = 1;
/** 端点相接容差：墙端落在此范围内视为与其它墙相接（含对接与 T 型相接）。 */
const CONNECT_TOL_MM = 20;
/** 重复线：两轴段互相到对方线段的距离都小于此值，且投影重叠。 */
const DUP_TOL_MM = 1;
/** 描摹多段线：共线链上短于该长度的分段计数阈值。 */
const TRACE_SHORT_SEG_MM = 200;
const TRACE_SEG_COUNT = 3;
/** 门窗越界容差（与 setFloorPlan 写入校验一致，±1mm）。 */
const OPENING_RANGE_TOL_MM = 1;
/** 规范墙厚值：外墙 240 / 内墙 120，偏差超过带宽则"建议确认"。 */
const THICKNESS_BAND_MM = 20;

// —— 基础几何 ——
type Point = [number, number];

function pointSegDistance(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function wallEndpoints(w: PlanWall): [Point, Point] {
  return [[w.x1, w.y1], [w.x2, w.y2]];
}

function makeId(kind: QualityCheckKind, floor: string, ids: string[]): string {
  return `q-${kind}-${floor}-${[...ids].sort().join('_')}`;
}

/**
 * 端点是否与其它墙相接：落在任一**其它**墙的轴线上（对接 = 与端点重合，T 型 = 落在线段内部）。
 * 悬空端 = 未相接的墙端。建筑角点天然是两墙对接、不算悬空。
 */
function endpointConnected(wall: PlanWall, end: Point, others: PlanWall[]): boolean {
  for (const other of others) {
    if (other.id === wall.id) continue;
    if (wallLength(other) === 0) continue;
    const d = pointSegDistance(end, [other.x1, other.y1], [other.x2, other.y2]);
    if (d <= CONNECT_TOL_MM) return true;
  }
  return false;
}

/** 两轴段是否重合：仅当二者**共线**（同水平线或同竖直线）且沿轴有实际重叠时才算重复线。
 *  垂直相接（建筑角点、T 型）不视为重复——这是"误报一次就废"的关键防线。 */
function segmentsOverlap(a: PlanWall, b: PlanWall): boolean {
  const aHoriz = Math.abs(a.y1 - a.y2) <= DUP_TOL_MM;
  const bHoriz = Math.abs(b.y1 - b.y2) <= DUP_TOL_MM;
  const aVert = Math.abs(a.x1 - a.x2) <= DUP_TOL_MM;
  const bVert = Math.abs(b.x1 - b.x2) <= DUP_TOL_MM;
  const overlap1D = (a0: number, a1: number, b0: number, b1: number): number => {
    const lo = Math.max(Math.min(a0, a1), Math.min(b0, b1));
    const hi = Math.min(Math.max(a0, a1), Math.max(b0, b1));
    return hi - lo;
  };
  if (aHoriz && bHoriz && Math.abs(a.y1 - b.y1) <= DUP_TOL_MM) {
    return overlap1D(a.x1, a.x2, b.x1, b.x2) > DUP_TOL_MM;
  }
  if (aVert && bVert && Math.abs(a.x1 - b.x1) <= DUP_TOL_MM) {
    return overlap1D(a.y1, a.y2, b.y1, b.y2) > DUP_TOL_MM;
  }
  return false;
}

/**
 * 共线短段链：找出一组同向、首尾相接、长度都很短的墙，疑似栅格描摹未合并。
 * 仅对"全轴对齐"模型生效：同向 = 同为水平/垂直且共线（同 y 或同 x）。
 */
function detectTracedPolylines(walls: PlanWall[]): PlanWall[][] {
  const groups: PlanWall[][] = [];
  const used = new Set<string>();
  const horizontal = walls.filter((w) => Math.abs(w.y1 - w.y2) < 1 && wallLength(w) > 0 && wallLength(w) < TRACE_SHORT_SEG_MM);
  const vertical = walls.filter((w) => Math.abs(w.x1 - w.x2) < 1 && wallLength(w) > 0 && wallLength(w) < TRACE_SHORT_SEG_MM);

  const chain = (list: PlanWall[], axis: 'x' | 'y') => {
    const byLine = new Map<number, PlanWall[]>();
    for (const w of list) {
      if (used.has(w.id)) continue;
      const key = axis === 'x' ? Math.round(w.y1) : Math.round(w.x1);
      const arr = byLine.get(key) ?? [];
      arr.push(w);
      byLine.set(key, arr);
    }
    for (const arr of byLine.values()) {
      if (arr.length < TRACE_SEG_COUNT) continue;
      arr.forEach((w) => used.add(w.id));
      groups.push(arr);
    }
  };
  chain(horizontal, 'x');
  chain(vertical, 'y');
  return groups;
}

// —— 主入口：单层质检 ——
export function checkFloorQuality(
  floor: string,
  walls: PlanWall[],
  openings: PlanOpening[],
): QualityReport {
  const findings: QualityFinding[] = [];
  const wallIds = new Set(walls.map((w) => w.id));

  // 1) 零长线
  for (const w of walls) {
    if (wallLength(w) < ZERO_LENGTH_MM) {
      findings.push({
        id: makeId('zero-length', floor, [w.id]),
        kind: 'zero-length',
        severity: 'error',
        floor,
        title: '零长线',
        message: `墙 ${w.id} 长度趋近于 0（${Math.round(wallLength(w))}mm），是退化线段。`,
        recommendation: '删除该墙或把它并入相邻墙。',
        targets: [{ type: 'wall', id: w.id }],
      });
    }
  }

  // 2) 重复线（两两比较，去重成对）
  for (let i = 0; i < walls.length; i += 1) {
    for (let j = i + 1; j < walls.length; j += 1) {
      const a = walls[i];
      const b = walls[j];
      if (a.id === b.id) continue;
      if (wallLength(a) < ZERO_LENGTH_MM || wallLength(b) < ZERO_LENGTH_MM) continue;
      if (segmentsOverlap(a, b)) {
        findings.push({
          id: makeId('duplicate-wall', floor, [a.id, b.id]),
          kind: 'duplicate-wall',
          severity: 'error',
          floor,
          title: '重复线',
          message: `墙 ${a.id} 与 ${b.id} 轴线重合，存在重墙。`,
          recommendation: '保留其一，删除重复墙段。',
          targets: [{ type: 'wall', id: a.id }, { type: 'wall', id: b.id }],
        });
      }
    }
  }

  // 3) 门窗挂空墙 / 越界
  for (const o of openings) {
    const wall = walls.find((w) => w.id === o.wallId);
    if (!wall || !wallIds.has(o.wallId)) {
      findings.push({
        id: makeId('opening-orphan', floor, [o.id]),
        kind: 'opening-orphan',
        severity: 'error',
        floor,
        title: '门窗挂空墙',
        message: `门窗 ${o.code ?? o.id} 引用的墙 ${o.wallId} 不存在。`,
        recommendation: '把门窗移到有效墙体上，或补回被删的墙。',
        targets: [{ type: 'opening', id: o.id }],
      });
      continue;
    }
    const length = wallLength(wall);
    if (
      o.center - o.width / 2 < -OPENING_RANGE_TOL_MM ||
      o.center + o.width / 2 > length + OPENING_RANGE_TOL_MM
    ) {
      findings.push({
        id: makeId('opening-out-of-range', floor, [o.id]),
        kind: 'opening-out-of-range',
        severity: 'error',
        floor,
        title: '门窗越界',
        message: `门窗 ${o.code ?? o.id} 超出墙 ${wall.id} 范围（墙长 ${Math.round(length)}mm）。`,
        recommendation: '缩小门窗宽度或移动位置到墙段内。',
        targets: [{ type: 'opening', id: o.id }, { type: 'wall', id: wall.id }],
      });
    }
  }

  // 4) 断口：墙端悬空（排除零长线墙）
  const solidWalls = walls.filter((w) => wallLength(w) >= ZERO_LENGTH_MM);
  for (const w of solidWalls) {
    const [a, b] = wallEndpoints(w);
    const aConnected = endpointConnected(w, a, solidWalls);
    const bConnected = endpointConnected(w, b, solidWalls);
    if (!aConnected || !bConnected) {
      const endLabel = !aConnected && !bConnected ? '两端' : !aConnected ? '起点' : '终点';
      findings.push({
        id: makeId('dangling-end', floor, [w.id]),
        kind: 'dangling-end',
        severity: 'error',
        floor,
        title: '断口',
        message: `墙 ${w.id} 的${endLabel}悬空，未与其它墙相接。`,
        recommendation: '延长该墙与相邻墙相接，或删除多余的墙。',
        targets: [{ type: 'wall', id: w.id }],
      });
    }
  }

  // 5) 描摹多段线
  for (const group of detectTracedPolylines(solidWalls)) {
    const ids = group.map((w) => w.id);
    findings.push({
      id: makeId('traced-polyline', floor, ids),
      kind: 'traced-polyline',
      severity: 'error',
      floor,
      title: '描摹多段线',
      message: `检测到 ${group.length} 段共线短墙（${ids.slice(0, 3).join('、')}${ids.length > 3 ? ' 等' : ''}），疑似栅格描摹未合并。`,
      recommendation: '合并为一条墙线后再复核。',
      targets: ids.map((id) => ({ type: 'wall' as const, id })),
    });
  }

  // 6) 墙厚建议确认（advice，不阻断）
  for (const w of solidWalls) {
    const nominal = w.kind === 'external' ? 240 : 120;
    if (Math.abs(w.thickness - nominal) > THICKNESS_BAND_MM) {
      findings.push({
        id: makeId('wall-thickness', floor, [w.id]),
        kind: 'wall-thickness',
        severity: 'advice',
        floor,
        title: '墙厚建议确认',
        message: `墙 ${w.id} 为${w.kind === 'external' ? '外' : '内'}墙，厚度 ${w.thickness}mm，偏离常见值 ${nominal}mm。`,
        recommendation: '确认是否为设计意图（如 200/250 等特殊墙厚）；非规范值不视为错误。',
        targets: [{ type: 'wall', id: w.id }],
      });
    }
  }

  return {
    floor,
    findings,
    errorCount: findings.filter((f) => f.severity === 'error').length,
    adviceCount: findings.filter((f) => f.severity === 'advice').length,
    checkedWalls: walls.length,
    checkedOpenings: openings.length,
  };
}

/** 汇总排序：error 在前、advice 在后；同类按对象 id 稳定排序，保证快照可复现。 */
export function sortFindings(findings: QualityFinding[]): QualityFinding[] {
  const kindOrder: Record<QualityCheckKind, number> = {
    'opening-orphan': 0,
    'opening-out-of-range': 1,
    'zero-length': 2,
    'duplicate-wall': 3,
    'dangling-end': 4,
    'traced-polyline': 5,
    'wall-thickness': 6,
  };
  return [...findings].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1;
    if (a.kind !== b.kind) return kindOrder[a.kind] - kindOrder[b.kind];
    return a.id.localeCompare(b.id);
  });
}

// —— store 层：全楼层汇总 + 几何哈希缓存（只在几何变更时重跑）——

/** 当前所有楼层的质检结果。 */
export interface PlanQualityReport {
  /** 几何指纹；相同则复用缓存，不重跑。 */
  hash: string;
  floors: QualityReport[];
  findings: QualityFinding[];
  errorCount: number;
  adviceCount: number;
}

function quantize(n: number): number {
  return Math.round(n);
}

/** 由墙网 + 门窗推导几何指纹（与楼层顺序无关，只随几何变化而变）。 */
export function planGeometryHash(): string {
  const parts: string[] = [];
  for (const floor of [...allFloorIds()].sort()) {
    const walls = [...planWalls(floor)]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((w) => `${w.id}:${quantize(w.x1)},${quantize(w.y1)}-${quantize(w.x2)},${quantize(w.y2)}:${quantize(w.thickness)}:${w.kind}`);
    const openings = [...planOpenings(floor)]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((o) => `${o.id}@${o.wallId}:${quantize(o.center)}x${quantize(o.width)}`);
    parts.push(`${floor}|${walls.join(';')}|${openings.join(';')}`);
  }
  return parts.join('||');
}

let cacheHash = '';
let cacheReport: PlanQualityReport | null = null;

/** 全楼层质检；几何未变时直接复用上次结果（避免拖慢导出）。传 force 可强制重算。 */
export function checkPlanQuality(force = false): PlanQualityReport {
  const hash = planGeometryHash();
  if (!force && cacheReport && cacheHash === hash) return cacheReport;

  const floors: QualityReport[] = [];
  for (const floor of allFloorIds()) {
    const walls = planWalls(floor);
    if (!walls.length) continue;
    floors.push(checkFloorQuality(floor, walls, planOpenings(floor)));
  }
  const findings = sortFindings(floors.flatMap((r) => r.findings));
  const report: PlanQualityReport = {
    hash,
    floors,
    findings,
    errorCount: findings.filter((f) => f.severity === 'error').length,
    adviceCount: findings.filter((f) => f.severity === 'advice').length,
  };
  cacheHash = hash;
  cacheReport = report;
  return report;
}


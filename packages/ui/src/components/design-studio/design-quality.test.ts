import { describe, expect, it } from 'vitest';
import {
  checkFloorQuality,
  checkPlanQuality,
  planGeometryHash,
  sortFindings,
  type QualityFinding,
} from './design-quality';
import type { PlanOpening, PlanWall } from './designStudioGeometry';

function wall(
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  kind: 'external' | 'internal' = 'external',
  thickness = kind === 'external' ? 240 : 120,
): PlanWall {
  return { id, floor: 'floor1', x1, y1, x2, y2, kind, thickness };
}

function opening(
  id: string,
  wallId: string,
  kind: 'door' | 'window' | 'opening',
  center: number,
  width: number,
  code?: string,
): PlanOpening {
  return { id, wallId, kind, center, width, code };
}

/** 干净闭合矩形：4 外墙首尾相接，1 门在范围内 → 应无任何 error。 */
function cleanRect(): { walls: PlanWall[]; openings: PlanOpening[] } {
  return {
    walls: [
      wall('bottom', 0, 0, 10000, 0),
      wall('top', 0, 5000, 10000, 5000),
      wall('left', 0, 0, 0, 5000),
      wall('right', 10000, 0, 10000, 5000),
    ],
    openings: [opening('d1', 'bottom', 'door', 2000, 900, 'M1')],
  };
}

const kindsOf = (findings: QualityFinding[]) => findings.map((f) => f.kind);

describe('design-quality 出图前质检（纯函数，仅作用于已建模墙网）', () => {
  it('1) 干净闭合矩形：0 error、0 advice', () => {
    const { walls, openings } = cleanRect();
    const r = checkFloorQuality('floor1', walls, openings);
    expect(r.errorCount).toBe(0);
    expect(r.adviceCount).toBe(0);
    expect(r.findings).toEqual([]);
  });

  it('2) 零长线命中 error', () => {
    const { walls, openings } = cleanRect();
    walls.push(wall('tiny', 3000, 2500, 3000, 2500, 'internal'));
    const r = checkFloorQuality('floor1', walls, openings);
    expect(r.findings.some((f) => f.kind === 'zero-length' && f.severity === 'error')).toBe(true);
  });

  it('3) 重复线命中 error', () => {
    const { walls, openings } = cleanRect();
    walls.push(wall('bottom-dup', 0, 0, 10000, 0));
    const r = checkFloorQuality('floor1', walls, openings);
    const hit = r.findings.find((f) => f.kind === 'duplicate-wall');
    expect(hit).toBeTruthy();
    expect(hit?.severity).toBe('error');
    expect(hit?.targets.length).toBeGreaterThanOrEqual(2);
  });

  it('4) 门窗挂空墙命中 error 且携带 opening 目标', () => {
    const { walls } = cleanRect();
    const openings = [opening('ghost', 'no-such-wall', 'door', 1000, 900, 'M9')];
    const r = checkFloorQuality('floor1', walls, openings);
    const hit = r.findings.find((f) => f.kind === 'opening-orphan');
    expect(hit?.severity).toBe('error');
    expect(hit?.targets).toContainEqual({ type: 'opening', id: 'ghost' });
  });

  it('5) 门窗越界命中 error', () => {
    const { walls } = cleanRect();
    const openings = [opening('wide', 'bottom', 'window', 9800, 2000, 'C1')];
    const r = checkFloorQuality('floor1', walls, openings);
    expect(r.findings.some((f) => f.kind === 'opening-out-of-range')).toBe(true);
  });

  it('6) 断口：悬空墙命中 error；T 型相接不误报', () => {
    const { walls, openings } = cleanRect();
    // 一根悬空内墙（两端都不接任何墙）
    walls.push(wall('float', 3000, 2000, 6000, 2000, 'internal'));
    const r = checkFloorQuality('floor1', walls, openings);
    const dangling = r.findings.filter((f) => f.kind === 'dangling-end');
    expect(dangling.length).toBeGreaterThan(0);
    expect(dangling.some((f) => f.targets.some((t) => t.id === 'float'))).toBe(true);

    // T 型：内墙一端落在底墙轴线上、一端接顶墙 → 不应因该端判悬空
    const tWalls = [...cleanRect().walls, wall('stub', 0, 0, 0, 0), wall('t', 5000, 0, 5000, 5000, 'internal')];
    const tReport = checkFloorQuality('floor1', tWalls, cleanRect().openings);
    const tDangling = tReport.findings.filter((f) => f.kind === 'dangling-end' && f.targets.some((x) => x.id === 't'));
    expect(tDangling.length).toBe(0);
    void openings;
  });

  it('7) 描摹多段线：3 段共线短墙命中 error', () => {
    const walls = [
      wall('seg1', 0, 0, 150, 0, 'internal'),
      wall('seg2', 150, 0, 300, 0, 'internal'),
      wall('seg3', 300, 0, 450, 0, 'internal'),
    ];
    const r = checkFloorQuality('floor1', walls, []);
    const hit = r.findings.find((f) => f.kind === 'traced-polyline');
    expect(hit?.severity).toBe('error');
    expect(hit?.targets.length).toBe(3);
  });

  it('8) 墙厚为 advice 不阻断；排序 error 在前；id 稳定可复现', () => {
    const { walls, openings } = cleanRect();
    walls.push(wall('odd', 0, 2500, 10000, 2500, 'internal', 300));
    const r = checkFloorQuality('floor1', walls, openings);
    const thick = r.findings.find((f) => f.kind === 'wall-thickness');
    expect(thick?.severity).toBe('advice');
    // 300mm 内墙：两端接 left/right → 不应报断口
    expect(r.findings.some((f) => f.kind === 'dangling-end' && f.targets.some((t) => t.id === 'odd'))).toBe(false);

    const sorted = sortFindings(r.findings);
    const firstAdvice = sorted.findIndex((f) => f.severity === 'advice');
    const lastError = sorted.map((f) => f.severity).lastIndexOf('error');
    expect(firstAdvice).toBeGreaterThan(lastError);

    // 同输入两次质检 finding id 完全一致（叠图/缓存可复用）
    const again = sortFindings(checkFloorQuality('floor1', walls, openings).findings);
    expect(again.map((f) => f.id)).toEqual(sorted.map((f) => f.id));
  });

  it('store 汇总：几何哈希稳定 + checkPlanQuality 复用缓存', () => {
    const h1 = planGeometryHash();
    const h2 = planGeometryHash();
    expect(h1).toBe(h2);
    const report = checkPlanQuality();
    expect(Array.isArray(report.floors)).toBe(true);
    expect(report.findings).toEqual(sortFindings(report.findings));
    // 未改几何 → 同 hash、命中缓存返回同对象
    expect(checkPlanQuality().hash).toBe(report.hash);
  });
});

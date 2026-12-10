import { describe, expect, it } from 'vitest';
import { buildSitePlan, sitePlanHasError, type SitePlanInput, type SiteRect } from './design-site-plan';

const USES = {
  wallHeightMm: 1800,
  supportsParking: true,
  supportsFarmEquipment: true,
  supportsDrying: true,
  supportsVegetableGarden: true,
};

/** 用地宽裕：前院足以放停车 + 晒谷 + 活动场地，后院足以放菜园 + 农具 */
const ROOMY: SitePlanInput = {
  landType: 'villageVacant',
  plotWidthMm: 20000,
  plotDepthMm: 19000,
  buildingWidthMm: 12000,
  buildingDepthMm: 7000,
  floors: 2,
  courtyard: USES,
};

/** 应用默认基地：建筑覆盖率近 8 成，前院放不下是真实结果，不应伪造分区 */
const TIGHT: SitePlanInput = {
  landType: 'villageVacant',
  plotWidthMm: 17000,
  plotDepthMm: 10500,
  buildingWidthMm: 13600,
  buildingDepthMm: 8400,
  floors: 2,
  courtyard: USES,
};

function overlaps(a: SiteRect, b: SiteRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function inside(inner: SiteRect, outer: SiteRect): boolean {
  return (
    inner.x >= outer.x - 1 &&
    inner.y >= outer.y - 1 &&
    inner.x + inner.w <= outer.x + outer.w + 1 &&
    inner.y + inner.h <= outer.y + outer.h + 1
  );
}

function pointInsidePolygon(
  point: { x: number; y: number },
  polygon: Array<{ x: number; y: number }>,
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    const intersects = (a.y > point.y) !== (b.y > point.y)
      && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** 分区自洽不变量：不越界、不压建筑、有效分区互不重叠、面积已计算 */
function expectSelfConsistent(plan: ReturnType<typeof buildSitePlan>) {
  const active = plan.zones.filter((z) => z.areaM2 > 0);
  for (const zone of active) {
    expect(inside(zone, plan.plot), `zone ${zone.id} 越界`).toBe(true);
    expect(overlaps(zone, plan.building), `zone ${zone.id} 压建筑`).toBe(false);
    expect(Number.isFinite(zone.areaM2), `zone ${zone.id} 缺面积`).toBe(true);
  }
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      expect(
        overlaps(active[i], active[j]),
        `${active[i].id} 与 ${active[j].id} 重叠`,
      ).toBe(false);
    }
  }
  // 分区总面积不超过基地（侧通道含前后角，与入户带有共享边界但不共享面积）
  const sum = active.reduce((acc, z) => acc + z.areaM2, 0);
  expect(sum).toBeLessThanOrEqual(plan.metrics.plotAreaM2 + 0.5);
}

describe('总平面几何 buildSitePlan', () => {
  it('宽裕基地：停车/晒谷/前院/菜园/农具/侧通道齐全且无阻断错误', () => {
    const plan = buildSitePlan(ROOMY);
    expectSelfConsistent(plan);
    expect(sitePlanHasError(plan)).toBe(false);
    const kinds = plan.zones.filter((z) => z.areaM2 > 0).map((z) => z.kind);
    expect(kinds).toContain('entry');
    expect(kinds).toContain('parking');
    expect(kinds).toContain('drying');
    expect(kinds).toContain('frontCourt');
    expect(kinds).toContain('rearGarden');
    expect(kinds).toContain('farmYard');
    expect(kinds.filter((k) => k === 'sidePassage')).toHaveLength(2);
  });

  it('紧凑基地（应用默认）：如实报放不下，只给 warning，不伪造分区', () => {
    const plan = buildSitePlan(TIGHT);
    expectSelfConsistent(plan);
    // 建筑仍在基地内 → 不阻断出图
    expect(sitePlanHasError(plan)).toBe(false);
    expect(inside(plan.building, plan.plot)).toBe(true);
    // 但必须诚实说明原因
    expect(plan.issues.some((i) => i.code === 'no-front-court')).toBe(true);
    expect(plan.issues.some((i) => i.code === 'garden-omitted')).toBe(true);
    const kinds = plan.zones.map((z) => z.kind);
    expect(kinds).not.toContain('parking');
    expect(kinds).not.toContain('drying');
  });

  it('建筑贴后界留 1/3 余地处布置，前院最大化', () => {
    const plan = buildSitePlan(ROOMY);
    const leftover = plan.plot.h - plan.building.h;
    expect(plan.building.y + plan.building.h).toBe(plan.plot.h - Math.round(leftover / 3));
    const leftGap = plan.building.x;
    const rightGap = plan.plot.w - (plan.building.x + plan.building.w);
    expect(rightGap).toBeGreaterThanOrEqual(leftGap - 1);
  });

  it('建筑越过退界线记 warning 而非 error（村内共墙属常态）', () => {
    const plan = buildSitePlan({ ...ROOMY, buildingWidthMm: 19500 });
    expect(sitePlanHasError(plan)).toBe(false);
    expect(plan.issues.some((i) => i.code === 'building-crosses-setback')).toBe(true);
    expectSelfConsistent(plan);
  });

  it('建筑超出基地时报 error 并阻断出图', () => {
    const plan = buildSitePlan({ ...ROOMY, buildingDepthMm: 25000 });
    expect(sitePlanHasError(plan)).toBe(true);
    expect(plan.issues.some((i) => i.code === 'building-outside-plot')).toBe(true);
  });

  it('用途开关关闭后对应分区消失，前院仍在', () => {
    const plan = buildSitePlan({
      ...ROOMY,
      courtyard: { ...USES, supportsParking: false, supportsDrying: false, supportsVegetableGarden: false },
    });
    const kinds = plan.zones.filter((z) => z.areaM2 > 0).map((z) => z.kind);
    expect(kinds).not.toContain('parking');
    expect(kinds).not.toContain('drying');
    expect(kinds).not.toContain('rearGarden');
    expect(kinds).toContain('frontCourt');
    expectSelfConsistent(plan);
  });

  it('围墙沿四边闭合，前墙在门楼处断开且不与门楼重叠', () => {
    const plan = buildSitePlan(ROOMY);
    expect(plan.gate).not.toBeNull();
    const edges = new Set(plan.walls.map((w) => w.edge));
    expect([...edges].sort()).toEqual(['back', 'front', 'left', 'right']);
    const front = plan.walls.filter((w) => w.edge === 'front');
    expect(front).toHaveLength(2);
    expect(front[0].x + front[0].w).toBeLessThanOrEqual(plan.gate!.x + 1);
    expect(front[1].x).toBeGreaterThanOrEqual(plan.gate!.x + plan.gate!.w - 1);
    expect(plan.metrics.wallTotalLengthMm).toBeGreaterThan(0);
    expectSelfConsistent(plan);
  });

  it('不停车时门楼按人行宽度收窄，停车时加宽', () => {
    const withCar = buildSitePlan(ROOMY);
    const withoutCar = buildSitePlan({ ...ROOMY, courtyard: { ...USES, supportsParking: false } });
    expect(withCar.gate!.w).toBeGreaterThan(withoutCar.gate!.w);
  });

  it('手动门楼中心不会被推到基地外', () => {
    const left = buildSitePlan({ ...ROOMY, gateCenterMm: -10000 });
    const right = buildSitePlan({ ...ROOMY, gateCenterMm: 99999 });
    expect(left.gate!.x).toBeGreaterThanOrEqual(left.plot.x);
    expect(right.gate!.x + right.gate!.w).toBeLessThanOrEqual(right.plot.x + right.plot.w + 1);
  });

  it('围墙超高记 warning', () => {
    const plan = buildSitePlan({ ...ROOMY, courtyard: { ...USES, wallHeightMm: 2600 } });
    expect(plan.issues.some((i) => i.code === 'wall-too-high')).toBe(true);
  });

  it('手动退界回显并提示需与规划条件核对', () => {
    const plan = buildSitePlan({ ...ROOMY, setbacks: { frontMm: 5000 } });
    expect(plan.setbacks.frontMm).toBe(5000);
    expect(plan.issues.some((i) => i.code === 'setback-override')).toBe(true);
  });

  it('退界不会把可建范围压成负值', () => {
    const plan = buildSitePlan({ ...ROOMY, setbacks: { frontMm: 99000, sideMm: 99000, backMm: 99000 } });
    expect(plan.setbacks.frontMm).toBeLessThanOrEqual(Math.floor(plan.plot.h / 2));
    expect(plan.envelope.w).toBeGreaterThanOrEqual(0);
    expect(plan.envelope.h).toBeGreaterThanOrEqual(0);
    expectSelfConsistent(plan);
  });

  it('指标自洽：铺装+软地 ≤ 基地面积，建筑密度按 footprint 计', () => {
    const plan = buildSitePlan(ROOMY);
    expect(plan.metrics.pavedAreaM2 + plan.metrics.gardenAreaM2).toBeLessThanOrEqual(
      plan.metrics.plotAreaM2 + 0.5,
    );
    expect(plan.metrics.buildingCoveragePercent).toBeGreaterThan(0);
    expect(plan.metrics.buildingFootprintM2).toBeCloseTo(12 * 7, 0);
  });

  it('超宅基地限额记 warning', () => {
    const plan = buildSitePlan({ ...ROOMY, plotWidthMm: 24000, plotDepthMm: 24000 });
    expect(plan.issues.some((i) => i.code === 'homestead-exceeded')).toBe(true);
  });

  it('非法输入被夹到下限，仍返回自洽几何', () => {
    const plan = buildSitePlan({
      ...ROOMY,
      plotWidthMm: 0,
      plotDepthMm: Number.NaN,
      buildingWidthMm: -5000,
      buildingDepthMm: 0,
    });
    expect(plan.plot.w).toBeGreaterThanOrEqual(1800);
    expect(plan.plot.h).toBeGreaterThanOrEqual(1800);
    expect(plan.building.w).toBeLessThanOrEqual(plan.plot.w);
    expectSelfConsistent(plan);
  });

  it('L 形基地使用内接矩形降级，建筑不再越出轮廓', () => {
    const outline = [
      { x: 0, y: 0 },
      { x: 12000, y: 0 },
      { x: 12000, y: 8000 },
      { x: 5000, y: 8000 },
      { x: 5000, y: 13000 },
      { x: 0, y: 13000 },
    ];
    const plan = buildSitePlan({
      ...ROOMY,
      plotWidthMm: 12000,
      plotDepthMm: 13000,
      buildingWidthMm: 4500,
      buildingDepthMm: 6000,
      outline,
    });

    expect(plan.plot.w).toBe(12000);
    expect(plan.plot.h).toBe(13000);
    expect(plan.issues.some((i) => i.code === 'outline-rectangular-fallback')).toBe(true);
    const corners = [
      { x: plan.building.x, y: plan.building.y },
      { x: plan.building.x + plan.building.w, y: plan.building.y },
      { x: plan.building.x + plan.building.w, y: plan.building.y + plan.building.h },
      { x: plan.building.x, y: plan.building.y + plan.building.h },
    ];
    for (const corner of corners) {
      expect(pointInsidePolygon(corner, outline)).toBe(true);
    }
    expectSelfConsistent(plan);
  });

  it('多边形面积用于宅基地指标，而不是包围盒面积', () => {
    const outline = [
      { x: 0, y: 0 },
      { x: 10000, y: 0 },
      { x: 10000, y: 8000 },
      { x: 0, y: 8000 },
    ];
    const plan = buildSitePlan({
      ...ROOMY,
      plotWidthMm: 10000,
      plotDepthMm: 8000,
      buildingWidthMm: 6000,
      buildingDepthMm: 6000,
      outline,
    });

    expect(plan.metrics.plotAreaM2).toBeCloseTo(80, 0);
    expect(plan.outline?.length).toBe(4);
  });

  it('无效多边形报阻断错误并退回包围盒', () => {
    const plan = buildSitePlan({
      ...ROOMY,
      outline: [{ x: 0, y: 0 }, { x: 10000, y: 0 }],
    });

    expect(sitePlanHasError(plan)).toBe(true);
    expect(plan.issues.some((i) => i.code === 'outline-invalid')).toBe(true);
    expect(plan.outline).toBeUndefined();
  });

  it('手动分区在合法范围内替换自动分区', () => {
    const base = buildSitePlan(ROOMY);
    const parking = base.zones.find((zone) => zone.id === 'zone-parking');
    if (!parking) throw new Error('test fixture missing parking');
    const moved = { x: parking.x, y: parking.y, w: parking.w, h: parking.h };
    const plan = buildSitePlan({
      ...ROOMY,
      manualZones: { 'zone-parking': moved },
    });
    const movedParking = plan.zones.find((zone) => zone.id === 'zone-parking');

    expect(movedParking).toMatchObject(moved);
    expect(movedParking?.areaM2).toBeCloseTo(parking.areaM2, 1);
    expect(sitePlanHasError(plan)).toBe(false);
  });

  it('手动分区越界或压建筑时拒绝覆盖并阻断出图', () => {
    const base = buildSitePlan(ROOMY);
    const parking = base.zones.find((zone) => zone.id === 'zone-parking')!;
    const outside = buildSitePlan({
      ...ROOMY,
      manualZones: {
        'zone-parking': { x: -1000, y: parking.y, w: parking.w, h: parking.h },
      },
    });
    const overlap = buildSitePlan({
      ...ROOMY,
      manualZones: {
        'zone-parking': { ...base.building, w: 1000, h: 1000 },
      },
    });

    expect(sitePlanHasError(outside)).toBe(true);
    expect(outside.issues.some((issue) => issue.code === 'manual-zone-outside')).toBe(true);
    expect(sitePlanHasError(overlap)).toBe(true);
    expect(overlap.issues.some((issue) => issue.code === 'manual-zone-overlap')).toBe(true);
    expect(outside.zones.find((zone) => zone.id === 'zone-parking')?.x).toBe(-1000);
    expect(overlap.zones.find((zone) => zone.id === 'zone-parking')?.x).toBe(base.building.x);
  });
});

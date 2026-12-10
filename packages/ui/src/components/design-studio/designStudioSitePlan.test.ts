import { beforeEach, describe, expect, it } from 'vitest';
import {
  createSitePlanDxf,
  createSitePlanSvg,
  currentSitePlan,
  resetSitePlanOverrides,
  restoreSitePlanOverrides,
  setSiteGateCenter,
  setSiteGateWidth,
  setSiteSetback,
  sitePlanHasError,
  sitePlanInput,
  sitePlanOverrides,
  snapshotSitePlanOverrides,
} from './designStudioSitePlan';
import {
  resetDesignSite,
  setBuildingFootprint,
  setDesignSiteOutline,
  updateDesignSite,
} from './designStudioSiteStore';
import { floorModels } from './designStudioFloors';

function pointInsidePolygon(
  point: { x: number; y: number },
  polygon: Array<{ x: number; y: number }>,
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y)
      && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

describe('总平面出图', () => {
  beforeEach(() => {
    resetSitePlanOverrides();
    resetDesignSite();
    updateDesignSite({ plotWidthMm: 20000, plotDepthMm: 19000 });
    setBuildingFootprint(12000, 7000, 2);
  });

  it('覆盖项生效且可清空', () => {
    setSiteSetback('frontMm', 4200);
    setSiteGateWidth(4000);
    setSiteGateCenter(5000);
    expect(sitePlanOverrides().setbacks.frontMm).toBe(4200);
    const plan = currentSitePlan();
    expect(plan.setbacks.frontMm).toBe(4200);
    expect(plan.gate?.w).toBe(4000);
    expect(plan.gate!.x + plan.gate!.w / 2).toBeCloseTo(5000, 0);
    expect(plan.issues.some((i) => i.code === 'setback-override')).toBe(true);

    setSiteSetback('frontMm', null);
    setSiteGateWidth(null);
    setSiteGateCenter(null);
    expect(sitePlanOverrides().setbacks.frontMm).toBeUndefined();
    expect(currentSitePlan().issues.some((i) => i.code === 'setback-override')).toBe(false);
  });

  it('退界、门宽和门楼中心进入快照并可恢复', () => {
    setSiteSetback('backMm', 1800);
    setSiteGateWidth(3200);
    setSiteGateCenter(6000);
    const snapshot = snapshotSitePlanOverrides();

    resetSitePlanOverrides();
    expect(sitePlanOverrides().gateCenterMm).toBeNull();
    restoreSitePlanOverrides(snapshot);

    expect(sitePlanOverrides().setbacks.backMm).toBe(1800);
    expect(sitePlanOverrides().gateWidthMm).toBe(3200);
    expect(sitePlanOverrides().gateCenterMm).toBe(6000);
  });

  it('层数取楼层注册表', () => {
    expect(sitePlanInput().floors).toBeGreaterThan(0);
  });

  it('SVG 含图名、指北针、退界线、分区与指标表', () => {
    const svg = createSitePlanSvg();
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('总平面图');
    expect(svg).toContain('stroke-dasharray'); // 退界线
    expect(svg).toContain('技术经济指标');
    expect(svg).toContain('>N</text>');
    // 层数以楼层注册表为准（总平面与平面/3D 同源）
    expect(svg).toContain(`住宅 ${floorModels().length}F`);
    const plan = currentSitePlan();
    for (const zone of plan.zones.filter((z) => z.areaM2 > 0)) {
      expect(svg).toContain(zone.label);
    }
  });

  it('SVG 输出确定：同样输入两次结果一致', () => {
    expect(createSitePlanSvg()).toBe(createSitePlanSvg());
  });

  it('SVG 不把分区画到基地外（坐标落在图框内）', () => {
    const svg = createSitePlanSvg();
    const plan = currentSitePlan();
    const rects = [...svg.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)"/g)]
      .map((m) => ({ x: +m[1], y: +m[2], w: +m[3], h: +m[4] }))
      .filter((r) => r.w > 0 && r.h > 0);
    // 基地 + 分区 + 建筑 + 围墙，全部应落在 viewBox 内
    const height = plan.plot.h + 3000 * 2 + 5200;
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(plan.plot.w + 6000 + 0.5);
      expect(r.y + r.h).toBeLessThanOrEqual(height + 0.5);
    }
  });

  it('DXF 为 AC1009 结构，含总平面图层与 EOF', () => {
    const dxf = createSitePlanDxf();
    expect(dxf).toContain('AC1009');
    expect(dxf).toContain('SITE-BOUNDARY');
    expect(dxf).toContain('SITE-BUILDING');
    expect(dxf).toContain('SITE-WALL');
    expect(dxf).toContain('ENTITIES');
    expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
  });

  it('紧凑基地仍出图，且问题清单写进图纸提示', () => {
    resetDesignSite();
    const svg = createSitePlanSvg();
    expect(svg).toContain('提示：');
    expect(createSitePlanDxf()).toContain('SITE-BOUNDARY');
  });

  it('非矩形轮廓进入总平面输入并阻止建筑落到轮廓外', () => {
    resetDesignSite();
    updateDesignSite({ plotWidthMm: 12000, plotDepthMm: 13000 });
    setBuildingFootprint(4500, 6000, 2);
    setDesignSiteOutline([
      { x: 0, y: 0 },
      { x: 12000, y: 0 },
      { x: 12000, y: 8000 },
      { x: 5000, y: 8000 },
      { x: 5000, y: 13000 },
      { x: 0, y: 13000 },
    ]);

    const plan = currentSitePlan();
    expect(plan.outline).toHaveLength(6);
    expect(plan.issues.some((issue) => issue.code === 'outline-rectangular-fallback')).toBe(true);
    for (const point of [
      { x: plan.building.x, y: plan.building.y },
      { x: plan.building.x + plan.building.w, y: plan.building.y },
      { x: plan.building.x + plan.building.w, y: plan.building.y + plan.building.h },
      { x: plan.building.x, y: plan.building.y + plan.building.h },
    ]) {
      expect(pointInsidePolygon(point, plan.outline!)).toBe(true);
    }
    expect(sitePlanHasError(plan)).toBe(false);
    expect(createSitePlanSvg(plan)).toContain('<polygon');
  });
});

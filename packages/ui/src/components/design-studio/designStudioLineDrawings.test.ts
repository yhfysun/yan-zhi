import { beforeEach, describe, expect, it } from 'vitest';
import {
  axonometric,
  buildingTotalHeightMm,
  elevationForFace,
  floorStack,
  PARAPET_MM,
  sectionAt,
} from './designStudioLineDrawings';
import { floorModels, resetFloors } from './designStudioFloors';
import { resetPlan, setPreset } from './designStudioPlanStore';

beforeEach(() => {
  resetFloors();
  resetPlan();
  setPreset('villa118');
});

describe('designStudioLineDrawings · 楼层堆叠', () => {
  it('floorStack 按 level 升序、自 ±0 累加层高', () => {
    const stack = floorStack();
    const models = [...floorModels()].sort((a, b) => a.level - b.level);
    expect(stack.length).toBe(models.length);
    expect(stack[0].baseMm).toBe(0);
    let acc = 0;
    for (const [index, band] of stack.entries()) {
      expect(band.baseMm).toBe(acc);
      expect(band.topMm).toBe(acc + models[index].heightMm);
      acc = band.topMm;
    }
  });

  it('总高 = 最高层顶 + 女儿墙', () => {
    const stack = floorStack();
    expect(buildingTotalHeightMm()).toBe(stack[stack.length - 1].topMm + PARAPET_MM);
  });
});

describe('designStudioLineDrawings · 立面', () => {
  it('南向立面宽度 = 面宽，含门洞口 M1', () => {
    const e = elevationForFace('south');
    expect(e.width).toBe(13600);
    expect(e.height).toBe(buildingTotalHeightMm());
    expect(e.outline.y).toBe(0);
    expect(e.openings.length).toBeGreaterThan(0);
    expect(e.openings.some((o) => o.code === 'M1')).toBe(true);
  });

  it('洞口矩形都落在立面范围内', () => {
    const e = elevationForFace('south');
    for (const o of e.openings) {
      expect(o.x).toBeGreaterThanOrEqual(0);
      expect(o.x + o.w).toBeLessThanOrEqual(e.width + 1);
      expect(o.y).toBeGreaterThanOrEqual(0);
      expect(o.y + o.h).toBeLessThanOrEqual(e.height + 1);
    }
  });

  it('单层立面只含该层洞口', () => {
    const whole = elevationForFace('south').openings.length;
    const only1 = elevationForFace('south', 'floor1').openings.length;
    expect(only1).toBeGreaterThan(0);
    expect(only1).toBeLessThan(whole);
  });

  it('山墙向（东/西）宽度 = 进深', () => {
    expect(elevationForFace('east').width).toBe(8400);
    expect(elevationForFace('west').width).toBe(8400);
  });
});

describe('designStudioLineDrawings · 剖面与轴测', () => {
  it('剖面楼板数 = 楼层数 + 1（顶层封板）', () => {
    const s = sectionAt();
    expect(s.slabs.length).toBe(floorStack().length + 1);
    expect(s.width).toBe(8400);
  });

  it('轴测输出有限棱线且 bbox 正', () => {
    const a = axonometric();
    expect(a.edges.length).toBeGreaterThan(0);
    expect(a.width).toBeGreaterThan(0);
    expect(a.height).toBeGreaterThan(0);
    for (const e of a.edges) {
      expect(Number.isFinite(e.x1)).toBe(true);
      expect(Number.isFinite(e.y2)).toBe(true);
    }
  });
});

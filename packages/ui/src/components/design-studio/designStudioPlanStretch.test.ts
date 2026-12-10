import { describe, expect, it } from 'vitest';
import { planOutlineSize, planRoomPolygons, resetPlan, restorePlan, setPreset, snapshotPlan, stretchPlanToOutline } from './designStudioPlanStore';
import { stretchPlan } from './designStudioPlanStretch';
import type { PlanOpening, PlanRoom, PlanWall } from './designStudioGeometry';

const walls: PlanWall[] = [
  { id: 'left', floor: 'floor1', x1: 120, y1: 120, x2: 120, y2: 8280, thickness: 240, kind: 'external' },
  { id: 'right', floor: 'floor1', x1: 13480, y1: 120, x2: 13480, y2: 8280, thickness: 240, kind: 'external' },
  { id: 'south', floor: 'floor1', x1: 120, y1: 120, x2: 13480, y2: 120, thickness: 240, kind: 'external' },
  { id: 'north', floor: 'floor1', x1: 120, y1: 8280, x2: 13480, y2: 8280, thickness: 240, kind: 'external' },
  { id: 'interior', floor: 'floor1', x1: 7020, y1: 120, x2: 7020, y2: 8280, thickness: 120, kind: 'internal' },
];

const openings: PlanOpening[] = [
  { id: 'window', wallId: 'south', kind: 'window', center: 3600, width: 4200, sillHeight: 0, lintelHeight: 2400 },
];

const rooms: PlanRoom[] = [
  { id: 'living', roomId: 'living', name: '客厅', floor: 'floor1', polygon: [[240, 240], [6960, 240], [6960, 8160], [240, 8160]] },
];

const priorityWalls: PlanWall[] = [
  { id: 'left', floor: 'floor1', x1: 120, y1: 120, x2: 120, y2: 8280, thickness: 240, kind: 'external' },
  { id: 'right', floor: 'floor1', x1: 8880, y1: 120, x2: 8880, y2: 8280, thickness: 240, kind: 'external' },
  { id: 'south', floor: 'floor1', x1: 120, y1: 120, x2: 8880, y2: 120, thickness: 240, kind: 'external' },
  { id: 'north', floor: 'floor1', x1: 120, y1: 8280, x2: 8880, y2: 8280, thickness: 240, kind: 'external' },
  { id: 'middle', floor: 'floor1', x1: 4500, y1: 120, x2: 4500, y2: 8280, thickness: 120, kind: 'internal' },
];

const priorityRooms: PlanRoom[] = [
  { id: 'living', roomId: 'living', name: '客厅', floor: 'floor1', polygon: [[240, 240], [4380, 240], [4380, 8160], [240, 8160]] },
  { id: 'bathroom', roomId: 'bath', name: '卫生间', floor: 'floor1', polygon: [[4620, 240], [8760, 240], [8760, 8160], [4620, 8160]] },
];

describe('stretchPlan', () => {
  it('keeps walls orthogonal while changing the outer outline to the requested size', () => {
    const result = stretchPlan({ walls, openings, rooms, targetWidthMm: 9600, targetDepthMm: 9000 });

    expect(result.errors).toEqual([]);
    const left = result.walls.find((wall) => wall.id === 'left')!;
    const right = result.walls.find((wall) => wall.id === 'right')!;
    const south = result.walls.find((wall) => wall.id === 'south')!;
    expect(left.x1).toBe(left.x2);
    expect(right.x1).toBe(right.x2);
    expect(south.y1).toBe(south.y2);
    expect((right.x1 + right.thickness / 2) - (left.x1 - left.thickness / 2)).toBe(9600);
    expect(result.openings[0].width).toBe(4200);
  });

  it('maps interior walls and room polygons proportionally without changing thickness', () => {
    const result = stretchPlan({ walls, openings, rooms, targetWidthMm: 9600, targetDepthMm: 9000 });

    const interior = result.walls.find((wall) => wall.id === 'interior')!;
    expect(interior.thickness).toBe(120);
    expect(interior.x1).toBe(interior.x2);
    expect(interior.x1).toBeGreaterThan(120);
    expect(interior.x1).toBeLessThan(9480);
    const living = result.rooms[0];
    expect(living.polygon[0][0]).toBeGreaterThan(120);
    expect(living.polygon[0][1]).toBeGreaterThan(120);
    expect(living.polygon[1][1]).toBeLessThan(8880);
    for (const wall of result.walls) {
      expect(Math.abs(wall.x1 - wall.x2) === 0 || Math.abs(wall.y1 - wall.y2) === 0).toBe(true);
    }
  });

  it('rejects a target smaller than the minimum buildable outline', () => {
    const result = stretchPlan({ walls, openings, rooms, targetWidthMm: 1200, targetDepthMm: 9000 });

    expect(result.errors).toContain('目标面宽过小，至少需要 1800mm。');
    expect(result.walls).toEqual(walls);
    expect(result.openings).toEqual(openings);
  });

  it('allocates extra width to higher-priority rooms while keeping walls orthogonal', () => {
    const result = stretchPlan({
      walls: priorityWalls,
      openings: [],
      rooms: priorityRooms,
      targetWidthMm: 9600,
      targetDepthMm: 8400,
      strategy: 'priority',
    });

    expect(result.errors).toEqual([]);
    const middle = result.walls.find((wall) => wall.id === 'middle')!;
    const right = result.walls.find((wall) => wall.id === 'right')!;
    const livingWidth = middle.x1 - 120;
    const bathroomWidth = right.x1 - middle.x1;
    expect(livingWidth).toBeGreaterThan(4380);
    expect(bathroomWidth).toBeGreaterThan(4380);
    expect(livingWidth - 4380).toBeGreaterThan(bathroomWidth - 4380);
    for (const wall of result.walls) {
      expect(Math.abs(wall.x1 - wall.x2) === 0 || Math.abs(wall.y1 - wall.y2) === 0).toBe(true);
    }
  });

  it('keeps the plan unchanged when an existing opening would no longer fit', () => {
    const result = stretchPlan({ walls, openings, rooms, targetWidthMm: 3000, targetDepthMm: 9000 });

    expect(result.errors[0]).toContain('门窗 window');
    expect(result.walls).toEqual(walls);
    expect(result.openings).toEqual(openings);
  });
});

describe('store outline stretch', () => {
  it('applies a deterministic outline stretch to the active floor', () => {
    setPreset('villa118');
    resetPlan();
    expect(planOutlineSize('floor1').widthMm).toBe(13600);
    const result = stretchPlanToOutline('floor1', 9600, 9000);

    expect(result.ok).toBe(true);
    expect(planOutlineSize('floor1')).toEqual({ widthMm: 9600, depthMm: 9000 });
    const living = planRoomPolygons('floor1').find((room) => room.id === 'room-living')!;
    expect(living.polygon.every(([x]) => x <= 9480)).toBe(true);
    expect(living.polygon.every(([, y]) => y <= 8880)).toBe(true);
    resetPlan();
  });

  it('restores the stretched outline and room polygons from an undo snapshot', () => {
    setPreset('villa118');
    resetPlan();
    stretchPlanToOutline('floor1', 9600, 9000);
    const snap = snapshotPlan();
    resetPlan();
    restorePlan(snap);

    expect(planOutlineSize('floor1')).toEqual({ widthMm: 9600, depthMm: 9000 });
    expect(planRoomPolygons('floor1').find((room) => room.id === 'room-living')?.polygon[0][0]).toBeLessThan(240);
    resetPlan();
  });
});

import { describe, expect, it } from 'vitest';
import { buildPlanFromRoomRects } from './designStudioRoomRects';
import {
  planOpenings,
  planRoomPolygons,
  planWalls,
  resetPlan,
  setFloorPlan,
  setPreset,
  snapshotPlan,
  restorePlan,
} from './designStudioPlanStore';
import type { DesignSolvedRoom } from '@yan-zhi/shared';

function solved(): DesignSolvedRoom[] {
  return [
    { id: 'gen-living', kind: 'living', floor: 1, xMm: 0, yMm: 5000, widthMm: 7000, depthMm: 5000, areaM2: 35, orientation: 'south' },
    { id: 'gen-bed1', kind: 'bedroom', floor: 1, xMm: 7000, yMm: 5000, widthMm: 5000, depthMm: 5000, areaM2: 25, orientation: 'south' },
    { id: 'gen-kitchen', kind: 'kitchen', floor: 1, xMm: 0, yMm: 0, widthMm: 7000, depthMm: 5000, areaM2: 35, orientation: 'north' },
    { id: 'gen-bath', kind: 'bathroom', floor: 1, xMm: 7000, yMm: 0, widthMm: 5000, depthMm: 5000, areaM2: 25, orientation: 'north' },
  ];
}

describe('buildPlanFromRoomRects', () => {
  it('坐标翻转：求解器南排（y 大）在 studio 里位于下方（y 小）', () => {
    const plan = buildPlanFromRoomRects(solved(), 'floor1');
    const living = plan.rooms.find((room) => room.roomId === 'gen-living')!;
    const kitchen = plan.rooms.find((room) => room.roomId === 'gen-kitchen')!;
    // 客厅 yMm=5000（南）→ studio 下方；厨房 yMm=0（北）→ studio 上方
    expect(living.polygon[0][1]).toBeLessThan(kitchen.polygon[0][1]);
  });

  it('外墙/内墙判定与厚度', () => {
    const plan = buildPlanFromRoomRects(solved(), 'floor1');
    const externals = plan.walls.filter((wall) => wall.kind === 'external');
    const internals = plan.walls.filter((wall) => wall.kind === 'internal');
    expect(externals.length).toBeGreaterThan(0);
    expect(externals.every((wall) => wall.thickness === 240)).toBe(true);
    expect(internals.every((wall) => wall.thickness === 120)).toBe(true);
    // 内部墙：x=7000 的竖墙与 y=5000 的横墙
    expect(internals.some((wall) => wall.x1 === 7000 && wall.x2 === 7000)).toBe(true);
    expect(internals.some((wall) => wall.y1 === 5000 && wall.y2 === 5000)).toBe(true);
  });

  it('全部墙轴对齐，共边墙不重复', () => {
    const plan = buildPlanFromRoomRects(solved(), 'floor1');
    for (const wall of plan.walls) {
      expect(wall.x1 === wall.x2 || wall.y1 === wall.y2).toBe(true);
    }
    const keys = plan.walls.map((wall) => `${wall.x1},${wall.y1},${wall.x2},${wall.y2}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('房间多边形为内缩后的净空，且在墙网包络内', () => {
    const plan = buildPlanFromRoomRects(solved(), 'floor1');
    const living = plan.rooms.find((room) => room.roomId === 'gen-living')!;
    const xs = living.polygon.map((p) => p[0]);
    const ys = living.polygon.map((p) => p[1]);
    expect(Math.min(...xs)).toBe(120); // 贴外墙左侧 → 内缩 240/2
    expect(Math.max(...xs)).toBe(7000 - 60); // 贴内墙 → 内缩 120/2
    expect(Math.min(...ys)).toBe(120);
    expect(Math.max(...ys)).toBe(5000 - 60);
  });

  it('每间非露台房间有门，贴外包络的房间有窗', () => {
    const plan = buildPlanFromRoomRects(solved(), 'floor1');
    const doors = plan.openings.filter((opening) => opening.kind === 'door');
    const windows = plan.openings.filter((opening) => opening.kind === 'window');
    expect(doors).toHaveLength(4);
    expect(windows.length).toBeGreaterThan(0);
    expect(doors.every((door) => door.width === 900)).toBe(true);
    expect(doors.every((door) => /^M\d+$/.test(door.code ?? ''))).toBe(true);
    expect(windows.every((win) => /^C\d+$/.test(win.code ?? ''))).toBe(true);
  });

  it('门窗都落在墙段范围内且同墙不重叠', () => {
    const plan = buildPlanFromRoomRects(solved(), 'floor1');
    const byId = new Map(plan.walls.map((wall) => [wall.id, wall]));
    const perWall = new Map<string, number[]>();
    for (const opening of plan.openings) {
      const wall = byId.get(opening.wallId);
      expect(wall).toBeTruthy();
      const length = Math.hypot(wall!.x2 - wall!.x1, wall!.y2 - wall!.y1);
      expect(opening.center - opening.width / 2).toBeGreaterThanOrEqual(-1);
      expect(opening.center + opening.width / 2).toBeLessThanOrEqual(length + 1);
      const list = perWall.get(opening.wallId) ?? [];
      for (const center of list) {
        expect(Math.abs(center - opening.center)).toBeGreaterThanOrEqual((900 + opening.width) / 2 - 1);
      }
      list.push(opening.center);
      perWall.set(opening.wallId, list);
    }
  });

  it('空输入返回 issue，不抛异常', () => {
    const plan = buildPlanFromRoomRects([], 'floor1');
    expect(plan.walls).toEqual([]);
    expect(plan.issues[0]).toContain('没有可用');
  });
});

describe('setFloorPlan', () => {
  it('写入后墙网/房间/门窗整体替换，planRoomPolygons 反映新房间', () => {
    setPreset('villa118');
    resetPlan();
    const plan = buildPlanFromRoomRects(solved(), 'floor1');
    const result = setFloorPlan('floor1', plan);

    expect(result.ok).toBe(true);
    expect(planWalls('floor1')).toHaveLength(plan.walls.length);
    expect(planOpenings('floor1')).toHaveLength(plan.openings.length);
    const rooms = planRoomPolygons('floor1');
    expect(rooms).toHaveLength(4);
    expect(rooms.map((room) => room.roomId).sort()).toEqual(['gen-bath', 'gen-bed1', 'gen-kitchen', 'gen-living']);
    resetPlan();
  });

  it('斜墙、重复 id、门窗越墙都被拒绝且整层不变', () => {
    setPreset('villa118');
    resetPlan();
    const before = planWalls('floor1').length;

    const plan = buildPlanFromRoomRects(solved(), 'floor1');
    const skewed = {
      ...plan,
      walls: [{ ...plan.walls[0], x2: plan.walls[0].x2 + 500, y2: plan.walls[0].y2 + 500 }],
    };
    expect(setFloorPlan('floor1', skewed).ok).toBe(false);
    expect(planWalls('floor1')).toHaveLength(before);

    const dup = { ...plan, walls: [plan.walls[0], { ...plan.walls[1], id: plan.walls[0].id }] };
    expect(setFloorPlan('floor1', dup).message).toContain('重复');

    const outOfWall = {
      ...plan,
      openings: [{ ...plan.openings[0], center: 999_999 }],
    };
    expect(setFloorPlan('floor1', outOfWall).message).toContain('超出');
    expect(planWalls('floor1')).toHaveLength(before);
    resetPlan();
  });

  it('快照往返保留整层写入的房间', () => {
    setPreset('villa118');
    resetPlan();
    const plan = buildPlanFromRoomRects(solved(), 'floor1');
    setFloorPlan('floor1', plan);

    const snap = snapshotPlan();
    resetPlan();
    expect(planRoomPolygons('floor1').some((room) => room.roomId === 'gen-living')).toBe(false);

    restorePlan(snap);
    expect(planRoomPolygons('floor1').map((room) => room.roomId)).toContain('gen-living');
    resetPlan();
  });

  it('resetPlan 后回到 preset 房间', () => {
    setPreset('villa118');
    resetPlan();
    setFloorPlan('floor1', buildPlanFromRoomRects(solved(), 'floor1'));
    resetPlan();
    expect(planRoomPolygons('floor1').some((room) => room.roomId === 'gen-living')).toBe(false);
    expect(planRoomPolygons('floor1').length).toBeGreaterThan(0);
  });
});

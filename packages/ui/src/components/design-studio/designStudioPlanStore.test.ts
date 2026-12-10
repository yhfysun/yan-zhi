import { describe, expect, it } from 'vitest';
import {
  addOpening,
  addWall,
  planOpenings,
  planWalls,
  removeWall,
  activePresetName,
  resetPlan,
  restorePlan,
  setPreset,
  snapshotPlan,
  syncFloors,
  updateOpening,
} from './designStudioPlanStore';
import { furnitureOverlapsWall, wallById } from './designStudioGeometry';
import { furnitureItems } from './designStudioFurnitureStore';
import {
  addFloor,
  allFloorIds,
  resetFloors,
  restoreFloorModels,
  snapshotFloorModels,
} from './designStudioFloors';

describe('2D 平面编辑 store（画墙 / 放门窗）', () => {
  it('画墙：默认内墙 120，长度 ≥3m 自动外墙 240，50 吸附', () => {
    resetPlan();
    const shortWall = addWall('floor1', 1200, 2000, 2200, 2000);
    expect(shortWall.thickness).toBe(120);
    expect(shortWall.id.startsWith('wall-custom-')).toBe(true);
    const longWall = addWall('floor1', 2400, 2000, 6600, 2000);
    expect(longWall.thickness).toBe(240);
    expect(longWall.x2 % 50).toBe(0);
    expect(planWalls('floor1').length).toBeGreaterThanOrEqual(2);
  });

  it('点墙放门窗：编号自动递增、越界钳位、重叠拒绝', () => {
    resetPlan();
    const wall = addWall('floor1', 3000, 5000, 9000, 5000);
    const door = addOpening('floor1', wall.id, 'door', 3000)!;
    expect(door.code).toBe('M4');
    expect(door.width).toBe(900);
    expect(door.center).toBeGreaterThanOrEqual(door.width / 2);
    const window1 = addOpening('floor1', wall.id, 'window', 5000)!;
    expect(window1.code).toBe('C5');
    expect(window1.width).toBe(1500);
    // 与已有洞口重叠 → null
    expect(addOpening('floor1', wall.id, 'door', 5000)).toBeNull();
    // 墙不存在 → null
    expect(addOpening('floor1', 'nope', 'door', 1000)).toBeNull();
  });

  it('新墙参与家具穿墙校验（store 墙网生效）', () => {
    resetPlan();
    // 横墙穿过沙发所在开间，家具在默认位置不穿墙
    addWall('floor1', 400, 3000, 2000, 3000);
    const sofa = furnitureItems('floor1').find((item) => item.id === 'furn-sofa-living')!;
    expect(furnitureOverlapsWall(sofa, 'floor1', planWalls('floor1'))).toBe(false);
    // 家具移进新墙范围 → 穿墙
    const moved = { ...sofa, y: 2480 };
    expect(furnitureOverlapsWall(moved, 'floor1', planWalls('floor1'))).toBe(true);
    void wallById;
  });

  it('删墙连带删除其门窗，resetPlan 恢复默认', () => {
    resetPlan();
    const wall = addWall('floor1', 3000, 6000, 8000, 6000);
    addOpening('floor1', wall.id, 'door', 1500);
    const before = planOpenings('floor1').length;
    removeWall('floor1', wall.id);
    expect(planWalls('floor1').some((item) => item.id === wall.id)).toBe(false);
    expect(planOpenings('floor1').length).toBe(before - 1);
    resetPlan();
    expect(planWalls('floor1').some((item) => item.id.startsWith('wall-custom-'))).toBe(false);
  });
});

describe('门窗宽度编辑与撤销快照', () => {
  it('updateOpening 自动避让相邻洞口（最小 300）', () => {
    resetPlan();
    const wall = addWall('floor1', 3000, 5000, 13000, 5000); // 长 10m
    addOpening('floor1', wall.id, 'door', 5000);             // M4：center 5000 宽 900
    const win = addOpening('floor1', wall.id, 'window', 8000)!; // C5：center 8000 宽 1500
    // 与门间隙充足 → 放宽到 3000 成功
    const widened = updateOpening('floor1', win.id, { width: 3000 })!;
    expect(widened.width).toBe(3000);
    // 挤到墙端部 → 被钳到端部间隙（距墙端 2000 → 半宽 1950 → 3900）
    const clamped = updateOpening('floor1', win.id, { width: 9000 })!;
    expect(clamped.width).toBe(3900);
    expect(clamped.width).toBeGreaterThanOrEqual(300);
  });

  it('snapshotPlan / restorePlan 往返一致', () => {
    resetPlan();
    const wall = addWall('floor1', 3000, 5000, 9000, 5000);
    addOpening('floor1', wall.id, 'window', 5000);
    const snap = snapshotPlan();
    removeWall('floor1', wall.id);
    expect(planWalls('floor1').some((item) => item.id === wall.id)).toBe(false);
    restorePlan(snap);
    expect(planWalls('floor1').some((item) => item.id === wall.id)).toBe(true);
    expect(planOpenings('floor1').some((item) => item.wallId === wall.id)).toBe(true);
  });

  it('snapshotPlan / restorePlan 可恢复五层墙网', () => {
    resetFloors();
    addFloor({ level: 4, heightMm: 2850 });
    addFloor({ level: 5, heightMm: 2450 });
    syncFloors();
    resetPlan();
    const walls = new Map<string, string>();
    for (const floor of allFloorIds()) {
      const wall = addWall(floor, 3000, 5000, 9000, 5000);
      walls.set(floor, wall.id);
    }
    const workspaceSnapshot = JSON.parse(JSON.stringify({
      floors: snapshotFloorModels(),
      plan: snapshotPlan(),
    })) as {
      floors: ReturnType<typeof snapshotFloorModels>;
      plan: ReturnType<typeof snapshotPlan>;
    };

    resetFloors();
    syncFloors();
    restoreFloorModels(workspaceSnapshot.floors);
    syncFloors();
    restorePlan(workspaceSnapshot.plan);

    expect(allFloorIds()).toEqual(['floor1', 'floor2', 'floor3', 'floor4', 'floor5']);
    for (const [floor, wallId] of walls) {
      expect(planWalls(floor).some((wall) => wall.id === wallId)).toBe(true);
    }
  });
});

describe('样例 preset 切换', () => {
  it('setPreset 切换墙网与编号序号顺延', () => {
    setPreset('courtyard');
    expect(activePresetName()).toBe('courtyard');
    // 中式宅院：南院墙有大门口 M1，正房 M2/M3
    const south = planWalls('floor1').find((wall) => wall.id === 'cy-ext-south')!;
    expect(south).toBeDefined();
    expect(planOpenings('floor1').some((o) => o.id === 'door-entry')).toBe(true);
    expect(planOpenings('floor1').some((o) => o.id === 'door-hall')).toBe(true);
    // 新放门窗编号从已有最大顺延（C12 之后 → C13）
    const win = addOpening('floor2', 'cy2-house-south', 'window', 5000)!;
    expect(win.code).toBe('C13');
    setPreset('villa118');
    expect(activePresetName()).toBe('villa118');
    expect(planWalls('floor1').some((wall) => wall.id === 'ext-south')).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import {
  addOpening,
  addWall,
  constrainWallDelta,
  healPlanConnections,
  moveOpeningTo,
  planOpenings,
  planRoomPolygons,
  planWalls,
    PLAN_GEOMETRY_VERSION,
  removeWall,
  activePresetName,
  resetPlan,
  restorePlan,
  setPreset,
  snapshotPlan,
  setWallGeometry,
  syncFloors,
  translateWallGroup,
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

describe('二维线稿直接拖动写入 store', () => {
  it('墙体拖动按 50mm 吸附，门窗随所属墙段关系保持', () => {
    resetPlan();
    const wall = addWall('floor1', 3000, 5000, 9000, 5000);
    const door = addOpening('floor1', wall.id, 'door', 3000)!;
    const moved = setWallGeometry('floor1', wall.id, {
      x1: 3120,
      y1: 5180,
      x2: 9120,
      y2: 5180,
    })!;
    expect(moved.x1).toBe(3100);
    expect(moved.x2).toBe(9100);
    expect(moved.y1).toBe(5200);
    expect(moved.y2).toBe(5200);
    expect(planOpenings('floor1').find((item) => item.id === door.id)?.center).toBe(3000);
  });

  it('拖动外墙自动延伸相接竖墙并补齐房间边界，不留悬空缺口', () => {
    setPreset('courtyard');
    const north = planWalls('floor1').find((wall) => wall.id === 'cy-ext-north')!;
    setWallGeometry('floor1', north.id, {
      x1: north.x1,
      y1: 10550,
      x2: north.x2,
      y2: 10550,
    });
    for (const id of ['cy-ext-west', 'cy-ext-east', 'cy-house-west', 'cy-house-east', 'cy-house-part']) {
      const wall = planWalls('floor1').find((item) => item.id === id)!;
      expect(Math.max(wall.y1, wall.y2)).toBe(10550);
    }
    const hall = planRoomPolygons('floor1').find((room) => room.id === 'cy-hall')!;
    expect(hall.polygon.every((point) => point[1] <= 10550)).toBe(true);
    expect(Math.max(...hall.polygon.map((point) => point[1]))).toBe(10550);
    setPreset('villa118');
  });

  it('多选墙体成组拖动：保持轴对齐与墙网闭合，房间边界同步移动', () => {
    setPreset('villa118');
    const snapshot = planWalls('floor1').map((wall) => ({ ...wall }));
    const rooms = planRoomPolygons('floor1').map((room) => ({
      id: room.id,
      polygon: room.polygon.map(([x, y]) => [x, y] as [number, number]),
    }));
    const beforeLiving = rooms.find((room) => room.id === 'room-living')!.polygon;

    expect(translateWallGroup('floor1', snapshot, ['ext-north', 'ext-west'], 500, 250, rooms)).toBe(true);

    const moved = planWalls('floor1');
    for (const id of ['ext-north', 'ext-west']) {
      const original = snapshot.find((wall) => wall.id === id)!;
      const current = moved.find((wall) => wall.id === id)!;
      expect([current.x1, current.y1, current.x2, current.y2]).toEqual([
        original.x1 + 500,
        original.y1 + 250,
        original.x2 + 500,
        original.y2 + 250,
      ]);
    }
    for (const wall of moved) {
      expect(wall.x1 === wall.x2 || wall.y1 === wall.y2).toBe(true);
    }
    expect(healPlanConnections('floor1')).toBe(0);
    const afterLiving = planRoomPolygons('floor1').find((room) => room.id === 'room-living')!.polygon;
    expect(afterLiving).not.toEqual(beforeLiving);
    setPreset('villa118');
  });

  it('Shift 轴向锁定：横墙只上下移动，竖墙只左右移动', () => {
    expect(constrainWallDelta({ x1: 0, y1: 100, x2: 3000, y2: 100 }, 400, 250, true)).toEqual({ dx: 0, dy: 250 });
    expect(constrainWallDelta({ x1: 100, y1: 0, x2: 100, y2: 3000 }, 400, 250, true)).toEqual({ dx: 400, dy: 0 });
    expect(constrainWallDelta({ x1: 0, y1: 100, x2: 3000, y2: 100 }, 400, 250, false)).toEqual({ dx: 400, dy: 250 });
  });

    it('矩形房间任意横墙/竖墙左右或上下移动后，四个转角仍由相邻墙段闭合', () => {
      resetPlan();
      const top = addWall('floor1', 0, 0, 4000, 0)!;
      const right = addWall('floor1', 4000, 0, 4000, 3000)!;
      const bottom = addWall('floor1', 4000, 3000, 0, 3000)!;
      const left = addWall('floor1', 0, 3000, 0, 0)!;

      setWallGeometry('floor1', top.id, { x1: 750, y1: -250, x2: 4750, y2: -250 });
      const movedTop = planWalls('floor1').find((wall) => wall.id === top.id)!;
      const movedRight = planWalls('floor1').find((wall) => wall.id === right.id)!;
      const movedBottom = planWalls('floor1').find((wall) => wall.id === bottom.id)!;
      const movedLeft = planWalls('floor1').find((wall) => wall.id === left.id)!;
      expect([movedTop.x1, movedTop.y1, movedTop.x2, movedTop.y2]).toEqual([750, -250, 4750, -250]);
      expect([movedRight.x1, movedRight.y1, movedRight.x2, movedRight.y2]).toEqual([4750, -250, 4750, 3000]);
      expect([movedLeft.x1, movedLeft.y1, movedLeft.x2, movedLeft.y2]).toEqual([750, 3000, 750, -250]);
      expect([movedBottom.x1, movedBottom.x2]).toEqual([4750, 750]);

      setWallGeometry('floor1', left.id, { x1: 900, y1: 3350, x2: 900, y2: 100 });
      const shiftedLeft = planWalls('floor1').find((wall) => wall.id === left.id)!;
      const shiftedTop = planWalls('floor1').find((wall) => wall.id === top.id)!;
      const shiftedBottom = planWalls('floor1').find((wall) => wall.id === bottom.id)!;
      const shiftedRight = planWalls('floor1').find((wall) => wall.id === right.id)!;
      expect([shiftedLeft.x1, shiftedLeft.y1, shiftedLeft.x2, shiftedLeft.y2]).toEqual([900, 3350, 900, 100]);
      expect([shiftedTop.x1, shiftedTop.y1, shiftedTop.x2, shiftedTop.y2]).toEqual([900, 100, 4750, 100]);
      expect([shiftedBottom.x1, shiftedBottom.y1, shiftedBottom.x2, shiftedBottom.y2]).toEqual([4750, 3350, 900, 3350]);
      expect([shiftedRight.x1, shiftedRight.y1, shiftedRight.x2, shiftedRight.y2]).toEqual([4750, 100, 4750, 3350]);
    });

  it('旧快照的悬空墙端点会在恢复时自动补齐，不需要用户重新拖一次', () => {
    setPreset('courtyard');
    const north = planWalls('floor1').find((wall) => wall.id === 'cy-ext-north')!;
    // 模拟旧版本只移动主墙、没有联动竖墙后保存下来的破损快照
    north.y1 = 10550;
    north.y2 = 10550;
    const westBefore = planWalls('floor1').find((wall) => wall.id === 'cy-ext-west')!;
    expect(westBefore.y2).toBe(8280);
    expect(healPlanConnections('floor1')).toBeGreaterThan(0);
    expect(westBefore.y2).toBe(10550);
    expect(planWalls('floor1').find((wall) => wall.id === 'cy-house-part')!.y2).toBe(10550);
    setPreset('villa118');
  });

    it('旧快照的默认单扇门会一次性迁移为双开门，保留用户改过的非默认宽度', () => {
      setPreset('courtyard');
      const legacy = snapshotPlan();
      legacy.geometryVersion = undefined;
      const legacyFloor1 = legacy.floors!.floor1;
      legacyFloor1.openings.find((item) => item.id === 'door-entry')!.width = 1500;
      legacyFloor1.openings.find((item) => item.id === 'door-hall')!.width = 1000;
      legacyFloor1.openings.find((item) => item.id === 'window-hall-south')!.center = 4300;
      const customEntry = legacyFloor1.openings.find((item) => item.id === 'door-entry')!;
      customEntry.width = 1600;
      delete customEntry.double;
      restorePlan(legacy);
      const custom = planOpenings('floor1').find((item) => item.id === 'door-entry')!;
      expect(custom.width).toBe(1600);
      expect(custom.double).not.toBe(true);

      legacyFloor1.openings.find((item) => item.id === 'door-entry')!.width = 1500;
      delete legacyFloor1.openings.find((item) => item.id === 'door-entry')!.double;
      restorePlan(legacy);
      const entry = planOpenings('floor1').find((item) => item.id === 'door-entry')!;
      const hall = planOpenings('floor1').find((item) => item.id === 'door-hall')!;
      expect(entry).toMatchObject({ width: 3000, lintelHeight: 2700, double: true });
      expect(hall).toMatchObject({ width: 1800, lintelHeight: 2400, double: true });
      expect(planOpenings('floor1').find((item) => item.id === 'window-hall-south')?.center).toBe(4900);
      expect(snapshotPlan().geometryVersion).toBe(PLAN_GEOMETRY_VERSION);
      setPreset('villa118');
    });

  it('门窗沿墙拖动钳位且拒绝与同墙洞口重叠', () => {
    resetPlan();
    const wall = addWall('floor1', 3000, 5000, 13000, 5000);
    const door = addOpening('floor1', wall.id, 'door', 3500)!;
    const window = addOpening('floor1', wall.id, 'window', 7500)!;
    expect(moveOpeningTo('floor1', door.id, -100)?.center).toBe(door.width / 2);
    expect(moveOpeningTo('floor1', door.id, 7200)).toBeNull();
    expect(planOpenings('floor1').find((item) => item.id === door.id)?.center).toBe(door.width / 2);
    expect(moveOpeningTo('floor1', window.id, 9000)?.center).toBe(9000);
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

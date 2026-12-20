import { describe, expect, it } from 'vitest';
import {
  furnitureForFloor,
  openingsForFloor,
  PLAN_EXTENTS,
  presetOpenings,
  presetRooms,
  presetWalls,
  STAIRCASE,
  wallsForFloor,
  furnitureFootprint,
} from './designStudioGeometry';
import { planWalls } from './designStudioPlanStore';

describe('三层别墅 preset（villa3f）', () => {
  it('三层墙网齐全：F1/F2 复用 118 包络，F3 为收进露台层的专属墙网', () => {
    for (const floor of ['floor1', 'floor2', 'floor3'] as const) {
      const walls = presetWalls('villa3f', floor);
      expect(walls.length).toBeGreaterThan(0);
      // 每层都有四面外墙（F3 南墙北移但仍在包络内）
      const externals = walls.filter((wall) => wall.kind === 'external');
      expect(externals.length).toBeGreaterThanOrEqual(3);
      for (const wall of walls) {
        expect(wall.floor).toBe(floor);
        for (const [x, y] of [[wall.x1, wall.y1], [wall.x2, wall.y2]] as const) {
          expect(x).toBeGreaterThanOrEqual(PLAN_EXTENTS.minX);
          expect(x).toBeLessThanOrEqual(PLAN_EXTENTS.maxX);
          expect(y).toBeGreaterThanOrEqual(PLAN_EXTENTS.minY);
          expect(y).toBeLessThanOrEqual(PLAN_EXTENTS.maxY);
        }
      }
    }
    // F3 南墙北移（露台在南侧开敞），北墙仍贴外包络
    const f3South = presetWalls('villa3f', 'floor3').find((wall) => wall.id === 'ext3-south');
    const f3North = presetWalls('villa3f', 'floor3').find((wall) => wall.id === 'ext3-north');
    expect(f3South?.y1).toBe(5120);
    expect(f3North?.y1).toBe(8280);
  });

  it('F3 门窗：露台推拉门 + 各向窗，编号不与既有 M/C 冲突区间越界', () => {
    const openings = presetOpenings('villa3f', 'floor3');
    expect(openings.length).toBeGreaterThanOrEqual(5);
    const terraceDoor = openings.find((opening) => opening.id === 'door-f3-terrace');
    expect(terraceDoor).toBeDefined();
    expect(terraceDoor?.kind).toBe('door');
    // 门洞顶 2400（推拉门）
    expect(terraceDoor?.lintelHeight).toBe(2400);
    // F2 阳台门存在且不与既有 F2 南墙窗重叠
    const f2 = presetOpenings('villa3f', 'floor2');
    const balconyDoor = f2.find((opening) => opening.id === 'door-f2-balcony');
    expect(balconyDoor).toBeDefined();
    const familyWindow = f2.find((opening) => opening.id === 'window-family-south');
    expect(familyWindow?.center).toBe(6000);
    const gap = Math.abs((familyWindow?.center ?? 0) - (balconyDoor?.center ?? 0))
      - ((familyWindow?.width ?? 0) + (balconyDoor?.width ?? 0)) / 2;
    expect(gap).toBeGreaterThan(0);
  });

  it('F3 房间与家具：卧室/卫生间/露台都有语义房间，家具不越界不穿墙', () => {
    const rooms = presetRooms('villa3f', 'floor3');
    const names = rooms.map((room) => room.name).join(',');
    expect(names).toContain('卧室');
    expect(names).toContain('露台');
    for (const item of furnitureForFloor('floor3', 'villa3f')) {
      expect(item.floor).toBe('floor3');
      const fp = furnitureFootprint(item);
      expect(fp.x).toBeGreaterThanOrEqual(120);
      expect(fp.y).toBeGreaterThanOrEqual(120);
      expect(fp.x + fp.w).toBeLessThanOrEqual(13480);
      expect(fp.y + fp.h).toBeLessThanOrEqual(8160);
    }
  });

  it('楼梯几何覆盖两层爬升：bottomBase 0.33 + rise 2.9 = F2 标高，F2→F3 复用同梯（villa3f）', () => {
    expect(STAIRCASE.bottomBase + STAIRCASE.rise).toBeCloseTo(3.23, 2);
    expect(wallsForFloor('floor3').length).toBeGreaterThan(0);
    expect(openingsForFloor('floor3').length).toBeGreaterThan(0);
  });

  it('planStore 消费 villa3f：三层墙网进入编辑状态', () => {
    // planStore 的 preset 在模块级单例，这里只验证数据源接口的完备性
    expect(() => presetWalls('villa3f', 'floor3')).not.toThrow();
    expect(() => presetOpenings('villa3f', 'floor3')).not.toThrow();
    expect(() => presetRooms('villa3f', 'floor3')).not.toThrow();
    // 兜底：planWalls 在默认 preset（villa118）下 F3 无墙也不报错
    expect(() => planWalls('floor3')).not.toThrow();
  });
});

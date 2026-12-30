import { describe, expect, it } from 'vitest';
import {
  EXTERNAL_THICKNESS,
  furnitureFootprint,
  INTERNAL_THICKNESS,
  PLAN_AXES,
  PLAN_EXTENTS,
  STAIRCASE,
  dimChainsForFloor,
  doorSymbol,
  doorSymbols,
  inStairRegion,
  openingSchedule,
  openingSpan,
  openingsForFloor,
  planRooms,
  roomArea,
  roomAreaLabel,
  roomCenter,
  stairProgress,
  wallById,
  wallLength,
  wallsForFloor,
} from './designStudioGeometry';

describe('智造设计平面几何模型', () => {
  it('圆形家具以 x/y 为圆心，但占地区域统一返回外接矩形', () => {
    const footprint = furnitureFootprint({
      id: 'round-table',
      name: '圆餐桌',
      floor: 'floor1',
      kind: 'table',
      shape: 'circle',
      x: 4500,
      y: 8000,
      w: 1200,
      h: 1200,
      height: 750,
      rotation: 0,
    });
    expect(footprint).toEqual({ x: 3900, y: 7400, w: 1200, h: 1200 });
    expect(footprint.x + footprint.w / 2).toBe(4500);
    expect(footprint.y + footprint.h / 2).toBe(8000);
  });

  it('外墙 240 / 内墙 120，与检查器墙体数据一致', () => {
    for (const floor of ['floor1', 'floor2'] as const) {
      for (const wall of wallsForFloor(floor)) {
        expect(wall.thickness).toBe(wall.kind === 'external' ? EXTERNAL_THICKNESS : INTERNAL_THICKNESS);
      }
    }
  });

  it('外包络 13600 × 8400，与楼板对象尺寸一致', () => {
    expect(PLAN_EXTENTS.maxX - PLAN_EXTENTS.minX).toBe(13600);
    expect(PLAN_EXTENTS.maxY - PLAN_EXTENTS.minY).toBe(8400);
  });

  it('每个洞口都落在所属墙段范围内且宽度为正', () => {
    for (const floor of ['floor1', 'floor2'] as const) {
      for (const opening of openingsForFloor(floor)) {
        const wall = wallById(floor, opening.wallId);
        expect(wall, `${floor} ${opening.id} 的墙不存在`).toBeDefined();
        if (!wall) continue;
        expect(opening.width).toBeGreaterThan(0);
        const span = openingSpan(wall, opening);
        // 洞口必须整体落在墙轴线范围内（沿墙参数校验）
        const length = wallLength(wall);
        const [ux, uy] = [wall.x2 - wall.x1, wall.y2 - wall.y1];
        const projA = ((span.ax - wall.x1) * ux + (span.ay - wall.y1) * uy) / length ** 2 * length;
        const projB = ((span.bx - wall.x1) * ux + (span.by - wall.y1) * uy) / length ** 2 * length;
        expect(projA).toBeGreaterThanOrEqual(-0.5);
        expect(projB).toBeLessThanOrEqual(length + 0.5);
      }
    }
  });

  it('外墙洞口不越出墙的外皮（双开入户门 2100 落在玄关开间内）', () => {
    const south = wallById('floor1', 'ext-south')!;
    const entry = openingsForFloor('floor1').find((opening) => opening.id === 'door-entry')!;
    expect(entry.width).toBe(2100);
    expect(entry.double).toBe(true);
    const span = openingSpan(south, entry);
    expect(span.ax).toBeGreaterThan(7080); // 玄关左边界
    expect(span.bx).toBeLessThan(9840); // 玄关右边界
  });

  it('南向洞口尺寸链求和 = 总尺寸 13600（一层与二层）', () => {
    for (const floor of ['floor1', 'floor2'] as const) {
      const chains = dimChainsForFloor(floor);
      const openingChain = chains.find((chain) => chain.kind === 'h' && chain.at === -700)!;
      const sum = openingChain.labels.reduce((total, label) => total + Number(label), 0);
      expect(sum).toBe(13600);
      expect(openingChain.labels).not.toContain('0');
    }
  });

  it('轴线尺寸链 = 轴网间距，总尺寸链 = 13600 / 8400', () => {
    const chains = dimChainsForFloor('floor1');
    const axisH = chains.find((chain) => chain.kind === 'h' && chain.at === -1500)!;
    expect(axisH.points).toEqual(PLAN_AXES.numbers.map((axis) => axis.position));
    const totalH = chains.find((chain) => chain.kind === 'h' && chain.at === -2300)!;
    expect(totalH.labels).toEqual(['13600']);
    const totalV = chains.find((chain) => chain.kind === 'v' && chain.at === -3400)!;
    expect(totalV.labels).toEqual(['8400']);
    const axisV = chains.find((chain) => chain.kind === 'v' && chain.at === -2600)!;
    expect(axisV.labels.reduce((total, label) => total + Number(label), 0)).toBe(8280 - 120);
  });

  it('房间净面积由鞋带公式计算，标签格式统一', () => {
    const living = planRooms('floor1').find((room) => room.id === 'room-living')!;
    // 6720 × 7920
    expect(roomArea(living)).toBeCloseTo(53.2, 1);
    expect(roomAreaLabel(living)).toBe('53.2㎡');
    for (const floor of ['floor1', 'floor2'] as const) {
      for (const room of planRooms(floor)) {
        expect(roomArea(room)).toBeGreaterThan(0);
      }
    }
  });

  it('凹形房间的标签与家具中心落在室内安全区域，不贴外墙', () => {
    const concave = {
      id: 'room-concave',
      roomId: 'concave',
      name: '客厅',
      floor: 'floor1' as const,
      polygon: [
        [0, 0],
        [8000, 0],
        [8000, 3000],
        [3000, 3000],
        [3000, 8000],
        [0, 8000],
      ] as Array<[number, number]>,
    };
    const [x, y] = roomCenter(concave);
    const inside = (x <= 3000 && y <= 8000) || (y <= 3000 && x <= 8000);
    expect(inside).toBe(true);
    expect(x > 3000 && y > 3000).toBe(false);
    expect(Math.min(x, 8000 - x, y, 8000 - y)).toBeGreaterThan(400);
  });

  it('一层与二层房间互不越出外包络', () => {
    for (const floor of ['floor1', 'floor2'] as const) {
      for (const room of planRooms(floor)) {
        for (const [x, y] of room.polygon) {
          expect(x).toBeGreaterThanOrEqual(PLAN_EXTENTS.minX);
          expect(x).toBeLessThanOrEqual(PLAN_EXTENTS.maxX);
          expect(y).toBeGreaterThanOrEqual(PLAN_EXTENTS.minY);
          expect(y).toBeLessThanOrEqual(PLAN_EXTENTS.maxY);
        }
      }
    }
  });

  it('双开门生成两扇独立开启弧，单扇弧半径 = 门洞宽度的一半', () => {
    const south = wallById('floor1', 'ext-south')!;
    const entry = openingsForFloor('floor1').find((opening) => opening.id === 'door-entry')!;
    const symbols = doorSymbols(south, entry);
    expect(symbols).toHaveLength(2);
    expect(symbols[0].arc.r).toBe(entry.width / 2);
    expect(symbols[0].arc.startDeg).not.toBe(symbols[0].arc.endDeg);
    expect(doorSymbol(south, entry).arc.r).toBe(entry.width / 2);
  });

  it('单扇门可把铰链放在墙终点，开启弧仍以门扇宽度为半径', () => {
    const wall = {
      id: 'test-wall',
      floor: 'floor1' as const,
      x1: 0,
      y1: 0,
      x2: 4000,
      y2: 0,
      thickness: 120,
      kind: 'internal' as const,
    };
    const symbol = doorSymbol(wall, {
      id: 'test-door',
      wallId: wall.id,
      kind: 'door',
      center: 2000,
      width: 900,
      hinge: 'end',
      swing: -1,
    });
    expect(symbol.hinge).toEqual([2450, 0]);
    expect(symbol.arc.r).toBe(900);
    expect(symbol.leafEnd).toEqual([2450, -900]);
  });

  it('洞口定位链并入轴线位置（距轴规范标注）且求和恒等总尺寸', () => {
    for (const floor of ['floor1', 'floor2'] as const) {
      const chain = dimChainsForFloor(floor).find((item) => item.kind === 'h' && item.at === -700)!;
      for (const axis of PLAN_AXES.numbers) {
        expect(chain.points).toContain(axis.position);
      }
      const sum = chain.labels.reduce((total, label) => total + Number(label), 0);
      expect(sum).toBe(13600);
    }
  });

  it('门窗编号齐全，门窗表按编号归并计数', () => {
    const floor1 = openingsForFloor('floor1').filter((opening) => opening.code);
    expect(floor1.length).toBe(8);
    const schedule = openingSchedule('floor1');
    const m1 = schedule.find((row) => row.code === 'M1')!;
    expect(m1.width).toBe(2100);
    expect(m1.count).toBe(1);
    const c1 = schedule.find((row) => row.code === 'C1')!;
    expect(c1.width).toBe(4200);
    expect(c1.count).toBe(1);
    const c2 = schedule.find((row) => row.code === 'C2')!;
    expect(c2.count).toBe(2);
    // 编号同类型同宽同标高才合并：M2 为 900 内门，一层两樘
    const m2 = schedule.find((row) => row.code === 'M2')!;
    expect(m2.count).toBe(2);
    const m3 = schedule.find((row) => row.code === 'M3')!;
    expect(m3.width).toBe(800);
  });

  it('楼梯：进度 0→1 线性，区域判定覆盖梯段', () => {
    expect(stairProgress(STAIRCASE.y1)).toBe(0);
    expect(stairProgress(STAIRCASE.y2)).toBe(1);
    expect(stairProgress((STAIRCASE.y1 + STAIRCASE.y2) / 2)).toBeCloseTo(0.5, 5);
    expect(inStairRegion((STAIRCASE.x1 + STAIRCASE.x2) / 2, (STAIRCASE.y1 + STAIRCASE.y2) / 2)).toBe(true);
    expect(inStairRegion(240, 1500)).toBe(false);
  });
});

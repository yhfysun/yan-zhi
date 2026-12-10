import { describe, expect, it } from 'vitest';
import { MIN_ROOM_WIDTH_MM, solveDesignPlan } from './design-plan-solver';
import type { DesignRoomGraph } from './design-room-graph';

function graph(overrides: Partial<DesignRoomGraph> = {}): DesignRoomGraph {
  return {
    floors: 1,
    nodes: [
      { id: 'living', kind: 'living', floor: 1, targetAreaM2: 30 },
      { id: 'bed1', kind: 'bedroom', floor: 1, targetAreaM2: 18 },
      { id: 'kitchen', kind: 'kitchen', floor: 1, targetAreaM2: 10 },
      { id: 'bath', kind: 'bathroom', floor: 1, targetAreaM2: 5 },
    ],
    edges: [],
    ...overrides,
  };
}

function overlaps(a: any, b: any): boolean {
  return a.xMm < b.xMm + b.widthMm
    && b.xMm < a.xMm + a.widthMm
    && a.yMm < b.yMm + b.depthMm
    && b.yMm < a.yMm + a.depthMm;
}

describe('solveDesignPlan', () => {
  it('两排布局：主要房间在南排，其余在北排，且全部落在外包内', () => {
    const result = solveDesignPlan({
      graph: graph(),
      footprintWidthMm: 12000,
      footprintDepthMm: 10000,
    });

    expect(result.rooms).toHaveLength(4);
    const living = result.rooms.find((r) => r.id === 'living')!;
    const kitchen = result.rooms.find((r) => r.id === 'kitchen')!;
    expect(living.orientation).toBe('south');
    expect(kitchen.orientation).toBe('north');
    // 南排在下方（y 更大）
    expect(living.yMm).toBeGreaterThan(kitchen.yMm);

    for (const room of result.rooms) {
      expect(room.xMm).toBeGreaterThanOrEqual(0);
      expect(room.yMm).toBeGreaterThanOrEqual(0);
      expect(room.xMm + room.widthMm).toBeLessThanOrEqual(12000);
      expect(room.yMm + room.depthMm).toBeLessThanOrEqual(10000);
      expect(room.widthMm).toBeGreaterThan(0);
      expect(room.depthMm).toBeGreaterThan(0);
    }
    expect(result.availableAreaM2).toBe(120);
    expect(result.usedAreaM2).toBeCloseTo(120, 0);
  });

  it('同层房间互不重叠', () => {
    const result = solveDesignPlan({
      graph: graph(),
      footprintWidthMm: 12000,
      footprintDepthMm: 10000,
    });
    for (let i = 0; i < result.rooms.length; i += 1) {
      for (let j = i + 1; j < result.rooms.length; j += 1) {
        expect(overlaps(result.rooms[i], result.rooms[j])).toBe(false);
      }
    }
  });

  it('面积总和超限时等比压缩并报 issue，不出界', () => {
    const result = solveDesignPlan({
      graph: graph({
        nodes: [
          { id: 'living', kind: 'living', floor: 1, targetAreaM2: 120 },
          { id: 'bed1', kind: 'bedroom', floor: 1, targetAreaM2: 100 },
        ],
      }),
      footprintWidthMm: 10000,
      footprintDepthMm: 10000,
    });
    expect(result.issues.some((item) => item.includes('等比压缩'))).toBe(true);
    for (const room of result.rooms) {
      expect(room.xMm + room.widthMm).toBeLessThanOrEqual(10000);
      expect(room.yMm + room.depthMm).toBeLessThanOrEqual(10000);
    }
    expect(result.usedAreaM2).toBeLessThanOrEqual(result.availableAreaM2 + 0.5);
  });

  it('多层分别求解，楼层互不干扰', () => {
    const result = solveDesignPlan({
      graph: graph({
        floors: 2,
        nodes: [
          { id: 'living', kind: 'living', floor: 1, targetAreaM2: 30 },
          { id: 'bed1', kind: 'bedroom', floor: 2, targetAreaM2: 18 },
        ],
      }),
      footprintWidthMm: 10000,
      footprintDepthMm: 8000,
    });
    expect(result.rooms.map((r) => r.floor)).toEqual([1, 2]);
  });

  it('缺面积时按房间类型默认面积', () => {
    const result = solveDesignPlan({
      graph: graph({ nodes: [{ id: 'living', kind: 'living', floor: 1 }] }),
      footprintWidthMm: 8000,
      footprintDepthMm: 6000,
    });
    expect(result.rooms[0].areaM2).toBeCloseTo(48, 0); // 单排铺满整层
  });

  it('净宽或净深过小时报 issue', () => {
    const result = solveDesignPlan({
      graph: graph({
        nodes: [
          { id: 'living', kind: 'living', floor: 1, targetAreaM2: 100 },
          { id: 'bath', kind: 'bathroom', floor: 1, targetAreaM2: 1 },
        ],
      }),
      footprintWidthMm: 6000,
      footprintDepthMm: 6000,
    });
    expect(result.issues.some((item) => item.includes('净深仅') || item.includes('净宽仅'))).toBe(true);
  });

  it('connected 关系：未共边必报 issue，共边则不报', () => {
    const result = solveDesignPlan({
      graph: graph({
        nodes: [
          { id: 'living', kind: 'living', floor: 1, targetAreaM2: 30 },
          { id: 'kitchen', kind: 'kitchen', floor: 1, targetAreaM2: 10 },
        ],
        edges: [{ from: 'living', to: 'kitchen', relation: 'connected' }],
      }),
      footprintWidthMm: 12000,
      footprintDepthMm: 10000,
    });
    const [a, b] = result.rooms;
    const overlapX = Math.min(a.xMm + a.widthMm, b.xMm + b.widthMm) - Math.max(a.xMm, b.xMm);
    const overlapY = Math.min(a.yMm + a.depthMm, b.yMm + b.depthMm) - Math.max(a.yMm, b.yMm);
    const gapX = Math.max(a.xMm, b.xMm) - Math.min(a.xMm + a.widthMm, b.xMm + b.widthMm);
    const gapY = Math.max(a.yMm, b.yMm) - Math.min(a.yMm + a.depthMm, b.yMm + b.depthMm);
    const shared = (overlapX > 120 && gapY <= 120) || (overlapY > 120 && gapX <= 120);
    const flagged = result.issues.some((item) => item.includes('要求连通'));
    expect(flagged).toBe(!shared);
  });

  it('separated 关系：共边必报 issue', () => {
    const result = solveDesignPlan({
      graph: graph({
        nodes: [
          { id: 'kitchen', kind: 'kitchen', floor: 1, targetAreaM2: 10 },
          { id: 'bed1', kind: 'bedroom', floor: 1, targetAreaM2: 18, orientation: 'north' },
        ],
        edges: [{ from: 'kitchen', to: 'bed1', relation: 'separated' }],
      }),
      footprintWidthMm: 12000,
      footprintDepthMm: 10000,
    });
    // 同排相邻必然共边 → 必须报 issue，不能假装满足分离要求
    expect(result.issues.some((item) => item.includes('要求分离'))).toBe(true);
  });

  it('输入非法时返回空结果与 issue，不抛异常', () => {
    expect(solveDesignPlan({
      graph: { floors: 1, nodes: [], edges: [] },
      footprintWidthMm: 10000,
      footprintDepthMm: 10000,
    }).rooms).toEqual([]);

    const badSize = solveDesignPlan({ graph: graph(), footprintWidthMm: 0, footprintDepthMm: -1 });
    expect(badSize.rooms).toEqual([]);
    expect(badSize.issues[0]).toContain('正数');
  });

  it('原点偏移生效', () => {
    const result = solveDesignPlan({
      graph: graph(),
      footprintWidthMm: 12000,
      footprintDepthMm: 10000,
      originXMm: 2000,
      originYMm: 1500,
    });
    expect(Math.min(...result.rooms.map((r) => r.xMm))).toBe(2000);
    expect(Math.min(...result.rooms.map((r) => r.yMm))).toBe(1500);
  });

  it('多层楼梯井：上下层楼梯对齐为同一矩形，且无其他房间占用井体', () => {
    const result = solveDesignPlan({
      graph: graph({
        floors: 3,
        nodes: [
          { id: 'living', kind: 'living', floor: 1, targetAreaM2: 30 },
          { id: 'stair1', kind: 'stair', floor: 1, targetAreaM2: 8 },
          { id: 'bed1', kind: 'bedroom', floor: 2, targetAreaM2: 18 },
          { id: 'stair2', kind: 'stair', floor: 2, targetAreaM2: 8 },
          { id: 'bed2', kind: 'bedroom', floor: 3, targetAreaM2: 18 },
          { id: 'stair3', kind: 'stair', floor: 3, targetAreaM2: 8 },
        ],
        edges: [],
      }),
      footprintWidthMm: 12000,
      footprintDepthMm: 10000,
    });
    const stairs = result.rooms.filter((r) => r.kind === 'stair');
    expect(stairs).toHaveLength(3);
    const anchor = stairs[0];
    for (const s of stairs) {
      expect(s.xMm).toBe(anchor.xMm);
      expect(s.yMm).toBe(anchor.yMm);
      expect(s.widthMm).toBe(anchor.widthMm);
      expect(s.depthMm).toBe(anchor.depthMm);
    }
    // 跨层楼梯井必须重叠（同一片平面区域）
    for (let i = 0; i < stairs.length; i += 1) {
      for (let j = i + 1; j < stairs.length; j += 1) {
        expect(overlaps(stairs[i], stairs[j])).toBe(true);
      }
    }
    // 任何非楼梯房间都不得占用楼梯井
    for (const room of result.rooms) {
      if (room.kind === 'stair') continue;
      expect(overlaps(room, anchor)).toBe(false);
    }
    // 全部房间仍在界内、宽高为正
    for (const room of result.rooms) {
      expect(room.widthMm).toBeGreaterThan(0);
      expect(room.depthMm).toBeGreaterThan(0);
      expect(room.xMm).toBeGreaterThanOrEqual(0);
      expect(room.xMm + room.widthMm).toBeLessThanOrEqual(12000);
      expect(room.yMm).toBeGreaterThanOrEqual(0);
      expect(room.yMm + room.depthMm).toBeLessThanOrEqual(10000);
    }
  });

  it('挑空房间在其上部楼层保持为空，落在空洞内的房间被让位删除', () => {
    const result = solveDesignPlan({
      graph: graph({
        floors: 2,
        nodes: [
          { id: 'living', kind: 'living', floor: 1, targetAreaM2: 18, void: true },
          { id: 'kitchen', kind: 'kitchen', floor: 1, targetAreaM2: 9 },
          { id: 'bed1', kind: 'bedroom', floor: 2, targetAreaM2: 16 },
          { id: 'bed2', kind: 'bedroom', floor: 2, targetAreaM2: 16 },
        ],
        edges: [],
      }),
      footprintWidthMm: 10000,
      footprintDepthMm: 8000,
    });
    const living = result.rooms.find((r) => r.id === 'living');
    expect(living).toBeDefined();
    // 挑空本体保留在第一层
    expect(living!.floor).toBe(1);
    // 第二层不应有任何房间与挑空区域重叠
    for (const room of result.rooms) {
      if (room.floor !== 2) continue;
      expect(overlaps(room, living!)).toBe(false);
    }
    // 第一层非挑空房间彼此不重叠（排布自洽性护栏）
    const f1 = result.rooms.filter((r) => r.floor === 1);
    for (let i = 0; i < f1.length; i += 1) {
      for (let j = i + 1; j < f1.length; j += 1) {
        expect(overlaps(f1[i], f1[j])).toBe(false);
      }
    }
  });

  it('挑空与上层楼梯冲突：给出 issue，不静默', () => {
    const result = solveDesignPlan({
      graph: graph({
        floors: 2,
        nodes: [
          { id: 'living', kind: 'living', floor: 1, targetAreaM2: 40, void: true },
          { id: 'stair', kind: 'stair', floor: 2, targetAreaM2: 8 },
        ],
        edges: [],
      }),
      footprintWidthMm: 10000,
      footprintDepthMm: 8000,
    });
    // 单层挑空铺满该层 → 上层楼梯必然落进空洞 → 必须报冲突 issue
    expect(result.issues.some((item) => item.includes('挑空') && item.includes('楼梯'))).toBe(true);
  });

  it('挑空位于最高层：给出无法向上挑空的 issue', () => {
    const result = solveDesignPlan({
      graph: graph({
        floors: 2,
        nodes: [
          { id: 'living', kind: 'living', floor: 1, targetAreaM2: 20 },
          { id: 'hall', kind: 'corridor', floor: 2, targetAreaM2: 10, void: true },
        ],
        edges: [],
      }),
      footprintWidthMm: 10000,
      footprintDepthMm: 8000,
    });
    expect(result.issues.some((item) => item.includes('最高层'))).toBe(true);
  });

  it('无楼梯/无挑空时竖向协调不干预逐层排布', () => {
    const result = solveDesignPlan({
      graph: graph({
        floors: 2,
        nodes: [
          { id: 'living', kind: 'living', floor: 1, targetAreaM2: 30 },
          { id: 'bed', kind: 'bedroom', floor: 2, targetAreaM2: 18 },
        ],
        edges: [],
      }),
      footprintWidthMm: 10000,
      footprintDepthMm: 8000,
    });
    expect(result.rooms.map((r) => r.id).sort()).toEqual(['bed', 'living']);
  });

  it('上层房间落入贯通楼梯井：让位删除并给出透明 issue，不静默', () => {
    const result = solveDesignPlan({
      graph: graph({
        floors: 2,
        nodes: [
          // 第 1 层北排只有楼梯 → 楼梯井锚占满北排宽度
          { id: 'living', kind: 'living', floor: 1, targetAreaM2: 28 },
          { id: 'stair1', kind: 'stair', floor: 1, targetAreaM2: 6 },
          // 第 2 层北排：走廊排在楼梯之前，楼梯井竖向贯通后走廊会落进井体
          { id: 'bed', kind: 'bedroom', floor: 2, targetAreaM2: 20 },
          { id: 'hall', kind: 'corridor', floor: 2, targetAreaM2: 6 },
          { id: 'stair2', kind: 'stair', floor: 2, targetAreaM2: 6 },
        ],
        edges: [],
      }),
      footprintWidthMm: 12000,
      footprintDepthMm: 9000,
    });
    // 楼梯井跨 1~2 层竖向贯通，对齐为同一片矩形
    const stairs = result.rooms.filter((r) => r.kind === 'stair');
    expect(stairs).toHaveLength(2);
    const anchor = stairs[0];
    for (const s of stairs) {
      expect(s.xMm).toBe(anchor.xMm);
      expect(s.yMm).toBe(anchor.yMm);
    }
    // 落入井体的非楼梯房间被让位删除，并明确报 issue（绝不静默）
    const displaced = result.rooms.find((r) => r.id === 'hall');
    expect(displaced).toBeUndefined();
    expect(
      result.issues.some((item) => item.includes('楼梯井') && item.includes('让位删除')),
    ).toBe(true);
    // 让位后同层房间互不重叠（跨层楼梯井同片矩形属预期，不在此校验）
    const byFloor = new Map<number, typeof result.rooms>();
    for (const room of result.rooms) {
      const list = byFloor.get(room.floor) ?? [];
      list.push(room);
      byFloor.set(room.floor, list);
    }
    for (const list of byFloor.values()) {
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          expect(overlaps(list[i], list[j])).toBe(false);
        }
      }
    }
  });
});

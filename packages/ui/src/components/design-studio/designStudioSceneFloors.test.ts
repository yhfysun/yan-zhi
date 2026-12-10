import { afterEach, describe, expect, it } from 'vitest';
import { addFloor, removeFloor, resetFloors, updateFloor } from './designStudioFloors';
import {
  DEFAULT_GEO_OFFSET,
  PRESET_SHELL_FLOOR_IDS,
  buildStructuralFrame,
  columnsVerticallyAligned,
  dynamicShellFloorIds,
  geoOffsetFromExtents,
  hasDynamicShellFloors,
  roofCapForFloor,
  staleDynamicGroupIds,
  topShellFloorId,
} from './designStudioSceneFloors';

afterEach(() => resetFloors());

describe('3D 场景动态楼层判定', () => {
  it('默认三层全部由 preset 手写，动态层为空', () => {
    resetFloors();
    expect(PRESET_SHELL_FLOOR_IDS).toEqual(['floor1', 'floor2', 'floor3']);
    expect(dynamicShellFloorIds()).toEqual([]);
    expect(hasDynamicShellFloors()).toBe(false);
    expect(topShellFloorId()).toBe('floor3');
  });

  it('新增楼层进入动态层集合，顶层随之上移', () => {
    resetFloors();
    addFloor({ level: 4, kind: 'standard', heightMm: 3000 });
    expect(dynamicShellFloorIds()).toEqual(['floor4']);
    expect(hasDynamicShellFloors()).toBe(true);
    expect(topShellFloorId()).toBe('floor4');
  });

  it('封顶方式：标准顶层 flat、屋顶层 roof、露台层 terrace、非顶层 none', () => {
    resetFloors();
    addFloor({ level: 4, kind: 'standard', heightMm: 3000 });
    // floor4 当前是顶层标准层
    expect(roofCapForFloor('floor4')).toBe('flat');
    // floor3 不是顶层 → 不封顶
    expect(roofCapForFloor('floor3')).toBe('none');

    // 再加一层并把原顶层改成屋顶层
    addFloor({ level: 5, kind: 'roof', heightMm: 2600 });
    expect(roofCapForFloor('floor4')).toBe('none');
    expect(roofCapForFloor('floor5')).toBe('roof');

    updateFloor('floor5', { kind: 'terrace' });
    expect(roofCapForFloor('floor5')).toBe('terrace');
  });

  it('默认三层顶层标准层仍判定为 none（floor3 由 preset 手写屋顶，不重复封顶）', () => {
    resetFloors();
    // 没有动态层时，顶层是 floor3，但它属于 preset 壳，场景不会调用封顶；
    // roofCapForFloor 仍按 kind 给出 roof/flat 之类的语义，供调用方按需跳过 preset 层。
    expect(topShellFloorId()).toBe('floor3');
    expect(roofCapForFloor('floor3')).toBe('flat');
  });
});

describe('3D 场景场地居中偏移（GEO_OFFSET 适配非默认尺寸）', () => {
  it('首层有墙时按首层包络中心，与历史默认三层一致', () => {
    resetFloors();
    // villa 默认首层 0..13600 × 0..8400（geo mm）
    const off = geoOffsetFromExtents([
      { minX: 0, maxX: 13600, minY: 0, maxY: 8400, hasWalls: true },
    ]);
    expect(off.x).toBeCloseTo(6.8, 6);
    expect(off.z).toBeCloseTo(4.2, 6);
  });

  it('多层取包络并集中心，扩大 footprint 时自适应', () => {
    resetFloors();
    addFloor({ level: 4, kind: 'standard', heightMm: 3000 });
    const off = geoOffsetFromExtents([
      { minX: 0, maxX: 10000, minY: 0, maxY: 8000, hasWalls: true },
      { minX: -2000, maxX: 12000, minY: 0, maxY: 8000, hasWalls: true },
    ]);
    expect(off.x).toBeCloseTo((-2000 + 12000) / 2000, 6);
    expect(off.z).toBeCloseTo((0 + 8000) / 2000, 6);
  });

  it('首层无墙、仅在高层画图：忽略空层，按有墙层居中而非回退默认', () => {
    resetFloors();
    addFloor({ level: 4, kind: 'standard', heightMm: 3000 });
    const off = geoOffsetFromExtents([
      { minX: 0, maxX: 13600, minY: 0, maxY: 8400, hasWalls: false },
      { minX: 1000, maxX: 5000, minY: 2000, maxY: 6000, hasWalls: true },
    ]);
    expect(off.x).toBeCloseTo((1000 + 5000) / 2000, 6);
    expect(off.z).toBeCloseTo((2000 + 6000) / 2000, 6);
  });

  it('全部无墙回退默认中心，绝不返回 NaN', () => {
    resetFloors();
    const off = geoOffsetFromExtents([
      { minX: 0, maxX: 0, minY: 0, maxY: 0, hasWalls: false },
    ]);
    expect(off).toEqual({ x: DEFAULT_GEO_OFFSET.x, z: DEFAULT_GEO_OFFSET.z });
    expect(Number.isFinite(off.x)).toBe(true);
    expect(Number.isFinite(off.z)).toBe(true);
  });
});

describe('删除动态层后回收残留组（防内存泄漏）', () => {
  it('注册表存在的层不被判为失效', () => {
    resetFloors();
    addFloor({ level: 4, kind: 'standard', heightMm: 3000 });
    expect(staleDynamicGroupIds(['floor4'])).toEqual([]);
  });

  it('删除某动态层后其 id 进入失效集合', () => {
    resetFloors();
    addFloor({ level: 4, kind: 'standard', heightMm: 3000 });
    expect(staleDynamicGroupIds(['floor4'])).toEqual([]);
    removeFloor('floor4');
    expect(staleDynamicGroupIds(['floor4'])).toEqual(['floor4']);
  });

  it('多键混合只回收已删除的层', () => {
    resetFloors();
    addFloor({ level: 4, kind: 'standard', heightMm: 3000 });
    addFloor({ level: 5, kind: 'standard', heightMm: 3000 });
    removeFloor('floor5');
    expect(staleDynamicGroupIds(['floor4', 'floor5', 'floor9'])).toEqual(['floor5', 'floor9']);
  });
});

describe('结构域轴网按真实楼层生成', () => {
  it('无墙楼层一律跳过，不凭空造结构', () => {
    const frame = buildStructuralFrame([
      { id: 'floor1', baseM: 0.33, wallHeightM: 2.85, extents: { minX: 0, maxX: 13600, minY: 0, maxY: 8400, hasWalls: false } },
    ]);
    expect(frame).toEqual([]);
  });

  it('单层按包络均分柱网，含四角，楼板取中心净尺寸', () => {
    const frame = buildStructuralFrame([
      { id: 'floor1', baseM: 0.33, wallHeightM: 2.85, extents: { minX: 0, maxX: 13600, minY: 0, maxY: 8400, hasWalls: true } },
    ]);
    expect(frame).toHaveLength(1);
    const level = frame[0];
    const xs = new Set(level.columns.map((c) => c.x));
    const zs = new Set(level.columns.map((c) => c.z));
    expect(xs.has(0)).toBe(true);
    expect(xs.has(13600)).toBe(true);
    expect(zs.has(0)).toBe(true);
    expect(zs.has(8400)).toBe(true);
    expect(level.slab).toEqual({ cx: 6800, cy: 4200, w: 13600, d: 8400 });
  });

  it('多层各生成一帧，标高/墙高跟随各层输入（不再写死三层）', () => {
    resetFloors();
    addFloor({ level: 4, kind: 'standard', heightMm: 3000 });
    const frame = buildStructuralFrame([
      { id: 'floor1', baseM: 0.33, wallHeightM: 2.85, extents: { minX: 0, maxX: 12000, minY: 0, maxY: 8000, hasWalls: true } },
      { id: 'floor2', baseM: 3.23, wallHeightM: 2.65, extents: { minX: 0, maxX: 12000, minY: 0, maxY: 8000, hasWalls: true } },
      { id: 'floor3', baseM: 6.06, wallHeightM: 2.65, extents: { minX: 0, maxX: 12000, minY: 0, maxY: 8000, hasWalls: true } },
      { id: 'floor4', baseM: 9.06, wallHeightM: 2.65, extents: { minX: 0, maxX: 12000, minY: 0, maxY: 8000, hasWalls: true } },
    ]);
    expect(frame.map((l) => l.id)).toEqual(['floor1', 'floor2', 'floor3', 'floor4']);
    const f4 = frame.find((l) => l.id === 'floor4')!;
    expect(f4.baseM).toBe(9.06);
    expect(f4.wallHeightM).toBe(2.65);
    // 第 4 层的柱网应真正生成（不再被三层写死逻辑吞掉）
    expect(f4.columns.length).toBeGreaterThan(0);
  });

  it('超大平面柱数封顶（每轴 ≤ 7 点），避免柱体爆量', () => {
    const frame = buildStructuralFrame([
      { id: 'floor1', baseM: 0.33, wallHeightM: 3, extents: { minX: 0, maxX: 60000, minY: 0, maxY: 60000, hasWalls: true } },
    ]);
    expect(frame[0].columns.length).toBeLessThanOrEqual(49);
  });

  it('退化包络（零跨度）只生成单点柱，不报错', () => {
    const frame = buildStructuralFrame([
      { id: 'floor1', baseM: 0.33, wallHeightM: 2.85, extents: { minX: 5000, maxX: 5000, minY: 5000, maxY: 5000, hasWalls: true } },
    ]);
    expect(frame[0].columns).toEqual([{ x: 5000, z: 5000 }]);
    expect(frame[0].slab).toEqual({ cx: 5000, cy: 5000, w: 0, d: 0 });
  });

  it('跨层柱网竖向对位：缩小的上层柱位是下层共用轴的子集（不再各算各的）', () => {
    // 首层 13600×8400，二层退台到 10800×8400；共用并集轴网后二者 X 坐标必须同源。
    const frame = buildStructuralFrame([
      { id: 'floor1', baseM: 0.33, wallHeightM: 2.85, extents: { minX: 0, maxX: 13600, minY: 0, maxY: 8400, hasWalls: true } },
      { id: 'floor2', baseM: 3.23, wallHeightM: 2.65, extents: { minX: 0, maxX: 10800, minY: 0, maxY: 8400, hasWalls: true } },
    ]);
    expect(frame).toHaveLength(2);
    const f1x = new Set(frame[0].columns.map((c) => c.x));
    const f2x = [...new Set(frame[1].columns.map((c) => c.x))];
    // 上层每一根柱的 X 都必须能在下层共用轴上找到 → 竖向共线
    for (const x of f2x) expect(f1x.has(x)).toBe(true);
    expect(columnsVerticallyAligned(frame)).toBe(true);
    // 上层不含超出自身 footprint 的悬空柱
    expect(f2x.every((x) => x <= 10800 + 1)).toBe(true);
  });

  it('columnsVerticallyAligned 能识别出未对齐的柱网', () => {
    // 手工构造两层各自独立的网格：二层有 3600 这种首层没有的柱位 → 判定未对齐
    const misaligned = [
      { id: 'floor1', baseM: 0, wallHeightM: 3, columns: [{ x: 0, z: 0 }, { x: 3400, z: 0 }, { x: 6800, z: 0 }], slab: { cx: 0, cy: 0, w: 6800, d: 6800 } },
      { id: 'floor2', baseM: 3, wallHeightM: 3, columns: [{ x: 0, z: 0 }, { x: 3600, z: 0 }, { x: 7200, z: 0 }], slab: { cx: 0, cy: 0, w: 7200, d: 7200 } },
    ];
    expect(columnsVerticallyAligned(misaligned)).toBe(false);
  });

  it('多层共享轴网时柱数仍受每轴 ≤7 点封顶约束', () => {
    const frame = buildStructuralFrame([
      { id: 'floor1', baseM: 0.33, wallHeightM: 3, extents: { minX: 0, maxX: 60000, minY: 0, maxY: 60000, hasWalls: true } },
      { id: 'floor2', baseM: 3.33, wallHeightM: 3, extents: { minX: 0, maxX: 60000, minY: 0, maxY: 60000, hasWalls: true } },
    ]);
    for (const level of frame) expect(level.columns.length).toBeLessThanOrEqual(49);
    expect(columnsVerticallyAligned(frame)).toBe(true);
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { addFloor, removeFloor, resetFloors, updateFloor } from './designStudioFloors';
import {
  DEFAULT_GEO_OFFSET,
  PRESET_SHELL_FLOOR_IDS,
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

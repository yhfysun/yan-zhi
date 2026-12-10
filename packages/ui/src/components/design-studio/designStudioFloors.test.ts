import { describe, expect, it } from 'vitest';
import {
  addFloor,
  allFloorIds,
  floorIdForLevel,
  floorLabel,
  floorLevel,
  floorModel,
  floorModels,
  isKnownFloor,
  removeFloor,
  resetFloors,
  restoreFloorModels,
  snapshotFloorModels,
  updateFloor,
} from './designStudioFloors';

describe('楼层注册表', () => {
  it('默认三层，id 与历史命名一致', () => {
    resetFloors();
    expect(allFloorIds()).toEqual(['floor1', 'floor2', 'floor3']);
    expect(floorModel('floor1')?.kind).toBe('ground');
    expect(isKnownFloor('floor9')).toBe(false);
  });

  it('新增楼层：level 派生 id，按 level 排序', () => {
    resetFloors();
    const added = addFloor({ level: 4, heightMm: 2800 });
    expect(added.ok).toBe(true);
    expect(added.floor?.id).toBe('floor4');
    expect(allFloorIds()).toEqual(['floor1', 'floor2', 'floor3', 'floor4']);
    expect(floorModel('floor4')?.heightMm).toBe(2800);

    // 插到中间也按 level 排序
    addFloor({ level: 2.5 as never });
    expect(allFloorIds()).toEqual(['floor1', 'floor2', 'floor3', 'floor4']); // 非整数被拒
  });

  it('重复 level、非法 level 被拒', () => {
    resetFloors();
    expect(addFloor({ level: 2 }).ok).toBe(false);
    expect(addFloor({ level: 0 }).ok).toBe(false);
    expect(addFloor({ level: 1.5 }).ok).toBe(false);
    expect(floorModels()).toHaveLength(3);
  });

  it('删除楼层，至少保留一层', () => {
    resetFloors();
    expect(removeFloor('floor3').ok).toBe(true);
    expect(allFloorIds()).toEqual(['floor1', 'floor2']);
    expect(removeFloor('floor9').ok).toBe(false);

    removeFloor('floor2');
    expect(removeFloor('floor1').ok).toBe(false);
    expect(allFloorIds()).toEqual(['floor1']);
  });

  it('更新层高与类型', () => {
    resetFloors();
    const updated = updateFloor('floor2', { kind: 'roof', heightMm: 2600 });
    expect(updated.ok).toBe(true);
    expect(floorModel('floor2')).toMatchObject({ kind: 'roof', heightMm: 2600 });
    expect(updateFloor('floor2', { heightMm: 0 }).ok).toBe(false);
    expect(floorModel('floor2')?.heightMm).toBe(2600);
    expect(updateFloor('floor9', {}).ok).toBe(false);
  });

  it('未知 id 仍能解析 level（兼容历史数据）', () => {
    resetFloors();
    expect(floorLevel('floor7')).toBe(7);
    expect(floorLevel('garbage')).toBe(0);
    expect(floorIdForLevel(5)).toBe('floor5');
    expect(floorLabel('floor2')).toContain('2F');
  });

  it('楼层元数据快照可恢复五层，并保留层高与类型', () => {
    resetFloors();
    addFloor({ level: 4, kind: 'standard', heightMm: 2850 });
    addFloor({ level: 5, kind: 'roof', heightMm: 2450 });
    const snapshot = snapshotFloorModels();

    resetFloors();
    const restored = restoreFloorModels(snapshot);

    expect(restored.ok).toBe(true);
    expect(allFloorIds()).toEqual(['floor1', 'floor2', 'floor3', 'floor4', 'floor5']);
    expect(floorModel('floor4')).toMatchObject({ kind: 'standard', heightMm: 2850 });
    expect(floorModel('floor5')).toMatchObject({ kind: 'roof', heightMm: 2450 });
  });

  it('旧项目没有楼层快照时回退默认三层', () => {
    resetFloors();
    removeFloor('floor3');

    const restored = restoreFloorModels(undefined);

    expect(restored.ok).toBe(true);
    expect(allFloorIds()).toEqual(['floor1', 'floor2', 'floor3']);
  });

  it('损坏的楼层快照不会留下半套注册表', () => {
    resetFloors();

    const restored = restoreFloorModels([
      { id: 'floor1', level: 1, kind: 'ground', heightMm: 3300 },
      { id: 'floor4', level: 5, kind: 'standard', heightMm: 3000 },
    ]);

    expect(restored.ok).toBe(false);
    expect(allFloorIds()).toEqual(['floor1', 'floor2', 'floor3']);
  });
});

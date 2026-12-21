import { beforeEach, describe, expect, it } from 'vitest';
import {
  createDesignLineArtDocument,
  parseDesignLineArt,
  serializeDesignLineArt,
} from './designStudioLineArtFormat';
import {
  addFloor,
  resetFloors,
  restoreFloorModels,
  snapshotFloorModels,
} from './designStudioFloors';
import {
  activePresetName,
  clearPlan,
  resetPlan,
  restorePlan,
  setPreset,
  snapshotPlan,
  syncFloors,
} from './designStudioPlanStore';
import {
  furnitureItems,
  nudgeFurniture,
  resetFurniture,
  restoreFurniture,
  snapshotFurniture,
  syncFurnitureFloors,
} from './designStudioFurnitureStore';

beforeEach(() => {
  resetFloors();
  resetPlan();
  resetFurniture();
});

describe('自有线稿工程格式 .yzline', () => {
  it('导出后再导入，楼层 / 墙体 / 门窗 / 房间 / 家具逐项一致', () => {
    addFloor({ level: 4 });
    setPreset('villa3f');
    syncFloors();
    syncFurnitureFloors();
    const item = furnitureItems('floor1')[0];
    expect(item).toBeTruthy();
    nudgeFurniture(item.id, 50, 0);

    const originalFloors = snapshotFloorModels();
    const originalPlan = snapshotPlan();
    const originalFurniture = snapshotFurniture();
    const document = createDesignLineArtDocument({
      name: '四层自建房线稿',
      preset: activePresetName(),
      floors: originalFloors,
      plan: originalPlan,
      furniture: originalFurniture,
      exportedAt: '2026-12-21T00:00:00.000Z',
    });
    const text = serializeDesignLineArt(document);
    expect(JSON.parse(text)).toMatchObject({
      schema: 'yanzhi.design.lineart',
      schemaVersion: 1,
      units: 'mm',
      name: '四层自建房线稿',
    });

    // 模拟切到空白工程
    resetFloors();
    setPreset('villa3f');
    clearPlan();
    resetFurniture();
    expect(snapshotFloorModels()).toHaveLength(3);
    expect(Object.values(snapshotPlan().floors ?? {}).reduce((n, f) => n + f.walls.length, 0)).toBe(0);

    const parsed = parseDesignLineArt(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    restoreFloorModels(parsed.document.floors);
    syncFloors();
    setPreset(parsed.document.preset ?? 'villa3f');
    restorePlan(parsed.document.plan);
    restoreFurniture(parsed.document.furniture);
    syncFurnitureFloors();

    expect(snapshotFloorModels()).toEqual(originalFloors);
    expect(snapshotPlan()).toEqual(originalPlan);
    expect(snapshotFurniture()).toEqual(originalFurniture);
    expect(snapshotFloorModels().some((floor) => floor.id === 'floor4')).toBe(true);
  });

  it('拒绝非线稿文件、错误版本和缺失墙体数据的文件', () => {
    expect(parseDesignLineArt('').ok).toBe(false);
    expect(parseDesignLineArt('not json').ok).toBe(false);
    expect(parseDesignLineArt('{"schema":"other"}').ok).toBe(false);

    const version = parseDesignLineArt(JSON.stringify({
      schema: 'yanzhi.design.lineart',
      schemaVersion: 99,
      name: 'x',
      units: 'mm',
      floors: [],
      plan: {},
      furniture: {},
    }));
    expect(version.ok).toBe(false);
    if (!version.ok) expect(version.message).toContain('版本不兼容');

    const broken = parseDesignLineArt(JSON.stringify({
      schema: 'yanzhi.design.lineart',
      schemaVersion: 1,
      name: 'x',
      units: 'mm',
      floors: [{ id: 'floor1', level: 1, kind: 'ground', heightMm: 3000 }],
      plan: { floors: { floor1: { walls: [{ id: 'w1', x1: 0, y1: 0, x2: 'bad', y2: 1, thickness: 200 }], openings: [] } } },
      furniture: { floors: {} },
    }));
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.message).toContain('非数字');
  });
});

import { describe, expect, it } from 'vitest';
import {
  furnitureFootprint,
  furnitureOverlapsWall,
  openingVerticalRange,
  openingsForFloor,
  wallById,
  wallUnit,
} from './designStudioGeometry';
import {
  addFurniture,
  applyAiLayout,
  clearFurniture,
  FURNITURE_TEMPLATES,
  findFurnitureItem,
  furnitureItems,
  moveFurniture,
  moveFurnitureCenter,
  removeFurniture,
  resetFurniture,
  resizeFurniture,
  rotateFurniture,
  setFurnitureMaterial,
  snapshotFurniture,
  restoreFurniture,
  syncFurnitureFloors,
  type FurnitureTemplate,
} from './designStudioFurnitureStore';
import { addFloor, removeFloor, resetFloors } from './designStudioFloors';
import { setPreset, planOutlineBounds } from './designStudioPlanStore';

describe('家具参数化（B2）', () => {
  it('家具都有正的高度参数（3D 体积与检查器编辑共用）', () => {
    for (const floor of ['floor1', 'floor2'] as const) {
      for (const item of furnitureItems(floor)) {
        expect(item.height).toBeGreaterThan(0);
        expect(item.height).toBeLessThan(3000);
      }
    }
  });

  it('旋转 90° 后占地绕原中心翻转宽深', () => {
    const bed = findFurnitureItem('furn-bed-child')!;
    const fp0 = furnitureFootprint({ ...bed, rotation: 0 });
    expect(fp0.w).toBe(2000);
    expect(fp0.h).toBe(1200);
    const cx = bed.x + bed.w / 2;
    const cy = bed.y + bed.h / 2;
    const fp = furnitureFootprint(bed);
    expect(fp.w).toBe(1200);
    expect(fp.h).toBe(2000);
    expect(fp.x + fp.w / 2).toBeCloseTo(cx);
    expect(fp.y + fp.h / 2).toBeCloseTo(cy);
  });

  it('贴墙家具不算穿墙，压墙算穿墙', () => {
    // 中岛贴在 B 轴内墙内皮（y=3960 与墙面相接）
    const island = findFurnitureItem('furn-island')!;
    expect(furnitureOverlapsWall(island, 'floor1')).toBe(false);
    // 把中岛推进墙内 100mm → 穿墙
    expect(furnitureOverlapsWall({ ...island, y: island.y - 100 }, 'floor1')).toBe(true);
    // 冰箱贴北墙外皮内面
    const fridge = findFurnitureItem('furn-fridge')!;
    expect(furnitureOverlapsWall(fridge, 'floor1')).toBe(false);
    void wallById;
    void wallUnit;
  });

  it('洞口竖向范围：双开入户门 0—2400 / 落地窗 0—2400 / 普通窗 900—2400', () => {
    const floor1 = openingsForFloor('floor1');
    const door = floor1.find((opening) => opening.id === 'door-entry')!;
    expect(openingVerticalRange(door)).toEqual({ bottom: 0, top: 2400 });
    const french = floor1.find((opening) => opening.id === 'window-living-south')!;
    expect(openingVerticalRange(french)).toEqual({ bottom: 0, top: 2400 });
    const normal = floor1.find((opening) => opening.id === 'window-dining-north')!;
    expect(openingVerticalRange(normal)).toEqual({ bottom: 900, top: 2400 });
  });
});

describe('家具 store（编辑唯一写入口）', () => {
  it('移动按中心换算并 50mm 吸附、室内夹取', () => {
    resetFurniture();
    const sofa = findFurnitureItem('furn-sofa-family')!;
    const item = moveFurnitureCenter('furn-sofa-family', 6000, 2000)!;
    // 吸附在中心点上（旋转态下锚点不在网格上）
    expect((item.x + item.w / 2) % 50).toBe(0);
    expect((item.y + item.h / 2) % 50).toBe(0);
    // 中心换算正确
    expect(item.x + item.w / 2).toBeCloseTo(snapLocal(6000));
    expect(item.y + item.h / 2).toBeCloseTo(snapLocal(2000));
    // 推出室外的目标被夹回室内（夹到当前楼层实际墙网外轮廓）
    moveFurnitureCenter('furn-sofa-family', 99999, 99999);
    const clamped = findFurnitureItem('furn-sofa-family')!;
    const box = planOutlineBounds('floor1');
    expect(clamped.x + clamped.w).toBeLessThanOrEqual(box.maxX + 1);
    expect(clamped.y + clamped.h).toBeLessThanOrEqual(box.maxY + 1);
    void sofa;
  });

  it('圆形家具移动时保持圆心与占地中心一致', () => {
    resetFurniture();
    const table = findFurnitureItem('furn-coffee-living')!;
    expect(table.shape).toBe('circle');
    const moved = moveFurnitureCenter(table.id, 3000, 5200)!;
    const footprint = furnitureFootprint(moved);
    expect(moved.x).toBeCloseTo(3000);
    expect(moved.y).toBeCloseTo(5200);
    expect(footprint.x + footprint.w / 2).toBeCloseTo(3000);
    expect(footprint.y + footprint.h / 2).toBeCloseTo(5200);
  });

  it('移入墙体标记 invalid，移出自动消除', () => {
    resetFurniture();
    const island = moveFurniture('furn-island', 7300, 4100)!;
    // y=4100：占地 4100..5000，与 B 轴墙（3840..3960）不相交
    expect(island.invalid).toBe(false);
    const pushed = moveFurniture('furn-island', 7300, 3800)!;
    expect(pushed.invalid).toBe(true);
    const restored = moveFurniture('furn-island', 7300, 3950)!;
    expect(restored.invalid).toBe(false);
  });

  it('改尺寸最小 200、旋转 90° 循环递增', () => {
    resetFurniture();
    const shrunk = resizeFurniture('furn-fridge', { w: 50 })!;
    expect(shrunk.w).toBe(200);
    const item = rotateFurniture('furn-fridge')!;
    expect(item.rotation).toBe(90);
    expect(rotateFurniture('furn-fridge')!.rotation).toBe(180);
  });

  it('移动不存在的家具返回 undefined', () => {
    expect(moveFurniture('nope', 0, 0)).toBeUndefined();
  });

  it('家具库放置：默认布局总数 + 新增入列且不穿墙', () => {
    resetFurniture();
    const before = furnitureItems('floor1').length;
    const template: FurnitureTemplate = FURNITURE_TEMPLATES.find((tpl) => tpl.key === 'fridge')!;
    // 客厅中心附近放置（远离默认家电）
    const item = addFurniture(template, 'floor1', [3600, 4200]);
    expect(item.id.startsWith('furn-custom-fridge-')).toBe(true);
    expect(furnitureItems('floor1').length).toBe(before + 1);
    expect(furnitureOverlapsWall(item, 'floor1')).toBe(false);
    expect(findFurnitureItem(item.id)).toBeDefined();
  });

  it('放置自动避开现有家具（落在餐桌占位旁而非其上）', () => {
    resetFurniture();
    const diningTable = findFurnitureItem('furn-dining-table')!;
    const template: FurnitureTemplate = FURNITURE_TEMPLATES.find((tpl) => tpl.key === 'armchair')!;
    const item = addFurniture(template, 'floor1', [Math.round(diningTable.x + diningTable.w / 2), Math.round(diningTable.y + diningTable.h / 2)]);
    const a = { x: item.x, y: item.y, w: item.w, h: item.h };
    const b = { x: diningTable.x, y: diningTable.y, w: diningTable.w, h: diningTable.h };
    const overlaps = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    expect(overlaps).toBe(false);
  });

  it('删除家具后不再出现在列表', () => {
    resetFurniture();
    const item = addFurniture(FURNITURE_TEMPLATES[0], 'floor2', [3000, 2000]);
    expect(findFurnitureItem(item.id)).toBeDefined();
    removeFurniture(item.id);
    expect(findFurnitureItem(item.id)).toBeUndefined();
    removeFurniture(item.id); // 重复删除安全
  });
});

function snapLocal(value: number): number {
  return Math.round(value / 50) * 50;
}

describe('家具材质款式（换款式）', () => {
  it('setFurnitureMaterial 记录款式，不影响占地', () => {
    resetFurniture();
    const before = { ...findFurnitureItem('furn-island')! };
    const item = setFurnitureMaterial('furn-island', 'walnut')!;
    expect(item.material).toBe('walnut');
    expect(item.w).toBe(before.w);
    expect(item.x).toBe(before.x);
  });
});

describe('AI 智能布局（规则式预设）', () => {
  it('应用后家具到位、朝向正确、无穿墙', () => {
    resetFurniture();
    const count = applyAiLayout();
    expect(count).toBeGreaterThanOrEqual(10);
    const sofa = findFurnitureItem('furn-sofa-living')!;
    expect(sofa.rotation).toBe(0);
    expect(sofa.x + sofa.w / 2).toBe(3600); // 居中南墙
    expect(sofa.invalid).toBe(false);
    const bed = findFurnitureItem('furn-bed-master')!;
    expect(bed.rotation).toBe(180);
    expect(bed.y + bed.h).toBeLessThanOrEqual(planOutlineBounds('floor1').maxY + 1);
    // 全屋无穿墙
    for (const floor of ['floor1', 'floor2'] as const) {
      for (const item of furnitureItems(floor)) {
        expect(item.invalid, `${item.id} 穿墙`).toBe(false);
      }
    }
  });
});

describe('家具撤销快照', () => {
  it('snapshotFurniture / restoreFurniture 往返一致', () => {
    resetFurniture();
    const before = JSON.stringify(snapshotFurniture());
    moveFurnitureCenter('furn-sofa-family', 6000, 2000);
    const item = addFurniture(FURNITURE_TEMPLATES[0], 'floor1', [3600, 4200]);
    expect(findFurnitureItem(item.id)).toBeDefined();
    restoreFurniture(JSON.parse(before));
    expect(findFurnitureItem(item.id)).toBeUndefined();
    expect(JSON.stringify(snapshotFurniture())).toBe(before);
  });

  it('新增楼层可放家具，并随动态快照往返恢复', () => {
    resetFloors();
    resetFurniture();
    addFloor({ level: 4, heightMm: 2850 });
    const item = addFurniture(FURNITURE_TEMPLATES[0], 'floor4', [3600, 4200]);
    const snapshot = snapshotFurniture();

    removeFurniture(item.id);
    expect(furnitureItems('floor4')).toHaveLength(0);

    restoreFurniture(snapshot);
    expect(findFurnitureItem(item.id)?.floor).toBe('floor4');
  });

  it('删除楼层会丢弃该层家具，重新加层不会复活旧数据', () => {
    resetFloors();
    resetFurniture();
    addFloor({ level: 4 });
    const item = addFurniture(FURNITURE_TEMPLATES[0], 'floor4', [3600, 4200]);
    expect(findFurnitureItem(item.id)).toBeDefined();

    removeFloor('floor4');
    syncFurnitureFloors();
    addFloor({ level: 4 });

    expect(furnitureItems('floor4')).toHaveLength(0);
  });
});

describe('内置住宅默认陈设', () => {
  it('三套住宅的各层都有成组陈设，且不穿墙', () => {
    for (const preset of ['villa118', 'villa3f', 'courtyard'] as const) {
      setPreset(preset);
      resetFurniture();
      const floors = preset === 'villa3f' ? ['floor1', 'floor2', 'floor3'] : ['floor1', 'floor2'];
      for (const floor of floors) {
        const items = furnitureItems(floor);
        expect(items.length, `${preset} ${floor} 不应为空`).toBeGreaterThanOrEqual(floor === 'floor1' ? 10 : 4);
        for (const item of items) {
          expect(item.invalid, `${preset} ${item.id} 穿墙`).toBe(false);
        }
      }
      expect(furnitureItems('floor2').some((item) => item.kind === 'bed')).toBe(true);
      expect(furnitureItems('floor2').some((item) => item.kind === 'table')).toBe(true);
    }
  });

  it('旧版本空家具快照会自动回填当前样例陈设，新版本主动清空则保持为空', () => {
    setPreset('courtyard');
    clearFurniture();
    const legacy = snapshotFurniture();
    delete legacy.version;
    restoreFurniture(legacy);
    expect(furnitureItems('floor1').length).toBeGreaterThan(20);
    expect(furnitureItems('floor2').length).toBeGreaterThan(10);
    expect(furnitureItems('floor1').some((item) => item.id === 'furn-cy-court-table')).toBe(true);
    expect(furnitureItems('floor2').some((item) => item.id === 'furn-cy2-master-bed')).toBe(true);

    clearFurniture();
    restoreFurniture(snapshotFurniture());
    expect(furnitureItems('floor1')).toHaveLength(0);
    expect(furnitureItems('floor2')).toHaveLength(0);
  });
});

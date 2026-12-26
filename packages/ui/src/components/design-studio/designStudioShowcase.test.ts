import { afterEach, describe, expect, it } from 'vitest';
import {
  findFurnitureItem,
  furnitureItems,
  restoreFurniture,
  setFurnitureProduct,
  snapshotFurniture,
  summarizeFurnitureBudget,
} from './designStudioFurnitureStore';
import {
  DEFAULT_WALL_PAINT,
  ensureShowcaseReference,
  getWallPaint,
  isPaintableRoomName,
  restoreShowcaseStore,
  restoreWallPaint,
  saveShowcaseLayout,
  setWallPaint,
  showcaseLayouts,
  showcaseReference,
  snapshotShowcaseStore,
  snapshotWallPaint,
} from './designStudioShowcaseStore';
import {
  applyProductCatalog,
  formatBudgetSummary,
  parseProductCatalog,
  productCatalogTemplate,
} from './designStudioProductImport';
import { setPreset } from './designStudioPlanStore';
import { snapshotPlan } from './designStudioPlanStore';
import { snapshotFloorModels } from './designStudioFloors';

const baseFurniture = snapshotFurniture();
const baseShowcase = snapshotShowcaseStore();

afterEach(() => {
  restoreFurniture(baseFurniture);
  restoreShowcaseStore(baseShowcase);
});

describe('智造设计 3D 样板间数据', () => {
  it('商品资料按币种汇总预算，缺价商品单列且不按 0 元处理', () => {
    const sofa = findFurnitureItem('furn-sofa-living')!;
    const table = findFurnitureItem('furn-coffee-living')!;
    setFurnitureProduct(sofa.id, { price: 4999.5, currency: 'cny', sourceUrl: 'https://example.com/sofa' });
    setFurnitureProduct(table.id, { price: 1299, currency: 'CNY' });
    const summary = summarizeFurnitureBudget(furnitureItems('floor1'));
    expect(summary.pricedItems).toBe(2);
    expect(summary.currencyTotals.CNY).toBe(6298.5);
    expect(summary.unpricedItems).toBe(summary.totalItems - 2);
    expect(formatBudgetSummary(summary)).toContain('CNY 6298.50');
  });

  it('CSV / JSON 商品表可导入，模型地址和资产状态进入家具记录', () => {
    const csv = [
      'id,title,price,currency,sourceUrl,modelUrl,status,capturedAt,commentsRead,note',
      'furn-sofa-living,"真实三人沙发",4999.5,CNY,https://example.com/item,https://cdn.example.com/sofa.glb,reconstructed,2026-12-25T10:00:00Z,是,"含 ""两个"" 包"',
      'missing-id,未知商品,99,CNY,,,,,否,',
    ].join('\n');
    const rows = parseProductCatalog(csv, 'catalog.csv');
    expect(rows).toHaveLength(2);
    expect(rows[0].price).toBe(4999.5);
    expect(rows[0].status).toBe('reconstructed');
    expect(rows[0].commentsRead).toBe(true);
    const result = applyProductCatalog(rows);
    expect(result.matched).toBe(1);
    expect(result.unmatched).toEqual(['missing-id']);
    expect(findFurnitureItem('furn-sofa-living')?.product?.modelUrl).toContain('sofa.glb');

    const jsonRows = parseProductCatalog(JSON.stringify([{ id: 'furn-coffee-living', price: 888, status: 'baked' }]), 'catalog.json');
    expect(jsonRows[0]).toMatchObject({ id: 'furn-coffee-living', price: 888, status: 'baked' });
  });

  it('商品资料可导出 CSV 模板回填', () => {
    const text = productCatalogTemplate(furnitureItems('floor1'));
    expect(text.split('\n')[0]).toContain('sourceUrl');
    expect(text).toContain('furn-sofa-living');
    expect(text).toContain('parametric');
  });

  it('房间试色按 floor + 房间键隔离，厨房卫生间不参与乳胶漆试色', () => {
    setWallPaint('floor2', 'room-master', '#aeb4a2');
    expect(getWallPaint('floor2', 'room-master')).toBe('#aeb4a2');
    expect(getWallPaint('floor2', 'room-study')).toBe(DEFAULT_WALL_PAINT);
    expect(isPaintableRoomName('主卧')).toBe(true);
    expect(isPaintableRoomName('卫生间')).toBe(false);
    expect(isPaintableRoomName('餐厨')).toBe(false);
    const snapshot = snapshotWallPaint();
    restoreWallPaint({});
    expect(getWallPaint('floor2', 'room-master')).toBe(DEFAULT_WALL_PAINT);
    restoreWallPaint(snapshot);
    expect(getWallPaint('floor2', 'room-master')).toBe('#aeb4a2');
  });

  it('样板间基准与命名布局保存完整场景快照，可恢复且不共享引用', () => {
    setPreset('villa3f');
    const scene = {
      preset: 'villa3f' as const,
      plan: snapshotPlan(),
      furniture: snapshotFurniture(),
      floors: snapshotFloorModels(),
      wallPaint: { 'floor2:room-master': '#b7856f' },
    };
    ensureShowcaseReference(scene);
    const saved = saveShowcaseLayout('包豪斯版', scene);
    expect(showcaseReference()?.wallPaint['floor2:room-master']).toBe('#b7856f');
    expect(showcaseLayouts()[0].name).toBe('包豪斯版');
    expect(saved.scene).not.toBe(scene);
    expect(saved.scene.plan).not.toBe(scene.plan);
  });
});

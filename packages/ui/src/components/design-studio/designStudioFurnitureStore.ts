import { reactive } from 'vue';
import {
  furnitureFootprint,
  furnitureForFloor,
  furnitureOverlapsWall,
  type PlanFurniture,
} from './designStudioGeometry';
import { activePresetName, planWalls, planOutlineBounds, type PlanFloor } from './designStudioPlanStore';
import { allFloorIds } from './designStudioFloors';

/**
 * 家具响应式状态（B2 编辑的唯一写入口）。
 * 3D 场景、2D 图纸、检查器、DXF 导出全部消费这里的状态；
 * 几何模型里的 FLOOR*_FURNITURE 只是初始默认值。
 */

export type DesignProductAssetStatus =
  | 'parametric'
  | 'photo-only'
  | 'proxy-ready'
  | 'reconstructed'
  | 'dimension-verified'
  | 'baked';

export interface FurnitureProductMeta {
  title?: string;
  sourceUrl?: string;
  imageUrl?: string;
  modelUrl?: string;
  price?: number;
  currency?: string;
  capturedAt?: string;
  status?: DesignProductAssetStatus;
  note?: string;
  dimensionsSource?: string;
  commentsRead?: boolean;
}

export type FurnitureItem = PlanFurniture & {
  invalid?: boolean;
  product?: FurnitureProductMeta;
};

export interface FurnitureBudgetSummary {
  totalItems: number;
  pricedItems: number;
  unpricedItems: number;
  currencyTotals: Record<string, number>;
}

const PRODUCT_ASSET_STATUSES: readonly DesignProductAssetStatus[] = [
  'parametric',
  'photo-only',
  'proxy-ready',
  'reconstructed',
  'dimension-verified',
  'baked',
];

export const PRODUCT_ASSET_STATUS_LABELS: Record<DesignProductAssetStatus, string> = {
  parametric: '参数化占位',
  'photo-only': '仅商品图片',
  'proxy-ready': '近似代理',
  reconstructed: '近似重建',
  'dimension-verified': '已校准尺寸',
  baked: '已烘焙',
};

const INTERIOR = { minX: 240, minY: 240, maxX: 13360, maxY: 8160 } as const;
const SNAP = 50;
export const FURNITURE_LAYOUT_VERSION = 3;

type FurnitureFloors = Record<PlanFloor, FurnitureItem[]>;

function cloneDefaults(): FurnitureFloors {
  const result: FurnitureFloors = {};
  const preset = activePresetName();
  for (const floor of allFloorIds()) {
    const defaults = furnitureForFloor(floor, preset);
    result[floor] = defaults.map((item) => ({ ...item }));
  }
  return result;
}

const state = reactive<FurnitureFloors>(cloneDefaults());

function find(id: string): FurnitureItem | undefined {
  for (const floor of allFloorIds()) {
    const item = state[floor]?.find((entry) => entry.id === id);
    if (item) return item;
  }
  return undefined;
}

function floorOf(id: string): PlanFloor | undefined {
  for (const floor of allFloorIds()) {
    if (state[floor]?.some((item) => item.id === id)) return floor;
  }
  return undefined;
}

function clampAnchor(item: FurnitureItem): void {
  // 旋转态下锚点可在室外（占地在内即可）：按占地边界反推锚点位移。
  // 夹取盒用「当前楼层实际墙网外轮廓」，这样拖动墙体扩大房间后，家具能跟着进新区域；
  // 无墙（空户型）时回退到默认 INTERIOR 盒。
  let box: { minX: number; minY: number; maxX: number; maxY: number } = { ...INTERIOR };
  if (planWalls(item.floor).length) {
    const b = planOutlineBounds(item.floor);
    if (b.maxX - b.minX > 600 && b.maxY - b.minY > 600) {
      box = { minX: b.minX + 120, minY: b.minY + 120, maxX: b.maxX - 120, maxY: b.maxY - 120 };
    }
  }
  const fp = furnitureFootprint(item);
  const dx = Math.min(Math.max(fp.x, box.minX), Math.max(box.minX, box.maxX - fp.w)) - fp.x;
  const dy = Math.min(Math.max(fp.y, box.minY), Math.max(box.minY, box.maxY - fp.h)) - fp.y;
  if (dx) item.x += dx;
  if (dy) item.y += dy;
}

function validate(item: FurnitureItem): void {
  item.invalid = furnitureOverlapsWall(item, item.floor, planWalls(item.floor));
}

function snap(value: number): number {
  return Math.round(value / SNAP) * SNAP;
}

function cloneFurnitureItem(item: FurnitureItem): FurnitureItem {
  return {
    ...item,
    ...(item.product ? { product: { ...item.product } } : {}),
  };
}

export function furnitureItems(floor: PlanFloor): FurnitureItem[] {
  if (!state[floor]) state[floor] = [];
  return state[floor];
}

/** 楼层注册表变化后调用：补齐新楼层、删除已移除楼层的家具。 */
export function syncFurnitureFloors(): void {
  const known = new Set(allFloorIds());
  for (const floor of Object.keys(state)) {
    if (!known.has(floor)) delete state[floor];
  }
  for (const floor of known) furnitureItems(floor);
}

export function findFurnitureItem(id: string): FurnitureItem | undefined {
  return find(id);
}

/** 移动（mm，50 吸附），越界自动夹取，穿墙标记 invalid */
export function moveFurniture(id: string, x: number, y: number): FurnitureItem | undefined {
  const item = find(id);
  if (!item) return undefined;
  item.x = snap(x);
  item.y = snap(y);
  clampAnchor(item);
  validate(item);
  return item;
}

/** 键盘微移（不吸附，支持 10mm 精调），越界自动夹取，穿墙标记 invalid */
export function nudgeFurniture(id: string, dx: number, dy: number): FurnitureItem | undefined {
  const item = find(id);
  if (!item) return undefined;
  item.x += dx;
  item.y += dy;
  clampAnchor(item);
  validate(item);
  return item;
}

/** 改尺寸（mm；最小 200，越界自动夹取） */
export function resizeFurniture(
  id: string,
  patch: { w?: number; h?: number; height?: number },
): FurnitureItem | undefined {
  const item = find(id);
  if (!item) return undefined;
  if (patch.w !== undefined) item.w = Math.max(200, Math.round(patch.w));
  if (patch.h !== undefined) item.h = Math.max(200, Math.round(patch.h));
  if (patch.height !== undefined) item.height = Math.max(100, Math.round(patch.height));
  clampAnchor(item);
  validate(item);
  return item;
}

/** 旋转 90°（绕自身中心），旋转后自动夹回室内 */
export function rotateFurniture(id: string): FurnitureItem | undefined {
  const item = find(id);
  if (!item || item.shape !== 'rect') return undefined;
  item.rotation = (((item.rotation ?? 0) + 90) % 360) as 0 | 90 | 180 | 270;
  clampAnchor(item);
  validate(item);
  return item;
}

/** 按占地中心移动（3D 拖拽用；旋转态下中心不变，锚点自动换算） */
export function moveFurnitureCenter(id: string, centerX: number, centerZ: number): FurnitureItem | undefined {
  const item = find(id);
  if (!item) return undefined;
  item.x = item.shape === 'circle' ? snap(centerX) : snap(centerX) - item.w / 2;
  item.y = item.shape === 'circle' ? snap(centerZ) : snap(centerZ) - item.h / 2;
  clampAnchor(item);
  validate(item);
  return item;
}

/** 恢复默认布局 */
export function resetFurniture(): void {
  for (const floor of Object.keys(state)) delete state[floor];
  Object.assign(state, cloneDefaults());
  for (const floor of allFloorIds()) {
    for (const item of furnitureItems(floor)) validate(item);
  }
}

// ---------- B3 家具库：新增 / 删除 ----------

export interface FurnitureTemplate {
  key: string;
  name: string;
  kind: FurnitureItem['kind'];
  shape: 'rect' | 'circle';
  /** 默认占地 宽×深（mm，X/Y 方向） */
  w: number;
  h: number;
  /** 默认高度（mm） */
  height: number;
}

/** 参数化家具目录：真实家具默认尺寸，放入后可在检查器改参数 */
export const FURNITURE_TEMPLATES: readonly FurnitureTemplate[] = [
  { key: 'sofa', name: '三人沙发', kind: 'seating', shape: 'rect', w: 2280, h: 920, height: 760 },
  { key: 'armchair', name: '单人沙发', kind: 'seating', shape: 'rect', w: 920, h: 920, height: 760 },
  { key: 'bed-double', name: '双人床', kind: 'bed', shape: 'rect', w: 1800, h: 2100, height: 560 },
  { key: 'bed-single', name: '单人床', kind: 'bed', shape: 'rect', w: 1200, h: 2000, height: 520 },
  { key: 'wardrobe', name: '衣柜', kind: 'cabinet', shape: 'rect', w: 1200, h: 600, height: 2400 },
  { key: 'nightstand', name: '床头柜', kind: 'cabinet', shape: 'rect', w: 500, h: 450, height: 550 },
  { key: 'desk', name: '书桌', kind: 'table', shape: 'rect', w: 1400, h: 700, height: 750 },
  { key: 'dining-table', name: '餐桌', kind: 'table', shape: 'rect', w: 1800, h: 900, height: 750 },
  { key: 'coffee-table', name: '圆茶几', kind: 'table', shape: 'circle', w: 900, h: 900, height: 430 },
  { key: 'bookshelf', name: '书架', kind: 'cabinet', shape: 'rect', w: 800, h: 320, height: 2100 },
  { key: 'fridge', name: '冰箱', kind: 'appliance', shape: 'rect', w: 700, h: 700, height: 1800 },
  { key: 'tv', name: '电视', kind: 'tv', shape: 'rect', w: 1800, h: 420, height: 1700 },
  { key: 'aircon', name: '空调挂机', kind: 'aircon', shape: 'rect', w: 280, h: 900, height: 2200 },
  { key: 'plant', name: '绿植', kind: 'decor', shape: 'rect', w: 600, h: 600, height: 1500 },
  { key: 'basin', name: '洗手台', kind: 'sanitary', shape: 'rect', w: 700, h: 400, height: 850 },
];

function overlapsOther(item: FurnitureItem, floor: PlanFloor): boolean {
  const fp = furnitureFootprint(item);
  for (const other of furnitureItems(floor)) {
    if (other.id === item.id) continue;
    const ofp = furnitureFootprint(other);
    if (fp.x < ofp.x + ofp.w && fp.x + fp.w > ofp.x && fp.y < ofp.y + ofp.h && fp.y + fp.h > ofp.y) {
      return true;
    }
  }
  return false;
}

const PLACEMENT_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [600, 0], [-600, 0], [0, 600], [0, -600],
  [600, 600], [-600, 600], [600, -600], [-600, -600],
  [1200, 0], [-1200, 0], [0, 1200], [0, -1200],
  [1800, 0], [-1800, 0], [0, 1800], [0, -1800],
];

let customSeq = 0;

/** 从模板新增家具：优先放在 near（房间中心）附近的无墙无家具空位 */
export function addFurniture(
  template: FurnitureTemplate,
  floor: PlanFloor,
  near: [number, number],
): FurnitureItem {
  customSeq += 1;
  const item: FurnitureItem = reactive({
    id: `furn-custom-${template.key}-${customSeq}`,
    name: `${template.name} ${customSeq}`,
    floor,
    kind: template.kind,
    shape: template.shape,
    x: 0,
    y: 0,
    w: template.w,
    h: template.h,
    height: template.height,
    rotation: 0,
    invalid: false,
  });
  for (const [dx, dy] of PLACEMENT_OFFSETS) {
    item.x = near[0] + dx - (item.shape === 'circle' ? 0 : item.w / 2);
    item.y = near[1] + dy - (item.shape === 'circle' ? 0 : item.h / 2);
    clampAnchor(item);
    if (!furnitureOverlapsWall(item, floor) && !overlapsOther(item, floor)) break;
  }
  validate(item);
  state[floor].push(item);
  return item;
}

export function removeFurniture(id: string): void {
  const floor = floorOf(id);
  if (!floor) return;
  const list = state[floor];
  const index = list.findIndex((item) => item.id === id);
  if (index >= 0) list.splice(index, 1);
}

/** 家具换材质款式（3D 即时换色，尺寸与占地不变） */
export function setFurnitureMaterial(
  id: string,
  material: 'oak' | 'walnut' | 'white' | 'gray',
): FurnitureItem | undefined {
  const item = find(id);
  if (!item) return undefined;
  item.material = material;
  return item;
}

export function setFurnitureProduct(
  id: string,
  patch: Partial<FurnitureProductMeta>,
): FurnitureItem | undefined {
  const item = find(id);
  if (!item) return undefined;
  const product: FurnitureProductMeta = { ...(item.product || {}) };
  for (const [key, raw] of Object.entries(patch)) {
    if (raw === undefined || raw === null || raw === '') {
      delete (product as Record<string, unknown>)[key];
      continue;
    }
    if (key === 'price') {
      const price = Number(raw);
      if (!Number.isFinite(price) || price < 0) continue;
      product.price = Math.round(price * 100) / 100;
      continue;
    }
    if (key === 'commentsRead') {
      product.commentsRead = raw === true;
      continue;
    }
    if (key === 'status') {
      if (PRODUCT_ASSET_STATUSES.includes(raw as DesignProductAssetStatus)) {
        product.status = raw as DesignProductAssetStatus;
      }
      continue;
    }
    (product as Record<string, unknown>)[key] = String(raw).trim();
  }
  if (product.currency) product.currency = product.currency.toUpperCase();
  if (Object.keys(product).length) item.product = product;
  else delete item.product;
  return item;
}

export function summarizeFurnitureBudget(items: readonly FurnitureItem[]): FurnitureBudgetSummary {
  const currencyTotals: Record<string, number> = {};
  let pricedItems = 0;
  let unpricedItems = 0;
  for (const item of items) {
    const price = item.product?.price;
    if (typeof price === 'number' && Number.isFinite(price) && price >= 0) {
      const currency = (item.product?.currency || 'CNY').toUpperCase();
      currencyTotals[currency] = Math.round(((currencyTotals[currency] || 0) + price) * 100) / 100;
      pricedItems += 1;
    } else {
      unpricedItems += 1;
    }
  }
  return {
    totalItems: items.length,
    pricedItems,
    unpricedItems,
    currencyTotals,
  };
}

// ---------- 撤销/重做快照 ----------

/** 家具重命名（2D 标签与检查器同步） */
export function renameFurniture(id: string, name: string): FurnitureItem | undefined {
  const item = find(id);
  if (!item) return undefined;
  const trimmed = name.trim();
  if (!trimmed) return item;
  item.name = trimmed;
  return item;
}

/** 清空全部家具（整体重新布局的起点） */
export function clearFurniture(): void {
  for (const floor of Object.keys(state)) delete state[floor];
}

export interface FurnitureSnapshot {
  version?: number;
  floor1: FurnitureItem[];
  floor2: FurnitureItem[];
  /** 旧快照（两层时期）没有该字段 → restore 回退空 */
  floor3: FurnitureItem[];
  /** 动态楼层快照：键为楼层 id，覆盖 1~N 层 */
  floors?: Record<PlanFloor, FurnitureItem[]>;
}

export function snapshotFurniture(): FurnitureSnapshot {
  const floors: Record<PlanFloor, FurnitureItem[]> = {};
  for (const floor of allFloorIds()) {
    floors[floor] = furnitureItems(floor).map(cloneFurnitureItem);
  }
  return {
    version: FURNITURE_LAYOUT_VERSION,
    floor1: floors.floor1 ?? [],
    floor2: floors.floor2 ?? [],
    floor3: floors.floor3 ?? [],
    floors,
  };
}

export function restoreFurniture(snapshot: FurnitureSnapshot): void {
  const source = snapshot.floors ?? {
    floor1: snapshot.floor1 ?? [],
    floor2: snapshot.floor2 ?? [],
    floor3: snapshot.floor3 ?? [],
  };
  const hasFurniture = Object.values(source).some((items) => Array.isArray(items) && items.length > 0);
  const hasInterimCourtyardBench = Object.values(source).some((items) => (
    Array.isArray(items) && items.some((item) => (
      item.id === 'furn-cy-court-bench-s' || item.id === 'furn-cy-court-bench-n'
    ))
  ));
  const version = snapshot.version ?? 1;
  if ((version < 2 && !hasFurniture) || (version < FURNITURE_LAYOUT_VERSION && hasInterimCourtyardBench)) {
    for (const floor of Object.keys(state)) delete state[floor];
    Object.assign(state, cloneDefaults());
    for (const floor of allFloorIds()) {
      for (const item of furnitureItems(floor)) validate(item);
    }
    return;
  }
  for (const floor of Object.keys(state)) delete state[floor];
  for (const [floor, items] of Object.entries(source)) {
    state[floor] = items.map(cloneFurnitureItem);
  }
  for (const floor of allFloorIds()) {
    for (const item of furnitureItems(floor)) validate(item);
  }
}

// ---------- AI 智能布局（规则式设计预设 v1） ----------

/** 设计师预设：对称舒适布局（中心坐标 mm + 朝向，均为合法摆位） */
const AI_LAYOUT_TARGETS: ReadonlyArray<{ id: string; cx: number; cy: number; rotation?: 0 | 90 | 180 | 270 }> = [
  { id: 'furn-sofa-living', cx: 3600, cy: 800, rotation: 0 },      // 沙发居中南墙（落地窗前），面朝北
  { id: 'furn-coffee-living', cx: 3600, cy: 2150 },                // 茶几正对沙发
  { id: 'furn-dining-table', cx: 10220, cy: 6100 },                // 餐桌居中餐厨
  { id: 'furn-island', cx: 8500, cy: 4410 },                       // 中岛贴 B 轴墙
  { id: 'furn-bed-master', cx: 2190, cy: 7110, rotation: 180 },    // 主卧床头居中北墙
  { id: 'furn-wardrobe-oak', cx: 4560, cy: 6060 },                 // 衣柜贴衣帽间西墙
  { id: 'furn-bed-child', cx: 11660, cy: 7160, rotation: 180 },    // 次卧床头居中北墙
  { id: 'furn-desk-child', cx: 13060, cy: 2500, rotation: 90 },    // 次卧书桌贴东墙
  { id: 'furn-desk-study', cx: 8460, cy: 7810 },                   // 书房书桌贴北墙
  { id: 'furn-sofa-family', cx: 4690, cy: 700, rotation: 0 },      // 家庭厅沙发贴南墙（2 轴墙以西）
  { id: 'furn-fridge', cx: 13010, cy: 7810 },                      // 冰箱东北角
];

/** 应用 AI 布局预设，返回处理件数（此后可在 3D 拖拽或检查器微调） */
export function applyAiLayout(): number {
  let changed = 0;
  for (const target of AI_LAYOUT_TARGETS) {
    const item = find(target.id);
    if (!item) continue;
    if (target.rotation !== undefined && item.shape === 'rect') {
      item.rotation = target.rotation;
    }
    item.x = snap(target.cx) - item.w / 2;
    item.y = snap(target.cy) - item.h / 2;
    clampAnchor(item);
    validate(item);
    changed += 1;
  }
  return changed;
}

// 初始校验一遍（默认布局应全部合法）
for (const floor of allFloorIds()) {
  for (const item of furnitureItems(floor)) validate(item);
}

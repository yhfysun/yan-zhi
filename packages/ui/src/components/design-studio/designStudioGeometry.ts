import type { DesignFloor } from './designStudioModel';
import { floorPlanName } from './designStudioFloors';

export type { DesignFloor };

/**
 * 智造设计 · 二维平面几何模型（唯一数据源）
 * 单位：mm；坐标系：数学方向（Y 向上），原点 = 外墙外皮左下角。
 * 屏幕渲染（SVG，Y 向下）与 DXF 导出（Y 向上）共用本模块，
 * 所有尺寸标注由几何计算得出，禁止写死尺寸字符串。
 */

export type OpeningKind = 'door' | 'window' | 'opening';

export interface PlanAxis {
  key: string;
  position: number;
}

export interface PlanWall {
  id: string;
  floor: DesignFloor;
  /** 轴线（墙中心线）两端点 */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
  kind: 'external' | 'internal';
}

export interface PlanOpening {
  id: string;
  wallId: string;
  kind: OpeningKind;
  /** 洞口中心沿墙轴线距墙起点 (x1,y1) 的距离 */
  center: number;
  width: number;
  /** 门扇开启侧：1 = 行进方向左侧，-1 = 右侧；窗/洞口忽略 */
  swing?: 1 | -1;
  /** 单扇门铰链位于墙轴线起点或终点；缺省为起点 */
  hinge?: 'start' | 'end';
  /** 双扇门（主入口 / 堂屋大门 / 庭院门） */
  double?: boolean;
  /** 窗台高（窗默认 900，落地窗 0，卫浴窗 1500）；门为 0 */
  sillHeight?: number;
  /** 洞口顶标高（默认 2400；门默认 2100） */
  lintelHeight?: number;
  /** 门窗编号（M1/C1…），过道洞口无编号 */
  code?: string;
}

export interface PlanRoom {
  id: string;
  /** 关联 DESIGN_ROOMS 的语义 ID（选中联动用） */
  roomId: string;
  name: string;
  floor: DesignFloor;
  /** 室内净多边形（顺时针或逆时针均可） */
  polygon: Array<[number, number]>;
}

export interface PlanFurniture {
  id: string;
  name: string;
  floor: DesignFloor;
  kind: 'cabinet' | 'appliance' | 'seating' | 'table' | 'bed' | 'sanitary' | 'tv' | 'aircon' | 'decor';
  shape: 'rect' | 'circle';
  /** rect: 左下角 + 宽×深；circle: 圆心 + 直径 */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 竖向高度（mm），家具的真实尺寸参数 */
  height: number;
  /** 平面旋转角（0|90|180|270，绕自身中心逆时针） */
  rotation?: 0 | 90 | 180 | 270;
  /** 材质款式（家具换款式用；缺省 = 类型默认材质） */
  material?: 'oak' | 'walnut' | 'white' | 'gray';
}

export interface DimChain {
  kind: 'h' | 'v';
  /** 链线在负方向的偏置坐标（h: 链线的 y；v: 链线的 x） */
  at: number;
  /** 链上转折点坐标（h: x 序列；v: y 序列） */
  points: number[];
  /** 各段标注文本（mm 整数） */
  labels: string[];
}

// ---------- 外包络与轴网 ----------

export const PLAN_EXTENTS = {
  minX: 0,
  minY: 0,
  maxX: 13600,
  maxY: 8400,
} as const;

export const PLAN_AXES: { numbers: PlanAxis[]; letters: PlanAxis[] } = {
  numbers: [
    { key: '1', position: 120 },
    { key: '2', position: 7020 },
    { key: '3', position: 9900 },
    { key: '4', position: 13480 },
  ],
  letters: [
    { key: 'A', position: 120 },
    { key: 'B', position: 3900 },
    { key: 'C', position: 8280 },
  ],
};

export const EXTERNAL_THICKNESS = 240;
export const INTERNAL_THICKNESS = 120;

// ---------- 墙体 ----------

const EXTERNAL_WALLS: PlanWall[] = [
  { id: 'ext-south', floor: 'floor1', x1: 120, y1: 120, x2: 13480, y2: 120, thickness: EXTERNAL_THICKNESS, kind: 'external' },
  { id: 'ext-north', floor: 'floor1', x1: 120, y1: 8280, x2: 13480, y2: 8280, thickness: EXTERNAL_THICKNESS, kind: 'external' },
  { id: 'ext-west', floor: 'floor1', x1: 120, y1: 120, x2: 120, y2: 8280, thickness: EXTERNAL_THICKNESS, kind: 'external' },
  { id: 'ext-east', floor: 'floor1', x1: 13480, y1: 120, x2: 13480, y2: 8280, thickness: EXTERNAL_THICKNESS, kind: 'external' },
];

const FLOOR1_WALLS: PlanWall[] = [
  ...EXTERNAL_WALLS.map((wall) => ({ ...wall, floor: 'floor1' as const })),
  { id: 'f1-int-x2', floor: 'floor1', x1: 7020, y1: 120, x2: 7020, y2: 8280, thickness: INTERNAL_THICKNESS, kind: 'internal' },
  { id: 'f1-int-yb', floor: 'floor1', x1: 7020, y1: 3900, x2: 13480, y2: 3900, thickness: INTERNAL_THICKNESS, kind: 'internal' },
  { id: 'f1-int-x3', floor: 'floor1', x1: 9900, y1: 120, x2: 9900, y2: 3900, thickness: INTERNAL_THICKNESS, kind: 'internal' },
];

const FLOOR2_WALLS: PlanWall[] = [
  ...EXTERNAL_WALLS.map((wall) => ({ ...wall, floor: 'floor2' as const })),
  { id: 'f2-int-x2', floor: 'floor2', x1: 7020, y1: 120, x2: 7020, y2: 8280, thickness: INTERNAL_THICKNESS, kind: 'internal' },
  { id: 'f2-int-yb', floor: 'floor2', x1: 120, y1: 3900, x2: 13480, y2: 3900, thickness: INTERNAL_THICKNESS, kind: 'internal' },
  { id: 'f2-int-x3', floor: 'floor2', x1: 9900, y1: 120, x2: 9900, y2: 8280, thickness: INTERNAL_THICKNESS, kind: 'internal' },
  { id: 'f2-int-wardrobe', floor: 'floor2', x1: 4200, y1: 3900, x2: 4200, y2: 8280, thickness: INTERNAL_THICKNESS, kind: 'internal' },
  { id: 'f2-int-bath', floor: 'floor2', x1: 11040, y1: 120, x2: 11040, y2: 3900, thickness: INTERNAL_THICKNESS, kind: 'internal' },
];

// ---------- 门窗洞口（center 为沿墙轴线距墙起点的距离） ----------

const FLOOR1_OPENINGS: PlanOpening[] = [
  // 南外墙：客厅落地窗 4200 / 双开入户门 2100 / 公卫窗 1200
  { id: 'window-living-south', wallId: 'ext-south', kind: 'window', center: 3600, width: 4200, sillHeight: 0, lintelHeight: 2400, code: 'C1' },
  { id: 'door-entry', wallId: 'ext-south', kind: 'door', center: 8300, width: 2100, swing: 1, lintelHeight: 2400, double: true, code: 'M1' },
  { id: 'window-bath-south', wallId: 'ext-south', kind: 'window', center: 11800, width: 1200, sillHeight: 1500, lintelHeight: 2400, code: 'C4' },
  // 北外墙：客厅窗 2400 / 餐厨窗 2400
  { id: 'window-living-north', wallId: 'ext-north', kind: 'window', center: 3600, width: 2400, sillHeight: 900, lintelHeight: 2400, code: 'C2' },
  { id: 'window-dining-north', wallId: 'ext-north', kind: 'window', center: 10000, width: 2400, sillHeight: 900, lintelHeight: 2400, code: 'C2' },
  // 2 轴内墙：客厅→玄关门 900 / 客厅→餐厨过道洞口 1400
  { id: 'door-living-entry', wallId: 'f1-int-x2', kind: 'door', center: 3000, width: 900, swing: -1, code: 'M2' },
  { id: 'opening-living-dining', wallId: 'f1-int-x2', kind: 'opening', center: 5400, width: 1400 },
  // B 轴内墙：餐厨→玄关门 900
  { id: 'door-dining-entry', wallId: 'f1-int-yb', kind: 'door', center: 930, width: 900, swing: -1, code: 'M2' },
  // 3 轴内墙：玄关→公卫门 800
  { id: 'door-bath', wallId: 'f1-int-x3', kind: 'door', center: 2000, width: 800, swing: -1, code: 'M3' },
];

const FLOOR2_OPENINGS: PlanOpening[] = [
  // 南外墙：家庭厅窗 2400 / 卫生间窗 1200
  { id: 'window-family-south', wallId: 'ext-south', kind: 'window', center: 3600, width: 2400, sillHeight: 900, lintelHeight: 2400, code: 'C2' },
  { id: 'window-bath2-south', wallId: 'ext-south', kind: 'window', center: 12200, width: 1200, sillHeight: 1500, lintelHeight: 2400, code: 'C4' },
  // 北外墙：主卧窗 1800 / 次卧窗 1800
  { id: 'window-master-north', wallId: 'ext-north', kind: 'window', center: 2400, width: 1800, sillHeight: 900, lintelHeight: 2400, code: 'C3' },
  { id: 'window-child-north', wallId: 'ext-north', kind: 'window', center: 11400, width: 1800, sillHeight: 900, lintelHeight: 2400, code: 'C3' },
  // B 轴内墙：主卧门 900 / 书房门 900 / 次卧门 900
  { id: 'door-master', wallId: 'f2-int-yb', kind: 'door', center: 3450, width: 900, swing: 1, code: 'M2' },
  { id: 'door-study', wallId: 'f2-int-yb', kind: 'door', center: 8350, width: 900, swing: 1, code: 'M2' },
  { id: 'door-child', wallId: 'f2-int-yb', kind: 'door', center: 10330, width: 900, swing: 1, code: 'M2' },
  // 衣帽间隔墙：门 900
  { id: 'door-wardrobe', wallId: 'f2-int-wardrobe', kind: 'door', center: 2100, width: 900, swing: 1, code: 'M2' },
  // 卫生间隔墙：门 800
  { id: 'door-bath2', wallId: 'f2-int-bath', kind: 'door', center: 1880, width: 800, swing: -1, code: 'M3' },
];

// ---------- 房间（室内净多边形） ----------

const FLOOR1_ROOMS: PlanRoom[] = [
  { id: 'room-living', roomId: 'living', name: '客厅', floor: 'floor1', polygon: [[240, 240], [6960, 240], [6960, 8160], [240, 8160]] },
  { id: 'room-dining', roomId: 'dining', name: '餐厨', floor: 'floor1', polygon: [[7080, 3960], [13360, 3960], [13360, 8160], [7080, 8160]] },
  { id: 'room-entry', roomId: 'entry', name: '玄关', floor: 'floor1', polygon: [[7080, 240], [9840, 240], [9840, 3840], [7080, 3840]] },
  { id: 'room-bath-f1', roomId: 'entry', name: '公卫', floor: 'floor1', polygon: [[9960, 240], [13360, 240], [13360, 3840], [9960, 3840]] },
];

const FLOOR2_ROOMS: PlanRoom[] = [
  { id: 'room-master', roomId: 'master', name: '主卧', floor: 'floor2', polygon: [[240, 3960], [4140, 3960], [4140, 8160], [240, 8160]] },
  { id: 'room-wardrobe', roomId: 'master', name: '衣帽间', floor: 'floor2', polygon: [[4260, 3960], [6960, 3960], [6960, 8160], [4260, 8160]] },
  { id: 'room-study', roomId: 'study', name: '书房', floor: 'floor2', polygon: [[7080, 3960], [9840, 3960], [9840, 8160], [7080, 8160]] },
  { id: 'room-child', roomId: 'child', name: '次卧', floor: 'floor2', polygon: [[9960, 3960], [13360, 3960], [13360, 8160], [9960, 8160]] },
  { id: 'room-family', roomId: 'living', name: '家庭厅', floor: 'floor2', polygon: [[240, 240], [10980, 240], [10980, 3840], [240, 3840]] },
  { id: 'room-bath-f2', roomId: 'master', name: '卫生间', floor: 'floor2', polygon: [[11100, 240], [13360, 240], [13360, 3840], [11100, 3840]] },
];

// ---------- 固定家具与设备（柜 / 冰箱 / 床 / 桌 / 洁具） ----------

const FLOOR1_FURNITURE: PlanFurniture[] = [
  { id: 'furn-sofa-living', name: '沙发 2280×920', floor: 'floor1', kind: 'seating', shape: 'rect', x: -360, y: 4880, w: 2280, h: 920, height: 760, rotation: 270 },
  { id: 'furn-coffee-living', name: '茶几 Ø900', floor: 'floor1', kind: 'table', shape: 'circle', x: 2200, y: 5400, w: 900, h: 900, height: 430 },
  { id: 'furn-island', name: '中岛 2400×900', floor: 'floor1', kind: 'cabinet', shape: 'rect', x: 7300, y: 3960, w: 2400, h: 900, height: 920 },
  { id: 'furn-fridge', name: '冰箱 700', floor: 'floor1', kind: 'appliance', shape: 'rect', x: 12660, y: 7460, w: 700, h: 700, height: 1800 },
  { id: 'furn-dining-table', name: '餐桌 1800×900', floor: 'floor1', kind: 'table', shape: 'rect', x: 9800, y: 6000, w: 1800, h: 900, height: 750 },
  { id: 'furn-entry-cabinet', name: '玄关柜 1200×380', floor: 'floor1', kind: 'cabinet', shape: 'rect', x: 7080, y: 1300, w: 380, h: 1200, height: 1100 },
  { id: 'furn-basin-f1', name: '洗手台 600×400', floor: 'floor1', kind: 'sanitary', shape: 'rect', x: 10060, y: 3440, w: 600, h: 400, height: 850 },
  { id: 'furn-wc-f1', name: '坐便器', floor: 'floor1', kind: 'sanitary', shape: 'rect', x: 9960, y: 600, w: 400, h: 600, height: 400 },
  { id: 'furn-tv-living', name: '电视 1800×420', floor: 'floor1', kind: 'tv', shape: 'rect', x: 4850, y: 7740, w: 1800, h: 420, height: 1700 },
  { id: 'furn-ac-living', name: '空调挂机', floor: 'floor1', kind: 'aircon', shape: 'rect', x: 240, y: 4600, w: 280, h: 900, height: 2200 },
  { id: 'furn-plant-living', name: '绿植', floor: 'floor1', kind: 'decor', shape: 'rect', x: 500, y: 7400, w: 600, h: 600, height: 1500 },
  { id: 'furn-plant-dining', name: '绿植', floor: 'floor1', kind: 'decor', shape: 'rect', x: 12600, y: 6200, w: 600, h: 600, height: 1500 },
];

const FLOOR2_FURNITURE: PlanFurniture[] = [
  { id: 'furn-bed-master', name: '床 1800×2100', floor: 'floor2', kind: 'bed', shape: 'rect', x: 600, y: 6060, w: 1800, h: 2100, height: 560, rotation: 180 },
  { id: 'furn-wardrobe-oak', name: '衣柜 600×3600', floor: 'floor2', kind: 'cabinet', shape: 'rect', x: 6360, y: 4200, w: 600, h: 3600, height: 2400 },
  { id: 'furn-desk-study', name: '书桌 1500×700', floor: 'floor2', kind: 'table', shape: 'rect', x: 7300, y: 7460, w: 1500, h: 700, height: 750 },
  { id: 'furn-bookshelf', name: '书架 320×1800', floor: 'floor2', kind: 'cabinet', shape: 'rect', x: 7080, y: 5000, w: 320, h: 1800, height: 2100 },
  { id: 'furn-desk-child', name: '书桌 1100×550', floor: 'floor2', kind: 'table', shape: 'rect', x: 11500, y: 7610, w: 1100, h: 550, height: 740 },
  { id: 'furn-bed-child', name: '床 1200×2000', floor: 'floor2', kind: 'bed', shape: 'rect', x: 11760, y: 5400, w: 2000, h: 1200, height: 520, rotation: 90 },
  { id: 'furn-sofa-family', name: '沙发 2280×920', floor: 'floor2', kind: 'seating', shape: 'rect', x: 2400, y: 240, w: 2280, h: 920, height: 760 },
  { id: 'furn-coffee-family', name: '茶几 Ø900', floor: 'floor2', kind: 'table', shape: 'circle', x: 3540, y: 1800, w: 900, h: 900, height: 430 },
  { id: 'furn-wc-f2', name: '坐便器', floor: 'floor2', kind: 'sanitary', shape: 'rect', x: 11100, y: 600, w: 400, h: 600, height: 400 },
  { id: 'furn-tv-family', name: '电视 1800×420', floor: 'floor2', kind: 'tv', shape: 'rect', x: 3900, y: 3360, w: 1800, h: 420, height: 1700 },
  { id: 'furn-ac-master', name: '空调挂机', floor: 'floor2', kind: 'aircon', shape: 'rect', x: 240, y: 4600, w: 280, h: 900, height: 2200 },
  { id: 'furn-plant-f2', name: '绿植', floor: 'floor2', kind: 'decor', shape: 'rect', x: 6000, y: 2800, w: 600, h: 600, height: 1500 },
  { id: 'furn-basin-f2', name: '洗手台 700×400', floor: 'floor2', kind: 'sanitary', shape: 'rect', x: 12660, y: 3440, w: 700, h: 400, height: 850 },
];

// 中式合院：前院茶叙、堂屋会客、正房卧室、厢房书房与二层主卧/书房均为完整陈设。
const COURTYARD_FURNITURE_F1: PlanFurniture[] = [
  { id: 'furn-cy-court-table', name: '庭院茶叙桌 1800×900', floor: 'floor1', kind: 'table', shape: 'rect', x: 3400, y: 2300, w: 1800, h: 900, height: 750, material: 'walnut' },
  { id: 'furn-cy-court-armchair-w', name: '庭院扶手椅', floor: 'floor1', kind: 'seating', shape: 'rect', x: 2500, y: 2400, w: 700, h: 700, height: 760, rotation: 90, material: 'walnut' },
  { id: 'furn-cy-court-armchair-e', name: '庭院扶手椅', floor: 'floor1', kind: 'seating', shape: 'rect', x: 5400, y: 2400, w: 700, h: 700, height: 760, rotation: 270, material: 'walnut' },
  { id: 'furn-cy-court-armchair-s', name: '庭院扶手椅', floor: 'floor1', kind: 'seating', shape: 'rect', x: 3950, y: 1400, w: 700, h: 700, height: 760, material: 'walnut' },
  { id: 'furn-cy-court-armchair-n', name: '庭院扶手椅', floor: 'floor1', kind: 'seating', shape: 'rect', x: 3950, y: 3400, w: 700, h: 700, height: 760, rotation: 180, material: 'walnut' },
  { id: 'furn-cy-plant-sw', name: '庭院绿植', floor: 'floor1', kind: 'decor', shape: 'rect', x: 900, y: 900, w: 650, h: 650, height: 1500 },
  { id: 'furn-cy-plant-se', name: '庭院绿植', floor: 'floor1', kind: 'decor', shape: 'rect', x: 12150, y: 900, w: 650, h: 650, height: 1500 },
  { id: 'furn-cy-plant-nw', name: '庭院绿植', floor: 'floor1', kind: 'decor', shape: 'rect', x: 900, y: 3800, w: 500, h: 500, height: 1300 },
  { id: 'furn-cy-plant-ne', name: '庭院绿植', floor: 'floor1', kind: 'decor', shape: 'rect', x: 12150, y: 3800, w: 500, h: 500, height: 1300 },

  { id: 'furn-cy-hall-tea', name: '堂屋圆茶桌', floor: 'floor1', kind: 'table', shape: 'circle', x: 3650, y: 6500, w: 900, h: 900, height: 430, material: 'walnut' },
  { id: 'furn-cy-hall-chair-w', name: '堂屋扶手椅', floor: 'floor1', kind: 'seating', shape: 'rect', x: 2350, y: 6700, w: 850, h: 850, height: 780, rotation: 90, material: 'walnut' },
  { id: 'furn-cy-hall-chair-e', name: '堂屋扶手椅', floor: 'floor1', kind: 'seating', shape: 'rect', x: 5450, y: 6600, w: 850, h: 850, height: 780, rotation: 270, material: 'walnut' },
  { id: 'furn-cy-hall-console', name: '堂屋条案 1500×380', floor: 'floor1', kind: 'cabinet', shape: 'rect', x: 4450, y: 7580, w: 1500, h: 380, height: 900, material: 'walnut' },
  { id: 'furn-cy-hall-plant', name: '堂屋绿植', floor: 'floor1', kind: 'decor', shape: 'rect', x: 2400, y: 5850, w: 450, h: 450, height: 1400 },

  { id: 'furn-cy-bedroom-bed', name: '正房双人床 1800×2100', floor: 'floor1', kind: 'bed', shape: 'rect', x: 7050, y: 5750, w: 1800, h: 2100, height: 560, rotation: 180 },
  { id: 'furn-cy-bedroom-nightstand', name: '床头柜', floor: 'floor1', kind: 'cabinet', shape: 'rect', x: 8900, y: 7550, w: 450, h: 400, height: 550, material: 'walnut' },
  { id: 'furn-cy-bedroom-wardrobe', name: '正房衣柜 1600×400', floor: 'floor1', kind: 'cabinet', shape: 'rect', x: 9500, y: 7550, w: 1600, h: 400, height: 2300, material: 'walnut' },
  { id: 'furn-cy-bedroom-dresser', name: '卧室斗柜 1200×350', floor: 'floor1', kind: 'cabinet', shape: 'rect', x: 7000, y: 5320, w: 1200, h: 350, height: 850, material: 'walnut' },
  { id: 'furn-cy-bedroom-plant', name: '卧室绿植', floor: 'floor1', kind: 'decor', shape: 'rect', x: 10950, y: 7000, w: 450, h: 450, height: 1200 },

  { id: 'furn-cy-west-shelf', name: '西厢书架 800×320', floor: 'floor1', kind: 'cabinet', shape: 'rect', x: 450, y: 7600, w: 800, h: 320, height: 2100, material: 'walnut' },
  { id: 'furn-cy-west-chair', name: '西厢阅读椅', floor: 'floor1', kind: 'seating', shape: 'rect', x: 500, y: 6350, w: 800, h: 800, height: 760, material: 'walnut' },
  { id: 'furn-cy-west-side-table', name: '西厢边几', floor: 'floor1', kind: 'table', shape: 'circle', x: 1320, y: 5850, w: 420, h: 420, height: 560, material: 'walnut' },
  { id: 'furn-cy-west-plant', name: '西厢绿植', floor: 'floor1', kind: 'decor', shape: 'rect', x: 280, y: 5450, w: 400, h: 400, height: 1200 },

  { id: 'furn-cy-east-shelf', name: '东厢书架 320×1600', floor: 'floor1', kind: 'cabinet', shape: 'rect', x: 11870, y: 5550, w: 320, h: 1600, height: 2100, material: 'walnut' },
  { id: 'furn-cy-east-chair', name: '东厢书椅', floor: 'floor1', kind: 'seating', shape: 'rect', x: 12210, y: 6250, w: 800, h: 800, height: 760, material: 'walnut' },
  { id: 'furn-cy-east-desk', name: '东厢书桌 1000×550', floor: 'floor1', kind: 'table', shape: 'rect', x: 12150, y: 7400, w: 1000, h: 550, height: 750, material: 'walnut' },
  { id: 'furn-cy-east-cabinet', name: '东厢矮柜', floor: 'floor1', kind: 'cabinet', shape: 'rect', x: 12750, y: 5350, w: 600, h: 350, height: 850, material: 'walnut' },
];

const COURTYARD_FURNITURE_F2: PlanFurniture[] = [
  { id: 'furn-cy2-master-bed', name: '主卧双人床 1800×2100', floor: 'floor2', kind: 'bed', shape: 'rect', x: 2700, y: 5750, w: 1800, h: 2100, height: 560, rotation: 180 },
  { id: 'furn-cy2-master-nightstand-w', name: '主卧床头柜', floor: 'floor2', kind: 'cabinet', shape: 'rect', x: 2220, y: 7550, w: 450, h: 400, height: 550, material: 'walnut' },
  { id: 'furn-cy2-master-nightstand-e', name: '主卧床头柜', floor: 'floor2', kind: 'cabinet', shape: 'rect', x: 4540, y: 7550, w: 450, h: 400, height: 550, material: 'walnut' },
  { id: 'furn-cy2-master-wardrobe', name: '主卧衣柜 600×2400', floor: 'floor2', kind: 'cabinet', shape: 'rect', x: 6100, y: 5500, w: 600, h: 2400, height: 2400, material: 'walnut' },
  { id: 'furn-cy2-master-dresser', name: '主卧斗柜 1200×350', floor: 'floor2', kind: 'cabinet', shape: 'rect', x: 2500, y: 5320, w: 1200, h: 350, height: 850, material: 'walnut' },
  { id: 'furn-cy2-master-plant', name: '主卧绿植', floor: 'floor2', kind: 'decor', shape: 'rect', x: 2150, y: 5750, w: 450, h: 450, height: 1300 },

  { id: 'furn-cy2-study-desk', name: '书房书桌 1800×650', floor: 'floor2', kind: 'table', shape: 'rect', x: 7500, y: 7300, w: 1800, h: 650, height: 750, material: 'walnut' },
  { id: 'furn-cy2-study-chair', name: '书房扶手椅', floor: 'floor2', kind: 'seating', shape: 'rect', x: 8000, y: 6300, w: 800, h: 800, height: 760, material: 'walnut' },
  { id: 'furn-cy2-study-shelf', name: '书房书架 320×1600', floor: 'floor2', kind: 'cabinet', shape: 'rect', x: 6940, y: 5400, w: 320, h: 1600, height: 2100, material: 'walnut' },
  { id: 'furn-cy2-study-sofa', name: '书房双人沙发', floor: 'floor2', kind: 'seating', shape: 'rect', x: 9700, y: 5800, w: 1700, h: 850, height: 760, material: 'walnut' },
  { id: 'furn-cy2-study-side-table', name: '书房边几', floor: 'floor2', kind: 'table', shape: 'circle', x: 9200, y: 5950, w: 450, h: 450, height: 430, material: 'walnut' },
  { id: 'furn-cy2-study-cabinet', name: '书房矮柜 1200×400', floor: 'floor2', kind: 'cabinet', shape: 'rect', x: 9700, y: 5320, w: 1200, h: 400, height: 850, material: 'walnut' },
  { id: 'furn-cy2-study-plant', name: '书房绿植', floor: 'floor2', kind: 'decor', shape: 'rect', x: 10900, y: 7400, w: 450, h: 450, height: 1300 },
];

// ---------- 取值函数 ----------

// ---------- 样例户型 preset（118㎡ 三居 / 中式宅院） ----------

export type DesignPreset = 'villa118' | 'courtyard' | 'villa3f';

/** 中式宅院：围墙合院 + 正房（两层）+ 东西厢房 + 南院门楼 */
const COURTYARD_WALLS_F1: PlanWall[] = [
  { id: 'cy-ext-west', floor: 'floor1', x1: 120, y1: 120, x2: 120, y2: 8280, thickness: 240, kind: 'external' },
  { id: 'cy-ext-east', floor: 'floor1', x1: 13480, y1: 120, x2: 13480, y2: 8280, thickness: 240, kind: 'external' },
  { id: 'cy-ext-south', floor: 'floor1', x1: 120, y1: 120, x2: 13480, y2: 120, thickness: 240, kind: 'external' },
  { id: 'cy-ext-north', floor: 'floor1', x1: 120, y1: 8160, x2: 13480, y2: 8160, thickness: 240, kind: 'external' },
  { id: 'cy-house-south', floor: 'floor1', x1: 1880, y1: 5100, x2: 11720, y2: 5100, thickness: 240, kind: 'internal' },
  { id: 'cy-house-west', floor: 'floor1', x1: 1880, y1: 5100, x2: 1880, y2: 8160, thickness: 240, kind: 'internal' },
  { id: 'cy-house-east', floor: 'floor1', x1: 11720, y1: 5100, x2: 11720, y2: 8160, thickness: 240, kind: 'internal' },
  { id: 'cy-house-part', floor: 'floor1', x1: 6800, y1: 5220, x2: 6800, y2: 8160, thickness: 120, kind: 'internal' },
  { id: 'cy-wing-west-south', floor: 'floor1', x1: 120, y1: 5100, x2: 1880, y2: 5100, thickness: 240, kind: 'internal' },
  { id: 'cy-wing-east-south', floor: 'floor1', x1: 11720, y1: 5100, x2: 13480, y2: 5100, thickness: 240, kind: 'internal' },
];

const COURTYARD_WALLS_F2: PlanWall[] = [
  { id: 'cy2-house-south', floor: 'floor2', x1: 1880, y1: 5100, x2: 11720, y2: 5100, thickness: 240, kind: 'internal' },
  { id: 'cy2-house-west', floor: 'floor2', x1: 1880, y1: 5100, x2: 1880, y2: 8160, thickness: 240, kind: 'internal' },
  { id: 'cy2-house-east', floor: 'floor2', x1: 11720, y1: 5100, x2: 11720, y2: 8160, thickness: 240, kind: 'internal' },
  { id: 'cy2-house-north', floor: 'floor2', x1: 1880, y1: 8160, x2: 11720, y2: 8160, thickness: 240, kind: 'internal' },
  { id: 'cy2-house-part', floor: 'floor2', x1: 6800, y1: 5220, x2: 6800, y2: 8160, thickness: 120, kind: 'internal' },
];

const COURTYARD_OPENINGS_F1: PlanOpening[] = [
  { id: 'door-entry', wallId: 'cy-ext-south', kind: 'door', center: 6800, width: 3000, swing: -1, lintelHeight: 2700, double: true, code: 'M1' },
  { id: 'door-hall', wallId: 'cy-house-south', kind: 'door', center: 2900, width: 1800, swing: 1, lintelHeight: 2400, double: true, code: 'M2' },
  { id: 'door-bedroom', wallId: 'cy-house-south', kind: 'door', center: 9000, width: 1000, swing: 1, lintelHeight: 2100, code: 'M3' },
  { id: 'door-wing-west', wallId: 'cy-wing-west-south', kind: 'door', center: 1000, width: 900, swing: 1, lintelHeight: 2100, code: 'M4' },
  { id: 'door-wing-east', wallId: 'cy-wing-east-south', kind: 'door', center: 900, width: 900, swing: 1, lintelHeight: 2100, code: 'M5' },
  { id: 'window-hall-south', wallId: 'cy-house-south', kind: 'window', center: 4900, width: 1800, sillHeight: 900, lintelHeight: 2400, code: 'C1' },
  { id: 'window-bedroom-south', wallId: 'cy-house-south', kind: 'window', center: 7400, width: 1800, sillHeight: 900, lintelHeight: 2400, code: 'C2' },
  { id: 'window-house-west', wallId: 'cy-house-west', kind: 'window', center: 1500, width: 1500, sillHeight: 900, lintelHeight: 2400, code: 'C3' },
  { id: 'window-house-east', wallId: 'cy-house-east', kind: 'window', center: 1500, width: 1500, sillHeight: 900, lintelHeight: 2400, code: 'C4' },
  { id: 'window-wing-west', wallId: 'cy-wing-west-south', kind: 'window', center: 1000, width: 1200, sillHeight: 900, lintelHeight: 2400, code: 'C5' },
  { id: 'window-wing-east', wallId: 'cy-wing-east-south', kind: 'window', center: 900, width: 1200, sillHeight: 900, lintelHeight: 2400, code: 'C6' },
];

const COURTYARD_OPENINGS_F2: PlanOpening[] = [
  { id: 'window-f2-south-1', wallId: 'cy2-house-south', kind: 'window', center: 2400, width: 1800, sillHeight: 900, lintelHeight: 2400, code: 'C7' },
  { id: 'window-f2-south-2', wallId: 'cy2-house-south', kind: 'window', center: 7400, width: 1800, sillHeight: 900, lintelHeight: 2400, code: 'C8' },
  { id: 'window-f2-north-1', wallId: 'cy2-house-north', kind: 'window', center: 2400, width: 1800, sillHeight: 900, lintelHeight: 2400, code: 'C9' },
  { id: 'window-f2-north-2', wallId: 'cy2-house-north', kind: 'window', center: 7400, width: 1800, sillHeight: 900, lintelHeight: 2400, code: 'C10' },
  { id: 'window-f2-west', wallId: 'cy2-house-west', kind: 'window', center: 1500, width: 1500, sillHeight: 900, lintelHeight: 2400, code: 'C11' },
  { id: 'window-f2-east', wallId: 'cy2-house-east', kind: 'window', center: 1500, width: 1500, sillHeight: 900, lintelHeight: 2400, code: 'C12' },
];

const COURTYARD_ROOMS_F1: PlanRoom[] = [
  { id: 'cy-courtyard', roomId: 'courtyard', name: '庭院', floor: 'floor1', polygon: [[240, 240], [13480, 240], [13480, 5100], [240, 5100]] },
  { id: 'cy-hall', roomId: 'hall', name: '堂屋', floor: 'floor1', polygon: [[2000, 5220], [6800, 5220], [6800, 8160], [2000, 8160]] },
  { id: 'cy-bedroom', roomId: 'bedroom-cy', name: '正房卧室', floor: 'floor1', polygon: [[6800, 5220], [11600, 5220], [11600, 8160], [6800, 8160]] },
  { id: 'cy-wing-west', roomId: 'wing-west', name: '西厢房', floor: 'floor1', polygon: [[240, 5220], [1880, 5220], [1880, 8160], [240, 8160]] },
  { id: 'cy-wing-east', roomId: 'wing-east', name: '东厢房', floor: 'floor1', polygon: [[11720, 5220], [13480, 5220], [13480, 8160], [11720, 8160]] },
];

const COURTYARD_ROOMS_F2: PlanRoom[] = [
  { id: 'cy2-master', roomId: 'cy-master', name: '主卧', floor: 'floor2', polygon: [[2000, 5220], [6800, 5220], [6800, 8160], [2000, 8160]] },
  { id: 'cy2-study', roomId: 'cy-study', name: '书房', floor: 'floor2', polygon: [[6800, 5220], [11600, 5220], [11600, 8160], [6800, 8160]] },
];

// ---------- 三层别墅 preset（villa3f）：常见自建房布局，F3 南侧留露台 ----------

/** F3 外墙：北/东/西保持整包络，南墙北移到 5120（南侧 3.16m 为开敞露台） */
const VILLA3F_WALLS_F3: PlanWall[] = [
  { id: 'ext3-north', floor: 'floor3', x1: 120, y1: 8280, x2: 13480, y2: 8280, thickness: EXTERNAL_THICKNESS, kind: 'external' },
  { id: 'ext3-west', floor: 'floor3', x1: 120, y1: 5120, x2: 120, y2: 8280, thickness: EXTERNAL_THICKNESS, kind: 'external' },
  { id: 'ext3-east', floor: 'floor3', x1: 13480, y1: 5120, x2: 13480, y2: 8280, thickness: EXTERNAL_THICKNESS, kind: 'external' },
  { id: 'ext3-south', floor: 'floor3', x1: 120, y1: 5120, x2: 13480, y2: 5120, thickness: EXTERNAL_THICKNESS, kind: 'external' },
  { id: 'f3-int-x2', floor: 'floor3', x1: 7020, y1: 5120, x2: 7020, y2: 8280, thickness: INTERNAL_THICKNESS, kind: 'internal' },
  { id: 'f3-int-bath', floor: 'floor3', x1: 9900, y1: 5120, x2: 9900, y2: 8280, thickness: INTERNAL_THICKNESS, kind: 'internal' },
];

/** villa3f F1 专属门窗：南面双开大门 + 北面厨房后门 */
const VILLA3F_OPENINGS_F1: PlanOpening[] = FLOOR1_OPENINGS.concat([
  { id: 'door-back', wallId: 'ext-north', kind: 'door', center: 6800, width: 1200, swing: -1, lintelHeight: 2400, code: 'M5' },
]);

/** villa3f F2 门窗：南墙西段开阳台门（对应 F2 挑出阳台），家庭厅窗西移避让 */
const VILLA3F_OPENINGS_F2: PlanOpening[] = FLOOR2_OPENINGS.map((opening) => {
  if (opening.id === 'window-family-south') {
    return { ...opening, center: 6000 };
  }
  return opening;
}).concat([
  { id: 'door-f2-balcony', wallId: 'ext-south', kind: 'door', center: 1200, width: 1500, swing: 1, lintelHeight: 2400, code: 'M4' },
]);

const VILLA3F_OPENINGS_F3: PlanOpening[] = [
  // 卧室三（西）+ 卧室四（中东）+ 卫生间（东北）+ 露台推拉门（南）
  { id: 'window-f3-west', wallId: 'ext3-west', kind: 'window', center: 1500, width: 1800, sillHeight: 900, lintelHeight: 2400, code: 'C5' },
  { id: 'window-f3-north-1', wallId: 'ext3-north', kind: 'window', center: 3600, width: 2100, sillHeight: 900, lintelHeight: 2400, code: 'C6' },
  { id: 'window-f3-north-2', wallId: 'ext3-north', kind: 'window', center: 11400, width: 1200, sillHeight: 1500, lintelHeight: 2400, code: 'C7' },
  { id: 'window-f3-east', wallId: 'ext3-east', kind: 'window', center: 2000, width: 1500, sillHeight: 900, lintelHeight: 2400, code: 'C8' },
  { id: 'door-f3-terrace', wallId: 'ext3-south', kind: 'door', center: 4800, width: 2100, swing: 1, lintelHeight: 2400, double: true, code: 'M4' },
  { id: 'window-f3-south', wallId: 'ext3-south', kind: 'window', center: 10500, width: 1800, sillHeight: 900, lintelHeight: 2400, code: 'C9' },
];

const VILLA3F_ROOMS_F3: PlanRoom[] = [
  { id: 'room-bed3', roomId: 'bed3', name: '卧室三', floor: 'floor3', polygon: [[240, 5240], [6960, 5240], [6960, 8160], [240, 8160]] },
  { id: 'room-bed4', roomId: 'bed4', name: '卧室四', floor: 'floor3', polygon: [[7080, 5240], [9840, 5240], [9840, 8160], [7080, 8160]] },
  { id: 'room-bath-f3', roomId: 'bath-f3', name: '卫生间', floor: 'floor3', polygon: [[9960, 5240], [13360, 5240], [13360, 8160], [9960, 8160]] },
  { id: 'room-terrace', roomId: 'terrace', name: '露台', floor: 'floor3', polygon: [[240, 240], [13360, 240], [13360, 5000], [240, 5000]] },
];

/** 三层别墅默认家具（F3）：卧室三/四 + 卫生间；露台留空摆绿植 */
const VILLA3F_FURNITURE_F3: PlanFurniture[] = [
  { id: 'furn-bed3', name: '床 1500×2000', floor: 'floor3', kind: 'bed', shape: 'rect', x: 600, y: 6160, w: 1500, h: 2000, height: 520, rotation: 180 },
  { id: 'furn-desk-bed3', name: '书桌 1200×550', floor: 'floor3', kind: 'table', shape: 'rect', x: 2600, y: 7600, w: 1200, h: 550, height: 740 },
  { id: 'furn-wardrobe-f3', name: '衣柜 600×2400', floor: 'floor3', kind: 'cabinet', shape: 'rect', x: 4500, y: 5300, w: 600, h: 2400, height: 2400 },
  { id: 'furn-bed4', name: '床 1200×2000', floor: 'floor3', kind: 'bed', shape: 'rect', x: 7200, y: 6160, w: 1200, h: 2000, height: 520, rotation: 180 },
  { id: 'furn-nightstand-f3', name: '床头柜 500×450', floor: 'floor3', kind: 'cabinet', shape: 'rect', x: 8500, y: 7600, w: 500, h: 450, height: 550 },
  { id: 'furn-wc-f3', name: '坐便器', floor: 'floor3', kind: 'sanitary', shape: 'rect', x: 12600, y: 600, w: 400, h: 600, height: 400 },
  { id: 'furn-basin-f3', name: '洗手台 700×400', floor: 'floor3', kind: 'sanitary', shape: 'rect', x: 12660, y: 2800, w: 700, h: 400, height: 850 },
  { id: 'furn-ac-bed3', name: '空调挂机', floor: 'floor3', kind: 'aircon', shape: 'rect', x: 240, y: 6400, w: 280, h: 900, height: 2200 },
  { id: 'furn-plant-terrace', name: '绿植', floor: 'floor3', kind: 'decor', shape: 'rect', x: 12400, y: 3800, w: 600, h: 600, height: 1500 },
];
// ★ 楼层键放宽为字符串：新增楼层没有 preset 数据时返回空数组（由用户绘制或整层写入），
//   不再回退到别的楼层，避免把一层的墙网误当成另一层。
const PRESET_WALLS: Record<DesignPreset, Record<string, PlanWall[]>> = {
  villa118: { floor1: FLOOR1_WALLS, floor2: FLOOR2_WALLS, floor3: [] },
  courtyard: { floor1: COURTYARD_WALLS_F1, floor2: COURTYARD_WALLS_F2, floor3: [] },
  villa3f: { floor1: FLOOR1_WALLS, floor2: FLOOR2_WALLS, floor3: VILLA3F_WALLS_F3 },
};

const PRESET_OPENINGS: Record<DesignPreset, Record<string, PlanOpening[]>> = {
  villa118: { floor1: FLOOR1_OPENINGS, floor2: FLOOR2_OPENINGS, floor3: [] },
  courtyard: { floor1: COURTYARD_OPENINGS_F1, floor2: COURTYARD_OPENINGS_F2, floor3: [] },
  villa3f: { floor1: VILLA3F_OPENINGS_F1, floor2: VILLA3F_OPENINGS_F2, floor3: VILLA3F_OPENINGS_F3 },
};

const PRESET_ROOMS: Record<DesignPreset, Record<string, PlanRoom[]>> = {
  villa118: { floor1: FLOOR1_ROOMS, floor2: FLOOR2_ROOMS, floor3: [] },
  courtyard: { floor1: COURTYARD_ROOMS_F1, floor2: COURTYARD_ROOMS_F2, floor3: [] },
  villa3f: { floor1: FLOOR1_ROOMS, floor2: FLOOR2_ROOMS, floor3: VILLA3F_ROOMS_F3 },
};

// 平面/3D 的"默认楼层数据"沿用历史语义：F1/F2 用基础样例，F3 用三层别墅样例；
// 新增楼层没有默认数据 → 空数组（由用户绘制或整层写入）。
const DEFAULT_WALLS: Record<string, PlanWall[]> = {
  floor1: FLOOR1_WALLS,
  floor2: FLOOR2_WALLS,
  floor3: VILLA3F_WALLS_F3,
};

const DEFAULT_OPENINGS: Record<string, PlanOpening[]> = {
  floor1: FLOOR1_OPENINGS,
  floor2: FLOOR2_OPENINGS,
  floor3: VILLA3F_OPENINGS_F3,
};

const DEFAULT_ROOMS: Record<string, PlanRoom[]> = {
  floor1: FLOOR1_ROOMS,
  floor2: FLOOR2_ROOMS,
  floor3: VILLA3F_ROOMS_F3,
};

const PRESET_FURNITURE: Record<DesignPreset, Record<string, PlanFurniture[]>> = {
  villa118: {
    floor1: FLOOR1_FURNITURE,
    floor2: FLOOR2_FURNITURE,
  },
  villa3f: {
    floor1: FLOOR1_FURNITURE,
    floor2: FLOOR2_FURNITURE,
    floor3: VILLA3F_FURNITURE_F3,
  },
  courtyard: {
    floor1: COURTYARD_FURNITURE_F1,
    floor2: COURTYARD_FURNITURE_F2,
  },
};

export function presetWalls(preset: DesignPreset, floor: DesignFloor): PlanWall[] {
  return PRESET_WALLS[preset][floor] ?? [];
}

export function presetOpenings(preset: DesignPreset, floor: DesignFloor): PlanOpening[] {
  return PRESET_OPENINGS[preset][floor] ?? [];
}

export function presetRooms(preset: DesignPreset, floor: DesignFloor): PlanRoom[] {
  return PRESET_ROOMS[preset][floor] ?? [];
}

export function wallsForFloor(floor: DesignFloor): PlanWall[] {
  return DEFAULT_WALLS[floor] ?? [];
}

export function openingsForFloor(floor: DesignFloor): PlanOpening[] {
  return DEFAULT_OPENINGS[floor] ?? [];
}

export function planRooms(floor: DesignFloor): PlanRoom[] {
  return DEFAULT_ROOMS[floor] ?? [];
}

export function furnitureForFloor(floor: DesignFloor, preset: DesignPreset = 'villa118'): PlanFurniture[] {
  return PRESET_FURNITURE[preset][floor] ?? [];
}

/** 洞口竖向范围（mm）：门 0—2100，窗按窗台/顶标高，过道洞口 0—2400 */
export function openingVerticalRange(opening: PlanOpening): { bottom: number; top: number } {
  if (opening.kind === 'door') return { bottom: 0, top: opening.lintelHeight ?? 2100 };
  if (opening.kind === 'window') return { bottom: opening.sillHeight ?? 900, top: opening.lintelHeight ?? 2400 };
  return { bottom: 0, top: opening.lintelHeight ?? 2400 };
}

/** 旋转后的家具占地（90° 倍数旋转 → 轴对齐外接矩形，绕原矩形中心） */
export function furnitureFootprint(item: PlanFurniture): { x: number; y: number; w: number; h: number } {
  if (item.shape === 'circle') {
    return {
      x: item.x - item.w / 2,
      y: item.y - item.h / 2,
      w: item.w,
      h: item.h,
    };
  }
  if (!item.rotation || item.rotation === 180) {
    return { x: item.x, y: item.y, w: item.w, h: item.h };
  }
  const cx = item.x + item.w / 2;
  const cy = item.y + item.h / 2;
  return { x: cx - item.h / 2, y: cy - item.w / 2, w: item.h, h: item.w };
}

/** 墙外皮轴对齐包围盒（本模型墙体全部轴对齐） */
export function wallAabb(wall: PlanWall): { minX: number; minY: number; maxX: number; maxY: number } {
  const [ux, uy] = wallUnit(wall);
  const half = wall.thickness / 2;
  return {
    minX: Math.min(wall.x1, wall.x2) - (Math.abs(ux) < 0.5 ? half : 0),
    maxX: Math.max(wall.x1, wall.x2) + (Math.abs(ux) < 0.5 ? half : 0),
    minY: Math.min(wall.y1, wall.y2) - (Math.abs(uy) < 0.5 ? half : 0),
    maxY: Math.max(wall.y1, wall.y2) + (Math.abs(uy) < 0.5 ? half : 0),
  };
}

/** 家具占地是否与墙体相交（贴墙与 ≤20mm 吸附误差不算相交）→ 检查器「穿墙」红色告警依据 */
export function furnitureOverlapsWall(item: PlanFurniture, floor: DesignFloor, walls?: PlanWall[]): boolean {
  const fp = furnitureFootprint(item);
  const tolerance = 20;
  for (const wall of walls ?? wallsForFloor(floor)) {
    const box = wallAabb(wall);
    const depthX = Math.min(fp.x + fp.w, box.maxX) - Math.max(fp.x, box.minX);
    const depthY = Math.min(fp.y + fp.h, box.maxY) - Math.max(fp.y, box.minY);
    if (depthX > tolerance && depthY > tolerance) {
      return true;
    }
  }
  return false;
}

export function wallById(floor: DesignFloor, id: string): PlanWall | undefined {
  return wallsForFloor(floor).find((wall) => wall.id === id);
}

// ---------- 几何计算 ----------

export function wallLength(wall: PlanWall): number {
  return Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
}

export function wallUnit(wall: PlanWall): [number, number] {
  const length = wallLength(wall);
  return [(wall.x2 - wall.x1) / length, (wall.y2 - wall.y1) / length];
}

/** 墙外皮矩形四角（轴线两端 ± 垂直方向厚度一半） */
export function wallCorners(wall: PlanWall): Array<[number, number]> {
  const [ux, uy] = wallUnit(wall);
  const half = wall.thickness / 2;
  const nx = -uy * half;
  const ny = ux * half;
  return [
    [wall.x1 + nx, wall.y1 + ny],
    [wall.x2 + nx, wall.y2 + ny],
    [wall.x2 - nx, wall.y2 - ny],
    [wall.x1 - nx, wall.y1 - ny],
  ];
}

export interface OpeningSpan {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

/** 洞口在墙轴线上的起止绝对坐标 */
export function openingSpan(wall: PlanWall, opening: PlanOpening): OpeningSpan {
  const [ux, uy] = wallUnit(wall);
  const cx = wall.x1 + ux * opening.center;
  const cy = wall.y1 + uy * opening.center;
  const half = opening.width / 2;
  return {
    ax: cx - ux * half,
    ay: cy - uy * half,
    bx: cx + ux * half,
    by: cy + uy * half,
  };
}

export interface WallSegments {
  /** 两侧墙面线（已按洞口断开） */
  faces: Array<{ a: [number, number]; b: [number, number] }>;
  /** 洞口两侧竖梿线 */
  jambs: Array<{ a: [number, number]; b: [number, number] }>;
  /** 无洞口实墙段（沿墙轴线的参数区间，3D 建墙体用） */
  runs: Array<{ a: number; b: number }>;
}

/** 墙两面皮线按洞口断开 + 洞口竖梿线（CAD 专业画法） */
export function wallSegments(wall: PlanWall, openings: PlanOpening[]): WallSegments {
  const [ux, uy] = wallUnit(wall);
  const half = wall.thickness / 2;
  const length = wallLength(wall);
  const cuts = openings
    .map((opening) => {
      const span = openingSpan(wall, opening);
      const a = (span.ax - wall.x1) * ux + (span.ay - wall.y1) * uy;
      const b = (span.bx - wall.x1) * ux + (span.by - wall.y1) * uy;
      return { a: Math.max(0, a), b: Math.min(length, b) };
    })
    .sort((p, q) => p.a - q.a);

  const faces: WallSegments['faces'] = [];
  const runs: WallSegments['runs'] = [];
  let cursor = 0;
  for (const cut of cuts) {
    if (cut.a > cursor) {
      runs.push({ a: cursor, b: cut.a });
      for (const side of [1, -1] as const) {
        const nx = -uy * half * side;
        const ny = ux * half * side;
        faces.push({
          a: [wall.x1 + ux * cursor + nx, wall.y1 + uy * cursor + ny],
          b: [wall.x1 + ux * cut.a + nx, wall.y1 + uy * cut.a + ny],
        });
      }
    }
    cursor = Math.max(cursor, cut.b);
  }
  if (cursor < length) {
    runs.push({ a: cursor, b: length });
    for (const side of [1, -1] as const) {
      const nx = -uy * half * side;
      const ny = ux * half * side;
      faces.push({
        a: [wall.x1 + ux * cursor + nx, wall.y1 + uy * cursor + ny],
        b: [wall.x1 + ux * length + nx, wall.y1 + uy * length + ny],
      });
    }
  }

  const jambs: WallSegments['jambs'] = [];
  for (const cut of cuts) {
    for (const t of [-half, half]) {
      const nx = -uy * t;
      const ny = ux * t;
      jambs.push({
        a: [wall.x1 + ux * cut.a + nx, wall.y1 + uy * cut.a + ny],
        b: [wall.x1 + ux * cut.a - nx, wall.y1 + uy * cut.a - ny],
      });
    }
  }
  return { faces, jambs, runs };
}

export interface DoorSymbol {
  hinge: [number, number];
  leafEnd: [number, number];
  /** DXF ARC：圆心/半径/起止角（度，逆时针） */
  arc: { cx: number; cy: number; r: number; startDeg: number; endDeg: number };
}

/** 门扇 + 开启弧线（圆弧由几何计算，禁止手画） */
export function doorSymbol(wall: PlanWall, opening: PlanOpening): DoorSymbol {
  return doorSymbols(wall, opening)[0];
}

/** 单扇 / 双扇门的门扇与开启弧（双扇门左右各一扇）。 */
export function doorSymbols(wall: PlanWall, opening: PlanOpening): DoorSymbol[] {
  const [ux, uy] = wallUnit(wall);
  const span = openingSpan(wall, opening);
  const swing = opening.swing ?? 1;
  const baseDeg = (Math.atan2(uy, ux) * 180) / Math.PI;
  const leaf = (hinge: [number, number], width: number, reverse = false): DoorSymbol => {
    const leafEnd: [number, number] = [
      hinge[0] - uy * swing * width,
      hinge[1] + ux * swing * width,
    ];
    const startDeg = reverse
      ? (swing === 1 ? baseDeg + 90 : baseDeg + 180)
      : (swing === 1 ? baseDeg : baseDeg - 90);
    const endDeg = reverse
      ? (swing === 1 ? baseDeg + 180 : baseDeg + 270)
      : (swing === 1 ? baseDeg + 90 : baseDeg);
    return {
      hinge,
      leafEnd,
      arc: { cx: hinge[0], cy: hinge[1], r: width, startDeg, endDeg },
    };
  };
  if (opening.double && opening.width >= 1200) {
    const half = opening.width / 2;
    return [
      leaf([span.ax, span.ay], half),
      leaf([span.bx, span.by], half, true),
    ];
  }
  return opening.hinge === 'end'
    ? [leaf([span.bx, span.by], opening.width, true)]
    : [leaf([span.ax, span.ay], opening.width)];
}

export interface WindowLines {
  face1: { a: [number, number]; b: [number, number] };
  face2: { a: [number, number]; b: [number, number] };
  center: { a: [number, number]; b: [number, number] };
}

/** 窗符号：两条皮线 + 一条中线（三线画法） */
export function windowLines(wall: PlanWall, opening: PlanOpening): WindowLines {
  const [ux, uy] = wallUnit(wall);
  const half = wall.thickness / 2;
  const span = openingSpan(wall, opening);
  const line = (ox: number, oy: number) => ({
    a: [span.ax + ox, span.ay + oy] as [number, number],
    b: [span.bx + ox, span.by + oy] as [number, number],
  });
  return {
    face1: line(-uy * half, ux * half),
    face2: line(uy * half, -ux * half),
    center: line(0, 0),
  };
}

/** 鞋带公式房间净面积（㎡，1 位小数） */
export function roomArea(room: PlanRoom): number {
  let sum = 0;
  const poly = room.polygon;
  for (let index = 0; index < poly.length; index += 1) {
    const [x1, y1] = poly[index];
    const [x2, y2] = poly[(index + 1) % poly.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.round((Math.abs(sum) / 2 / 1e6) * 10) / 10;
}

function pointInRoom(x: number, y: number, polygon: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const crosses = (yi > y) !== (yj > y)
      && x < ((xj - xi) * (y - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function roomBoundaryDistance(x: number, y: number, polygon: Array<[number, number]>): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [ax, ay] = polygon[j];
    const [bx, by] = polygon[i];
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq > 0
      ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSq))
      : 0;
    nearest = Math.min(nearest, Math.hypot(x - (ax + dx * t), y - (ay + dy * t)));
  }
  return nearest;
}

/**
 * 房间标签与家具自动落点：取多边形内部离墙最远的点（近似 pole of inaccessibility）。
 * 顶点平均会落在 L 形 / 凹多边形外侧或贴墙，导致房间名压住墙线和门窗编号。
 */
export function roomCenter(room: PlanRoom): [number, number] {
  const polygon = room.polygon.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  if (!polygon.length) return [0, 0];
  const fallback: [number, number] = [
    polygon.reduce((sum, [x]) => sum + x, 0) / polygon.length,
    polygon.reduce((sum, [, y]) => sum + y, 0) / polygon.length,
  ];
  if (polygon.length < 3) return fallback;

  const minX = Math.min(...polygon.map(([x]) => x));
  const maxX = Math.max(...polygon.map(([x]) => x));
  const minY = Math.min(...polygon.map(([, y]) => y));
  const maxY = Math.max(...polygon.map(([, y]) => y));
  const width = maxX - minX;
  const depth = maxY - minY;
  if (!(width > 0 && depth > 0)) return fallback;

  let best: [number, number] = fallback;
  let bestClearance = -1;
  let bestDistanceToFallback = Number.POSITIVE_INFINITY;
  const consider = (x: number, y: number) => {
    if (!pointInRoom(x, y, polygon)) return;
    const clearance = roomBoundaryDistance(x, y, polygon);
    const distanceToFallback = Math.hypot(x - fallback[0], y - fallback[1]);
    if (
      clearance > bestClearance + 1e-6
      || (Math.abs(clearance - bestClearance) <= 1e-6 && distanceToFallback < bestDistanceToFallback)
    ) {
      best = [x, y];
      bestClearance = clearance;
      bestDistanceToFallback = distanceToFallback;
    }
  };

  consider(fallback[0], fallback[1]);
  consider((minX + maxX) / 2, (minY + maxY) / 2);
  const steps = 24;
  for (let row = 1; row < steps; row += 1) {
    const y = minY + (depth * row) / steps;
    for (let column = 1; column < steps; column += 1) {
      consider(minX + (width * column) / steps, y);
    }
  }

  // 在粗网格最优点附近逐级细化，避免标签落点随图纸尺寸产生大台阶。
  let spanX = width / steps;
  let spanY = depth / steps;
  for (let pass = 0; pass < 3; pass += 1) {
    const centerX = best[0];
    const centerY = best[1];
    for (let row = -4; row <= 4; row += 1) {
      const y = centerY + (spanY * row) / 4;
      if (y <= minY || y >= maxY) continue;
      for (let column = -4; column <= 4; column += 1) {
        const x = centerX + (spanX * column) / 4;
        if (x <= minX || x >= maxX) continue;
        consider(x, y);
      }
    }
    spanX /= 4;
    spanY /= 4;
  }
  return bestClearance > 0 ? best : fallback;
}

export function roomAreaLabel(room: PlanRoom): string {
  return `${roomArea(room)}㎡`;
}

// ---------- 尺寸标注链（全部由几何推导） ----------

function chainLabels(points: number[]): string[] {
  const labels: string[] = [];
  for (let index = 1; index < points.length; index += 1) {
    labels.push(String(Math.round(points[index] - points[index - 1])));
  }
  return labels;
}

function southOpeningChain(floor: DesignFloor): DimChain {
  const wall = wallsForFloor(floor).find((item) => item.id === 'ext-south')!;
  const edges = openingsForFloor(floor)
    .filter((opening) => opening.wallId === 'ext-south')
    .map((opening) => openingSpan(wall, opening))
    .flatMap((span) => [span.ax, span.bx]);
  // 规范标注：洞口边缘与轴线位置并入同一道尺寸链（洞口距轴定位）
  const points = [...new Set<number>([
    PLAN_EXTENTS.minX,
    ...edges,
    ...PLAN_AXES.numbers.map((axis) => axis.position),
    PLAN_EXTENTS.maxX,
  ])].sort((a, b) => a - b);
  return { kind: 'h', at: -700, points, labels: chainLabels(points) };
}

const SOUTH_AXIS_CHAIN: DimChain = {
  kind: 'h',
  at: -1500,
  points: PLAN_AXES.numbers.map((axis) => axis.position),
  labels: chainLabels(PLAN_AXES.numbers.map((axis) => axis.position)),
};

const SOUTH_TOTAL_CHAIN: DimChain = { kind: 'h', at: -2300, points: [0, 13600], labels: ['13600'] };
const WEST_AXIS_CHAIN: DimChain = { kind: 'v', at: -2600, points: PLAN_AXES.letters.map((axis) => axis.position), labels: chainLabels(PLAN_AXES.letters.map((axis) => axis.position)) };
const WEST_TOTAL_CHAIN: DimChain = { kind: 'v', at: -3400, points: [0, 8400], labels: ['8400'] };

export function dimChainsForFloor(floor: DesignFloor): DimChain[] {
  return [southOpeningChain(floor), SOUTH_AXIS_CHAIN, SOUTH_TOTAL_CHAIN, WEST_AXIS_CHAIN, WEST_TOTAL_CHAIN];
}

/**
 * 由**实际墙网与门窗**推导尺寸链（整层写入 / 拉伸后使用，替代 preset 常量版本）。
 * 轴线取墙体轴线坐标，洞口边缘并入同一道链，总尺寸取墙网包络。
 */
export function dimChainsForPlan(walls: PlanWall[], openings: PlanOpening[]): DimChain[] {
  if (!walls.length) return [];
  const boxes = walls.map((wall) => wallAabb(wall));
  const minX = Math.min(...boxes.map((box) => box.minX));
  const maxX = Math.max(...boxes.map((box) => box.maxX));
  const minY = Math.min(...boxes.map((box) => box.minY));
  const maxY = Math.max(...boxes.map((box) => box.maxY));

  const wallById = new Map(walls.map((wall) => [wall.id, wall]));
  const verticalAxes = [...new Set(walls.filter((w) => w.x1 === w.x2).map((w) => w.x1))].sort((a, b) => a - b);
  const horizontalAxes = [...new Set(walls.filter((w) => w.y1 === w.y2).map((w) => w.y1))].sort((a, b) => a - b);

  const openingXs: number[] = [];
  const openingYs: number[] = [];
  for (const opening of openings) {
    const wall = wallById.get(opening.wallId);
    if (!wall) continue;
    const span = openingSpan(wall, opening);
    if (wall.y1 === wall.y2) openingXs.push(span.ax, span.bx);
    else openingYs.push(span.ay, span.by);
  }

  const uniq = (values: number[]): number[] => [...new Set(values.map((v) => Math.round(v)))].sort((a, b) => a - b);
  const southPoints = uniq([minX, ...openingXs, ...verticalAxes, maxX]);
  const westPoints = uniq([minY, ...openingYs, ...horizontalAxes, maxY]);

  return [
    { kind: 'h', at: minY - 700, points: southPoints, labels: chainLabels(southPoints) },
    { kind: 'h', at: minY - 1500, points: verticalAxes, labels: chainLabels(verticalAxes) },
    { kind: 'h', at: minY - 2300, points: [minX, maxX], labels: [String(Math.round(maxX - minX))] },
    { kind: 'v', at: minX - 2600, points: horizontalAxes, labels: chainLabels(horizontalAxes) },
    { kind: 'v', at: minX - 3400, points: [minY, maxY], labels: [String(Math.round(maxY - minY))] },
  ];
}

// ---------- 门窗表（按编号归并） ----------

export interface OpeningScheduleRow {
  code: string;
  name: string;
  width: number;
  bottom: number;
  top: number;
  count: number;
}

export function openingSchedule(floor: DesignFloor): OpeningScheduleRow[] {
  return openingScheduleForOpenings(openingsForFloor(floor));
}

/** 由**实际门窗**生成门窗表（整层写入 / 拉伸后使用，替代 preset 常量版本） */
export function openingScheduleForOpenings(openings: PlanOpening[]): OpeningScheduleRow[] {
  const map = new Map<string, OpeningScheduleRow>();
  for (const opening of openings) {
    if (opening.kind === 'opening' || !opening.code) continue;
    const vertical = openingVerticalRange(opening);
    const key = `${opening.code}|${opening.width}|${vertical.bottom}|${vertical.top}`;
    const row = map.get(key) || {
      code: opening.code,
      name: opening.kind === 'door' ? '门' : '窗',
      width: opening.width,
      bottom: vertical.bottom,
      top: vertical.top,
      count: 0,
    };
    row.count += 1;
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
}

// ---------- 楼梯（F1↔F2 真实可走） ----------

/** 楼梯井参数（mm）：位于玄关东侧，沿 +Y 爬升，F1 地面 0.33 → F2 楼板 3.23（m） */
export const STAIRCASE = {
  x1: 8960,
  x2: 9760,
  y1: 300,
  y2: 2900,
  bottomBase: 0.33,
  rise: 2.9,
  steps: 14,
} as const;

export function stairProgress(y: number): number {
  return Math.min(1, Math.max(0, (y - STAIRCASE.y1) / (STAIRCASE.y2 - STAIRCASE.y1)));
}

export function inStairRegion(x: number, y: number): boolean {
  return x >= STAIRCASE.x1 && x <= STAIRCASE.x2 && y >= STAIRCASE.y1 - 150 && y <= STAIRCASE.y2 + 150;
}

/** 楼梯间顶部楼板留洞（3D 楼板分块用，mm） */
export const STAIR_SLAB_HOLE = { x1: STAIRCASE.x1, x2: STAIRCASE.x2, y1: STAIRCASE.y1, y2: STAIRCASE.y2 } as const;

// ---------- 轴网符号 ----------

export interface AxisBubble {
  key: string;
  cx: number;
  cy: number;
}

export interface AxisLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export const AXIS_NUMBER_BUBBLE_CY = 10100;
export const AXIS_LETTER_BUBBLE_CX = -1500;

export function axisLines(): AxisLine[] {
  return [
    ...PLAN_AXES.numbers.map((axis) => ({ x1: axis.position, y1: -400, x2: axis.position, y2: AXIS_NUMBER_BUBBLE_CY - 400 })),
    ...PLAN_AXES.letters.map((axis) => ({ x1: AXIS_LETTER_BUBBLE_CX + 400, y1: axis.position, x2: 14100, y2: axis.position })),
  ];
}

export function axisBubbles(): AxisBubble[] {
  return [
    ...PLAN_AXES.numbers.map((axis) => ({ key: axis.key, cx: axis.position, cy: AXIS_NUMBER_BUBBLE_CY })),
    ...PLAN_AXES.letters.map((axis) => ({ key: axis.key, cx: AXIS_LETTER_BUBBLE_CX, cy: axis.position })),
  ];
}

// ---------- 视图范围 / 屏幕坐标（SVG Y 向下） ----------

export const PLAN_VIEW = {
  minX: -4000,
  minY: -3700,
  width: 18800,
  height: 14400,
} as const;

export const FLIP_TOP = PLAN_VIEW.minY + PLAN_VIEW.height;

/** 数学 Y 向上 → 屏幕 Y 向下 */
export function screenY(y: number): number {
  return FLIP_TOP - y;
}

export function screenPoints(polygon: Array<[number, number]>): string {
  return polygon.map(([x, y]) => `${x},${screenY(y)}`).join(' ');
}

/** 数学坐标圆弧 → 屏幕坐标 SVG path（采样折线，规避 arc 手性错误） */
export function svgArcPath(arc: { cx: number; cy: number; r: number; startDeg: number; endDeg: number }): string {
  const steps = 14;
  const points: string[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const deg = arc.startDeg + ((arc.endDeg - arc.startDeg) * index) / steps;
    const rad = (deg * Math.PI) / 180;
    points.push(`${(arc.cx + arc.r * Math.cos(rad)).toFixed(1)},${screenY(arc.cy + arc.r * Math.sin(rad)).toFixed(1)}`);
  }
  return `M ${points.join(' L ')}`;
}

// ---------- 标题栏 ----------

export function titleBlock(floor: DesignFloor): Array<{ label: string; value: string }> {
  return [
    { label: '项目', value: '云栖 118㎡ 三居' },
    { label: '图名', value: `${floorPlanName(floor)}图` },
    { label: '比例', value: '1:100' },
    { label: '单位', value: 'mm' },
    { label: '轴网', value: '1—4 / A—C' },
    { label: '说明', value: '结构复核项以检查器确认为准' },
  ];
}

/** 标题栏外框（右下角） */
export const TITLE_BLOCK_RECT = { x: 9800, y: -3500, w: 4800, h: 900 } as const;

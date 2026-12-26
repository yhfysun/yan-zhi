import {
  ygeo,
  MB120_BRACKET,
  buildDesignPart,
  designPartFacts,
  diffDesignPartModels,
} from '@yan-zhi/shared';
import { floorPlanName } from './designStudioFloors';

export type DesignDomain = 'architecture' | 'interior' | 'structure' | 'mechanical';
export type DesignPresentation =
  | 'exterior'
  | 'cutaway'
  | 'frame'
  | 'floor1'
  | 'floor2'
  | 'floor3'
  | 'tour'
  | 'quality'
  | 'top'
  | 'drawing'
  | 'solid'
  | 'exploded';
// ★ 楼层不再是三个字面量：id 由楼层注册表（designStudioFloors.ts）派生，类型放宽为字符串。
//   历史 id 仍是 'floor1' 这类字符串，既有项目快照与 preset 数据无需迁移。
export type DesignFloor = string;
export type { FloorKind, FloorModel } from './designStudioFloors';

export interface DesignDomainMeta {
  key: DesignDomain;
  label: string;
  icon: string;
  description: string;
}

export interface DesignRoom {
  id: string;
  name: string;
  floor: DesignFloor;
  area: number;
  category: 'public' | 'private' | 'service';
  camera: [number, number, number];
  look: [number, number, number];
  hotspot: [number, number];
  objects: string[];
}

export interface DesignObject {
  id: string;
  name: string;
  type: string;
  floor: DesignFloor | 'whole' | 'mechanical';
  domain: DesignDomain[];
  roomId?: string;
  dimensions: string;
  material: string;
  status: 'ready' | 'review' | 'locked';
}

export interface DesignPlanRoom {
  id: string;
  roomId: string;
  label: string;
  area: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DesignProposal {
  id: string;
  title: string;
  scope: string[];
  before: string;
  after: string;
  impact: string[];
  checks: Array<{ label: string; ok: boolean }>;
}

export interface ProjectSnapshotInput {
  projectId: string;
  projectTitle: string;
  domain: DesignDomain;
  presentation: DesignPresentation;
  revision: number;
  selectedObjectId?: string;
  savedAt?: string;
}

export const DESIGN_DOMAINS: readonly DesignDomainMeta[] = [
  { key: 'architecture', label: '建筑空间', icon: 'Building2', description: '两层住宅、楼层、门窗与外观' },
  { key: 'interior', label: '室内设计', icon: 'Sofa', description: '房间、家具、材质与人眼看房' },
  { key: 'structure', label: '结构系统', icon: 'Frame', description: '轴网、结构墙、梁柱与楼板' },
  { key: 'mechanical', label: '机械设计', icon: 'Cog', description: '草图、特征、装配与工程图' },
] as const;

export const DESIGN_ROOMS: readonly DesignRoom[] = [
  {
    id: 'courtyard',
    name: '庭院',
    floor: 'floor1',
    area: 36.8,
    category: 'public',
    camera: [-1.0, 1.75, -2.2],
    look: [0.5, 1.5, -1.0],
    hotspot: [50, 40],
    objects: [],
  },
  {
    id: 'hall',
    name: '堂屋',
    floor: 'floor1',
    area: 31.2,
    category: 'public',
    camera: [-3.4, 1.62, 2.3],
    look: [-2.0, 1.2, 3.2],
    hotspot: [30, 30],
    objects: [],
  },
  {
    id: 'bedroom-cy',
    name: '正房卧室',
    floor: 'floor1',
    area: 30.4,
    category: 'private',
    camera: [0.8, 1.62, 2.3],
    look: [2.4, 1.2, 3.2],
    hotspot: [55, 30],
    objects: [],
  },
  {
    id: 'cy-master',
    name: '主卧',
    floor: 'floor2',
    area: 30.4,
    category: 'private',
    camera: [-3.4, 4.85, 2.3],
    look: [-2.0, 4.4, 3.2],
    hotspot: [30, 40],
    objects: [],
  },
  {
    id: 'living',
    name: '客厅 · 会客区',
    floor: 'floor1',
    area: 53.2,
    category: 'public',
    camera: [-3.2, 1.62, 0.0],
    look: [1.0, 1.15, 0.3],
    hotspot: [35, 49],
    objects: ['sofa-linen', 'coffee-table-marble', 'rug-warm', 'window-south'],
  },
  {
    id: 'dining',
    name: '餐厅 · 岛台',
    floor: 'floor1',
    area: 26.4,
    category: 'public',
    camera: [3.42, 1.58, 0.4],
    look: [3.42, 1.05, 2.0],
    hotspot: [61, 45],
    objects: ['dining-table-oak', 'dining-chair-set', 'kitchen-island'],
  },
  {
    id: 'entry',
    name: '玄关',
    floor: 'floor1',
    area: 9.9,
    category: 'service',
    camera: [1.66, 1.6, -2.16],
    look: [2.6, 1.1, -2.0],
    hotspot: [18, 63],
    objects: ['entry-cabinet'],
  },
  {
    id: 'master',
    name: '主卧 · 衣帽间',
    floor: 'floor2',
    area: 16.4,
    category: 'private',
    camera: [-3.5, 4.92, -0.2],
    look: [-4.5, 4.35, 2.0],
    hotspot: [29, 46],
    objects: ['bed-master', 'wardrobe-oak'],
  },
  {
    id: 'child',
    name: '次卧 · 儿童房',
    floor: 'floor2',
    area: 14.3,
    category: 'private',
    camera: [4.86, 4.9, 1.86],
    look: [5.8, 4.35, 2.6],
    hotspot: [59, 47],
    objects: ['bed-child', 'desk-child'],
  },
  {
    id: 'study',
    name: '书房',
    floor: 'floor2',
    area: 11.6,
    category: 'private',
    camera: [1.66, 4.88, 1.86],
    look: [1.0, 4.3, 3.0],
    hotspot: [76, 58],
    objects: ['desk-study', 'bookshelf-study'],
  },
] as const;

export const DESIGN_OBJECTS: readonly DesignObject[] = [
  {
    id: 'wall-living-south',
    name: '客厅南向墙',
    type: '墙体',
    floor: 'floor1',
    domain: ['architecture', 'interior', 'structure'],
    roomId: 'living',
    dimensions: '6 840 × 2 800 × 240 mm',
    material: '石膏饰面 / 240 mm',
    status: 'ready',
  },
  {
    id: 'window-south',
    name: '南向落地窗',
    type: '门窗',
    floor: 'floor1',
    domain: ['architecture', 'interior', 'structure'],
    roomId: 'living',
    dimensions: '4 200 × 2 400 mm',
    material: 'Low-E 玻璃 / 深灰铝框',
    status: 'ready',
  },
  {
    id: 'sofa-linen',
    name: '棉麻三人沙发',
    type: '家具',
    floor: 'floor1',
    domain: ['interior'],
    roomId: 'living',
    dimensions: '2 280 × 920 × 760 mm',
    material: '暖灰棉麻 / 实木脚',
    status: 'ready',
  },
  {
    id: 'coffee-table-marble',
    name: '大理石圆茶几',
    type: '家具',
    floor: 'floor1',
    domain: ['interior'],
    roomId: 'living',
    dimensions: 'Ø 900 × 430 mm',
    material: '天然大理石 / 深色木',
    status: 'ready',
  },
  {
    id: 'rug-warm',
    name: '客厅编织地毯',
    type: '软装',
    floor: 'floor1',
    domain: ['interior'],
    roomId: 'living',
    dimensions: '3 200 × 2 400 mm',
    material: '羊毛混纺 / 沙色',
    status: 'ready',
  },
  {
    id: 'dining-table-oak',
    name: '橡木餐桌',
    type: '家具',
    floor: 'floor1',
    domain: ['interior'],
    roomId: 'dining',
    dimensions: '1 800 × 900 × 750 mm',
    material: '白橡木 / 硬蜡油',
    status: 'ready',
  },
  {
    id: 'dining-chair-set',
    name: '餐椅组',
    type: '家具',
    floor: 'floor1',
    domain: ['interior'],
    roomId: 'dining',
    dimensions: '6 件 · 480 × 520 × 820 mm',
    material: '白橡木 / 织物坐垫',
    status: 'ready',
  },
  {
    id: 'kitchen-island',
    name: '厨房中岛',
    type: '固定家具',
    floor: 'floor1',
    domain: ['interior'],
    roomId: 'dining',
    dimensions: '2 400 × 900 × 920 mm',
    material: '石英石 / 鼠尾草绿柜体',
    status: 'ready',
  },
  {
    id: 'entry-cabinet',
    name: '玄关柜',
    type: '固定家具',
    floor: 'floor1',
    domain: ['interior'],
    roomId: 'entry',
    dimensions: '1 200 × 380 × 1 100 mm',
    material: '胡桃木 / 黄铜拉手',
    status: 'ready',
  },
  {
    id: 'bed-master',
    name: '主卧双人床',
    type: '家具',
    floor: 'floor2',
    domain: ['interior'],
    roomId: 'master',
    dimensions: '1 800 × 2 100 × 1 050 mm',
    material: '亚麻 / 白橡木',
    status: 'ready',
  },
  {
    id: 'wardrobe-oak',
    name: '步入式衣柜',
    type: '固定家具',
    floor: 'floor2',
    domain: ['interior'],
    roomId: 'master',
    dimensions: '3 600 × 600 × 2 700 mm',
    material: '白橡木 / 超白玻璃',
    status: 'ready',
  },
  {
    id: 'bed-child',
    name: '次卧单人床',
    type: '家具',
    floor: 'floor2',
    domain: ['interior'],
    roomId: 'child',
    dimensions: '1 200 × 2 000 × 900 mm',
    material: '浅木 / 棉麻',
    status: 'ready',
  },
  {
    id: 'desk-child',
    name: '儿童书桌',
    type: '家具',
    floor: 'floor2',
    domain: ['interior'],
    roomId: 'child',
    dimensions: '1 100 × 550 × 740 mm',
    material: '桦木饰面 / 圆角',
    status: 'ready',
  },
  {
    id: 'desk-study',
    name: '书房工作桌',
    type: '家具',
    floor: 'floor2',
    domain: ['interior'],
    roomId: 'study',
    dimensions: '1 500 × 700 × 750 mm',
    material: '胡桃木 / 黑色金属',
    status: 'ready',
  },
  {
    id: 'bookshelf-study',
    name: '书房书架',
    type: '固定家具',
    floor: 'floor2',
    domain: ['interior'],
    roomId: 'study',
    dimensions: '1 800 × 320 × 2 300 mm',
    material: '胡桃木 / 黑色钢',
    status: 'ready',
  },
  {
    id: 'frame-column-a1',
    name: '结构柱 A-1',
    type: '梁柱',
    floor: 'whole',
    domain: ['structure'],
    dimensions: '240 × 240 mm',
    material: '钢筋混凝土',
    status: 'locked',
  },
  {
    id: 'slab-floor2',
    name: '二层楼板',
    type: '楼板',
    floor: 'whole',
    domain: ['architecture', 'structure'],
    dimensions: '13 600 × 8 400 × 160 mm',
    material: '钢筋混凝土',
    status: 'ready',
  },
  {
    id: 'mechanical-bracket',
    name: 'MB-120 立板 · 主体',
    type: '机械特征',
    floor: 'mechanical',
    domain: ['mechanical'],
    dimensions: '240 × 240 × 10 mm',
    material: '6061-T6 铝合金',
    status: 'review',
  },
  {
    id: 'mechanical-rib',
    name: '加强筋 ×2',
    type: '钣金特征',
    floor: 'mechanical',
    domain: ['mechanical'],
    dimensions: '厚 8 mm',
    material: '6061-T6 铝合金',
    status: 'ready',
  },
] as const;

export const DESIGN_PROPOSALS: Readonly<Record<DesignDomain, DesignProposal>> = {
  architecture: {
    id: 'proposal-architecture-south-light',
    title: '南向光廊 · 客厅与餐厨连续开敞',
    scope: ['wall-living-south', 'window-south', 'kitchen-island'],
    before: '南向落地窗宽 3.6 m，客餐厨由非承重隔墙局部分隔。',
    after: '把南向落地窗扩展到 4.2 m，移除一段非承重隔墙，保持餐厨连续动线。',
    impact: ['客厅采光面积 +17%', '餐厨连续墙面 6.4 m', '非承重墙变更 1 处'],
    checks: [
      { label: '未触碰结构墙与柱网', ok: true },
      { label: '窗顶标高与二层楼板不冲突', ok: true },
      { label: '改造墙属性仍需现场结构确认', ok: false },
    ],
  },
  interior: {
    id: 'proposal-interior-natural',
    title: '自然材质 · 客厅松弛化',
    scope: ['sofa-linen', 'rug-warm', 'coffee-table-marble'],
    before: '深色软装占比偏高，客厅中心视觉重量集中。',
    after: '更换暖灰亚麻沙发与沙色地毯，保留大理石茶几和南向采光。',
    impact: ['软装材质变更 3 项', '硬装与结构不变', '预算估算 +¥8,600'],
    checks: [
      { label: '家具尺寸仍在当前摆放边界内', ok: true },
      { label: '材质来源与替换范围已列明', ok: true },
      { label: '最终织物色差需实物样确认', ok: false },
    ],
  },
  structure: {
    id: 'proposal-structure-check',
    title: '结构复核 · 南向开口风险提示',
    scope: ['wall-living-south', 'slab-floor2', 'frame-column-a1'],
    before: '当前演示模型仅区分结构构件与普通墙体，没有荷载计算结果。',
    after: '保留柱网与楼板，标记南向开口为人工复核项，不执行自动删墙。',
    impact: ['锁定结构柱 1 根', '楼板不重建', '人工复核项 1 个'],
    checks: [
      { label: '结构对象不可被 AI 静默删除', ok: true },
      { label: '演示模型不输出施工结论', ok: true },
      { label: '需注册结构工程师复核', ok: false },
    ],
  },
  mechanical: {
    id: 'proposal-mechanical-rib',
    title: 'MB-120 · 加强筋与孔位复核',
    scope: ['mechanical-bracket', 'mechanical-rib'],
    before: '立板主孔 Ø32 H7，边缘到安装孔最小距离 12.0 mm。',
    after: '保持主孔与外形尺寸，增加圆角提示并复核两处加强筋的位置与厚度。',
    impact: ['质量估算 +0.82 kg', '装配孔位不变', 'BOM 行不变'],
    checks: [
      { label: '主孔与安装孔无干涉', ok: true },
      { label: '材料仍为 6061-T6', ok: true },
      { label: '制造前仍需 CAM 与公差复核', ok: false },
    ],
  },
};

/**
 * 机械域提案：从**真实零件模型**算出来，不再是写死的文案。
 *
 * ★ 为什么必须改：旧文案写着「主孔 Ø32 H7」「质量估算 +0.82 kg」——
 *   H7 是公差带（内核不提供，也不许声称），质量需要密度假设（内核同样不提供）。
 *   这类「看起来专业、实际无依据」的文案正是要消灭的。
 *   现在 before/after/impact/checks 全部来自 buildDesignPart + diffDesignPartModels。
 */
export function mechanicalProposal(): DesignProposal {
  const base = buildDesignPart(MB120_BRACKET);
  // 提案：把加强筋从 8mm 加厚到 10mm（真实几何变更，可审阅）
  const variantScript = MB120_BRACKET.script.replace(
    'rib = box(100, 8, 12)',
    'rib = box(100, 10, 12)',
  );
  const { model: after } = ygeo.runPipe(variantScript, { strict: true });
  const diff = diffDesignPartModels(base.model, after);

  const plate = base.facts.find((f) => f.partId === 'plate');
  // ★ 基件用 local 定义后不再产出部件，加强筋的实际部件名是 rib1 / rib2 / rib3
  const rib = base.facts.find((f) => f.partId === 'rib1');
  const ribAfter = designPartFacts(after).find((f) => f.partId === 'rib1');

  const impact = diff.changes
    .filter((c) => c.kind !== 'unchanged')
    .flatMap((c) => c.deltas.map((d) => `${c.partId} ${d.metric} ${d.before} → ${d.after}`));

  return {
    id: 'proposal-mechanical-rib',
    title: 'MB-120 · 加强筋加厚复核',
    scope: diff.changes.filter((c) => c.kind !== 'unchanged').map((c) => c.partId),
    before: plate
      ? `基板 ${plate.size.join(' × ')} mm，体积 ${plate.volume}；加强筋 ${rib ? rib.size.join(' × ') : '—'} mm`
      : '当前没有可用的零件模型',
    after: ribAfter
      ? `保持基板与孔位不变，加强筋改为 ${ribAfter.size.join(' × ')} mm`
      : '加强筋尺寸待定',
    impact: impact.length > 0 ? impact : ['几何无实质变更'],
    checks: [
      { label: '全部部件水密', ok: base.facts.every((f) => f.watertight) },
      { label: '提案后约束检查通过', ok: diff.violations.length === 0 },
      { label: '接触图已复核', ok: after.observations.some((o) => o.kind === 'contact') },
      // ★ 这条必须保留为 false：内核只给几何事实，公差与工艺不在范围内
      { label: '制造前仍需 CAM 与公差复核', ok: false },
    ],
  };
}

/** 按域取提案：机械域用模型驱动结果，其它域仍是既有静态提案 */
export function proposalForDomain(domain: DesignDomain): DesignProposal {
  return domain === 'mechanical' ? mechanicalProposal() : DESIGN_PROPOSALS[domain];
}

export function presentationForDomain(domain: DesignDomain): DesignPresentation {
  return {
    architecture: 'exterior',
    interior: 'cutaway',
    structure: 'frame',
    mechanical: 'drawing',
  }[domain] as DesignPresentation;
}

export function roomById(id: string): DesignRoom | undefined {
  return DESIGN_ROOMS.find((room) => room.id === id);
}

export function objectById(id: string): DesignObject | undefined {
  return DESIGN_OBJECTS.find((object) => object.id === id);
}

export function objectsForDomain(domain: DesignDomain): DesignObject[] {
  return DESIGN_OBJECTS.filter((object) => object.domain.includes(domain));
}

export function nextRevision(revision: number): number {
  return Math.max(0, Math.floor(revision)) + 1;
}

const FLOOR_PLAN_ROOMS: Readonly<Record<string, readonly DesignPlanRoom[]>> = {
  floor1: [
    { id: 'plan-living', roomId: 'living', x: 34, y: 30, w: 94, h: 94, label: '客厅', area: '32.4㎡' },
    { id: 'plan-dining', roomId: 'dining', x: 128, y: 30, w: 84, h: 54, label: '餐厨', area: '21.8㎡' },
    { id: 'plan-entry', roomId: 'entry', x: 128, y: 84, w: 42, h: 40, label: '玄关', area: '4.2㎡' },
    { id: 'plan-bath-f1', roomId: 'entry', x: 170, y: 84, w: 42, h: 40, label: '公卫', area: '3.8㎡' },
  ],
  floor2: [
    { id: 'plan-master', roomId: 'master', x: 34, y: 30, w: 78, h: 94, label: '主卧', area: '26.1㎡' },
    { id: 'plan-wardrobe', roomId: 'master', x: 112, y: 30, w: 62, h: 50, label: '衣帽间', area: '8.4㎡' },
    { id: 'plan-child', roomId: 'child', x: 174, y: 30, w: 66, h: 50, label: '次卧', area: '14.2㎡' },
    { id: 'plan-bath-f2', roomId: 'master', x: 112, y: 80, w: 48, h: 44, label: '卫生间', area: '6.0㎡' },
    { id: 'plan-study', roomId: 'study', x: 160, y: 80, w: 80, h: 44, label: '书房', area: '9.6㎡' },
  ],
  floor3: [
    { id: 'plan-bed3', roomId: 'bed3', x: 34, y: 30, w: 78, h: 94, label: '卧室三', area: '24.0㎡' },
    { id: 'plan-bed4', roomId: 'bed4', x: 112, y: 30, w: 62, h: 50, label: '卧室四', area: '12.6㎡' },
    { id: 'plan-bath-f3', roomId: 'bed3', x: 112, y: 80, w: 48, h: 44, label: '卫生间', area: '6.0㎡' },
    { id: 'plan-terrace', roomId: 'terrace', x: 160, y: 80, w: 80, h: 44, label: '露台', area: '18.5㎡' },
  ],
};

export function planRoomsForFloor(floor: DesignFloor): readonly DesignPlanRoom[] {
  // 新增楼层没有示意平面数据时返回空数组，不回退到别的楼层
  return FLOOR_PLAN_ROOMS[floor] ?? [];
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createPlanSvg(floor: DesignFloor): string {
  const title = floorPlanName(floor);
  const rooms = planRoomsForFloor(floor);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 280 170" width="1120" height="680" role="img" aria-label="云栖住宅${title}">
  <title>${title}</title>
  <rect width="280" height="170" fill="#f6f7f8"/>
  <g fill="#ffffff" stroke="#2e3440" stroke-width="1.2">
    <rect x="30" y="26" width="220" height="116" rx="1"/>
    ${rooms.map((room) => `<rect x="${room.x}" y="${room.y}" width="${room.w}" height="${room.h}" fill="none"/>`).join('\n    ')}
  </g>
  <g fill="#596273" font-family="Arial, sans-serif" font-size="6.5" text-anchor="middle">
    ${rooms.map((room) => `<text x="${room.x + room.w / 2}" y="${room.y + room.h / 2 - 2}">${escapeXml(room.label)}</text><text x="${room.x + room.w / 2}" y="${room.y + room.h / 2 + 7}" fill="#9aa1ac" font-size="5">${room.area}</text>`).join('\n    ')}
  </g>
  <g stroke="#8b93a3" stroke-width="0.7">
    <line x1="20" y1="150" x2="250" y2="150"/>
    <line x1="20" y1="147" x2="20" y2="153"/>
    <line x1="250" y1="147" x2="250" y2="153"/>
  </g>
  <text x="135" y="160" fill="#596273" font-family="Arial, sans-serif" font-size="6" text-anchor="middle">13 600 mm</text>
  <g fill="#596273" font-family="Arial, sans-serif" font-size="5.5">
    <text x="34" y="18">云栖 118㎡ 三居 · ${title}</text>
    <text x="250" y="18" text-anchor="end">1:100 · 演示图纸</text>
  </g>
</svg>`;
}

export function createMechanicalSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 560" role="img" aria-label="MB-120 立板机械工程图">
  <title>MB-120 立板 · 主视图</title>
  <rect width="900" height="560" fill="#f8f9fa"/>
  <g fill="none" stroke="#2d3440" stroke-width="1.3">
    <rect x="92" y="94" width="360" height="360" rx="16"/>
    <circle cx="272" cy="186" r="76"/>
    <circle cx="272" cy="186" r="40"/>
    <circle cx="272" cy="186" r="17"/>
    <circle cx="132" cy="126" r="10"/>
    <circle cx="412" cy="126" r="10"/>
    <circle cx="132" cy="422" r="10"/>
    <circle cx="412" cy="422" r="10"/>
    <path d="M166 354h212l-58 58H224z"/>
    <path d="M318 412h112v26H318z"/>
  </g>
  <g fill="none" stroke="#7a8492" stroke-width="1">
    <path d="M92 506h360M92 496v20M452 496v20"/>
    <path d="M60 94v360M50 94h20M50 454h20"/>
    <path d="M176 62v32M272 62v32M368 62v32"/>
    <path d="M272 74v-18M262 66h20"/>
  </g>
  <g fill="#7a8492" font-family="Arial, sans-serif" font-size="13" text-anchor="middle">
    <text x="272" y="526">240.0 mm</text>
    <text x="42" y="278" transform="rotate(-90 42 278)">240.0 mm</text>
    <text x="272" y="56">2 × Ø32 H7</text>
  </g>
  <g fill="none" stroke="#2d3440" stroke-width="1.2">
    <path d="M535 118h72v300h-72z"/>
    <path d="M607 162h86v14h-86zM607 260h86v14h-86zM607 358h86v14h-86z"/>
    <circle cx="571" cy="210" r="18"/>
  </g>
  <g fill="#2d3440" font-family="Arial, sans-serif" font-size="11">
    <text x="92" y="34">MB-120 立板 · 主视图</text>
    <text x="535" y="92">右视图</text>
    <text x="92" y="548" fill="#737d8c">MATERIAL 6061-T6 · SCALE 1:2 · UNIT mm</text>
    <text x="900" y="548" fill="#b45309" text-anchor="end">演示数据 · 不得用于制造</text>
  </g>
  <g fill="none" stroke="#c86d59" stroke-width="0.9">
    <path d="M92 470h360"/>
    <path d="M92 464v12M452 464v12"/>
  </g>
</svg>`;
}

export function buildProjectSnapshot(input: ProjectSnapshotInput) {
  const visible = DESIGN_OBJECTS.filter((object) => object.domain.includes(input.domain));
  const selected = visible.find((object) => object.id === input.selectedObjectId);
  const objects = (selected ? [selected, ...visible.filter((object) => object.id !== selected.id)] : visible)
    .map((object) => ({
      id: object.id,
      name: object.name,
      type: object.type,
      floor: object.floor,
      dimensions: object.dimensions,
      material: object.material,
      status: object.status,
    }));

  return {
    schema: 'yanzhi.design-studio.project',
    schemaVersion: 1,
    projectId: input.projectId,
    projectTitle: input.projectTitle,
    domain: input.domain,
    presentation: input.presentation,
    revision: input.revision,
    units: 'mm' as const,
    coordinateSystem: 'project-local-right-handed',
    savedAt: input.savedAt || new Date().toISOString(),
    boundary: '评审演示模型，不含 BIM/B-Rep 工程内核，不得作为施工或制造依据。',
    objects,
  };
}

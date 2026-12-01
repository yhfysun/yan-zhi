import type {
  DramaSceneEnvironmentPreset,
  DramaSceneEffectPreset,
  DramaCharacterAction,
  DramaSceneLightPreset,
  DramaScenePropKind,
  DramaSceneSpacePreset,
  DramaSceneStylePreset,
} from '@yan-zhi/shared';

export type DramaScenePropCategory = 'furniture' | 'daily' | 'animal' | 'office' | 'transport' | 'build' | 'production';

export interface DramaScenePropOption {
  kind: DramaScenePropKind;
  category: DramaScenePropCategory;
  label: string;
  detail: string;
  license: '程序生成 · 项目自有';
}

export interface DramaSceneTemplate {
  id: string;
  label: string;
  detail: string;
  lightPreset: DramaSceneLightPreset;
  environmentPreset: DramaSceneEnvironmentPreset;
  spacePreset: DramaSceneSpacePreset;
  stylePreset: DramaSceneStylePreset;
  effectPreset: DramaSceneEffectPreset;
  camera?: {
    x: number;
    y: number;
    z: number;
    targetX: number;
    targetY: number;
    targetZ: number;
    fov: number;
  };
  placements: Array<{
    id?: string;
    kind: DramaScenePropKind;
    parentId?: string;
    x: number;
    y?: number;
    z: number;
    rotationY?: number;
    scale?: number;
  }>;
}

export interface DramaEnvironmentOption {
  id: DramaSceneEnvironmentPreset;
  label: string;
  detail: string;
  url: string;
  sourceUrl: string;
  license: 'Poly Haven · CC0';
}

export interface DramaOutfitPreset {
  id: string;
  label: string;
  description: string;
  appearance: string;
  colors: {
    outerwear: number;
    shirt: number;
    trousers: number;
    shoes: number;
  };
}

export const DRAMA_SCENE_PROPS: DramaScenePropOption[] = [
  { kind: 'table', category: 'furniture', label: '木质餐桌', detail: '木纹桌面与家具榫接比例', license: '程序生成 · 项目自有' },
  { kind: 'chair', category: 'furniture', label: '靠背椅', detail: '实木餐椅，可围桌摆放', license: '程序生成 · 项目自有' },
  { kind: 'desk', category: 'furniture', label: '办公桌', detail: '桌面、抽屉柜和金属桌脚', license: '程序生成 · 项目自有' },
  { kind: 'office-chair', category: 'furniture', label: '办公椅', detail: '织物坐垫、扶手和五星脚', license: '程序生成 · 项目自有' },
  { kind: 'sofa', category: 'furniture', label: '三人沙发', detail: '坐垫、圆柱扶手、靠垫与木腿', license: '程序生成 · 项目自有' },
  { kind: 'bookshelf', category: 'furniture', label: '书架', detail: '背板书架与书脊组合', license: '程序生成 · 项目自有' },
  { kind: 'tv-stand', category: 'furniture', label: '电视柜', detail: '柜体抽屉与平板电视', license: '程序生成 · 项目自有' },
  { kind: 'cabinet', category: 'furniture', label: '文件柜', detail: '金属柜体、抽屉和把手', license: '程序生成 · 项目自有' },
  { kind: 'bench', category: 'furniture', label: '公共长椅', detail: '车站、街巷和庭院', license: '程序生成 · 项目自有' },
  { kind: 'crate', category: 'daily', label: '旧木箱', detail: '仓储、旅人和年代戏陈设', license: '程序生成 · 项目自有' },
  { kind: 'suitcase', category: 'daily', label: '皮箱', detail: '旅行、逃亡和年代戏道具', license: '程序生成 · 项目自有' },
  { kind: 'mug', category: 'daily', label: '马克杯', detail: '陶瓷、咖啡液面和把手', license: '程序生成 · 项目自有' },
  { kind: 'bottle', category: 'daily', label: '玻璃水瓶', detail: '透明瓶身、标签与瓶盖', license: '程序生成 · 项目自有' },
  { kind: 'book-stack', category: 'daily', label: '书堆', detail: '纸张、封皮和随机叠放', license: '程序生成 · 项目自有' },
  { kind: 'phone', category: 'daily', label: '手机', detail: '机身、屏幕和听筒细节', license: '程序生成 · 项目自有' },
  { kind: 'cat', category: 'animal', label: '猫', detail: '坐姿橘猫，庭院与街巷氛围', license: '程序生成 · 项目自有' },
  { kind: 'dog', category: 'animal', label: '狗', detail: '垂耳土狗，村口与家庭戏', license: '程序生成 · 项目自有' },
  { kind: 'bird', category: 'animal', label: '小鸟', detail: '枝头小鸟，公园与山林', license: '程序生成 · 项目自有' },
  { kind: 'snowman', category: 'daily', label: '雪人', detail: '三段雪球、围巾与礼帽', license: '程序生成 · 项目自有' },
  { kind: 'rug', category: 'furniture', label: '地毯', detail: '椭圆双层布艺软装', license: '程序生成 · 项目自有' },
  { kind: 'wall-painting', category: 'furniture', label: '画架油画', detail: 'A 形画架与风景油画', license: '程序生成 · 项目自有' },
  { kind: 'flower-vase', category: 'daily', label: '玻璃花瓶', detail: '透明瓶身与插花束', license: '程序生成 · 项目自有' },
  { kind: 'figure', category: 'daily', label: '人形道具', detail: '走位与构图的占位人偶', license: '程序生成 · 项目自有' },
  { kind: 'umbrella', category: 'daily', label: '雨伞', detail: '伞面织物、伞骨和木柄', license: '程序生成 · 项目自有' },
  { kind: 'laptop', category: 'office', label: '笔记本电脑', detail: '金属机身、键盘和屏幕', license: '程序生成 · 项目自有' },
  { kind: 'monitor', category: 'office', label: '显示器', detail: '桌面支架和屏幕界面', license: '程序生成 · 项目自有' },
  { kind: 'keyboard', category: 'office', label: '键盘', detail: '逐键几何与低反光塑料', license: '程序生成 · 项目自有' },
  { kind: 'printer', category: 'office', label: '打印机', detail: '纸盘、出纸口和状态屏', license: '程序生成 · 项目自有' },
  { kind: 'water-cooler', category: 'office', label: '饮水机', detail: '水桶、冷热开关和接水区', license: '程序生成 · 项目自有' },
  { kind: 'whiteboard', category: 'office', label: '白板', detail: '会议白板、支架和笔槽', license: '程序生成 · 项目自有' },
  { kind: 'blackboard', category: 'office', label: '黑板', detail: '移动黑板、粉笔槽与板书', license: '程序生成 · 项目自有' },
  { kind: 'bicycle', category: 'transport', label: '自行车', detail: '车架、轮组、坐垫和车把', license: '程序生成 · 项目自有' },
  { kind: 'sedan', category: 'transport', label: '轿车', detail: '车身、玻璃、轮组和车灯', license: '程序生成 · 项目自有' },
  { kind: 'van', category: 'transport', label: '厢式货车', detail: '货厢、驾驶室和车轮', license: '程序生成 · 项目自有' },
  { kind: 'bus', category: 'transport', label: '公交车', detail: '大车身、侧窗、路牌和车灯', license: '程序生成 · 项目自有' },
  { kind: 'floor-panel', category: 'build', label: '地面板', detail: '1×1 网格地面，可连续铺设', license: '程序生成 · 项目自有' },
  { kind: 'wall-panel', category: 'build', label: '墙体', detail: '1 米宽模块墙，可围合扩建', license: '程序生成 · 项目自有' },
  { kind: 'half-wall', category: 'build', label: '半墙', detail: '矮墙、阳台和庭院分隔', license: '程序生成 · 项目自有' },
  { kind: 'window-panel', category: 'build', label: '窗墙', detail: '带窗框和玻璃的墙体模块', license: '程序生成 · 项目自有' },
  { kind: 'doorway-panel', category: 'build', label: '门洞', detail: '可穿行门洞模块', license: '程序生成 · 项目自有' },
  { kind: 'roof-panel', category: 'build', label: '屋顶板', detail: '1×1 网格屋顶模块', license: '程序生成 · 项目自有' },
  { kind: 'stairs', category: 'build', label: '楼梯', detail: '六级踏步、侧板与扶手栏杆', license: '程序生成 · 项目自有' },
  { kind: 'tree', category: 'build', label: '树木', detail: '分枝树干与抖动层叠树冠', license: '程序生成 · 项目自有' },
  { kind: 'bush', category: 'build', label: '灌木', detail: '低矮植物组团', license: '程序生成 · 项目自有' },
  { kind: 'flower-bed', category: 'build', label: '花丛', detail: '彩色花头与叶片', license: '程序生成 · 项目自有' },
  { kind: 'grass-patch', category: 'build', label: '草丛', detail: '地面草叶簇', license: '程序生成 · 项目自有' },
  { kind: 'rock', category: 'build', label: '岩石', detail: '低多边形环境岩石', license: '程序生成 · 项目自有' },
  { kind: 'plaza-panel', category: 'build', label: '广场地砖', detail: '2×2 米广场铺装模块', license: '程序生成 · 项目自有' },
  { kind: 'road-panel', category: 'build', label: '道路板', detail: '2×2 米沥青路面模块', license: '程序生成 · 项目自有' },
  { kind: 'crosswalk', category: 'build', label: '斑马线', detail: '带白色标线的道路模块', license: '程序生成 · 项目自有' },
  { kind: 'apartment-building', category: 'build', label: '住宅楼', detail: '阳台、窗框、空调外机与入口雨棚', license: '程序生成 · 项目自有' },
  { kind: 'school-building', category: 'build', label: '学校楼', detail: '教学楼立面、连窗和门厅雨棚', license: '程序生成 · 项目自有' },
  { kind: 'traffic-light', category: 'build', label: '信号灯', detail: '三灯位遮光罩与点亮红灯', license: '程序生成 · 项目自有' },
  { kind: 'fountain', category: 'build', label: '喷泉', detail: '圆形水池、中心水柱和护栏', license: '程序生成 · 项目自有' },
  { kind: 'house', category: 'build', label: '民居小屋', detail: '坡屋顶、烟囱、门窗与台基', license: '程序生成 · 项目自有' },
  { kind: 'pavilion', category: 'build', label: '中式凉亭', detail: '六柱双层攒尖顶与飞檐翘角', license: '程序生成 · 项目自有' },
  { kind: 'hall', category: 'build', label: '中式厅堂', detail: '台基立柱与重檐庑殿顶', license: '程序生成 · 项目自有' },
  { kind: 'west-building', category: 'build', label: '欧式柱廊', detail: '山花、柱廊与台阶的古典立面', license: '程序生成 · 项目自有' },
  { kind: 'archway', category: 'build', label: '中式牌坊', detail: '双柱横枋、飞檐小顶与匾额', license: '程序生成 · 项目自有' },
  { kind: 'stone-bridge', category: 'build', label: '石拱桥', detail: '弧形桥面、拱洞与望柱栏杆', license: '程序生成 · 项目自有' },
  { kind: 'roof-gable', category: 'build', label: '人字屋顶', detail: '1×2 双斜板屋顶扩建模块', license: '程序生成 · 项目自有' },
  { kind: 'grass-turf', category: 'build', label: '草皮', detail: '2×2 草地模块，可平铺草坪', license: '程序生成 · 项目自有' },
  { kind: 'pond', category: 'build', label: '荷塘水池', detail: '石沿水面与荷叶荷花', license: '程序生成 · 项目自有' },
  { kind: 'puddle', category: 'build', label: '水洼', detail: '雨后不规则浅水与湿边', license: '程序生成 · 项目自有' },
  { kind: 'water-panel', category: 'build', label: '水域板块', detail: '2×2 半透明水面，平铺出河海', license: '程序生成 · 项目自有' },
  { kind: 'hill', category: 'build', label: '草丘', detail: '抖动半球草坡，组合起伏地形', license: '程序生成 · 项目自有' },
  { kind: 'mountain', category: 'build', label: '雪顶山峰', detail: '岩体双层锥与雪帽，组合山脉', license: '程序生成 · 项目自有' },
  { kind: 'cliff', category: 'build', label: '岩壁', detail: '抖动岩体与顶部平台', license: '程序生成 · 项目自有' },
  { kind: 'forest-patch', category: 'build', label: '树丛', detail: '草皮底与五棵简化树，快速成林', license: '程序生成 · 项目自有' },
  { kind: 'sakura-tree', category: 'build', label: '樱花树', detail: '分枝树干与粉色花冠', license: '程序生成 · 项目自有' },
  { kind: 'pine-tree', category: 'build', label: '松树', detail: '四层锥形塔冠', license: '程序生成 · 项目自有' },
  { kind: 'potted-plant', category: 'build', label: '观叶盆栽', detail: '陶盆与散生叶冠', license: '程序生成 · 项目自有' },
  { kind: 'hedge', category: 'build', label: '绿篱', detail: '连排叶球与小花点缀', license: '程序生成 · 项目自有' },
  { kind: 'lantern', category: 'production', label: '煤油灯', detail: '暖色实用光源与轮廓光', license: '程序生成 · 项目自有' },
  { kind: 'streetlight', category: 'production', label: '路灯', detail: '夜景边缘光和湿地面反光', license: '程序生成 · 项目自有' },
  { kind: 'floor-lamp', category: 'production', label: '落地灯', detail: '布艺灯罩与室内暖光', license: '程序生成 · 项目自有' },
  { kind: 'desk-lamp', category: 'production', label: '台灯', detail: '悬臂台灯与桌面小光', license: '程序生成 · 项目自有' },
  { kind: 'string-lights', category: 'production', label: '灯串', detail: '暖光灯串，庭院与夜市氛围', license: '程序生成 · 项目自有' },
  { kind: 'campfire', category: 'production', label: '篝火', detail: '石圈木柴与分层火焰光源', license: '程序生成 · 项目自有' },
  { kind: 'neon-sign', category: 'production', label: '霓虹招牌', detail: '竖式发光招牌，bloom 光晕', license: '程序生成 · 项目自有' },
  { kind: 'doorframe', category: 'production', label: '门框', detail: '建立空间纵深和画外区域', license: '程序生成 · 项目自有' },
  { kind: 'barrel', category: 'production', label: '铁桶', detail: '工业空间、码头和仓储', license: '程序生成 · 项目自有' },
];

export const DRAMA_SCENE_PROP_CATEGORIES: Array<{
  id: DramaScenePropCategory;
  label: string;
}> = [
  { id: 'furniture', label: '家具' },
  { id: 'daily', label: '日用品' },
  { id: 'animal', label: '动物' },
  { id: 'office', label: '办公' },
  { id: 'transport', label: '交通' },
  { id: 'build', label: '开放建造' },
  { id: 'production', label: '灯光道具' },
];

export const DRAMA_SCENE_TEMPLATES: DramaSceneTemplate[] = [
  {
    id: 'living-room',
    label: '家庭客厅',
    detail: '沙发、电视柜、书架与暖光客厅（写实展示）',
    lightPreset: 'warm-interior',
    environmentPreset: 'studio',
    spacePreset: 'room',
    stylePreset: 'cinematic',
    effectPreset: 'none',
    camera: { x: 3.6, y: 2.3, z: 4.8, targetX: 0, targetY: 1.0, targetZ: -0.5, fov: 44 },
    placements: [
      { kind: 'sofa', x: 0, z: -1.9, rotationY: 0 },
      { id: 'living-table', kind: 'table', x: 0, z: 0.55 },
      { kind: 'rug', x: 0, z: 0.45, scale: 1.25 },
      { kind: 'chair', x: 1.55, z: 0.95, rotationY: -Math.PI / 2.4 },
      { kind: 'bookshelf', x: -2.35, z: -2.55, rotationY: 0.22 },
      { kind: 'tv-stand', x: 2.3, z: -2.45, rotationY: -0.4 },
      { kind: 'floor-lamp', x: -2.6, z: 1.8 },
      { kind: 'potted-plant', x: 2.6, z: 1.7, scale: 1.1 },
      { kind: 'wall-painting', x: -2.95, z: -0.6, rotationY: Math.PI / 2 },
      { kind: 'lantern', x: 2.35, z: -1.85 },
      { kind: 'book-stack', x: -2.1, z: -2.2 },
      { kind: 'mug', parentId: 'living-table', x: 0.32, y: 0.84, z: -0.08 },
      { kind: 'book-stack', parentId: 'living-table', x: -0.42, y: 0.84, z: 0.06 },
      { kind: 'flower-vase', parentId: 'living-table', x: -0.05, y: 0.84, z: -0.25 },
      { kind: 'phone', parentId: 'living-table', x: 0.6, y: 0.84, z: -0.18, rotationY: 0.3 },
    ],
  },
  {
    id: 'office-desk',
    label: '办公工位',
    detail: '电脑、文件柜、打印与会议用品',
    lightPreset: 'daylight',
    environmentPreset: 'studio',
    spacePreset: 'room',
    stylePreset: 'documentary',
    effectPreset: 'none',
    placements: [
      { id: 'office-desk', kind: 'desk', x: 0, z: -1.35 },
      { kind: 'office-chair', x: 0, z: 0.05, rotationY: Math.PI },
      { kind: 'laptop', parentId: 'office-desk', x: -0.35, y: 0.84, z: -0.2, rotationY: 0 },
      { kind: 'monitor', parentId: 'office-desk', x: 0.58, y: 0.84, z: -0.3 },
      { kind: 'keyboard', parentId: 'office-desk', x: -0.3, y: 0.84, z: 0.3 },
      { kind: 'mug', parentId: 'office-desk', x: 0.72, y: 0.84, z: 0.37 },
      { kind: 'cabinet', x: -2.25, z: -2.35 },
      { kind: 'printer', x: 2.1, z: -2.25 },
      { kind: 'water-cooler', x: 2.45, z: 0.1 },
      { kind: 'whiteboard', x: 2.35, z: -1.25, rotationY: -0.3 },
    ],
  },
  {
    id: 'night-street',
    label: '夜间街口',
    detail: '霓虹招牌、雨夜反光、路灯与轿车（动漫展示）',
    lightPreset: 'night-city',
    environmentPreset: 'night',
    spacePreset: 'alley',
    stylePreset: 'anime',
    effectPreset: 'rain',
    camera: { x: 3.4, y: 2.2, z: 5.4, targetX: 0, targetY: 1.7, targetZ: -0.8, fov: 46 },
    placements: [
      { kind: 'streetlight', x: 2.4, z: -1.8 },
      { kind: 'neon-sign', x: 2.92, z: 0.6, rotationY: -Math.PI / 2 },
      { kind: 'neon-sign', x: -2.92, z: -2.2, rotationY: Math.PI / 2 },
      { kind: 'neon-sign', x: -2.92, z: 1.4, rotationY: Math.PI / 2 },
      { kind: 'traffic-light', x: -2.6, z: 2.6 },
      { kind: 'bench', x: -2.25, z: -1.3, rotationY: Math.PI / 2 },
      { kind: 'bicycle', x: 1.45, z: 0.35, rotationY: 0.28 },
      { kind: 'sedan', x: -1.35, z: -0.15, rotationY: Math.PI },
      { kind: 'crate', x: -2.7, z: 0.3, rotationY: 0.2 },
      { kind: 'barrel', x: 2.6, z: 1.6 },
      { kind: 'lantern', x: 2.5, z: -0.6 },
      { kind: 'string-lights', x: 0, z: 1.3, rotationY: Math.PI / 2 },
      { kind: 'puddle', x: 1.0, z: -0.9 },
      { kind: 'puddle', x: -1.6, z: 1.6, scale: 0.8 },
    ],
  },
  {
    id: 'anime-classroom',
    label: '动漫教室',
    detail: '黑板、课桌椅、窗光与绿植（卡通渲染展示）',
    lightPreset: 'daylight',
    environmentPreset: 'studio',
    spacePreset: 'room',
    stylePreset: 'anime',
    effectPreset: 'none',
    camera: { x: 3.9, y: 2.5, z: 5.2, targetX: 0, targetY: 1.15, targetZ: -0.6, fov: 46 },
    placements: [
      { kind: 'blackboard', x: 0, z: -2.65, rotationY: 0 },
      { kind: 'desk', x: 1.1, z: -1.7, scale: 0.8, rotationY: Math.PI },
      { kind: 'chair', x: 1.1, z: -1.05, scale: 0.85, rotationY: Math.PI },
      ...[-1.3, 0, 1.3].flatMap((x) => [0.5, 1.7, 2.9].map((z) => ({
        id: `class-desk-${x}-${z}`,
        kind: 'desk' as DramaScenePropKind,
        x,
        z,
        scale: 0.72,
      }))),
      ...[-1.3, 0, 1.3].flatMap((x) => [1.12, 2.32, 3.52].map((z) => ({
        kind: 'chair' as DramaScenePropKind,
        x,
        z,
        scale: 0.75,
        rotationY: Math.PI,
      }))),
      { kind: 'book-stack', parentId: 'class-desk--1.3-0.5', x: -0.35, y: 0.84, z: 0.05, scale: 0.7 },
      { kind: 'book-stack', parentId: 'class-desk-1.3-1.7', x: 0.3, y: 0.84, z: -0.02, scale: 0.7 },
      { kind: 'book-stack', parentId: 'class-desk-0-2.9', x: -0.28, y: 0.84, z: 0.06, scale: 0.7 },
      { kind: 'tree', x: -3.0, z: 2.7, scale: 0.85 },
      { kind: 'flower-bed', x: -3.0, z: 1.7, scale: 1.1 },
      { kind: 'bush', x: 3.0, z: 2.9, scale: 0.9 },
      { kind: 'flower-bed', x: 2.9, z: 1.9 },
    ],
  },
  {
    id: 'bus-interior',
    label: '末班车厢',
    detail: '车厢空间、行李和乘客身边小物',
    lightPreset: 'carriage-lantern',
    environmentPreset: 'night',
    spacePreset: 'carriage',
    stylePreset: 'cinematic',
    effectPreset: 'dust',
    placements: [
      { kind: 'suitcase', x: -1.25, z: 1.2, rotationY: 0.15 },
      { kind: 'suitcase', x: 1.3, z: -0.85, rotationY: -0.2 },
      { kind: 'book-stack', x: 1.05, z: 0.15 },
      { kind: 'mug', x: -0.9, z: -0.55 },
      { kind: 'phone', x: 0.85, z: 0.9, rotationY: 0.4 },
    ],
  },
  {
    id: 'roadside-work',
    label: '路边工作',
    detail: '货车、工具箱与冷雾道路',
    lightPreset: 'cold-fog',
    environmentPreset: 'sunset',
    spacePreset: 'alley',
    stylePreset: 'cinematic',
    effectPreset: 'fog',
    placements: [
      { kind: 'van', x: -1.2, z: -0.2, rotationY: Math.PI },
      { kind: 'crate', x: 2.2, z: -0.3 },
      { kind: 'barrel', x: 2.7, z: 0.65 },
      { kind: 'streetlight', x: -2.7, z: -1.4 },
    ],
  },
  {
    id: 'empty-room-build',
    label: '空房间扩建',
    detail: '地面、四周围墙、门洞和窗墙',
    lightPreset: 'daylight',
    environmentPreset: 'studio',
    spacePreset: 'none',
    stylePreset: 'cinematic',
    effectPreset: 'none',
    placements: [
      ...[-1.5, -0.5, 0.5, 1.5].flatMap((x) => [-1.5, -0.5, 0.5, 1.5].map((z) => ({
        kind: 'floor-panel' as DramaScenePropKind,
        x,
        z,
      }))),
      ...[-1.5, -0.5, 0.5, 1.5].map((x) => ({ kind: 'wall-panel' as DramaScenePropKind, x, z: -2, rotationY: 0 })),
      ...[-1.5, -0.5, 0.5, 1.5].map((x) => ({ kind: 'wall-panel' as DramaScenePropKind, x, z: 2, rotationY: Math.PI })),
      ...[-1.5, -0.5, 1, 1.5].map((z) => ({ kind: 'wall-panel' as DramaScenePropKind, x: -2, z, rotationY: Math.PI / 2 })),
      ...[-1.5, -0.5, 0.5, 1.5].map((z) => ({ kind: 'window-panel' as DramaScenePropKind, x: 2, z, rotationY: -Math.PI / 2 })),
    ],
  },
  {
    id: 'garden-build',
    label: '庭院林地',
    detail: '草地、树木、花丛、石头和长椅',
    lightPreset: 'daylight',
    environmentPreset: 'sunset',
    spacePreset: 'none',
    stylePreset: 'cinematic',
    effectPreset: 'none',
    placements: [
      ...[-2, -1, 0, 1, 2].flatMap((x) => [-2, -1, 0, 1, 2].map((z) => ({
        kind: 'grass-patch' as DramaScenePropKind,
        x: x * 1.1,
        z: z * 1.1,
        scale: 0.9 + ((x + z + 4) % 3) * 0.08,
      }))),
      { kind: 'tree', x: -2, z: -1.5, scale: 1.15 },
      { kind: 'sakura-tree', x: 2.2, z: -1.2, scale: 0.95 },
      { kind: 'pine-tree', x: -2.4, z: 1.8, scale: 0.95 },
      { kind: 'bush', x: -1.2, z: 1.2 },
      { kind: 'bush', x: 1.7, z: 1.5, scale: 0.8 },
      { kind: 'flower-bed', x: 0.4, z: -1.2, scale: 1.2 },
      { kind: 'flower-bed', x: -1.8, z: 0.6 },
      { kind: 'pond', x: 2.5, z: -2.6, scale: 0.75 },
      { kind: 'puddle', x: -0.6, z: 0.2, scale: 0.8 },
      { kind: 'rock', x: 1.3, z: -0.2 },
      { kind: 'bench', x: 0, z: 1.8, rotationY: Math.PI },
    ],
  },
  {
    id: 'chinese-garden',
    label: '中式庭院',
    detail: '凉亭、荷塘、石桥、牌坊与樱花（展示新建建筑与水系模块）',
    lightPreset: 'daylight',
    environmentPreset: 'sunset',
    spacePreset: 'none',
    stylePreset: 'cinematic',
    effectPreset: 'none',
    camera: { x: 10.5, y: 6.8, z: 12.5, targetX: 0, targetY: 1.4, targetZ: 0, fov: 46 },
    placements: [
      ...[-4, -2, 0, 2, 4].flatMap((x) => [-2, 0, 2].map((z) => ({
        kind: 'grass-turf' as DramaScenePropKind,
        x,
        z,
      }))),
      { kind: 'pond', x: 0, z: 2.5, scale: 1.1 },
      ...[-2, 0, 2].map((x) => ({ kind: 'water-panel' as DramaScenePropKind, x, z: 4.8 })),
      { kind: 'stone-bridge', x: 0, z: 3.7, scale: 1.0 },
      { kind: 'pavilion', x: 3.4, z: -2.6, rotationY: -0.5, scale: 0.9 },
      { kind: 'sakura-tree', x: -3.6, z: -3.0, scale: 1.15 },
      { kind: 'sakura-tree', x: 4.8, z: 1.2, scale: 0.95 },
      { kind: 'pine-tree', x: -4.6, z: 1.4, scale: 1.05 },
      { kind: 'pine-tree', x: 2.0, z: -4.4, scale: 0.9 },
      { kind: 'archway', x: 0, z: -5.2, rotationY: 0, scale: 0.95 },
      { kind: 'hedge', x: -2.2, z: -3.6, rotationY: 0.3 },
      { kind: 'hedge', x: 2.4, z: -3.8, rotationY: -0.2 },
      { kind: 'hill', x: -5.8, z: -4.4, scale: 1.2 },
      { kind: 'hill', x: 5.8, z: -3.0, scale: 0.9 },
      { kind: 'string-lights', x: 3.4, z: -0.6, rotationY: Math.PI / 2, scale: 0.9 },
      { kind: 'lantern', x: -1.6, z: -2.0 },
      { kind: 'cat', x: -0.9, z: 0.9, rotationY: 0.6 },
      { kind: 'flower-bed', x: -2.8, z: 0.8, scale: 1.1 },
      { kind: 'flower-bed', x: 1.8, z: 0.6, scale: 1.0 },
      { kind: 'rock', x: 1.0, z: -1.4 },
    ],
  },
  {
    id: 'winter-mountain',
    label: '雪日山林',
    detail: '雪峰、松林、岩壁、篝火与雪人（雪景与地形展示）',
    lightPreset: 'snow-day',
    environmentPreset: 'studio',
    spacePreset: 'none',
    stylePreset: 'cinematic',
    effectPreset: 'snow',
    camera: { x: 11, y: 6.8, z: 13, targetX: 0, targetY: 2.0, targetZ: 0, fov: 47 },
    placements: [
      { kind: 'mountain', x: -6.5, z: -6.5, scale: 1.25 },
      { kind: 'mountain', x: 5.5, z: -7.0, rotationY: 0.6, scale: 1.0 },
      { kind: 'mountain', x: 0.5, z: -9.5, rotationY: -0.4, scale: 1.4 },
      { kind: 'cliff', x: 4.8, z: -3.6, rotationY: -0.5, scale: 1.1 },
      { kind: 'forest-patch', x: -4.6, z: -2.6, scale: 1.2 },
      { kind: 'forest-patch', x: 3.0, z: 1.8, scale: 1.0 },
      { kind: 'pine-tree', x: -2.4, z: 1.6, scale: 1.1 },
      { kind: 'pine-tree', x: -3.6, z: 2.8, scale: 0.9 },
      { kind: 'pine-tree', x: 6.0, z: 2.2, scale: 1.0 },
      { kind: 'snowman', x: 1.6, z: 2.6, rotationY: -0.3 },
      { kind: 'campfire', x: 0.2, z: 1.4 },
      { kind: 'bench', x: -1.4, z: 2.4, rotationY: 0.4 },
      { kind: 'hill', x: 7.0, z: -1.0, scale: 1.1 },
      { kind: 'dog', x: -0.8, z: 2.2, rotationY: 0.5 },
      { kind: 'lantern', x: 1.0, z: 0.4 },
      { kind: 'rock', x: 2.6, z: 0.4 },
    ],
  },
  {
    id: 'community-neighborhood',
    label: '小区街区',
    detail: '住宅楼、道路、广场、绿化和路灯（写实展示）',
    lightPreset: 'daylight',
    environmentPreset: 'sunset',
    spacePreset: 'none',
    stylePreset: 'cinematic',
    effectPreset: 'none',
    camera: { x: 9, y: 6.5, z: 11, targetX: 0, targetY: 1.2, targetZ: 0, fov: 46 },
    placements: [
      ...[-4, -2, 0, 2, 4].flatMap((x) => [-2, 0].map((z) => ({
        kind: 'plaza-panel' as DramaScenePropKind,
        x,
        z,
      }))),
      ...[-4, -2, 0, 2, 4].map((x) => ({ kind: 'road-panel' as DramaScenePropKind, x, z: 2 })),
      ...[-6, -2, 2].map((x) => ({ kind: 'road-panel' as DramaScenePropKind, x, z: 4 })),
      { kind: 'crosswalk', x: 0, z: 2 },
      { kind: 'crosswalk', x: -4, z: 4, rotationY: Math.PI / 2 },
      { kind: 'traffic-light', x: -3.2, z: 3.0, rotationY: -Math.PI / 4 },
      { kind: 'apartment-building', x: -3.4, z: -3.5, rotationY: 0, scale: 0.82 },
      { kind: 'apartment-building', x: 3.4, z: -3.5, rotationY: 0, scale: 0.82 },
      { kind: 'apartment-building', x: 0.4, z: -5.6, rotationY: 0, scale: 0.66 },
      { kind: 'fountain', x: 0, z: -0.4, scale: 0.65 },
      ...[-5.4, -4.6, 4.6, 5.4].map((x) => ({ kind: 'tree' as DramaScenePropKind, x, z: -1.6, scale: 1.05 })),
      { kind: 'tree', x: 5.6, z: 1.0, scale: 0.85 },
      { kind: 'tree', x: -5.6, z: 1.0, scale: 0.85 },
      ...[[-2.1, -1.1], [2.1, -1.1], [-1.4, 1.2], [1.4, 1.2], [3.2, 1.4], [-3.2, 1.4]].map(([x, z]) => ({
        kind: 'bush' as DramaScenePropKind,
        x,
        z,
        scale: 0.9,
      })),
      ...[[-1.8, 1.3], [1.8, 1.3], [-3.0, -1.3]].map(([x, z]) => ({
        kind: 'flower-bed' as DramaScenePropKind,
        x,
        z,
        scale: 1.05,
      })),
      { kind: 'bench', x: -2.2, z: 0.6, rotationY: Math.PI / 2 },
      { kind: 'bench', x: 2.2, z: 0.6, rotationY: -Math.PI / 2 },
      { kind: 'streetlight', x: -4.6, z: 1.5 },
      { kind: 'streetlight', x: 4.6, z: 1.5 },
    ],
  },
  {
    id: 'community-plaza',
    label: '社区广场',
    detail: '大铺装广场、喷泉、树阵和休息区',
    lightPreset: 'daylight',
    environmentPreset: 'sunset',
    spacePreset: 'none',
    stylePreset: 'cinematic',
    effectPreset: 'none',
    camera: { x: 8, y: 5.5, z: 9, targetX: 0, targetY: 0.9, targetZ: 0, fov: 45 },
    placements: [
      ...[-4, -2, 0, 2, 4].flatMap((x) => [-4, -2, 0, 2, 4].map((z) => ({
        kind: 'plaza-panel' as DramaScenePropKind,
        x,
        z,
      }))),
      { kind: 'fountain', x: 0, z: 0, scale: 1.1 },
      { kind: 'tree', x: -4, z: -4 },
      { kind: 'tree', x: 4, z: -4 },
      { kind: 'tree', x: -4, z: 4 },
      { kind: 'tree', x: 4, z: 4 },
      { kind: 'bench', x: -2, z: 2.4 },
      { kind: 'bench', x: 2, z: 2.4 },
      { kind: 'bench', x: 0, z: -2.6, rotationY: Math.PI },
      { kind: 'flower-bed', x: -2.8, z: -1.5, scale: 1.25 },
      { kind: 'flower-bed', x: 2.8, z: -1.5, scale: 1.25 },
      { kind: 'streetlight', x: -4.5, z: 0 },
      { kind: 'streetlight', x: 4.5, z: 0 },
    ],
  },
  {
    id: 'school-campus',
    label: '学校校园',
    detail: '教学楼、校前广场、道路和活动区',
    lightPreset: 'daylight',
    environmentPreset: 'sunset',
    spacePreset: 'none',
    stylePreset: 'documentary',
    effectPreset: 'none',
    camera: { x: 10, y: 6.5, z: 12, targetX: 0, targetY: 1.3, targetZ: 0, fov: 47 },
    placements: [
      ...[-5, -3, -1, 1, 3, 5].flatMap((x) => [-5, -3, -1, 1, 3, 5].map((z) => ({
        kind: 'plaza-panel' as DramaScenePropKind,
        x: x * 0.9,
        z: z * 0.9,
      }))),
      { kind: 'school-building', x: 0, z: -4.2, scale: 1.05 },
      ...[-5, -3, -1, 1, 3, 5].map((x) => ({ kind: 'road-panel' as DramaScenePropKind, x, z: 4.3 })),
      { kind: 'crosswalk', x: 0, z: 4.3 },
      { kind: 'fountain', x: 0, z: 0.2, scale: 0.72 },
      { kind: 'tree', x: -4.6, z: 0 },
      { kind: 'tree', x: 4.6, z: 0 },
      { kind: 'bicycle', x: 3.6, z: 2.2, rotationY: 0.5 },
      { kind: 'bicycle', x: 4.2, z: 2.4, rotationY: 0.5 },
      { kind: 'bench', x: -2.8, z: 2.2 },
      { kind: 'bench', x: 2.8, z: 2.2 },
      { kind: 'streetlight', x: -5.2, z: 3.8 },
      { kind: 'streetlight', x: 5.2, z: 3.8 },
    ],
  },
  {
    id: 'open-world-block',
    label: '开放世界街区',
    detail: '住宅、学校、广场、道路和绿化的大地图起步区',
    lightPreset: 'daylight',
    environmentPreset: 'sunset',
    spacePreset: 'none',
    stylePreset: 'cinematic',
    effectPreset: 'none',
    camera: { x: 13, y: 9, z: 16, targetX: 0, targetY: 1.2, targetZ: 0, fov: 48 },
    placements: [
      ...[-6, -4, -2, 0, 2, 4, 6].flatMap((x) => [-4, -2, 0, 2, 4].map((z) => ({
        kind: (z === 4 ? 'road-panel' : 'plaza-panel') as DramaScenePropKind,
        x,
        z,
      }))),
      { kind: 'apartment-building', x: -4, z: -5.2, scale: 0.78 },
      { kind: 'apartment-building', x: 0, z: -5.2, scale: 0.78 },
      { kind: 'apartment-building', x: 4.5, z: -5.2, scale: 0.78 },
      { kind: 'school-building', x: -3.5, z: 1.5, rotationY: Math.PI, scale: 0.72 },
      { kind: 'fountain', x: 3.5, z: 0, scale: 0.75 },
      { kind: 'crosswalk', x: 0, z: 4 },
      { kind: 'tree', x: -6, z: -1 },
      { kind: 'tree', x: 6, z: -1 },
      { kind: 'tree', x: -5.8, z: 2.5 },
      { kind: 'tree', x: 5.8, z: 2.5 },
      { kind: 'bench', x: 2.6, z: 2.6 },
      { kind: 'bench', x: 4.4, z: 2.6 },
      { kind: 'streetlight', x: -6, z: 3.3 },
      { kind: 'streetlight', x: 6, z: 3.3 },
    ],
  },
];

export const DRAMA_STYLE_PRESET_OPTIONS: Array<{
  id: DramaSceneStylePreset;
  label: string;
  detail: string;
}> = [
  { id: 'cinematic', label: '写实电影', detail: 'ACES 色调、bloom 泛光与电影灯光' },
  { id: 'anime', label: '动漫场景', detail: '卡通着色、色阶阴影、描边轮廓与高饱和配色' },
  { id: 'documentary', label: '纪实环境', detail: '中性色、自然光与更克制的对比' },
  { id: 'noir', label: '黑色电影', detail: '低饱和、深阴影与硬边光' },
];

export const DRAMA_EFFECT_PRESET_OPTIONS: Array<{
  id: DramaSceneEffectPreset;
  label: string;
  detail: string;
}> = [
  { id: 'none', label: '无特效', detail: '保留干净的场景预演' },
  { id: 'rain', label: '雨线', detail: '动态雨滴，适合夜雨街景' },
  { id: 'storm', label: '雷暴', detail: '大雨 + 随机闪电与全景闪光' },
  { id: 'snow', label: '降雪', detail: '缓慢飘落的雪粒，适合雪日山林' },
  { id: 'fog', label: '浓雾', detail: '加强环境雾和远景消散' },
  { id: 'dust', label: '浮尘', detail: '缓慢漂浮的细小颗粒' },
  { id: 'sparks', label: '火星', detail: '暖色上升粒子，适合工业与火光' },
];

export const DRAMA_CHARACTER_ACTIONS: Array<{
  id: DramaCharacterAction;
  label: string;
  detail: string;
}> = [
  { id: 'idle', label: '待机', detail: '自然站立与轻微呼吸' },
  { id: 'talk', label: '说话', detail: '小幅手势与头部动作' },
  { id: 'walk', label: '行走', detail: '原地行走循环，可配合位移关键帧' },
  { id: 'run', label: '奔跑', detail: '更大步幅与摆臂' },
  { id: 'wave', label: '挥手', detail: '右手抬起连续挥动' },
  { id: 'point', label: '指向', detail: '右手向前侧抬起' },
  { id: 'sit', label: '坐下', detail: '坐姿腿部与身体高度调整' },
  { id: 'bow', label: '鞠躬', detail: '脊柱前倾' },
  { id: 'look-left', label: '看左', detail: '头部与颈部转向左侧' },
  { id: 'look-right', label: '看右', detail: '头部与颈部转向右侧' },
];

/**
 * 这些 HDR 来自 Poly Haven 的 CC0 资源，可在网页中直接加载。
 * 只保存外部地址，不复制第三方品牌或不明授权素材；加载失败时由场景灯光预设兜底。
 */
export const DRAMA_ENVIRONMENTS: DramaEnvironmentOption[] = [
  {
    id: 'night',
    label: '无月夜景',
    detail: '冷蓝天光与低照度外景',
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/moonless_golf_1k.hdr',
    sourceUrl: 'https://polyhaven.com/a/moonless_golf',
    license: 'Poly Haven · CC0',
  },
  {
    id: 'workshop',
    label: '废弃工坊',
    detail: '高窗散射光与旧工业质感',
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/abandoned_workshop_1k.hdr',
    sourceUrl: 'https://polyhaven.com/a/abandoned_workshop',
    license: 'Poly Haven · CC0',
  },
  {
    id: 'sunset',
    label: '黄昏外景',
    detail: '暖色低角度轮廓光',
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/venice_sunset_1k.hdr',
    sourceUrl: 'https://polyhaven.com/a/venice_sunset',
    license: 'Poly Haven · CC0',
  },
  {
    id: 'studio',
    label: '中性棚拍',
    detail: '人物和服装材质检查',
    url: 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/studio_small_09_1k.hdr',
    sourceUrl: 'https://polyhaven.com/a/studio_small_09',
    license: 'Poly Haven · CC0',
  },
];

export const DRAMA_OUTFIT_PRESETS: DramaOutfitPreset[] = [
  {
    id: 'original',
    label: '按角色锚点',
    description: '沿用角色基础锚点与当前造型',
    appearance: '',
    colors: { outerwear: 0x30343B, shirt: 0xA9ADB4, trousers: 0x23262C, shoes: 0x15171B },
  },
  {
    id: 'old-jacket',
    label: '深灰旧夹克',
    description: '灰衬衫、旧夹克、黑色长裤',
    appearance: '短黑发，深灰旧夹克，灰衬衫，黑色长裤，棕色皮鞋',
    colors: { outerwear: 0x35373C, shirt: 0x8F949D, trousers: 0x181A1F, shoes: 0x423026 },
  },
  {
    id: 'rain-coat',
    label: '雨夜风衣',
    description: '深蓝防水外套与湿冷高光',
    appearance: '黑发被雨打湿，深蓝防水风衣，黑色高领内搭，深灰长裤，黑色皮靴',
    colors: { outerwear: 0x1D2F42, shirt: 0x20242A, trousers: 0x282D34, shoes: 0x101216 },
  },
  {
    id: 'white-shirt',
    label: '白衬衫造型',
    description: '白衬衫、深色长裤、低饱和皮鞋',
    appearance: '白衬衫，深色长裤，低饱和棕色皮鞋',
    colors: { outerwear: 0xD8DADD, shirt: 0xD8DADD, trousers: 0x24272D, shoes: 0x4A3629 },
  },
  {
    id: 'republic',
    label: '年代长衫',
    description: '墨绿长衫与旧式布鞋',
    appearance: '年代短发，墨绿长衫，灰白内搭，深灰长裤，旧式布鞋',
    colors: { outerwear: 0x233A32, shirt: 0xC9C8C0, trousers: 0x30343B, shoes: 0x1C1D20 },
  },
];

export const DRAMA_LIGHT_PRESET_OPTIONS: Array<{
  id: DramaSceneLightPreset;
  label: string;
  detail: string;
}> = [
  { id: 'night-city', label: '夜景街巷', detail: '冷环境光、暖路灯、低照度' },
  { id: 'carriage-lantern', label: '车厢提灯', detail: '暖色点光、深阴影、狭窄空间' },
  { id: 'warm-interior', label: '室内暖光', detail: '窗光与钨丝灯混合' },
  { id: 'cold-fog', label: '冷雾外景', detail: '青灰环境光、雾和边缘轮廓' },
  { id: 'daylight', label: '阴天日景', detail: '柔和顶光与低对比阴影' },
  { id: 'snow-day', label: '雪天日景', detail: '冷亮天光、高地面反照与雪雾' },
];

export const DRAMA_SPACE_PRESET_OPTIONS: Array<{
  id: DramaSceneSpacePreset;
  label: string;
  detail: string;
}> = [
  { id: 'auto', label: '跟随镜头', detail: '有场景 GLB 用 GLB；没有时按场景描述生成空间' },
  { id: 'carriage', label: '车厢空间', detail: '窄车厢、侧窗、座椅和顶灯' },
  { id: 'alley', label: '旧城巷道', detail: '两侧墙面、湿地面和远景门洞' },
  { id: 'room', label: '室内房间', detail: '三面墙、门槛和顶部灯具' },
  { id: 'none', label: '纯灯光棚', detail: '只保留地面与灯光' },
];

export function environmentById(id: DramaSceneEnvironmentPreset): DramaEnvironmentOption {
  return DRAMA_ENVIRONMENTS.find((item) => item.id === id) || DRAMA_ENVIRONMENTS[0];
}

export function outfitById(id: string): DramaOutfitPreset {
  return DRAMA_OUTFIT_PRESETS.find((item) => item.id === id) || DRAMA_OUTFIT_PRESETS[0];
}

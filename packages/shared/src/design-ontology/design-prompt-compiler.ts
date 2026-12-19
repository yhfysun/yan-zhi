/**
 * 智造设计 · 空间表达提示词编译器。
 *
 * 设计原则：
 * - 结构化配置是唯一输入，中文 / 英文 / JSON 只是同一事实的不同出口；
 * - 编组顺序固定为「任务 → 场景 → 光线 → 镜头 → 保真约束 → 补充要求」；
 * - 同输入同配置必须产出完全一致的结果，不依赖随机数或远程模型补文案；
 * - 兼容旧版 modern-villa / chinese-courtyard 两个 id，但新入口扩展到建筑外观与室内两域。
 */

export type DesignPromptDomain = 'exterior' | 'interior';
export type DesignPromptTargetModel = 'gpt-image-2' | 'nano-banana' | 'seedream';
export type DesignPromptLanguage = 'zh' | 'en' | 'json';
export type DesignPromptFidelity = 'strict' | 'balanced' | 'explore';
export type DesignPromptTask = 'render-3d' | 'stylized-2d';
export type DesignPromptSourceType = 'line-art' | 'viewport' | 'upload' | 'reference';
export type DesignPromptPeople = 'none' | 'minimal' | 'life';
export type DesignPromptLighting = 'auto' | 'daylight' | 'overcast' | 'dusk' | 'night';
export type DesignStylizedPresetId =
  | 'architectural-illustration'
  | 'flat-vector'
  | 'watercolor-concept'
  | 'marker-sketch';

export interface DesignPromptPreset {
  id: string;
  label: string;
  domain: DesignPromptDomain;
  description: string;
  scene: string;
  sceneEn: string;
  style: string;
  styleEn: string;
  materials: string;
  materialsEn: string;
  lighting: string;
  lightingEn: string;
  landscape: string;
  landscapeEn: string;
  negative: string;
  negativeEn: string;
  notes: string;
}

export interface DesignStylizedPreset {
  id: DesignStylizedPresetId;
  label: string;
  description: string;
  prompt: string;
  promptEn: string;
}

export interface DesignPromptConfig {
  presetId: string;
  task?: DesignPromptTask;
  sourceType?: DesignPromptSourceType;
  requirement?: string;
  lighting?: DesignPromptLighting;
  weather?: string;
  people?: DesignPromptPeople;
  fidelity?: DesignPromptFidelity;
  geometryLock?: boolean;
  cameraLock?: boolean;
  materialLock?: boolean;
  ratio?: string;
  targetModel?: DesignPromptTargetModel;
  language?: DesignPromptLanguage;
  stylizedPresetId?: DesignStylizedPresetId;
}

export interface DesignCompiledPromptStructured {
  schema: 'yanzhi.design.prompt.v1';
  presetId: string;
  domain: DesignPromptDomain;
  task: DesignPromptTask;
  targetModel: DesignPromptTargetModel;
  sourceType: DesignPromptSourceType;
  fidelity: DesignPromptFidelity;
  scene: string;
  style: string;
  lighting: string;
  weather: string;
  people: DesignPromptPeople;
  ratio: string;
  locks: {
    geometry: boolean;
    camera: boolean;
    material: boolean;
  };
  requirement: string;
  negative: string;
  positive: {
    zh: string;
    en: string;
  };
}

export interface DesignPromptDraftPatch {
  presetId?: string;
  domain?: DesignPromptDomain;
  lighting?: DesignPromptLighting;
  weather?: string;
  people?: DesignPromptPeople;
  ratio?: string;
  fidelity?: DesignPromptFidelity;
}

export interface DesignPromptPack {
  preset: DesignPromptPreset;
  config: Required<Omit<DesignPromptConfig, 'requirement' | 'weather' | 'ratio' | 'stylizedPresetId'>> & {
    requirement: string;
    weather: string;
    ratio: string;
    stylizedPresetId?: DesignStylizedPresetId;
  };
  zh: string;
  en: string;
  json: string;
  negativePrompt: string;
  negativePromptEn: string;
  structured: DesignCompiledPromptStructured;
}

const STYLIZED_PRESETS: ReadonlyArray<DesignStylizedPreset> = [
  {
    id: 'architectural-illustration',
    label: '建筑轴测插画',
    description: '克制的建筑出版物插画感，线条清楚，色块有限。',
    prompt: '建筑出版级轴测插画，清晰细线轮廓，有限色板，平涂阴影，克制而有层次的材质表达，适合方案汇报',
    promptEn: 'architectural editorial axonometric illustration, crisp fine outlines, restrained limited palette, flat layered shadows, legible materials for a design presentation',
  },
  {
    id: 'flat-vector',
    label: '扁平矢量',
    description: '现代扁平图形语言，信息清楚，适合提案封面和传播图。',
    prompt: '现代扁平矢量建筑插画，几何化光影，清晰的明暗分区，少量高对比强调色，干净背景，编辑设计感',
    promptEn: 'modern flat vector architectural illustration, geometric light and shadow shapes, clear tonal separation, a few high-contrast accents, clean background, editorial design',
  },
  {
    id: 'watercolor-concept',
    label: '水彩概念图',
    description: '保留体块关系的建筑水彩概念表达，不追求照片级。',
    prompt: '建筑概念水彩表现，透明水色层次，轻微纸张肌理，保留准确的建筑轮廓与开口关系，留白自然，不改变方案体块',
    promptEn: 'architectural concept watercolor rendering, transparent washes, subtle paper texture, accurate building silhouette and openings, natural whitespace without changing the design massing',
  },
  {
    id: 'marker-sketch',
    label: '马克笔手绘',
    description: '设计推敲阶段的马克笔表现，保留线稿主导。',
    prompt: '专业建筑马克笔手绘表现，线稿主导，少量灰色与主题色马克笔铺陈，手绘笔触清楚但不杂乱，空间关系准确',
    promptEn: 'professional architectural marker sketch rendering, linework-led composition, restrained gray and accent marker washes, visible but controlled hand-drawn strokes, accurate spatial relationships',
  },
];

const PROMPT_PRESETS: ReadonlyArray<DesignPromptPreset> = [
  {
    id: 'modern-villa',
    label: '现代简约住宅',
    domain: 'exterior',
    description: '平屋顶、清晰体块、大玻璃与克制庭院。',
    scene: '现代简约独栋住宅外观，清晰的水平与垂直线条，克制体块比例，大面积透明玻璃窗与结构明确的开口关系',
    sceneEn: 'modern minimalist detached residence exterior with clear horizontal and vertical lines, disciplined massing, large transparent glazing and structurally legible openings',
    style: '高端建筑摄影与专业建筑可视化语言，真实但不过度戏剧化，材质分区清楚，构图克制',
    styleEn: 'high-end architectural photography and professional visualization, realistic without excessive drama, clear material zoning and restrained composition',
    materials: '浅灰混凝土、暖白灰泥、天然石材、深色金属窗框与透明低反射玻璃，真实纹理尺度和细部收口',
    materialsEn: 'light gray concrete, warm white plaster, natural stone, dark metal window frames and clear low-reflection glass with realistic texture scale and clean junctions',
    lighting: '柔和自然日光，天空层次清楚，室内外光线关系合理，接触阴影与反射方向一致',
    lightingEn: 'soft natural daylight, readable sky gradient, coherent interior-exterior light relationship, consistent contact shadows and reflections',
    landscape: '克制的现代庭院、低矮绿篱、少量乔木与清晰铺装边界，不喧宾夺主',
    landscapeEn: 'restrained modern courtyard, low hedges, a few trees and clear paving boundaries that do not overpower the architecture',
    negative: '错误层数、扭曲透视、重复窗格、塑料材质、过饱和天空、夸张HDR、无关车辆、水印、文字标识',
    negativeEn: 'wrong floor count, distorted perspective, repeated window grids, plastic materials, oversaturated sky, exaggerated HDR, unrelated vehicles, watermarks or text labels',
    notes: '适合多数现代住宅外观，尤其适合从当前 3D 视图或纯立面线稿转照片级表达。',
  },
  {
    id: 'chinese-courtyard',
    label: '新中式合院',
    domain: 'exterior',
    description: '传统屋顶秩序与当代材料结合，强调院落层次。',
    scene: '新中式合院住宅外观，清晰的屋檐、屋脊、院墙与门楼层级，传统比例端正，空间进退有序',
    sceneEn: 'new Chinese courtyard residence exterior with legible eaves, roof ridges, courtyard walls and gate hierarchy, balanced traditional proportions and clear spatial depth',
    style: '克制的当代东方建筑摄影，传统形制准确，现代材料表达，不套用西式别墅造型',
    styleEn: 'restrained contemporary East Asian architectural photography, accurate traditional forms and modern material expression without converting the building into a Western villa',
    materials: '青灰瓦、浅色石材、深色木饰面、暖白墙面与铝合金/金属窗框，真实瓦垄和构造收口',
    materialsEn: 'blue-gray clay tiles, light stone, dark timber, warm white walls and aluminum or metal window frames with realistic tile courses and construction junctions',
    lighting: '轻微侧向自然光，屋檐投影清楚，室内暖光适度，避免过度戏剧化',
    lightingEn: 'gentle directional daylight, readable eave shadows, restrained warm interior light, avoiding excessive drama',
    landscape: '院落铺装、层次克制的竹木与低矮植物，保留门楼与主要屋面的完整可见性',
    landscapeEn: 'courtyard paving, restrained bamboo and low planting, keeping the gate and main roofs fully legible',
    negative: '西式别墅替换、层数错误、夸张飞檐、歪斜屋脊、错误瓦垄、塑料木纹、浓重橙青滤镜、无关人物、文字水印',
    negativeEn: 'Western villa replacement, wrong floor count, exaggerated upturned eaves, warped ridges, incorrect tile courses, plastic timber, heavy orange-teal grading, unrelated people or watermarks',
    notes: '形制细节对纯文字更敏感，优先配套准确线稿或当前模型输入。',
  },
  {
    id: 'rural-residence',
    label: '现代乡村自建房',
    domain: 'exterior',
    description: '适合真实自建房方案的朴素、耐久、低造价气质。',
    scene: '现代乡村自建房外观，方正稳妥的主体比例，入口、阳台、窗洞与檐口关系清楚，不夸张造型',
    sceneEn: 'contemporary rural self-built house exterior with stable rectangular proportions, clear entrance, balcony, window openings and eaves, without exaggerated forms',
    style: '真实乡村住宅摄影，朴素、耐久、有生活感，但不杂乱，不把住宅改成商业别墅',
    styleEn: 'authentic rural residential photography, modest, durable and lived-in without visual clutter, never turning the home into a commercial luxury villa',
    materials: '耐候白色或暖灰涂料、局部石材基座、真实屋瓦、金属窗框与适度木饰面',
    materialsEn: 'weather-resistant white or warm gray coating, local stone base, realistic roof tiles, metal window frames and restrained timber accents',
    lighting: '自然晴天或柔和阴天，墙面阴影明确但不脏，保持材质本色',
    lightingEn: 'natural clear or softly overcast daylight, readable wall shadows without grime, retaining material colors',
    landscape: '真实农家院落或前场铺装，少量菜地、绿篱或果树，保持主入口清晰',
    landscapeEn: 'authentic rural courtyard or front paving, a few vegetable beds, hedges or fruit trees while keeping the main entrance clear',
    negative: '豪华会所化、欧式柱廊、巨大玻璃幕墙、失真的屋顶、过度做旧、杂乱电线、无关人物、文字水印',
    negativeEn: 'luxury club conversion, European colonnades, oversized curtain walls, distorted roofs, excessive grunge, messy cables, unrelated people or watermarks',
    notes: '适合江西农房和自建房语境，重点是多层数、屋顶和入口可读。',
  },
  {
    id: 'commercial-facade',
    label: '现代商业立面',
    domain: 'exterior',
    description: '适合门头、咖啡、零售与办公建筑外立面。',
    scene: '现代商业建筑立面，完整保留主入口、橱窗、门头体量、立面分格与雨棚关系',
    sceneEn: 'contemporary commercial facade preserving the main entrance, shop windows, signage volume, facade divisions and canopy relationships',
    style: '克制的高端商业建筑摄影，品牌感来自材料、灯光和比例，不擅自添加品牌标志',
    styleEn: 'restrained premium commercial architectural photography where identity comes from material, lighting and proportion, without inventing brand marks',
    materials: '石材、金属板、玻璃、细纹混凝土与可辨识的店铺内部暖光，真实反射和接缝尺度',
    materialsEn: 'stone, metal panels, glass, finely textured concrete and legible warm shop interiors with realistic reflections and joint scale',
    lighting: '日景自然光为主，橱窗与室内灯适度点亮，避免夜景霓虹喧宾夺主',
    lightingEn: 'daylight-led scene with restrained shop window and interior lighting, avoiding neon that overpowers the facade',
    landscape: '简洁城市前场或商业步行界面，不增加无关广告、车辆和拥挤人群',
    landscapeEn: 'clean urban forecourt or pedestrian edge without unrelated advertising, vehicles or crowded people',
    negative: '虚构店名、乱码招牌、夸张霓虹、错误透视、重复假窗、杂乱车辆、人群遮挡、水印',
    negativeEn: 'invented shop names, gibberish signs, exaggerated neon, wrong perspective, repetitive fake windows, cluttered cars, obstructing crowds or watermarks',
    notes: '不自动生成无法核对的店名和细字；需要真实文字时应另行提供。',
  },
  {
    id: 'modern-living-room',
    label: '现代客厅',
    domain: 'interior',
    description: '现代克制、材质分层、自然光优先的住宅客厅。',
    scene: '现代住宅客厅，完整保留墙体、门窗、顶地关系和主要家具尺度，空间通透但不过度空旷',
    sceneEn: 'modern residential living room preserving walls, doors, windows, ceiling-floor relationships and main furniture scale, airy but not empty',
    style: '真实室内建筑摄影，安静、克制、可居住，材质和光影层次高于装饰堆砌',
    styleEn: 'authentic interior architectural photography, quiet, restrained and livable, prioritizing material and light layering over decoration',
    materials: '低反射木地板、微水泥或乳胶漆墙面、棉麻织物、石材茶几与少量哑光金属，布艺和木纹尺度真实',
    materialsEn: 'low-reflection timber flooring, microcement or matte painted walls, linen and cotton textiles, stone coffee table and restrained matte metal with realistic fabric and wood scale',
    lighting: '窗侧柔和自然光、连续室内漫射光和克制的暖色辅助光，阴影与反射方向统一',
    lightingEn: 'soft side daylight, continuous interior diffuse light and restrained warm fill with consistent shadows and reflections',
    landscape: '窗外保持克制城市或庭院绿意，不增加与窗外视角冲突的景观',
    landscapeEn: 'restrained urban or courtyard greenery outside the window without conflicting with the existing window view',
    negative: '家具悬空、比例错误、过度空旷、假大理石纹理、塑料皮革、刺眼灯带、拥挤摆件、错误透视、水印',
    negativeEn: 'floating furniture, wrong scale, excessive emptiness, fake marble veining, plastic leather, glaring light strips, cluttered ornaments, distorted perspective or watermarks',
    notes: '客厅是最适合验证模型保真、家具尺度和材质表现的室内基线。',
  },
  {
    id: 'warm-bedroom',
    label: '温暖卧室',
    domain: 'interior',
    description: '低刺激、柔和织物与床头层次清楚。',
    scene: '温暖现代住宅卧室，床、床头柜、衣柜和窗洞比例准确，布局沿当前模型不变',
    sceneEn: 'warm contemporary residential bedroom with accurate bed, bedside tables, wardrobe and window proportions while preserving the current layout',
    style: '真实室内摄影，柔和、安静、有生活温度，不过度酒店化',
    styleEn: 'authentic interior photography, soft, quiet and warmly lived-in without over-staging like a hotel',
    materials: '木饰面、哑光墙漆、棉麻床品、织物窗帘、柔和金属或藤编细节，布料垂坠和纹理真实',
    materialsEn: 'timber veneer, matte wall paint, linen bedding, textile curtains and gentle metal or rattan details with believable drape and texture',
    lighting: '柔和侧窗光与低亮度床头暖光，保留暗部层次，避免生硬射灯',
    lightingEn: 'soft side-window daylight with low-level warm bedside light, retaining shadow detail and avoiding harsh spotlights',
    landscape: '窗外以柔和自然绿意或克制城市景观为主，不改变窗洞尺度',
    landscapeEn: 'soft natural greenery or restrained urban view outside the window without changing window dimensions',
    negative: '床体变形、悬浮床头柜、过度粉紫、塑料床品、尖硬阴影、拥挤装饰、错误门洞、水印',
    negativeEn: 'warped bed, floating nightstand, overly pink-purple grading, plastic bedding, hard shadows, cluttered decor, wrong door openings or watermarks',
    notes: '适合卧室夜景或柔和日景，默认不要增加夸张吊灯。',
  },
  {
    id: 'new-chinese-living',
    label: '新中式客厅',
    domain: 'interior',
    description: '当代东方留白、木石与克制的礼序。',
    scene: '新中式住宅客厅，轴对称或均衡的布置关系清楚，完整保留门窗、墙面分格和家具占地',
    sceneEn: 'new Chinese residential living room with clear axial or balanced arrangement, preserving openings, wall divisions and furniture footprints',
    style: '当代东方室内摄影，克制留白、端正尺度、现代舒适性，不堆砌仿古符号',
    styleEn: 'contemporary East Asian interior photography with restrained negative space, balanced scale and modern comfort rather than stacked historical motifs',
    materials: '深色木作、浅色石材、米白墙面、亚麻织物与少量金属，木纹和拼缝清楚但不过密',
    materialsEn: 'dark timber, pale stone, off-white walls, linen textiles and restrained metal with legible grain and joints that are not overly busy',
    lighting: '漫射自然光与局部暖光结合，突出木石层次，不把全屋染成黄褐色',
    lightingEn: 'diffuse daylight combined with localized warm light to reveal timber and stone without tinting the room yellow-brown',
    landscape: '窗外竹影或克制庭院绿意，保持当前开口与遮挡关系',
    landscapeEn: 'restrained bamboo shadows or courtyard greenery outside the window while preserving openings and occlusion',
    negative: '宫殿化、密集雕花、红金堆砌、比例失真、过暗木纹、错位门窗、瓷器杂物过多、水印',
    negativeEn: 'palace-like excess, dense carving, stacked red and gold, wrong proportions, overly dark wood, misaligned openings, excessive porcelain clutter or watermarks',
    notes: '适合与 chinese-courtyard 外观形成同一项目的风格连续性。',
  },
  {
    id: 'minimal-kitchen',
    label: '简洁厨房',
    domain: 'interior',
    description: '清楚操作动线、真实柜体尺度和耐看材质。',
    scene: '现代住宅厨房，柜体、台面、岛台、电器与门窗关系准确，保持当前空间边界和操作动线',
    sceneEn: 'modern residential kitchen with accurate cabinetry, countertops, island, appliances, doors and windows while preserving spatial boundaries and work circulation',
    style: '真实室内建筑摄影，干净、耐用、日常可落地，不把厨房做成纯展厅',
    styleEn: 'authentic interior architectural photography, clean, durable and practical without turning the kitchen into a showroom shell',
    materials: '哑光柜门、细纹石材台面、耐用地面、金属龙头和真实玻璃电器面，边缘收口清楚',
    materialsEn: 'matte cabinet fronts, finely veined stone worktops, durable flooring, metal taps and believable glass appliance fronts with crisp junctions',
    lighting: '窗光、柜底工作灯与天花基础照明协调，台面亮度充足，阴影柔和',
    lightingEn: 'coordinated window light, under-cabinet task lighting and general ceiling light, bright worktops and soft shadows',
    landscape: '窗外仅保留简洁自然光或真实城市/庭院景，不新增遮挡',
    landscapeEn: 'simple natural light or a realistic urban or courtyard view outside without added obstructions',
    negative: '台面扭曲、柜门消失、电器漂浮、比例夸张、重复纹理、刺眼灯带、假大理石、错位龙头、水印',
    negativeEn: 'warped worktops, missing cabinet doors, floating appliances, exaggerated scale, repeating textures, glaring light strips, fake marble, misaligned taps or watermarks',
    notes: '厨房最考验柜体尺度与接缝，建议严格锁定当前门洞与家具占地。',
  },
];

const LIGHTING_OVERRIDES: Record<Exclude<DesignPromptLighting, 'auto'>, { zh: string; en: string }> = {
  daylight: {
    zh: '晴朗自然日光，光向统一，阴影清楚但保留亮暗细节，保持材质本色',
    en: 'clear natural daylight with one consistent light direction, readable shadows and retained highlight-shadow detail, keeping materials true to color',
  },
  overcast: {
    zh: '均匀柔和的阴天漫射光，低对比、无强方向阴影，空气干净',
    en: 'even soft overcast diffuse light, low contrast without hard directional shadows and clean atmosphere',
  },
  dusk: {
    zh: '日落后蓝调时刻，天空呈克制冷色渐变，室内暖光适度点亮，冷暖关系自然',
    en: 'blue-hour dusk with a restrained cool sky gradient and balanced warm interior lighting, natural warm-cool contrast',
  },
  night: {
    zh: '真实夜景，建筑或室内重点照明清楚，暗部仍有层次，避免压成纯黑或夸张霓虹',
    en: 'realistic night scene with legible architectural or interior lighting, retained shadow detail and no crushed blacks or exaggerated neon',
  },
};

const PEOPLE_TEXT: Record<DesignPromptPeople, { zh: string; en: string }> = {
  none: {
    zh: '不要生成任何人物、动物或无关车辆',
    en: 'do not add any people, animals or unrelated vehicles',
  },
  minimal: {
    zh: '最多加入少量比例自然、不过度抢眼的人物活动，不改变建筑或空间主体',
    en: 'allow at most a few naturally scaled people whose activity does not distract from or alter the architecture',
  },
  life: {
    zh: '可加入自然、克制的生活活动人物，但不得遮挡主要出入口、建筑体块或空间核心',
    en: 'allow natural, restrained lived-in human activity without obscuring entrances, massing or the core spatial experience',
  },
};

const SOURCE_TEXT: Record<DesignPromptSourceType, { zh: string; en: string }> = {
  'line-art': {
    zh: '输入图是纯线稿，不包含可信材质与光影，可合理补全真实材质和光线，但线稿中的体块、层数、开口、边界和构图是不可更改的硬约束',
    en: 'the input is pure line art without reliable materials or lighting; complete plausible materials and light, while massing, floor count, openings, boundaries and composition in the line art are immutable hard constraints',
  },
  viewport: {
    zh: '输入图来自当前三维模型视图，已经包含设计意图与材质分区，应保留现有整体关系，只改善表达真实度',
    en: 'the input comes from the current 3D model view and already carries design intent and material zones; preserve the overall relationships and improve visual realism only',
  },
  upload: {
    zh: '输入图是用户提供的场景资料，以其可见事实为依据，不凭空扩写不可见的建筑层数或空间边界',
    en: 'the input is user-supplied scene evidence; follow only what is visible and do not invent unseen floors or spatial boundaries',
  },
  reference: {
    zh: '参考图只用于风格、材质和氛围参考，不得把参考图中的建筑造型或布局替换到当前方案',
    en: 'the reference image contributes only style, material and atmosphere; never replace the current design massing or layout with the reference architecture',
  },
};

function cleanText(value: unknown, max = 4000): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function normalizeTargetModel(value: unknown): DesignPromptTargetModel {
  return value === 'nano-banana' || value === 'seedream' || value === 'gpt-image-2'
    ? value
    : 'gpt-image-2';
}

function normalizeLanguage(value: unknown): DesignPromptLanguage {
  return value === 'en' || value === 'json' || value === 'zh' ? value : 'zh';
}

function normalizeFidelity(value: unknown): DesignPromptFidelity {
  return value === 'balanced' || value === 'explore' || value === 'strict' ? value : 'strict';
}

function normalizePeople(value: unknown): DesignPromptPeople {
  return value === 'minimal' || value === 'life' || value === 'none' ? value : 'none';
}

function normalizeLighting(value: unknown): DesignPromptLighting {
  return value === 'daylight' || value === 'overcast' || value === 'dusk' || value === 'night'
    ? value
    : 'auto';
}

function normalizeSourceType(value: unknown): DesignPromptSourceType {
  return value === 'viewport' || value === 'upload' || value === 'reference' || value === 'line-art'
    ? value
    : 'line-art';
}

function normalizeStylizedPreset(value: unknown): DesignStylizedPresetId {
  return STYLIZED_PRESETS.some((preset) => preset.id === value)
    ? value as DesignStylizedPresetId
    : 'architectural-illustration';
}

function joinSentences(parts: string[]): string {
  return parts.map((part) => part.trim()).filter(Boolean).join('。').replace(/。+/g, '。') + '。';
}

function joinSentencesEn(parts: string[]): string {
  return parts
    .map((part) => part.trim().replace(/[.。]+$/, ''))
    .filter(Boolean)
    .join('. ') + '.';
}

function fidelityText(fidelity: DesignPromptFidelity, geometryLock: boolean, cameraLock: boolean, materialLock: boolean): { zh: string; en: string } {
  const locksZh: string[] = [];
  const locksEn: string[] = [];
  if (geometryLock) {
    locksZh.push('锁定建筑体块、层数、屋顶形式、墙体、门窗洞口、栏杆、入口与场地边界，不重新设计');
    locksEn.push('lock building massing, floor count, roof type, walls, openings, railings, entrances and site boundaries without redesign');
  }
  if (cameraLock) {
    locksZh.push('保持输入图的相机位置、朝向、透视、画幅与遮挡关系，不裁切扩图');
    locksEn.push('keep the camera position, direction, perspective, framing and occlusion relationships, without cropping or extending the image');
  }
  if (materialLock) {
    locksZh.push('保留已有材质类别、固有色和主要分区；线稿场景只做合理材质补全，不擅自更换设计语言');
    locksEn.push('retain existing material categories, base colors and zones; for line art, complete plausible materials without changing the design language');
  }
  const modeZh = fidelity === 'strict'
    ? '采用严格保真模式，除材质真实度、环境补全与摄影表现外不改变设计'
    : fidelity === 'balanced'
      ? '采用有限优化模式，允许补充景观和未指定软装，但建筑主体、层数和主要开口不变'
      : '采用方案探索模式，可探索风格和软装变化，但结果必须明确作为概念探索，不得冒充原模型效果图';
  const modeEn = fidelity === 'strict'
    ? 'use strict fidelity: do not change the design beyond material realism, environment completion and photographic finish'
    : fidelity === 'balanced'
      ? 'use limited optimization: allow landscape completion and unspecified furnishing changes while preserving massing, floor count and main openings'
      : 'use concept exploration: style and furnishing may change, but the output must remain a concept exploration rather than a faithful model rendering';
  return {
    zh: joinSentences([modeZh, ...locksZh]),
    en: joinSentencesEn([modeEn, ...locksEn]),
  };
}

function adaptForTarget(model: DesignPromptTargetModel, zh: string, en: string): { zh: string; en: string } {
  if (model === 'nano-banana') {
    return {
      zh: `请编辑输入图。${zh}`,
      en: `Edit the supplied image. ${en}`,
    };
  }
  if (model === 'seedream') {
    return {
      zh: `生成一张完整、可直接用于方案汇报的空间视觉图。${zh}`,
      en: `Create a complete presentation-ready spatial visual. ${en}`,
    };
  }
  return {
    zh: `以输入图为唯一设计基线，执行以下图像编辑任务。${zh}`,
    en: `Treat the supplied image as the sole design baseline and perform the following image-editing task. ${en}`,
  };
}

export const DESIGN_PROMPT_PRESETS = PROMPT_PRESETS;
export const DESIGN_STYLIZED_PRESETS = STYLIZED_PRESETS;
export const DESIGN_PROMPT_PRESET_IDS = PROMPT_PRESETS.map((preset) => preset.id);

export function getDesignPromptPreset(id: string): DesignPromptPreset | undefined {
  return PROMPT_PRESETS.find((preset) => preset.id === id);
}

export function getDesignStylizedPreset(id: string): DesignStylizedPreset {
  return STYLIZED_PRESETS.find((preset) => preset.id === id) || STYLIZED_PRESETS[0];
}

export function defaultDesignPromptPresetId(domain: DesignPromptDomain): string {
  return domain === 'interior' ? 'modern-living-room' : 'modern-villa';
}

/**
 * 从中文自然语言需求提取少量高置信字段。
 * 首版保持确定性规则，不额外调用大模型；未识别的内容仍原样进入最终提示词。
 */
export function inferDesignPromptDraft(requirement: string): DesignPromptDraftPatch {
  const text = cleanText(requirement);
  if (!text) return {};
  const patch: DesignPromptDraftPatch = {};
  const has = (pattern: RegExp) => pattern.test(text);
  const interior = has(/客厅|起居室|卧室|主卧|次卧|厨房|室内|家装/);
  const chinese = has(/新中式|中式|合院|东方/);
  if (has(/新中式|中式|合院|东方/) && has(/客厅|起居室|室内/)) patch.presetId = 'new-chinese-living';
  else if (has(/客厅|起居室/)) patch.presetId = 'modern-living-room';
  else if (has(/卧室|主卧|次卧|卧室空间/)) patch.presetId = 'warm-bedroom';
  else if (has(/厨房|橱柜|岛台/)) patch.presetId = 'minimal-kitchen';
  else if (interior && chinese) patch.presetId = 'new-chinese-living';
  else if (chinese) patch.presetId = 'chinese-courtyard';
  else if (has(/自建房|农房|乡村住宅|农村住宅/)) patch.presetId = 'rural-residence';
  else if (has(/商业|门头|商铺|咖啡店|店面|展厅/)) patch.presetId = 'commercial-facade';
  else if (has(/现代|简约|别墅|住宅外观|立面/)) patch.presetId = 'modern-villa';
  if (patch.presetId) {
    patch.domain = getDesignPromptPreset(patch.presetId)?.domain || (interior ? 'interior' : 'exterior');
  }
  if (has(/黄昏|蓝调|日落|傍晚/)) patch.lighting = 'dusk';
  else if (has(/夜景|晚上|夜间/)) patch.lighting = 'night';
  else if (has(/阴天|多云|柔光/)) patch.lighting = 'overcast';
  else if (has(/晴天|日光|阳光/)) patch.lighting = 'daylight';
  if (has(/无人无车|不要人|不要有人|无人|无人物/)) patch.people = 'none';
  else if (has(/少量人物|少量人/)) patch.people = 'minimal';
  else if (has(/生活气息|人物活动|有人活动/)) patch.people = 'life';
  const ratio = text.match(/\b(16:9|3:2|4:3|1:1|3:4|9:16)\b/);
  if (ratio) patch.ratio = ratio[1];
  if (has(/严格|完整保留|保留原|保持原|不得改变|不变|锁定/)) patch.fidelity = 'strict';
  else if (has(/重设计|重新设计|换风格|改造方案/)) patch.fidelity = 'explore';
  else if (has(/补景|软装|补充环境|优化景观/)) patch.fidelity = 'balanced';
  const season = text.match(/(雨后初晴|雨后|深秋|初秋|盛夏|深冬|春天|夏天|秋天|冬天|下雪|晴天|阴天)/);
  if (season && ['雨后初晴', '雨后', '深秋', '初秋', '深冬', '下雪'].includes(season[1])) {
    patch.weather = season[1];
  }
  return patch;
}

export function buildDesignPromptPack(input: DesignPromptConfig): DesignPromptPack {
  const preset = getDesignPromptPreset(input.presetId) || PROMPT_PRESETS[0];
  const task: DesignPromptTask = input.task === 'stylized-2d' ? 'stylized-2d' : 'render-3d';
  const sourceType = normalizeSourceType(input.sourceType);
  const fidelity = normalizeFidelity(input.fidelity);
  const geometryLock = fidelity === 'strict' || fidelity === 'balanced'
    ? true
    : input.geometryLock !== false;
  const cameraLock = fidelity === 'strict' || fidelity === 'balanced'
    ? true
    : input.cameraLock !== false;
  const materialLock = input.materialLock !== false;
  const targetModel = normalizeTargetModel(input.targetModel);
  const language = normalizeLanguage(input.language);
  const lighting = normalizeLighting(input.lighting);
  const people = normalizePeople(input.people);
  const stylizedPreset = getDesignStylizedPreset(normalizeStylizedPreset(input.stylizedPresetId));
  const requirement = cleanText(input.requirement);
  const weather = cleanText(input.weather, 200);
  const ratio = cleanText(input.ratio, 20) || '保持输入图原比例';
  const source = SOURCE_TEXT[sourceType];
  const peopleText = PEOPLE_TEXT[people];
  const lightingText = lighting === 'auto'
    ? { zh: preset.lighting, en: preset.lightingEn }
    : LIGHTING_OVERRIDES[lighting];
  const fidelityRule = fidelityText(fidelity, geometryLock, cameraLock, materialLock);
  const taskZh = task === 'stylized-2d'
    ? `将输入图转换为风格化二维空间表达，目标风格为：${stylizedPreset.prompt}`
    : '将输入图转换为照片级空间视觉图，优先保证物理材质、真实光照和空间关系可信';
  const taskEn = task === 'stylized-2d'
    ? `Convert the input into a stylized 2D spatial expression in this visual language: ${stylizedPreset.promptEn}`
    : 'Convert the input into a photorealistic spatial visual, prioritizing believable physical materials, realistic lighting and coherent spatial relationships';
  const weatherZh = weather ? `天气与季节补充：${weather}` : '';
  const weatherEn = weather ? `Weather and seasonal note: ${weather}` : '';
  const requirementZh = requirement ? `补充要求（不得违反以上保真约束）：${requirement}` : '';
  const requirementEn = requirement ? `Additional requirements without violating the fidelity constraints above: ${requirement}` : '';
  const negativeBase = task === 'stylized-2d'
    ? `${preset.negative}、错误建筑结构、随机改变层数、过度照片质感、杂乱文字`
    : preset.negative;
  const negativeBaseEn = task === 'stylized-2d'
    ? `${preset.negativeEn}, incorrect architecture, random changes to floor count, unwanted photorealistic finish, cluttered text`
    : preset.negativeEn;
  const negative = joinSentences([negativeBase, peopleText.zh]);
  const negativeEn = joinSentencesEn([negativeBaseEn, peopleText.en]);

  const bodyZh = joinSentences([
    taskZh,
    `场景：${preset.scene}`,
    task === 'stylized-2d'
      ? `表现风格与原型：${preset.style}`
      : `设计风格：${preset.style}`,
    `材质：${preset.materials}`,
    `光线：${lightingText.zh}`,
    weatherZh,
    `景观与周边：${preset.landscape}`,
    source.zh,
    fidelityRule.zh,
    `画面比例：${ratio}`,
    requirementZh,
    `避免出现：${negative}`,
  ]);
  const bodyEn = joinSentencesEn([
    taskEn,
    `Scene: ${preset.sceneEn}`,
    task === 'stylized-2d'
      ? `Visual language: ${preset.styleEn}`
      : `Design style: ${preset.styleEn}`,
    `Materials: ${preset.materialsEn}`,
    `Lighting: ${lightingText.en}`,
    weatherEn,
    `Landscape and context: ${preset.landscapeEn}`,
    source.en,
    fidelityRule.en,
    `Aspect ratio: ${ratio}`,
    requirementEn,
    `Avoid: ${negativeEn}`,
  ]);
  const adapted = adaptForTarget(targetModel, bodyZh, bodyEn);
  const structured: DesignCompiledPromptStructured = {
    schema: 'yanzhi.design.prompt.v1',
    presetId: preset.id,
    domain: preset.domain,
    task,
    targetModel,
    sourceType,
    fidelity,
    scene: preset.scene,
    style: task === 'stylized-2d' ? stylizedPreset.prompt : preset.style,
    lighting: lightingText.zh,
    weather,
    people,
    ratio,
    locks: {
      geometry: geometryLock,
      camera: cameraLock,
      material: materialLock,
    },
    requirement,
    negative,
    positive: {
      zh: bodyZh,
      en: bodyEn,
    },
  };
  return {
    preset,
    config: {
      presetId: preset.id,
      task,
      sourceType,
      requirement,
      weather,
      people,
      lighting,
      fidelity,
      geometryLock,
      cameraLock,
      materialLock,
      ratio,
      targetModel,
      language,
      stylizedPresetId: task === 'stylized-2d' ? stylizedPreset.id : undefined,
    },
    zh: adapted.zh,
    en: adapted.en,
    json: JSON.stringify(structured, null, 2),
    negativePrompt: negative,
    negativePromptEn: negativeEn,
    structured,
  };
}

export function formatDesignPromptPack(
  pack: DesignPromptPack,
  language: DesignPromptLanguage,
): string {
  if (language === 'en') return pack.en;
  if (language === 'json') return pack.json;
  return pack.zh;
}


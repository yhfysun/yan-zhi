export type DramaScenePropKind =
  | 'crate'
  | 'bench'
  | 'table'
  | 'chair'
  | 'lantern'
  | 'streetlight'
  | 'doorframe'
  | 'suitcase'
  | 'barrel'
  | 'desk'
  | 'office-chair'
  | 'sofa'
  | 'bookshelf'
  | 'cabinet'
  | 'whiteboard'
  | 'mug'
  | 'bottle'
  | 'book-stack'
  | 'phone'
  | 'umbrella'
  | 'laptop'
  | 'monitor'
  | 'keyboard'
  | 'printer'
  | 'water-cooler'
  | 'bicycle'
  | 'sedan'
  | 'van'
  | 'bus'
  | 'custom-model'
  | 'floor-panel'
  | 'wall-panel'
  | 'half-wall'
  | 'window-panel'
  | 'doorway-panel'
  | 'roof-panel'
  | 'stairs'
  | 'tree'
  | 'bush'
  | 'flower-bed'
  | 'grass-patch'
  | 'rock'
  | 'plaza-panel'
  | 'road-panel'
  | 'crosswalk'
  | 'apartment-building'
  | 'school-building'
  | 'fountain'
  | 'neon-sign'
  | 'blackboard'
  | 'traffic-light'
  | 'tv-stand'
  | 'house'
  | 'pavilion'
  | 'hall'
  | 'west-building'
  | 'roof-gable'
  | 'grass-turf'
  | 'sakura-tree'
  | 'pine-tree'
  | 'potted-plant'
  | 'hedge'
  | 'cat'
  | 'dog'
  | 'bird'
  | 'floor-lamp'
  | 'desk-lamp'
  | 'string-lights'
  | 'rug'
  | 'wall-painting'
  | 'pond'
  | 'puddle'
  | 'hill'
  | 'mountain'
  | 'cliff'
  | 'forest-patch'
  | 'archway'
  | 'stone-bridge'
  | 'campfire'
  | 'snowman'
  | 'water-panel'
  | 'figure'
  | 'flower-vase'
  // 参数化几何内核（ygeo）生成的道具：本地、免费、毫秒级，尺寸精确可复现
  | 'kernel-model';

export type DramaSceneLightPreset =
  | 'night-city'
  | 'carriage-lantern'
  | 'warm-interior'
  | 'cold-fog'
  | 'daylight'
  | 'snow-day';

export type DramaSceneEnvironmentPreset =
  | 'night'
  | 'workshop'
  | 'sunset'
  | 'studio';

export type DramaSceneSpacePreset = 'auto' | 'none' | 'carriage' | 'alley' | 'room';
export type DramaSceneStylePreset = 'cinematic' | 'anime' | 'documentary' | 'noir';
export type DramaSceneEffectPreset = 'none' | 'rain' | 'fog' | 'dust' | 'sparks' | 'snow' | 'storm';
export type DramaCharacterAction =
  | 'idle'
  | 'walk'
  | 'run'
  | 'wave'
  | 'point'
  | 'talk'
  | 'sit'
  | 'bow'
  | 'look-left'
  | 'look-right';

export interface DramaSceneKeyframe {
  id: string;
  time: number;
  x: number;
  y: number;
  z: number;
  rotationY: number;
  scale: number;
  action?: DramaCharacterAction;
}

export interface DramaSceneAnimationTrack {
  targetKind: 'prop' | 'character';
  targetId: string;
  keyframes: DramaSceneKeyframe[];
}

export interface DramaSceneAnimation {
  duration: number;
  fps: number;
  loop: boolean;
  tracks: DramaSceneAnimationTrack[];
}

export interface DramaSceneProp {
  id: string;
  kind: DramaScenePropKind;
  label: string;
  x: number;
  y: number;
  z: number;
  rotationY: number;
  scale: number;
  /** 依附到另一个可移动道具；x/y/z 此时是相对父道具的局部坐标。 */
  parentId?: string;
  /** 用户导入或 AI 生成、保存在本机 3D 资产库的 GLB。 */
  assetId?: string;
  assetName?: string;
  /**
   * kind === 'kernel-model' 时的 YGeo-Pipe 脚本（脚本即真相源）。
   * GLB 由内核产出后走既有 assetId 链路进渲染器，渲染侧不需要知道它来自内核。
   */
  modelScript?: string;
  /** 内核产出的 GLB 字节数（UI 显示与预算用） */
  modelBytes?: number;
  /** 用户导入并保存在本机贴图库的图片。 */
  textureAssetId?: string;
  textureName?: string;
}

export interface DramaSceneCameraSnapshot {
  x: number;
  y: number;
  z: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  fov: number;
}

export interface DramaSceneComposition {
  lightPreset: DramaSceneLightPreset;
  environmentPreset: DramaSceneEnvironmentPreset;
  spacePreset: DramaSceneSpacePreset;
  stylePreset: DramaSceneStylePreset;
  effectPreset: DramaSceneEffectPreset;
  outfitPresetId: string;
  props: DramaSceneProp[];
  animation?: DramaSceneAnimation;
  camera?: DramaSceneCameraSnapshot;
  updatedAt?: number;
}

export interface DramaRenderReference {
  id: string;
  kind: 'still' | 'previs';
  file: string;
  url?: string;
  mimeType: string;
  width: number;
  height: number;
  durationSec?: number;
  composition?: DramaSceneComposition;
  createdAt: number;
}

export const DRAMA_SCENE_PROP_LABELS: Record<DramaScenePropKind, string> = {
  crate: '旧木箱',
  bench: '长椅',
  table: '木桌',
  chair: '靠背椅',
  lantern: '煤油灯',
  streetlight: '路灯',
  doorframe: '门框',
  suitcase: '皮箱',
  barrel: '铁桶',
  desk: '办公桌',
  'office-chair': '办公椅',
  sofa: '沙发',
  bookshelf: '书架',
  cabinet: '文件柜',
  whiteboard: '白板',
  mug: '马克杯',
  bottle: '水杯',
  'book-stack': '书堆',
  phone: '手机',
  umbrella: '雨伞',
  laptop: '笔记本电脑',
  monitor: '显示器',
  keyboard: '键盘',
  printer: '打印机',
  'water-cooler': '饮水机',
  bicycle: '自行车',
  sedan: '轿车',
  van: '厢式货车',
  bus: '公交车',
  'custom-model': '自定义模型',
  'floor-panel': '地面板',
  'wall-panel': '墙体',
  'half-wall': '半墙',
  'window-panel': '窗墙',
  'doorway-panel': '门洞',
  'roof-panel': '屋顶板',
  stairs: '楼梯',
  tree: '树木',
  bush: '灌木',
  'flower-bed': '花丛',
  'grass-patch': '草丛',
  rock: '岩石',
  'plaza-panel': '广场地砖',
  'road-panel': '道路板',
  crosswalk: '斑马线',
  'apartment-building': '住宅楼',
  'school-building': '学校楼',
  fountain: '喷泉',
  'neon-sign': '霓虹招牌',
  blackboard: '黑板',
  'traffic-light': '信号灯',
  'tv-stand': '电视柜',
  house: '民居小屋',
  pavilion: '中式凉亭',
  hall: '中式厅堂',
  'west-building': '欧式柱廊',
  'roof-gable': '人字屋顶',
  'grass-turf': '草皮',
  'sakura-tree': '樱花树',
  'pine-tree': '松树',
  'potted-plant': '观叶盆栽',
  hedge: '绿篱',
  cat: '猫',
  dog: '狗',
  bird: '小鸟',
  'floor-lamp': '落地灯',
  'desk-lamp': '台灯',
  'string-lights': '灯串',
  rug: '地毯',
  'wall-painting': '画架油画',
  pond: '荷塘水池',
  puddle: '水洼',
  hill: '草丘',
  mountain: '雪顶山峰',
  cliff: '岩壁',
  'forest-patch': '树丛',
  archway: '中式牌坊',
  'stone-bridge': '石拱桥',
  campfire: '篝火',
  snowman: '雪人',
  'water-panel': '水域板块',
  figure: '人形道具',
  'flower-vase': '玻璃花瓶',
  'kernel-model': '参数化模型',
};

export const DRAMA_SCENE_LIGHT_LABELS: Record<DramaSceneLightPreset, string> = {
  'night-city': '夜景街巷',
  'carriage-lantern': '车厢提灯',
  'warm-interior': '室内暖光',
  'cold-fog': '冷雾外景',
  daylight: '阴天日景',
  'snow-day': '雪天日景',
};

export const DRAMA_SCENE_ENVIRONMENT_LABELS: Record<DramaSceneEnvironmentPreset, string> = {
  night: '无月夜景',
  workshop: '废弃工坊',
  sunset: '威尼斯黄昏',
  studio: '中性棚拍',
};

const SCENE_PROP_KINDS = new Set<DramaScenePropKind>([
  'crate',
  'bench',
  'table',
  'chair',
  'lantern',
  'streetlight',
  'doorframe',
  'suitcase',
  'barrel',
  'desk',
  'office-chair',
  'sofa',
  'bookshelf',
  'cabinet',
  'whiteboard',
  'mug',
  'bottle',
  'book-stack',
  'phone',
  'umbrella',
  'laptop',
  'monitor',
  'keyboard',
  'printer',
  'water-cooler',
  'bicycle',
  'sedan',
  'van',
  'bus',
  'custom-model',
  'floor-panel',
  'wall-panel',
  'half-wall',
  'window-panel',
  'doorway-panel',
  'roof-panel',
  'stairs',
  'tree',
  'bush',
  'flower-bed',
  'grass-patch',
  'rock',
  'plaza-panel',
  'road-panel',
  'crosswalk',
  'apartment-building',
  'school-building',
  'fountain',
  'neon-sign',
  'blackboard',
  'traffic-light',
  'tv-stand',
]);
const LIGHT_PRESETS = new Set<DramaSceneLightPreset>(Object.keys(DRAMA_SCENE_LIGHT_LABELS) as DramaSceneLightPreset[]);
const ENVIRONMENT_PRESETS = new Set<DramaSceneEnvironmentPreset>(
  Object.keys(DRAMA_SCENE_ENVIRONMENT_LABELS) as DramaSceneEnvironmentPreset[],
);
const SPACE_PRESETS = new Set<DramaSceneSpacePreset>(['auto', 'none', 'carriage', 'alley', 'room']);
const STYLE_PRESETS = new Set<DramaSceneStylePreset>(['cinematic', 'anime', 'documentary', 'noir']);
const EFFECT_PRESETS = new Set<DramaSceneEffectPreset>(['none', 'rain', 'fog', 'dust', 'sparks', 'snow', 'storm']);
const CHARACTER_ACTIONS = new Set<DramaCharacterAction>([
  'idle',
  'walk',
  'run',
  'wave',
  'point',
  'talk',
  'sit',
  'bow',
  'look-left',
  'look-right',
]);

function finite(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function normalizeDramaSceneProp(input: Partial<DramaSceneProp> | null | undefined, index = 0): DramaSceneProp | null {
  const kind = String(input?.kind || '') as DramaScenePropKind;
  if (!SCENE_PROP_KINDS.has(kind)) return null;
  const assetId = String(input?.assetId || '').trim();
  if (kind === 'custom-model' && !assetId) return null;
  return {
    id: String(input?.id || `prop-${index + 1}`),
    kind,
    label: String(input?.label || DRAMA_SCENE_PROP_LABELS[kind]),
    x: clamp(finite(input?.x, 0), -6, 6),
    y: clamp(finite(input?.y, 0), -0.2, 4),
    z: clamp(finite(input?.z, 0), -6, 6),
    rotationY: finite(input?.rotationY, 0),
    scale: clamp(finite(input?.scale, 1), 0.25, 4),
    ...(input?.parentId ? { parentId: String(input.parentId) } : {}),
    ...(assetId ? { assetId } : {}),
    ...(input?.assetName ? { assetName: String(input.assetName).slice(0, 180) } : {}),
    ...(input?.textureAssetId ? { textureAssetId: String(input.textureAssetId) } : {}),
    ...(input?.textureName ? { textureName: String(input.textureName).slice(0, 180) } : {}),
  };
}

export function normalizeDramaSceneComposition(
  input: Partial<DramaSceneComposition> | null | undefined,
): DramaSceneComposition | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const lightPreset = LIGHT_PRESETS.has(input.lightPreset as DramaSceneLightPreset)
    ? input.lightPreset as DramaSceneLightPreset
    : 'night-city';
  const environmentPreset = ENVIRONMENT_PRESETS.has(input.environmentPreset as DramaSceneEnvironmentPreset)
    ? input.environmentPreset as DramaSceneEnvironmentPreset
    : 'night';
  const props = Array.isArray(input.props)
    ? input.props
      .map((prop, index) => normalizeDramaSceneProp(prop, index))
      .filter((prop): prop is DramaSceneProp => !!prop)
      .slice(0, 220)
    : [];
  const propIds = new Set(props.map((prop) => prop.id));
  for (const prop of props) {
    if (!prop.parentId) continue;
    if (prop.parentId === prop.id || !propIds.has(prop.parentId)) {
      delete prop.parentId;
      continue;
    }
    const visited = new Set([prop.id]);
    let current = props.find((item) => item.id === prop.parentId);
    while (current?.parentId) {
      if (visited.has(current.id) || current.parentId === prop.id) {
        delete prop.parentId;
        break;
      }
      visited.add(current.id);
      current = props.find((item) => item.id === current?.parentId);
    }
  }
  const camera = input.camera && typeof input.camera === 'object'
    ? {
      x: finite(input.camera.x, 3.2),
      y: finite(input.camera.y, 2.1),
      z: finite(input.camera.z, 5.2),
      targetX: finite(input.camera.targetX, 0),
      targetY: finite(input.camera.targetY, 1.1),
      targetZ: finite(input.camera.targetZ, 0),
      fov: clamp(finite(input.camera.fov, 42), 16, 90),
    }
    : undefined;
  const animation = normalizeDramaSceneAnimation(input.animation);
  return {
    lightPreset,
    environmentPreset,
    spacePreset: SPACE_PRESETS.has(input.spacePreset as DramaSceneSpacePreset)
      ? input.spacePreset as DramaSceneSpacePreset
      : 'auto',
    stylePreset: STYLE_PRESETS.has(input.stylePreset as DramaSceneStylePreset)
      ? input.stylePreset as DramaSceneStylePreset
      : 'cinematic',
    effectPreset: EFFECT_PRESETS.has(input.effectPreset as DramaSceneEffectPreset)
      ? input.effectPreset as DramaSceneEffectPreset
      : 'none',
    outfitPresetId: String(input.outfitPresetId || 'original'),
    props,
    ...(animation ? { animation } : {}),
    ...(camera ? { camera } : {}),
    ...(finite(input.updatedAt, 0) > 0 ? { updatedAt: finite(input.updatedAt, 0) } : {}),
  };
}

export function normalizeDramaSceneAnimation(
  input: Partial<DramaSceneAnimation> | null | undefined,
): DramaSceneAnimation | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const duration = clamp(finite(input.duration, 6), 0.5, 60);
  const fps = clamp(Math.round(finite(input.fps, 24)), 12, 60);
  const tracks = Array.isArray(input.tracks)
    ? input.tracks
      .map((track) => {
        const targetId = String(track?.targetId || '').trim();
        const targetKind = track?.targetKind === 'character' ? 'character' : track?.targetKind === 'prop' ? 'prop' : null;
        if (!targetId || !targetKind) return null;
        const keyframes = Array.isArray(track.keyframes)
          ? track.keyframes
            .map((keyframe, index) => {
              if (!keyframe || typeof keyframe !== 'object') return null;
              const action = CHARACTER_ACTIONS.has(keyframe.action as DramaCharacterAction)
                ? keyframe.action as DramaCharacterAction
                : undefined;
              return {
                id: String(keyframe.id || `kf-${targetKind}-${targetId}-${index}`),
                time: clamp(finite(keyframe.time, 0), 0, duration),
                x: clamp(finite(keyframe.x, 0), -8, 8),
                y: clamp(finite(keyframe.y, 0), -0.5, 5),
                z: clamp(finite(keyframe.z, 0), -8, 8),
                rotationY: finite(keyframe.rotationY, 0),
                scale: clamp(finite(keyframe.scale, 1), 0.1, 5),
                ...(action ? { action } : {}),
              } satisfies DramaSceneKeyframe;
            })
            .filter((keyframe): keyframe is DramaSceneKeyframe => !!keyframe)
            .sort((a, b) => a.time - b.time)
            .slice(0, 60)
          : [];
        return {
          targetKind,
          targetId,
          keyframes,
        } satisfies DramaSceneAnimationTrack;
      })
      .filter((track): track is DramaSceneAnimationTrack => !!track)
      .slice(0, 48)
    : [];
  return {
    duration,
    fps,
    loop: input.loop !== false,
    tracks,
  };
}

export function normalizeDramaRenderReferences(input: unknown): DramaRenderReference[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const candidate = item as Partial<DramaRenderReference>;
      const id = String(candidate.id || '').trim();
      const file = String(candidate.file || '').trim();
      const kind = candidate.kind === 'previs' ? 'previs' : 'still';
      if (!id || !file) return null;
      const composition = normalizeDramaSceneComposition(candidate.composition);
      return {
        id,
        kind,
        file,
        ...(candidate.url ? { url: String(candidate.url) } : {}),
        mimeType: String(candidate.mimeType || (kind === 'previs' ? 'video/webm' : 'image/png')),
        width: clamp(Math.round(finite(candidate.width, 1)), 1, 8192),
        height: clamp(Math.round(finite(candidate.height, 1)), 1, 8192),
        ...(finite(candidate.durationSec, 0) > 0 ? { durationSec: finite(candidate.durationSec, 0) } : {}),
        ...(composition ? { composition } : {}),
        createdAt: Math.max(0, finite(candidate.createdAt, Date.now())),
      } satisfies DramaRenderReference;
    })
    .filter((item): item is DramaRenderReference => !!item)
    .slice(-8);
}

export function latestDramaStillReference(
  references: DramaRenderReference[] | undefined,
): DramaRenderReference | undefined {
  return [...(references || [])].reverse().find((reference) => reference.kind === 'still');
}

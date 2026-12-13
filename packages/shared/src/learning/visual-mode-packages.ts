import {
  VISUAL_LEARNING_SCENES,
  type VisualLearningSceneId,
} from './visual-learning-scenes.js';

export const CUSTOM_VISUAL_MODE_FORMAT = 'yanzhi.visual-mode-package';
export const CUSTOM_VISUAL_MODE_FORMAT_VERSION = 1;

export const CUSTOM_VISUAL_MODE_ICONS = [
  'DataAnalysis',
  'Reading',
  'MagicStick',
  'Monitor',
  'Grid',
  'Suitcase',
  'Platform',
  'Cpu',
  'Histogram',
  'Star',
] as const;

export type CustomVisualModeIcon = typeof CUSTOM_VISUAL_MODE_ICONS[number];

/**
 * 作者台知识游戏白名单（数据先行：只有列在这里的游戏才会出现在作者台选择器，
 * 未登记引用在归一化时静默过滤，不执行任何导入包内容）。
 */
export const CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES = [
  {
    gameRef: 'game.sorting-dispatch.v1',
    name: '排序分派挑战',
    description: '按优先级排序并分派任务，练稳定排序思想',
  },
] as const;

export type CustomVisualModeGameRef = typeof CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES[number]['gameRef'];

const GAME_REFS = new Set<string>(
  CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES.map((game) => game.gameRef),
);

/** 模式内的活动条目：白名单场景或白名单知识游戏 */
export type CustomVisualModeActivity =
  | { activityId: string; kind: 'scene'; sceneId: VisualLearningSceneId }
  | { activityId: string; kind: 'knowledge-game'; gameRef: CustomVisualModeGameRef };

function normalizeActivities(source: unknown, sceneIds: VisualLearningSceneId[]): CustomVisualModeActivity[] {
  const validScenes = new Set(sceneIds);
  const fromSource: CustomVisualModeActivity[] = [];
  if (Array.isArray(source)) {
    for (const item of source) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;
      if (record.kind === 'scene') {
        const sceneId = record.sceneId;
        if (typeof sceneId !== 'string' || !validScenes.has(sceneId as VisualLearningSceneId)) continue;
        fromSource.push({
          activityId: `scene.${sceneId}`,
          kind: 'scene',
          sceneId: sceneId as VisualLearningSceneId,
        });
        continue;
      }
      if (record.kind === 'knowledge-game') {
        const gameRef = record.gameRef;
        if (typeof gameRef !== 'string' || !GAME_REFS.has(gameRef)) continue;
        fromSource.push({
          activityId: gameRef,
          kind: 'knowledge-game',
          gameRef: gameRef as CustomVisualModeGameRef,
        });
      }
    }
  }
  if (fromSource.length) return fromSource;
  // 旧版包只存 sceneIds：按存储顺序派生场景活动列表
  return sceneIds.map((sceneId) => ({
    activityId: `scene.${sceneId}`,
    kind: 'scene' as const,
    sceneId,
  }));
}

export type CustomVisualMode = {
  id: string;
  name: string;
  icon: CustomVisualModeIcon;
  description: string;
  sceneIds: VisualLearningSceneId[];
  activities: CustomVisualModeActivity[];
  createdAt: number;
  updatedAt: number;
};

export type CustomVisualModePackage = {
  format: typeof CUSTOM_VISUAL_MODE_FORMAT;
  formatVersion: typeof CUSTOM_VISUAL_MODE_FORMAT_VERSION;
  exportedAt: string;
  mode: CustomVisualMode;
};

export type CustomVisualModeParseResult =
  | { ok: true; mode: CustomVisualMode }
  | { ok: false; error: string };

const SCENE_IDS = new Set<VisualLearningSceneId>(
  VISUAL_LEARNING_SCENES.map((scene) => scene.id),
);
const ICONS = new Set<string>(CUSTOM_VISUAL_MODE_ICONS);

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeTimestamp(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : fallback;
}

export function isCustomVisualModeIcon(value: string): value is CustomVisualModeIcon {
  return ICONS.has(value);
}

export function customVisualModeSceneIds(): VisualLearningSceneId[] {
  return [...SCENE_IDS];
}

export function normalizeCustomVisualMode(
  input: unknown,
  now = Date.now(),
): CustomVisualModeParseResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '模式数据必须是对象' };
  }
  const source = input as Record<string, unknown>;
  const id = cleanText(source.id);
  const name = cleanText(source.name);
  const description = cleanText(source.description);
  const iconValue = cleanText(source.icon);
  if (!/^user-visual-[a-z0-9-]{4,80}$/.test(id)) {
    return { ok: false, error: '模式 ID 格式无效' };
  }
  if (!name || name.length > 24) {
    return { ok: false, error: '模式名称需为 1 至 24 个字符' };
  }
  if (description.length > 160) {
    return { ok: false, error: '模式说明不能超过 160 个字符' };
  }
  if (!isCustomVisualModeIcon(iconValue)) {
    return { ok: false, error: '模式图标不在允许列表中' };
  }
  if (!Array.isArray(source.sceneIds)) {
    return { ok: false, error: '场景组合必须是数组' };
  }
  const sceneIds = [...new Set(
    source.sceneIds
      .filter((item): item is string => typeof item === 'string')
      .filter((item): item is VisualLearningSceneId =>
        SCENE_IDS.has(item as VisualLearningSceneId),
      ),
  )];
  if (!sceneIds.length) {
    return { ok: false, error: '至少选择一个有效场景' };
  }
  const createdAt = normalizeTimestamp(source.createdAt, now);
  const activities = normalizeActivities(source.activities, sceneIds);
  return {
    ok: true,
    mode: {
      id,
      name,
      icon: iconValue,
      description,
      sceneIds,
      activities,
      createdAt,
      updatedAt: normalizeTimestamp(source.updatedAt, createdAt),
    },
  };
}

export function createCustomVisualModeId(
  name: string,
  now = Date.now(),
  random = Math.random,
): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const suffix = `${now.toString(36)}${Math.floor(random() * 0x100000).toString(36)}`
    .replace(/[^a-z0-9]/g, '')
    .slice(-12);
  return `user-visual-${ascii || 'mode'}-${suffix}`;
}

export function buildCustomVisualModePackage(
  mode: CustomVisualMode,
  exportedAt = new Date(),
): CustomVisualModePackage {
  return {
    format: CUSTOM_VISUAL_MODE_FORMAT,
    formatVersion: CUSTOM_VISUAL_MODE_FORMAT_VERSION,
    exportedAt: exportedAt.toISOString(),
    mode,
  };
}

export function parseCustomVisualModePackage(
  input: unknown,
  now = Date.now(),
): CustomVisualModeParseResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '配置文件必须是 JSON 对象' };
  }
  const source = input as Record<string, unknown>;
  if (source.format !== CUSTOM_VISUAL_MODE_FORMAT) {
    return { ok: false, error: '不是言知视觉模式包' };
  }
  if (source.formatVersion !== CUSTOM_VISUAL_MODE_FORMAT_VERSION) {
    return { ok: false, error: `不支持的包版本：${String(source.formatVersion)}` };
  }
  return normalizeCustomVisualMode(source.mode, now);
}

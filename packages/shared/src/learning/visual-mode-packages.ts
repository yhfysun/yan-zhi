import {
  VISUAL_LEARNING_SCENES,
  type VisualLearningSceneId,
} from './visual-learning-scenes.js';
import {
  RHYTHM_KNOWLEDGE_GAME,
  SORTING_KNOWLEDGE_GAME,
  type KnowledgeGameRef,
} from './knowledge-game.js';

export const CUSTOM_VISUAL_MODE_FORMAT = 'yanzhi.visual-mode-package';
export const CUSTOM_VISUAL_MODE_FORMAT_VERSION = 2;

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

export type VisualModeActivity =
  | {
    activityId: string;
    kind: 'scene';
    sceneId: VisualLearningSceneId;
  }
  | {
    activityId: string;
    kind: 'knowledge-game';
    gameRef: KnowledgeGameRef;
  };

export type CustomVisualMode = {
  id: string;
  name: string;
  icon: CustomVisualModeIcon;
  description: string;
  activities: VisualModeActivity[];
  sceneIds: VisualLearningSceneId[];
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
export const CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES = [
  { gameRef: SORTING_KNOWLEDGE_GAME.gameRef, title: SORTING_KNOWLEDGE_GAME.title },
  { gameRef: RHYTHM_KNOWLEDGE_GAME.gameRef, title: RHYTHM_KNOWLEDGE_GAME.title },
] as const satisfies readonly { gameRef: KnowledgeGameRef; title: string }[];

const KNOWLEDGE_GAME_REFS = new Set<KnowledgeGameRef>(
  CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES.map((game) => game.gameRef),
);
const ICONS = new Set<string>(CUSTOM_VISUAL_MODE_ICONS);
const FORBIDDEN_MODE_FIELDS = new Set(['script', 'html', 'url', 'entry', 'renderer']);

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeTimestamp(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : fallback;
}

function forbiddenField(source: Record<string, unknown>): string | null {
  for (const field of FORBIDDEN_MODE_FIELDS) {
    if (field in source) return field;
  }
  return null;
}

function sceneActivity(sceneId: VisualLearningSceneId): VisualModeActivity {
  return { activityId: `scene.${sceneId}`, kind: 'scene', sceneId };
}

function knowledgeGameActivity(gameRef: KnowledgeGameRef): VisualModeActivity {
  return { activityId: gameRef, kind: 'knowledge-game', gameRef };
}

export function createSceneVisualModeActivity(sceneId: VisualLearningSceneId): VisualModeActivity {
  return sceneActivity(sceneId);
}

export function createKnowledgeGameVisualModeActivity(
  gameRef: KnowledgeGameRef,
): VisualModeActivity {
  return knowledgeGameActivity(gameRef);
}

export function customVisualModeKnowledgeGameRefs(): KnowledgeGameRef[] {
  return CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES.map((game) => game.gameRef);
}

export function visualModeActivityTitle(activity: VisualModeActivity): string {
  if (activity.kind === 'scene') {
    return VISUAL_LEARNING_SCENES.find((scene) => scene.id === activity.sceneId)?.title
      || activity.sceneId;
  }
  return CUSTOM_VISUAL_MODE_KNOWLEDGE_GAMES
    .find((game) => game.gameRef === activity.gameRef)?.title || activity.gameRef;
}

function normalizeActivities(
  source: Record<string, unknown>,
  legacySceneIds: readonly unknown[],
): VisualModeActivity[] {
  const rawActivities = Array.isArray(source.activities) && source.activities.length
    ? source.activities
    : legacySceneIds.map((sceneId) => ({ kind: 'scene', sceneId }));
  const activities: VisualModeActivity[] = [];
  for (const candidate of rawActivities) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const activity = candidate as Record<string, unknown>;
    if (activity.kind === 'scene'
      && typeof activity.sceneId === 'string'
      && SCENE_IDS.has(activity.sceneId as VisualLearningSceneId)) {
      const normalized = sceneActivity(activity.sceneId as VisualLearningSceneId);
      if (!activities.some((item) => item.activityId === normalized.activityId)) {
        activities.push(normalized);
      }
      continue;
    }
    if (activity.kind === 'knowledge-game'
      && typeof activity.gameRef === 'string'
      && KNOWLEDGE_GAME_REFS.has(activity.gameRef as KnowledgeGameRef)) {
      const normalized = knowledgeGameActivity(activity.gameRef as KnowledgeGameRef);
      if (!activities.some((item) => item.activityId === normalized.activityId)) {
        activities.push(normalized);
      }
    }
  }
  return activities;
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
  const forbidden = forbiddenField(source);
  if (forbidden) return { ok: false, error: `模式包不允许 ${forbidden} 字段` };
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
  if (!Array.isArray(source.sceneIds) && !Array.isArray(source.activities)) {
    return { ok: false, error: '场景组合必须是数组' };
  }
  const activities = normalizeActivities(
    source,
    Array.isArray(source.sceneIds) ? source.sceneIds : [],
  );
  const sceneIds = activities
    .filter((activity): activity is Extract<VisualModeActivity, { kind: 'scene' }> =>
      activity.kind === 'scene',
    )
    .map((activity) => activity.sceneId);
  if (!activities.length) {
    return { ok: false, error: '至少一个有效活动' };
  }
  const createdAt = normalizeTimestamp(source.createdAt, now);
  return {
    ok: true,
    mode: {
      id,
      name,
      icon: iconValue,
      description,
      activities,
      sceneIds,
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
  const forbidden = forbiddenField(source);
  if (forbidden) return { ok: false, error: `模式包不允许 ${forbidden} 字段` };
  if (source.format !== CUSTOM_VISUAL_MODE_FORMAT) {
    return { ok: false, error: '不是言知视觉模式包' };
  }
  if (source.formatVersion !== 1 && source.formatVersion !== CUSTOM_VISUAL_MODE_FORMAT_VERSION) {
    return { ok: false, error: `不支持的包版本：${String(source.formatVersion)}` };
  }
  return normalizeCustomVisualMode(source.mode, now);
}

export function visualModeSceneIds(mode: CustomVisualMode): VisualLearningSceneId[] {
  return mode.activities
    .filter((activity): activity is Extract<VisualModeActivity, { kind: 'scene' }> =>
      activity.kind === 'scene',
    )
    .map((activity) => activity.sceneId);
}

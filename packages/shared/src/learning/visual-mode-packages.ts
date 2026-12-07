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

export type CustomVisualMode = {
  id: string;
  name: string;
  icon: CustomVisualModeIcon;
  description: string;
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
  return {
    ok: true,
    mode: {
      id,
      name,
      icon: iconValue,
      description,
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
  if (source.format !== CUSTOM_VISUAL_MODE_FORMAT) {
    return { ok: false, error: '不是言知视觉模式包' };
  }
  if (source.formatVersion !== CUSTOM_VISUAL_MODE_FORMAT_VERSION) {
    return { ok: false, error: `不支持的包版本：${String(source.formatVersion)}` };
  }
  return normalizeCustomVisualMode(source.mode, now);
}

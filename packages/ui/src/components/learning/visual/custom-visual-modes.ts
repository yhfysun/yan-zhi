import { computed, shallowRef } from 'vue';
import {
  normalizeCustomVisualMode,
  type CustomVisualMode,
} from '@yan-zhi/shared';
import type { ModeDef } from '../../../stores/mode';

export const CUSTOM_VISUAL_MODES_KEY = 'yz.visual-learning.custom-modes.v1';
export const CUSTOM_VISUAL_MODE_ROUTE_PREFIX = '/custom-visual';

export function customVisualModeRoute(id: string): string {
  return `${CUSTOM_VISUAL_MODE_ROUTE_PREFIX}/${encodeURIComponent(id)}`;
}

export function isCustomVisualModeKey(key: string): boolean {
  return /^user-visual-[a-z0-9-]{4,80}$/.test(key);
}

function readCustomVisualModes(): CustomVisualMode[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CUSTOM_VISUAL_MODES_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const modes: CustomVisualMode[] = [];
    for (const item of parsed) {
      const result = normalizeCustomVisualMode(item);
      if (result.ok && !modes.some((mode) => mode.id === result.mode.id)) {
        modes.push(result.mode);
      }
    }
    return modes;
  } catch {
    return [];
  }
}

function persistCustomVisualModes(modes: CustomVisualMode[]): void {
  try {
    localStorage.setItem(CUSTOM_VISUAL_MODES_KEY, JSON.stringify(modes));
  } catch {
    // 配置仍保留在当前会话；隐私模式或存储配额不足不阻塞学习。
  }
}

export const customVisualModes = shallowRef<CustomVisualMode[]>(readCustomVisualModes());

export const customVisualModeDefs = computed<ModeDef[]>(() =>
  customVisualModes.value.map((mode) => ({
    key: mode.id,
    label: mode.name,
    icon: mode.icon,
    desc: mode.description || `${mode.sceneIds.length} 个自定义视觉场景`,
    route: customVisualModeRoute(mode.id),
  })),
);

export function getCustomVisualMode(id: string): CustomVisualMode | null {
  return customVisualModes.value.find((mode) => mode.id === id) || null;
}

export function upsertCustomVisualMode(mode: CustomVisualMode): void {
  const now = Date.now();
  const result = normalizeCustomVisualMode({
    ...mode,
    createdAt: mode.createdAt || now,
    updatedAt: now,
  }, now);
  if (!result.ok) throw new Error(result.error);
  const exists = customVisualModes.value.some((item) => item.id === result.mode.id);
  customVisualModes.value = exists
    ? customVisualModes.value.map((item) => item.id === result.mode.id ? result.mode : item)
    : [...customVisualModes.value, result.mode];
  persistCustomVisualModes(customVisualModes.value);
}

export function removeCustomVisualMode(id: string): void {
  customVisualModes.value = customVisualModes.value.filter((mode) => mode.id !== id);
  persistCustomVisualModes(customVisualModes.value);
}

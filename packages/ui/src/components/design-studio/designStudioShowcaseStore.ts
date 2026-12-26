import { reactive } from 'vue';
import type { PlanSnapshot } from './designStudioPlanStore';
import type { FurnitureSnapshot } from './designStudioFurnitureStore';
import type { FloorModel } from './designStudioFloors';
import type { DesignPreset } from './designStudioGeometry';

export const DEFAULT_WALL_PAINT = '#f1ebe1';

export const SHOWCASE_WALL_PRESETS: ReadonlyArray<{ key: string; label: string; value: string }> = [
  { key: 'plaster', label: '原色灰泥', value: DEFAULT_WALL_PAINT },
  { key: 'milk', label: '暖奶白', value: '#eee8dc' },
  { key: 'mist', label: '雾灰', value: '#c9c5bd' },
  { key: 'sage', label: '鼠尾草', value: '#aeb4a2' },
  { key: 'sand', label: '暖沙', value: '#cdb89d' },
  { key: 'clay', label: '陶土', value: '#b7856f' },
  { key: 'blue', label: '雾蓝', value: '#9eafb7' },
  { key: 'charcoal', label: '炭灰', value: '#6b6a66' },
];

export interface ShowcaseSceneSnapshot {
  preset?: DesignPreset;
  plan: PlanSnapshot;
  furniture: FurnitureSnapshot;
  floors: FloorModel[];
  wallPaint: Record<string, string>;
}

export interface ShowcaseLayoutRecord {
  id: string;
  name: string;
  createdAt: number;
  scene: ShowcaseSceneSnapshot;
}

export interface ShowcaseStoreSnapshot {
  wallPaint: Record<string, string>;
  reference?: ShowcaseSceneSnapshot;
  layouts: ShowcaseLayoutRecord[];
}

const state = reactive<ShowcaseStoreSnapshot>({
  wallPaint: {},
  reference: undefined,
  layouts: [],
});

function normalizeColor(value: unknown): string {
  const color = String(value || '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(color)) return color;
  if (/^#[0-9a-f]{3}$/.test(color)) {
    return `#${color.slice(1).split('').map((part) => part + part).join('')}`;
  }
  return '';
}

function cloneSnapshot(value: ShowcaseSceneSnapshot): ShowcaseSceneSnapshot {
  return JSON.parse(JSON.stringify(value)) as ShowcaseSceneSnapshot;
}

export function showcaseSurfaceKey(floor: string, roomKey: string): string {
  return `${floor}:${roomKey}`;
}

export function isPaintableRoomName(name: string): boolean {
  return !/(卫|浴|厨|阳台|露台)/.test(name || '');
}

export function getWallPaint(floor: string, roomKey: string): string {
  return state.wallPaint[showcaseSurfaceKey(floor, roomKey)] || DEFAULT_WALL_PAINT;
}

export function setWallPaint(floor: string, roomKey: string, color: string): string {
  const normalized = normalizeColor(color) || DEFAULT_WALL_PAINT;
  state.wallPaint[showcaseSurfaceKey(floor, roomKey)] = normalized;
  return normalized;
}

export function clearWallPaint(floor: string, roomKey: string): void {
  delete state.wallPaint[showcaseSurfaceKey(floor, roomKey)];
}

export function snapshotWallPaint(): Record<string, string> {
  return { ...state.wallPaint };
}

export function restoreWallPaint(value?: Record<string, string> | null): void {
  for (const key of Object.keys(state.wallPaint)) delete state.wallPaint[key];
  for (const [key, raw] of Object.entries(value || {})) {
    const color = normalizeColor(raw);
    if (color) state.wallPaint[key] = color;
  }
}

export function showcaseReference(): ShowcaseSceneSnapshot | undefined {
  return state.reference ? cloneSnapshot(state.reference) : undefined;
}

export function ensureShowcaseReference(scene: ShowcaseSceneSnapshot): void {
  if (!state.reference) state.reference = cloneSnapshot(scene);
}

export function setShowcaseReference(scene: ShowcaseSceneSnapshot): void {
  state.reference = cloneSnapshot(scene);
}

export function showcaseLayouts(): readonly ShowcaseLayoutRecord[] {
  return state.layouts;
}

export function saveShowcaseLayout(name: string, scene: ShowcaseSceneSnapshot): ShowcaseLayoutRecord {
  const trimmed = name.trim() || `布局 ${state.layouts.length + 1}`;
  const record: ShowcaseLayoutRecord = {
    id: `showcase-${Date.now()}-${state.layouts.length + 1}`,
    name: trimmed,
    createdAt: Date.now(),
    scene: cloneSnapshot(scene),
  };
  state.layouts.unshift(record);
  return record;
}

export function removeShowcaseLayout(id: string): boolean {
  const index = state.layouts.findIndex((item) => item.id === id);
  if (index < 0) return false;
  state.layouts.splice(index, 1);
  return true;
}

export function snapshotShowcaseStore(): ShowcaseStoreSnapshot {
  return JSON.parse(JSON.stringify({
    wallPaint: state.wallPaint,
    reference: state.reference,
    layouts: state.layouts,
  })) as ShowcaseStoreSnapshot;
}

export function restoreShowcaseStore(value?: ShowcaseStoreSnapshot | null): void {
  restoreWallPaint(value?.wallPaint);
  state.reference = value?.reference ? cloneSnapshot(value.reference) : undefined;
  state.layouts.splice(0, state.layouts.length, ...(Array.isArray(value?.layouts) ? value.layouts : []));
}

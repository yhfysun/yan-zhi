/**
 * workforce-modes.ts — 「模式星云」的唯一模式与贴图表（2027-01-01）
 *
 * 口径见 docs/太阳系干活指挥台方案-2027-01-01.md：
 * - 22 个真实模式与 packages/ui/src/generated/build-modes.ts 一一对应；
 * - 22 张互不重复的真实天体贴图位于 apps/web/public/textures/extra/；
 * - 移动端严格按 build/mobile.catalog.json#profiles.default.modes 只显示 7 个模式；
 * - 标签 3-4 字，hover 显示完整模式名与真实路由。
 *
 * 禁止在此硬编码路由：route 统一从 BUILD_MODE_DEFS 派生，避免与真实路由漂移。
 * 模式短名/分层/贴图与移动端同步清单共用 workforce-modes.data.json，消除双源。
 */
import { BUILD_MODE_DEFS } from '../generated/build-modes';
import data from './workforce-modes.data.json';

export interface WorkforceModeMeta {
  key: string;
  label: string;
  short: string;
  tier: 1 | 2 | 3;
  texture: string;
  route: string;
  desc: string;
  desktopOnly: boolean;
}

export const MOBILE_WORKFORCE_MODE_KEYS: readonly string[] = data.mobileModeKeys;
export const MOBILE_WORKFORCE_MODE_SET: ReadonlySet<string> = new Set(data.mobileModeKeys);

export const WORKFORCE_ZONES: Record<1 | 2 | 3, { name: string; radius: number }> = {
  1: { name: '核心常用', radius: 8.2 },
  2: { name: '创作协作', radius: 13.6 },
  3: { name: '专项探索', radius: 18.8 },
};

const MODE_TEXTURES = data.modes as Record<string, { short: string; tier: 1 | 2 | 3; texture: string }>;

export const ALL_WORKFORCE_MODES: WorkforceModeMeta[] = BUILD_MODE_DEFS.map((def) => {
  const meta = MODE_TEXTURES[def.key];
  if (!meta) throw new Error(`[workforce-modes] missing texture meta for mode: ${def.key}`);
  return {
    key: def.key,
    label: def.label,
    short: meta.short,
    tier: meta.tier,
    texture: meta.texture,
    route: def.route,
    desc: def.desc,
    desktopOnly: 'desktopOnly' in def && def.desktopOnly === true,
  };
});

export function getWorkforceModes(mobile: boolean): WorkforceModeMeta[] {
  return mobile
    ? ALL_WORKFORCE_MODES.filter((m) => MOBILE_WORKFORCE_MODE_SET.has(m.key))
    : ALL_WORKFORCE_MODES;
}

export function textureUrl(texture: string): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
  return `${base}textures/extra/${texture}.jpg`;
}

export function modeAccentColor(index: number): string {
  return `hsl(${Math.round(index * 137.508) % 360} 58% 66%)`;
}

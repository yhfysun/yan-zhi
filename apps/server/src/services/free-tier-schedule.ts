// 免费源错峰调度纯函数（2026-12-31 多渠道接入方案 P4）。
//
// ★ 语义：官方免费额度渠道的每日额度在其 resetHour 刷新；「刚补满」（≤ freshWindowHours
//   小时）的免费源在候选池 **同价并列** 时优先于未刷新的候选 —— 只影响 tie-break，
//   绝不动「冷却中排最后」和用户的 modelPriority 顺序（故障转移契约不变）。

import { findProviderPreset } from '@yan-zhi/shared';

/** 默认「刚补满」窗口：刷新后 2 小时内视为满血 */
export const FREE_TIER_FRESH_WINDOW_HOURS = 2;

/**
 * 该平台（按 preset_key）的免费额度是否处于「刚补满」窗口。
 * 非免费渠道 / 长期额度（resetHour 缺省）恒为 false。
 */
export function freeTierRefillBoost(
  presetKey: string | null | undefined,
  now: Date = new Date(),
  freshWindowHours: number = FREE_TIER_FRESH_WINDOW_HOURS,
): boolean {
  const preset = presetKey ? findProviderPreset(String(presetKey)) : undefined;
  const resetHour = preset?.freeTier?.resetHour;
  if (typeof resetHour !== 'number' || resetHour < 0 || resetHour > 23) return false;
  const hour = now.getHours();
  const hoursSince = (hour - resetHour + 24) % 24;
  return hoursSince <= freshWindowHours;
}

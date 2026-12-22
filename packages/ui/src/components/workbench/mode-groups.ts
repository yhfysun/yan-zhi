import type { ModeDef } from '../../stores/mode';
import { isCustomVisualModeKey } from '../learning/visual/custom-visual-modes';

export interface ModeGroup {
  key: string;
  label: string;
  /** 组说明里的模式数由调用方拼，这里不放 count，避免与 modes 不同步。 */
  modes: ModeDef[];
}

/**
 * 模式归组：顶栏菜单按「办公与运营 / 专业工作 / 学习与职业 / 创意与娱乐」固定收口。
 *
 * ★ 分类是**用户视角**的，不是能力领域视角。
 * ★ 顺序是产品导航契约：不允许根据当前模式重排，否则用户每次切换页面都要重新找入口。
 *   不再把办公、直播、带货视频拆成多个孤立平铺项，避免模式越多菜单越长。
 */
const GROUP_ORDER: Array<{ key: string; label: string; modes: string[] }> = [
  { key: 'operations', label: '办公与运营', modes: ['office', 'live', 'shop', 'video-commerce'] },
  { key: 'work', label: '专业工作', modes: ['dev', 'embedded', 'ops', 'sec', 'wf', 'rpa', 'design-studio', 'cnc-studio', 'electronics-studio'] },
  { key: 'study', label: '学习与职业', modes: ['learning', 'visual-learning', 'career'] },
  { key: 'fun', label: '创意与娱乐', modes: ['novel', 'director', 'clip', 'game-studio'] },
];

/**
 * 把可见模式压成几组。
 *
 * ★ 未在 GROUP_ORDER 里登记的模式（后装插件带来的）归入「更多」而不是被丢弃——
 *   漏掉就等于用户装了模式却在菜单里找不到。
 */
export function groupModeDefs(defs: readonly ModeDef[]): ModeGroup[] {
  const byKey = new Map(defs.map((def) => [def.key, def]));
  const placed = new Set<string>();
  const groups: ModeGroup[] = [];

  for (const group of GROUP_ORDER) {
    const modes = group.modes
      .map((key) => byKey.get(key))
      .filter((def): def is ModeDef => !!def);
    if (!modes.length) continue;
    modes.forEach((mode) => placed.add(mode.key));
    groups.push({ key: group.key, label: group.label, modes });
  }

  const custom = defs.filter((def) => isCustomVisualModeKey(def.key));
  if (custom.length) {
    custom.forEach((mode) => placed.add(mode.key));
    groups.push({ key: 'custom', label: '自定义', modes: custom });
  }

  const rest = defs.filter((def) => !placed.has(def.key));
  if (rest.length) groups.push({ key: 'more', label: '其他', modes: rest });

  return groups;
}

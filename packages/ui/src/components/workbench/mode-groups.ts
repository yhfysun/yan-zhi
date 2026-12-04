import type { ModeDef } from '../../stores/mode';

export interface ModeGroup {
  key: string;
  label: string;
  /** 组说明里的模式数由调用方拼，这里不放 count，避免与 modes 不同步。 */
  modes: ModeDef[];
}

/**
 * 模式归组：顶栏菜单按「学习 / 工作 / 生活 / 娱乐」四类收口，具体模式放二级。
 *
 * ★ 分类是**用户视角**的，不是能力领域视角：13 个模式平铺时一眼找不到目标，
 *   按生活场景归类后一级只有 3~4 项。
 */
const GROUP_ORDER: Array<{ key: string; label: string; modes: string[] }> = [
  { key: 'office', label: '办公', modes: ['office'] },
  { key: 'study', label: '学习', modes: ['learning', 'career'] },
  { key: 'work', label: '工作', modes: ['dev', 'ops', 'sec', 'wf', 'rpa', 'design-studio', 'shop'] },
  { key: 'fun', label: '娱乐', modes: ['novel', 'director', 'clip', 'game-studio'] },
];

/**
 * 把可见模式压成几组。
 *
 * ★ 未在 GROUP_ORDER 里登记的模式（后装插件带来的）归入「更多」而不是被丢弃——
 *   漏掉就等于用户装了模式却在菜单里找不到。
 */
export function groupModeDefs(defs: readonly ModeDef[], currentKey: string): ModeGroup[] {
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

  const rest = defs.filter((def) => !placed.has(def.key));
  if (rest.length) groups.push({ key: 'more', label: '其他', modes: rest });

  // 排序：办公永远置顶；其余把当前模式所在组提到最前。
  // ★ 办公是入口模式，固定第一；不要让它被「当前组」顶下去。
  const pinned = groups.filter((group) => group.key === 'office');
  const others = groups.filter((group) => group.key !== 'office');
  const currentIndex = others.findIndex((group) => group.modes.some((mode) => mode.key === currentKey));
  if (currentIndex > 0) others.unshift(...others.splice(currentIndex, 1));
  return [...pinned, ...others];
}

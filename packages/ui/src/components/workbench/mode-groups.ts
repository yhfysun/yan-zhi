import type { ModeDef } from '../../stores/mode';

export interface ModeGroup {
  key: string;
  label: string;
  /** 组说明里的模式数由调用方拼，这里不放 count，避免与 modes 不同步。 */
  modes: ModeDef[];
}

/** 模式归组：顶栏菜单只露 5 组，具体模式放二级，避免 13 项平铺撑成一条长菜单。 */
const GROUP_ORDER: Array<{ key: string; label: string; modes: string[] }> = [
  { key: 'work', label: '日常', modes: ['office'] },
  { key: 'build', label: '研发', modes: ['dev', 'ops', 'sec', 'wf', 'rpa'] },
  { key: 'create', label: '创作', modes: ['novel', 'director', 'clip', 'game-studio'] },
  { key: 'grow', label: '成长', modes: ['learning', 'career'] },
  { key: 'biz', label: '经营', modes: ['shop'] },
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

  // 排序：单模式组（摊平成一行的）排最前 → 当前模式所在组 → 其余分组。
  // ★ 之前把单模式组混在分组中间，一级菜单里「办公 / 店铺运营」和「研发 ›」交替出现，
  //   看不出哪些能展开（实测截图里两块单项像被随手插进去的）。
  const isSingle = (group: ModeGroup) => group.modes.length === 1;
  const currentIndex = groups.findIndex((group) => group.modes.some((mode) => mode.key === currentKey));
  const currentGroup = currentIndex >= 0 && !isSingle(groups[currentIndex])
    ? groups[currentIndex]
    : null;

  return [
    ...groups.filter(isSingle),
    ...(currentGroup ? [currentGroup] : []),
    ...groups.filter((group) => !isSingle(group) && group !== currentGroup),
  ];
}

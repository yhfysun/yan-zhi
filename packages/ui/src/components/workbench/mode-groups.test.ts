import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { groupModeDefs } from './mode-groups';

const defs = [
  { key: 'office', label: '办公模式', desc: 'a' },
  { key: 'live', label: '直播模式', desc: 'live' },
  { key: 'dev', label: '开发模式', desc: 'b' },
  { key: 'qa', label: '测试模式', desc: 'qa' },
  { key: 'ops', label: '运维模式', desc: 'c' },
  { key: 'sec', label: '安全模式', desc: 'd' },
  { key: 'wf', label: '工作流模式', desc: 'e' },
  { key: 'rpa', label: '自动化模式', desc: 'f' },
  { key: 'clip', label: '剪辑模式', desc: 'g' },
  { key: 'director', label: '多媒体工作室', desc: 'h' },
  { key: 'design-studio', label: '智造设计', desc: 'n' },
  { key: 'cnc-studio', label: '数控工作室', desc: 'cnc' },
  { key: 'electronics-studio', label: '电子工坊', desc: 'electronics' },
  { key: 'novel', label: '小说工作室', desc: 'i' },
  { key: 'shop', label: '店铺运营模式', desc: 'j' },
  { key: 'learning', label: '学习模式', desc: 'k' },
  { key: 'visual-learning', label: '视觉学习模式', desc: 'vk' },
  { key: 'career', label: '求职工作台', desc: 'l' },
  { key: 'game-studio', label: '游戏工作室', desc: 'm' },
  { key: 'video-commerce', label: '带货视频', desc: 'commerce' },
];

describe('mode menu grouping', () => {
  it('uses one fixed product order for top-level entries', () => {
    const groups = groupModeDefs(defs as never);
    expect(groups.map((group) => group.label)).toEqual(['办公与运营', '专业工作', '学习与职业', '创意与娱乐']);
  });

  it('keeps every mode reachable exactly once', () => {
    const groups = groupModeDefs(defs as never);
    const keys = groups.flatMap((group) => group.modes.map((mode) => mode.key));
    expect(keys.sort()).toEqual(defs.map((def) => def.key).sort());
  });

  it('folds office/live/shop/commerce into operations and keeps professional work separate', () => {
    const groups = groupModeDefs(defs as never);
    expect(groups[0].label).toBe('办公与运营');
    expect(groups[0].modes.map((mode) => mode.key)).toEqual(['office', 'live', 'shop', 'video-commerce']);
    const work = groups.find((group) => group.label === '专业工作');
    expect(work?.modes.map((mode) => mode.key)).not.toContain('shop');
    expect(work?.modes.map((mode) => mode.key)).toContain('qa');
    expect(work?.modes.map((mode) => mode.key)).toContain('cnc-studio');
    expect(work?.modes.map((mode) => mode.key)).toContain('electronics-studio');
    expect(groups.find((group) => group.key === 'more')).toBeUndefined();
    expect(groups.some((group) => group.label === '生活')).toBe(false);
  });

  it('does not reorder groups when the page changes', () => {
    const base = groupModeDefs(defs as never).map((group) => group.label);
    expect(base).toEqual(groupModeDefs(defs as never).map((group) => group.label));
    expect(base).toEqual(['办公与运营', '专业工作', '学习与职业', '创意与娱乐']);
  });

  it('drops empty groups', () => {
    const groups = groupModeDefs([{ key: 'office', label: '办公模式', desc: '' }] as never);
    expect(groups).toHaveLength(1);
    expect(groups[0].modes[0].key).toBe('office');
  });

  it('groups user-created visual modes under 自定义', () => {
    const custom = {
      key: 'user-visual-physics-abc123',
      label: '物理实验',
      icon: 'Histogram',
      desc: '电路与透镜',
      route: '/custom-visual/user-visual-physics-abc123',
    };
    const groups = groupModeDefs([...defs, custom] as never);
    expect(groups.find((group) => group.key === 'custom')?.modes.map((mode) => mode.key))
      .toEqual([custom.key]);
  });

  it('renders both mode switchers straight from groupModeDefs', () => {
    // ★ 分组结构与顺序必须同源，渲染层不能另写一套归类或按当前页面重排。
    const switcher = readFileSync(resolve(__dirname, 'ModeSwitcher.vue'), 'utf8');
    const mobileSwitcher = readFileSync(resolve(__dirname, '../MobileModeSwitch.vue'), 'utf8');
    expect(switcher).toContain('groupModeDefs(visibleModeDefs.value)');
    expect(switcher).toContain('v-for="group in groupedModes"');
    expect(switcher).toContain('v-for="option in activeOptions"');
    expect(switcher).toContain('activeGroupKey');
    expect(mobileSwitcher).toContain('groupModeDefs(visibleDefs.value)');
    expect(mobileSwitcher).toContain('v-for="group in groupedOptions"');
    expect(mobileSwitcher).toContain('v-for="group in displayedGroups"');
    expect(mobileSwitcher).toContain('selectedGroup');
  });
});

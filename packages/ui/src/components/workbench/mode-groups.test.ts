import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { groupModeDefs } from './mode-groups';

const defs = [
  { key: 'office', label: '办公模式', desc: 'a' },
  { key: 'dev', label: '开发模式', desc: 'b' },
  { key: 'ops', label: '运维模式', desc: 'c' },
  { key: 'sec', label: '安全模式', desc: 'd' },
  { key: 'wf', label: '工作流模式', desc: 'e' },
  { key: 'rpa', label: '自动化模式', desc: 'f' },
  { key: 'clip', label: '剪辑模式', desc: 'g' },
  { key: 'director', label: 'AI 导演', desc: 'h' },
  { key: 'design-studio', label: '智造设计', desc: 'n' },
  { key: 'novel', label: '小说工作室', desc: 'i' },
  { key: 'shop', label: '店铺运营模式', desc: 'j' },
  { key: 'learning', label: '学习模式', desc: 'k' },
  { key: 'career', label: '求职工作台', desc: 'l' },
  { key: 'game-studio', label: '游戏工作室', desc: 'm' },
];

describe('mode menu grouping', () => {
  it('collapses the mode list into study/work/life/fun groups', () => {
    const groups = groupModeDefs(defs as never, 'office');
    const labels = groups.map((group) => group.label).sort();
    expect(labels).toEqual(['办公', '学习', '工作', '娱乐'].sort());
  });

  it('keeps every mode reachable exactly once', () => {
    const groups = groupModeDefs(defs as never, 'office');
    const keys = groups.flatMap((group) => group.modes.map((mode) => mode.key));
    expect(keys.sort()).toEqual(defs.map((def) => def.key).sort());
  });

  it('keeps office pinned first and folds shop into work', () => {
    const groups = groupModeDefs(defs as never, 'novel');
    expect(groups[0].label).toBe('办公');
    const work = groups.find((group) => group.label === '工作');
    expect(work?.modes.map((mode) => mode.key)).toContain('shop');
    expect(groups.some((group) => group.label === '生活')).toBe(false);
  });

  it('puts the current mode group first', () => {
    const groups = groupModeDefs(defs as never, 'dev');
    // 办公固定第一，当前组排它之后。
    expect(groups[0].label).toBe('办公');
    expect(groups[1].modes.some((mode) => mode.key === 'dev')).toBe(true);
  });

  it('drops empty groups', () => {
    const groups = groupModeDefs([{ key: 'office', label: '办公模式', desc: '' }] as never, 'office');
    expect(groups).toHaveLength(1);
    expect(groups[0].modes[0].key).toBe('office');
  });

  it('renders the switcher straight from groupModeDefs', () => {
    // ★ 分组结构改过一次（办公置顶 + 工作含店铺）：渲染层必须同源，不能另写一套归类。
    const switcher = readFileSync(resolve(__dirname, 'ModeSwitcher.vue'), 'utf8');
    expect(switcher).toContain('groupModeDefs(visibleModeDefs.value, currentKey)');
    expect(switcher).toContain('group.label');
    expect(switcher).toContain('group.modes.map(toItem)');
    // 单项分组摊平，避免「点进去只有一个模式」的多余层级
    expect(switcher).toContain('if (children.length === 1) return children[0]');
  });
});

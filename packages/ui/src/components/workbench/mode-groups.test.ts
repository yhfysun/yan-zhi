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
  { key: 'novel', label: '小说工作室', desc: 'i' },
  { key: 'shop', label: '店铺运营模式', desc: 'j' },
  { key: 'learning', label: '学习模式', desc: 'k' },
  { key: 'career', label: '求职工作台', desc: 'l' },
  { key: 'game-studio', label: '游戏工作室', desc: 'm' },
];

describe('mode menu grouping', () => {
  it('collapses a long flat list into a few groups', () => {
    const groups = groupModeDefs(defs as never, 'office');
    expect(groups.length).toBeLessThanOrEqual(6);
    expect(groups.length).toBeGreaterThanOrEqual(3);
  });

  it('keeps every mode reachable exactly once', () => {
    const groups = groupModeDefs(defs as never, 'office');
    const keys = groups.flatMap((group) => group.modes.map((mode) => mode.key));
    expect(keys.sort()).toEqual(defs.map((def) => def.key).sort());
  });

  it('puts the current mode group first', () => {
    const groups = groupModeDefs(defs as never, 'novel');
    expect(groups[0].modes.some((mode) => mode.key === 'novel')).toBe(true);
  });

  it('drops empty groups', () => {
    const groups = groupModeDefs([{ key: 'office', label: '办公模式', desc: '' }] as never, 'office');
    expect(groups).toHaveLength(1);
    expect(groups[0].modes[0].key).toBe('office');
  });
});

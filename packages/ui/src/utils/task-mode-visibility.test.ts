import { describe, expect, it } from 'vitest';
import {
  conversationVisibleInMode,
  spaceVisibleInMode,
  visibleTaskSpaceIds,
  visibleTaskSpaceSubtreeIds,
} from './task-mode-visibility';

const ALL_MODES = [
  'office', 'live', 'shop', 'video-commerce',
  'dev', 'embedded', 'ops', 'sec', 'wf', 'rpa', 'design-studio', 'cnc-studio', 'electronics-studio',
  'learning', 'visual-learning', 'career',
  'novel', 'director', 'clip', 'game-studio',
  'qa',
];

describe('任务与目录的模式隔离', () => {
  it('21 个模式默认都只看到自己的任务和目录', () => {
    for (const mode of ALL_MODES) {
      const conv = { mode };
      const space = { modes: [mode] };
      for (const target of ALL_MODES) {
        expect(conversationVisibleInMode(conv, target), `${mode} 会话在 ${target}`).toBe(target === mode);
        expect(spaceVisibleInMode(space, target), `${mode} 目录在 ${target}`).toBe(target === mode);
      }
    }
  });

  it('显式加入 modes 后才允许跨模式显示', () => {
    expect(conversationVisibleInMode({ mode: 'dev', modes: ['ops'] }, 'office')).toBe(false);
    expect(conversationVisibleInMode({ mode: 'dev', modes: ['ops'] }, 'ops')).toBe(true);
    expect(spaceVisibleInMode({ modes: ['dev', 'office'] }, 'office')).toBe(true);
    expect(spaceVisibleInMode({ modes: ['dev', 'office'] }, 'novel')).toBe(false);
  });

  it('无 mode / modes 的旧数据只回落到 office', () => {
    expect(conversationVisibleInMode({}, 'office')).toBe(true);
    expect(conversationVisibleInMode({}, 'dev')).toBe(false);
    expect(spaceVisibleInMode({}, 'office')).toBe(true);
    expect(spaceVisibleInMode({}, 'novel')).toBe(false);
  });

  it('当前模式任务所在目录及其父目录自动纳入该模式树，不牵连无关目录', () => {
    const spaces = [
      { id: 'parent', parentId: null, modes: ['office'] },
      { id: 'child', parentId: 'parent', modes: ['office'] },
      { id: 'unrelated', parentId: null, modes: ['office'] },
    ];
    const conversations = [
      { mode: 'dev', spaceId: 'child' },
      { mode: 'office', spaceId: 'unrelated' },
    ];
    expect([...visibleTaskSpaceIds(spaces, conversations, 'dev')].sort()).toEqual(['child', 'parent']);
  });

  it('固定项目筛选会包含可见子目录任务，并排除不可见子目录', () => {
    const spaces = [
      { id: 'root', parentId: null, modes: ['dev'] },
      { id: 'child', parentId: 'root', modes: ['dev'] },
      { id: 'grandchild', parentId: 'child', modes: ['dev'] },
      { id: 'hidden', parentId: 'root', modes: ['office'] },
    ];
    const visible = new Set(['root', 'child', 'grandchild']);
    expect([...visibleTaskSpaceSubtreeIds(spaces, 'root', visible)].sort())
      .toEqual(['child', 'grandchild', 'root']);
    expect([...visibleTaskSpaceSubtreeIds(spaces, 'hidden', visible)]).toEqual([]);
  });
});

// @vitest-environment jsdom
// nav-layout.ts 单元测试（2027-01-02，左侧导航栏自定义布局）
//   ① 默认布局：标准预设、显示 Rail、全项按默认顺序（大厦/星系为独立模式置顶）
//   ② 预设：极简只留大厦与星系；专注隐藏整条 Rail
//   ③ 勾选显隐 + 上下移动 + 持久化（localStorage 写入 / 重读恢复）
//   ④ 越界移动无效、storage 脏数据回落默认值、旧布局迁移补新项、reset 恢复
import { beforeEach, describe, expect, it } from 'vitest';
import {
  NAV_RAIL_KEYS,
  _resetNavLayoutState,
  applyNavPreset,
  defaultNavLayout,
  moveNavItem,
  navLayout,
  resetNavLayout,
  setNavLayout,
  toggleNavItem,
} from './nav-layout';

const KEY = 'yz-nav-layout';

describe('nav-layout', () => {
  beforeEach(() => {
    localStorage.clear();
    _resetNavLayoutState();
  });

  it('默认布局为标准预设：显示 Rail、全部 7 项（大厦/星系独立模式置顶）', () => {
    const l = navLayout.value;
    expect(l.preset).toBe('standard');
    expect(l.showRail).toBe(true);
    expect(l.hidden).toEqual([]);
    expect(l.order).toEqual(NAV_RAIL_KEYS);
    expect(l.order.slice(0, 2)).toEqual(['tower', 'office']);
  });

  it('极简预设只留 3D 办公入口；专注预设隐藏 Rail', () => {
    applyNavPreset('minimal');
    expect(localStorage.getItem(KEY)).toBeTruthy();
    expect(navLayout.value.showRail).toBe(true);
    expect(navLayout.value.hidden).toContain('dev');
    expect(navLayout.value.hidden).not.toContain('tower');

    applyNavPreset('focus');
    expect(navLayout.value.showRail).toBe(false);

    applyNavPreset('standard');
    expect(navLayout.value.showRail).toBe(true);
    expect(navLayout.value.hidden).toEqual([]);
  });

  it('toggleNavItem 写入 hidden 并持久化；取消勾选后恢复', () => {
    toggleNavItem('dev', false);
    expect(navLayout.value.hidden).toContain('dev');
    const saved = JSON.parse(localStorage.getItem(KEY) as string);
    expect(saved.hidden).toContain('dev');
    expect(saved.showRail).toBe(true);

    toggleNavItem('dev', true);
    expect(navLayout.value.hidden).not.toContain('dev');
  });

  it('moveNavItem 上/下移动，越界不动', () => {
    moveNavItem('office', -1);
    expect(navLayout.value.order.slice(0, 2)).toEqual(['office', 'tower']);
    moveNavItem('office', -1); // 已在顶部，无效
    expect(navLayout.value.order[0]).toBe('office');
    moveNavItem('tower', -1);
    expect(navLayout.value.order[0]).toBe('tower');
    moveNavItem('learning', 1); // 已在底部，无效
    expect(navLayout.value.order[navLayout.value.order.length - 1]).toBe('learning');
  });

  it('storage 脏数据回落默认值，旧布局迁移补新独立入口', () => {
    localStorage.setItem(KEY, '{bad json');
    _resetNavLayoutState();
    expect(navLayout.value).toEqual(defaultNavLayout());

    localStorage.setItem(KEY, JSON.stringify({ preset: 'nope', showRail: false, order: ['learning', 'ghost'], hidden: ['library', 'ghost'] }));
    _resetNavLayoutState();
    const l = navLayout.value;
    expect(l.preset).toBe('standard');
    expect(l.showRail).toBe(false);
    // 旧布局不含 tower/nebula/office → 迁移时按序补到最前，其余顺序保留
    expect(l.order.slice(0, 2)).toEqual(['tower', 'office']);
    expect(l.order[2]).toBe('learning');
    expect(l.order.length).toBe(NAV_RAIL_KEYS.length);
    expect(l.hidden).toEqual([]); // 非法 key 被剔除
  });

  it('resetNavLayout 恢复默认并写回 storage；setNavLayout 局部更新', () => {
    setNavLayout({ showRail: false });
    expect(navLayout.value.showRail).toBe(false);
    resetNavLayout();
    expect(navLayout.value).toEqual(defaultNavLayout());
    expect(JSON.parse(localStorage.getItem(KEY) as string).showRail).toBe(true);
  });
});

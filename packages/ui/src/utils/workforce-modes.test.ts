import { describe, expect, it } from 'vitest';
import { BUILD_MODE_DEFS } from '../generated/build-modes';
import {
  ALL_WORKFORCE_MODES,
  MOBILE_WORKFORCE_MODE_KEYS,
  getWorkforceModes,
} from './workforce-modes';
import catalog from '../../../../build/mobile.catalog.json';

describe('workforce-modes · 大楼楼层与真实模式唯一真相源', () => {
  it('22 个模式与 BUILD_MODE_DEFS 一一对应，路由/名称不漂移', () => {
    expect(ALL_WORKFORCE_MODES).toHaveLength(BUILD_MODE_DEFS.length);
    ALL_WORKFORCE_MODES.forEach((m, i) => {
      expect(m.key).toBe(BUILD_MODE_DEFS[i].key);
      expect(m.label).toBe(BUILD_MODE_DEFS[i].label);
      expect(m.route).toBe(BUILD_MODE_DEFS[i].route);
    });
  });

  it('22 张真实天体贴图一一对应，不重复不换色', () => {
    const textures = ALL_WORKFORCE_MODES.map((m) => m.texture);
    expect(new Set(textures).size).toBe(ALL_WORKFORCE_MODES.length);
  });

  it('标签 3-4 字且唯一，一眼可辨', () => {
    const shorts = ALL_WORKFORCE_MODES.map((m) => m.short);
    expect(new Set(shorts).size).toBe(ALL_WORKFORCE_MODES.length);
    for (const s of shorts) expect(s.length).toBeGreaterThanOrEqual(3);
    for (const s of shorts) expect(s.length).toBeLessThanOrEqual(4);
  });

  it('移动端白名单与 Android 正式发行清单完全一致', () => {
    expect([...MOBILE_WORKFORCE_MODE_KEYS].sort()).toEqual(
      [...catalog.profiles.default.modes].sort(),
    );
    expect(getWorkforceModes(true)).toHaveLength(7);
    expect(getWorkforceModes(false)).toHaveLength(22);
  });
});

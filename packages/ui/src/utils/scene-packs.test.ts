// 场景包分组唯一真相源测试（总方案 §三-A2 / §八-8 模式隔离要求，2027-01-02）
import { describe, it, expect } from 'vitest';
import { SCENE_PACKS, unpackedModes, packOfMode } from './scene-packs';
import { ALL_WORKFORCE_MODES } from './workforce-modes';

describe('scene-packs：场景包分组', () => {
  it('固定 5 个场景包（办公/开发/创作/电商/学习）', () => {
    expect(SCENE_PACKS.map((p) => p.key)).toEqual(['office', 'dev', 'creation', 'commerce', 'learning']);
    expect(SCENE_PACKS.map((p) => p.name)).toEqual(['办公', '开发', '创作', '电商', '学习']);
  });

  it('包内模式全部来自 ALL_WORKFORCE_MODES（无双源，路由不漂移）', () => {
    const known = new Set(ALL_WORKFORCE_MODES.map((m) => m.key));
    for (const pack of SCENE_PACKS) {
      for (const m of pack.modes) {
        expect(known.has(m.key), `${pack.key} 包内 ${m.key} 不在模式真相源`).toBe(true);
        expect(m.route.startsWith('/'), `${m.key} 路由必须来自真相源`).toBe(true);
      }
    }
  });

  it('场景包覆盖全部 22 模式（一个不丢，办公为主入口第一包）', () => {
    const packedCount = SCENE_PACKS.reduce((n, p) => n + p.modes.length, 0);
    expect(packedCount).toBe(ALL_WORKFORCE_MODES.length);
    expect(unpackedModes()).toEqual([]);
    expect(SCENE_PACKS[0].key).toBe('office');
    expect(SCENE_PACKS.flatMap((p) => p.modes.map((m) => m.key))).toContain('office');
  });

  it('每个包非空且模式无重复', () => {
    const seen = new Set<string>();
    for (const pack of SCENE_PACKS) {
      expect(pack.modes.length).toBeGreaterThan(0);
      for (const m of pack.modes) {
        expect(seen.has(m.key), `${m.key} 同时出现在多个包`).toBe(false);
        seen.add(m.key);
      }
    }
  });

  it('packOfMode 反查一致（Rail 高亮用）', () => {
    const first = SCENE_PACKS[0].modes[0];
    expect(packOfMode(first.key)?.key).toBe(SCENE_PACKS[0].key);
    expect(packOfMode('office')?.key).toBe('office');
  });
});

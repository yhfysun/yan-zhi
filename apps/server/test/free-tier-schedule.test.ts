// 免费源错峰调度守门（2026-12-31 方案 P4）。
//
// ★ 守门点：
//   ① freeTierRefillBoost 纯函数：只有「带数字 resetHour 的免费渠道」且处于刚补满窗口才 true；
//   ② orderPoolEntries 的 cost 路由确实接线了错峰 tie-break（源码级守门）；
//   ③ shared 侧 resetHour 数据契约（modelscope 每日 0 点刷新）。

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { freeTierRefillBoost } from '../src/services/free-tier-schedule.js';
import { findProviderPreset } from '@yan-zhi/shared';

describe('freeTierRefillBoost（错峰纯函数）', () => {
  it('modelscope（resetHour=0）在刚补满窗口内为 true', () => {
    expect(freeTierRefillBoost('modelscope', new Date(2026, 11, 31, 0, 30))).toBe(true);
    expect(freeTierRefillBoost('modelscope', new Date(2026, 11, 31, 1, 59))).toBe(true);
  });

  it('过了刚补满窗口为 false', () => {
    expect(freeTierRefillBoost('modelscope', new Date(2026, 11, 31, 5, 0))).toBe(false);
    expect(freeTierRefillBoost('modelscope', new Date(2026, 11, 31, 23, 0))).toBe(false);
  });

  it('长期额度渠道（无 resetHour）恒为 false', () => {
    expect(findProviderPreset('zhipu-bigmodel')?.freeTier?.resetHour ?? null).toBeNull();
    expect(freeTierRefillBoost('zhipu-bigmodel', new Date(2026, 11, 31, 0, 30))).toBe(false);
  });

  it('非免费渠道 / 未注册 preset 恒为 false', () => {
    expect(freeTierRefillBoost('deepseek', new Date(2026, 11, 31, 0, 30))).toBe(false);
    expect(freeTierRefillBoost('nonexistent', new Date())).toBe(false);
    expect(freeTierRefillBoost(null)).toBe(false);
    expect(freeTierRefillBoost(undefined)).toBe(false);
  });

  it('窗口边界可调（3 小时窗口在 03:30 仍算新鲜）', () => {
    expect(freeTierRefillBoost('modelscope', new Date(2026, 11, 31, 3, 30), 3)).toBe(true);
  });
});

describe('错峰 tie-break 接线守门', () => {
  it('orderPoolEntries 的 cost 路由调用 freeTierRefillBoost，且位于同价判定之后、健康度之前', () => {
    const src = readFileSync(resolve(__dirname, '../src/services/model-pools.ts'), 'utf8');
    expect(src).toContain("import { freeTierRefillBoost } from './free-tier-schedule.js'");
    const costBranch = src.match(/if \(routing === 'cost'\) \{[\s\S]*?\n  \}/)?.[0] || '';
    expect(costBranch).toContain('freeTierRefillBoost(platformPresetKey(db, entry.platformId)');
    // tie-break 顺序：cost 相等 → freeFresh → health → index
    const costIdx = costBranch.indexOf('a.cost !== b.cost');
    const freshIdx = costBranch.indexOf('a.freeFresh !== b.freeFresh');
    const healthIdx = costBranch.indexOf('b.health !== a.health');
    expect(costIdx).toBeGreaterThan(-1);
    expect(freshIdx).toBeGreaterThan(costIdx);
    expect(healthIdx).toBeGreaterThan(freshIdx);
  });

  it('冷却中的模型仍最先垫底（错峰不改故障转移契约）', () => {
    const src = readFileSync(resolve(__dirname, '../src/services/model-pools.ts'), 'utf8');
    const costBranch = src.match(/if \(routing === 'cost'\) \{[\s\S]*?\n  \}/)?.[0] || '';
    const coolingIdx = costBranch.indexOf('aCooling !== bCooling');
    expect(costBranch.indexOf('a.cost !== b.cost')).toBeGreaterThan(coolingIdx);
  });
});

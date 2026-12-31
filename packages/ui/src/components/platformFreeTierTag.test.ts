/**
 * 模型平台宫格「免费」标守门（2026-12-31 多渠道接入方案 P0）。
 *
 * ★ 官方免费 API 渠道在宫格卡上显示「免费」角标（tooltip 带额度说明与核验日期）；
 *   已添加态优先于免费标；订阅/网页渠道（无 freeTier 元数据）绝不显示免费标。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const UI_SRC = resolve(__dirname, '..');
const PRESET_GRID = readFileSync(resolve(UI_SRC, 'components/PlatformPresetGrid.vue'), 'utf8');

describe('模型平台宫格：官方免费额度「免费」标', () => {
  it('免费标仅在未添加且带 freeTier 元数据时显示，已添加态优先', () => {
    expect(PRESET_GRID).toContain('v-if="p.added" class="preset-added-tag"');
    expect(PRESET_GRID).toContain('v-else-if="p.freeTier" class="preset-free-tag"');
    // 分派链必须保持 added → freeTier → plus 的顺序
    const addedIdx = PRESET_GRID.indexOf('v-if="p.added"');
    const freeIdx = PRESET_GRID.indexOf('v-else-if="p.freeTier"');
    const plusIdx = PRESET_GRID.indexOf('v-else class="preset-plus"');
    expect(addedIdx).toBeGreaterThan(-1);
    expect(freeIdx).toBeGreaterThan(addedIdx);
    expect(plusIdx).toBeGreaterThan(freeIdx);
  });

  it('免费标 tooltip 带额度说明与核验日期（免责口径）', () => {
    expect(PRESET_GRID).toMatch(/preset-free-tag" :title="p\.freeTier\.note \+ '（' \+ p\.freeTier\.verifiedAt \+ ' 核验）'"/);
  });

  it('免费标为独立样式类，不复用已添加样式', () => {
    expect(PRESET_GRID).toContain('.preset-free-tag {');
    const addedRule = PRESET_GRID.match(/\.preset-added-tag \{[^}]*\}/)?.[0] || '';
    expect(addedRule).not.toBe('');
    expect(addedRule).not.toContain('free-tag');
  });
});

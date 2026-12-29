import { describe, expect, it } from 'vitest';
import { createSheetMetal } from './cadDocument';
import {
  computeCadSheetMetalFlatPattern,
  sheetMetalFlatPatternLabel,
} from './cadSheetMetal';

describe('钣金展开计算', () => {
  it('L 形翻边按 K 因子计算弯曲补偿和展开长度', () => {
    const feature = createSheetMetal({
      mode: 'L',
      widthMm: 60,
      baseLengthMm: 90,
      flangeHeightMm: 30,
      thicknessMm: 2,
      bendRadiusMm: 3,
    });
    const pattern = computeCadSheetMetalFlatPattern(feature);
    const allowance = (Math.PI / 2) * (3 + 0.5 * 2);
    expect(pattern.bendAllowanceMm).toBeCloseTo(allowance, 6);
    expect(pattern.lengthMm).toBeCloseTo(90 + (30 - 3 - 2) + allowance, 6);
    expect(pattern.bendLinesMm).toHaveLength(1);
    expect(pattern.areaMm2).toBeCloseTo(60 * pattern.lengthMm, 6);
    expect(sheetMetalFlatPatternLabel(pattern)).toContain('条折弯线');
  });

  it('U 形双边翻边生成两条折弯线，Z 形保持两处折弯', () => {
    const u = computeCadSheetMetalFlatPattern(createSheetMetal({ mode: 'U' }));
    const z = computeCadSheetMetalFlatPattern(createSheetMetal({ mode: 'Z' }));
    expect(u.flangeCount).toBe(2);
    expect(u.bendLinesMm).toHaveLength(2);
    expect(z.bendLinesMm).toHaveLength(2);
    expect(u.bendLinesMm[1]).toBeGreaterThan(u.bendLinesMm[0]);
  });

  it('K 因子限定在 0~0.5，非法尺寸被钳制为可计算值', () => {
    const feature = createSheetMetal({
      widthMm: 0,
      thicknessMm: 1000,
      bendRadiusMm: 1000,
    });
    const pattern = computeCadSheetMetalFlatPattern(feature, { kFactor: 5 });
    expect(pattern.kFactor).toBe(0.5);
    expect(pattern.thicknessMm).toBeGreaterThan(0);
    expect(Number.isFinite(pattern.lengthMm)).toBe(true);
  });
});

import type { CadSheetMetalFeature } from './cadDocument';

export interface CadSheetMetalFlatPattern {
  widthMm: number;
  lengthMm: number;
  thicknessMm: number;
  bendRadiusMm: number;
  kFactor: number;
  bendAllowanceMm: number;
  bendDeductionMm: number;
  bendLinesMm: number[];
  areaMm2: number;
  flangeCount: number;
}

/**
 * 90° 钣金展开的确定性计算。三维与展开图共用同一厚度、内半径和 K 因子，
 * 不是根据屏幕坐标另画一张示意图。
 */
export function computeCadSheetMetalFlatPattern(
  feature: CadSheetMetalFeature,
  options: { kFactor?: number } = {},
): CadSheetMetalFlatPattern {
  const kFactor = Math.min(0.5, Math.max(0, options.kFactor ?? 0.5));
  const width = Math.max(0.1, feature.widthMm);
  const base = Math.max(0.2, feature.baseLengthMm);
  const height = Math.max(0.2, feature.flangeHeightMm);
  const thickness = Math.min(
    Math.max(0.1, feature.thicknessMm),
    Math.min(base, height) / 2,
  );
  const radius = Math.min(
    Math.max(0.1, feature.bendRadiusMm),
    Math.min(base, height) / 2,
  );
  const bendAllowance = (Math.PI / 2) * (radius + kFactor * thickness);
  const bendDeduction = 2 * (radius + thickness) - bendAllowance;
  const flangeCount = feature.mode === 'L' ? 1 : 2;
  const straightFlange = Math.max(0, height - radius - thickness);
  const flangeExtension = straightFlange + bendAllowance;
  const length = base + flangeExtension * flangeCount;
  let bendLines: number[];
  if (feature.mode === 'L') {
    bendLines = [base];
  } else if (feature.mode === 'U') {
    bendLines = [flangeExtension, flangeExtension + base];
  } else {
    bendLines = [base, base + flangeExtension];
  }
  return {
    widthMm: width,
    lengthMm: length,
    thicknessMm: thickness,
    bendRadiusMm: radius,
    kFactor,
    bendAllowanceMm: bendAllowance,
    bendDeductionMm: bendDeduction,
    bendLinesMm: bendLines,
    areaMm2: width * length,
    flangeCount,
  };
}

export function sheetMetalFlatPatternLabel(pattern: CadSheetMetalFlatPattern): string {
  return `${pattern.widthMm.toFixed(1)} × ${pattern.lengthMm.toFixed(1)} mm · ${pattern.bendLinesMm.length} 条折弯线`;
}

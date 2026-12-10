import { describe, expect, it } from 'vitest';
import { calculateDesignSiteMetrics } from './design-site-metrics';

const baseInput = {
  plotWidthMm: 12000,
  plotDepthMm: 18000,
  buildingWidthMm: 9000,
  buildingDepthMm: 9500,
  landType: 'cultivated' as const,
  floors: 2,
  courtyard: {
    wallHeightMm: 1800,
    supportsParking: true,
    supportsFarmEquipment: true,
    supportsDrying: true,
    supportsVegetableGarden: true,
  },
};

describe('calculateDesignSiteMetrics', () => {
  it('calculates plot, building, courtyard and coverage from millimetre dimensions', () => {
    const result = calculateDesignSiteMetrics(baseInput);

    expect(result.plotAreaM2).toBe(216);
    expect(result.buildingFootprintM2).toBe(85.5);
    expect(result.courtyardAreaM2).toBe(130.5);
    expect(result.buildingCoveragePercent).toBe(39.6);
    expect(result.homesteadLimitM2).toBe(120);
    expect(result.homesteadExceeded).toBe(true);
    expect(result.buildingOutsidePlot).toBe(false);
  });

  it('flags a building footprint outside the plot and does not report a negative yard', () => {
    const result = calculateDesignSiteMetrics({
      ...baseInput,
      plotWidthMm: 6000,
      plotDepthMm: 9000,
      buildingWidthMm: 9600,
      buildingDepthMm: 9000,
    });

    expect(result.buildingOutsidePlot).toBe(true);
    expect(result.courtyardAreaM2).toBe(0);
  });
});

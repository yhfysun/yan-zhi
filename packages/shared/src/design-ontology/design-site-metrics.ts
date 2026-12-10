import type { JiangxiHomesteadLandType } from './jiangxi-rules';

export interface DesignCourtyardUse {
  wallHeightMm?: number;
  supportsParking?: boolean;
  supportsFarmEquipment?: boolean;
  supportsDrying?: boolean;
  supportsVegetableGarden?: boolean;
}

export interface DesignSiteInput {
  landType: JiangxiHomesteadLandType;
  plotWidthMm: number;
  plotDepthMm: number;
  buildingWidthMm: number;
  buildingDepthMm: number;
  floors?: number;
  courtyard?: DesignCourtyardUse;
}

export interface DesignSiteMetrics {
  plotAreaM2: number;
  buildingFootprintM2: number;
  buildingGrossFloorAreaM2: number;
  courtyardAreaM2: number;
  buildingCoveragePercent: number;
  homesteadLimitM2: number;
  homesteadExceeded: boolean;
  buildingOutsidePlot: boolean;
}

const HOMESTEAD_AREA_LIMIT_M2: Record<JiangxiHomesteadLandType, number> = {
  villageVacant: 180,
  cultivated: 120,
  wasteSlope: 240,
};

function areaM2(widthMm: number, depthMm: number): number {
  return Math.max(0, Math.round(((widthMm * depthMm) / 1_000_000) * 10) / 10);
}

export function calculateDesignSiteMetrics(input: DesignSiteInput): DesignSiteMetrics {
  const plotAreaM2 = areaM2(input.plotWidthMm, input.plotDepthMm);
  const buildingFootprintM2 = areaM2(input.buildingWidthMm, input.buildingDepthMm);
  const floors = Math.max(1, input.floors ?? 1);
  const buildingGrossFloorAreaM2 = Math.round(buildingFootprintM2 * floors * 10) / 10;
  const buildingOutsidePlot = input.buildingWidthMm > input.plotWidthMm || input.buildingDepthMm > input.plotDepthMm;
  const courtyardAreaM2 = buildingOutsidePlot ? 0 : Math.round((plotAreaM2 - buildingFootprintM2) * 10) / 10;
  const homesteadLimitM2 = HOMESTEAD_AREA_LIMIT_M2[input.landType];

  return {
    plotAreaM2,
    buildingFootprintM2,
    buildingGrossFloorAreaM2,
    courtyardAreaM2,
    buildingCoveragePercent: plotAreaM2 > 0 ? Math.round((buildingFootprintM2 / plotAreaM2) * 1000) / 10 : 0,
    homesteadLimitM2,
    homesteadExceeded: plotAreaM2 > homesteadLimitM2 + 1e-9,
    buildingOutsidePlot,
  };
}

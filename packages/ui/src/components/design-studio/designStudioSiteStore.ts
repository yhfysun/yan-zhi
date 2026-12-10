import { reactive } from 'vue';
import type { DesignSiteInput, JiangxiHomesteadLandType, SitePoint, SiteRect } from '@yan-zhi/shared';
import { calculateDesignSiteMetrics } from '@yan-zhi/shared';

export interface DesignSiteState {
  landType: JiangxiHomesteadLandType;
  plotWidthMm: number;
  plotDepthMm: number;
  outline?: SitePoint[];
  zoneRects?: Record<string, SiteRect>;
  buildingWidthMm: number;
  buildingDepthMm: number;
  floors: number;
  courtyard: {
    wallHeightMm: number;
    supportsParking: boolean;
    supportsFarmEquipment: boolean;
    supportsDrying: boolean;
    supportsVegetableGarden: boolean;
  };
}

const state = reactive<DesignSiteState>({
  landType: 'villageVacant',
  plotWidthMm: 17000,
  plotDepthMm: 10500,
  buildingWidthMm: 13600,
  buildingDepthMm: 8400,
  floors: 2,
  courtyard: {
    wallHeightMm: 1800,
    supportsParking: true,
    supportsFarmEquipment: true,
    supportsDrying: true,
    supportsVegetableGarden: true,
  },
});

export function designSiteState(): DesignSiteState {
  return state;
}

export function updateDesignSite(patch: Partial<Pick<DesignSiteState, 'landType' | 'plotWidthMm' | 'plotDepthMm'>>): void {
  if (patch.landType) state.landType = patch.landType;
  if (patch.plotWidthMm != null) {
    state.plotWidthMm = Math.max(1800, Math.round(patch.plotWidthMm));
    delete state.outline;
  }
  if (patch.plotDepthMm != null) {
    state.plotDepthMm = Math.max(1800, Math.round(patch.plotDepthMm));
    delete state.outline;
  }
}

export function setDesignSiteOutline(points: SitePoint[] | null): void {
  if (!points?.length) {
    delete state.outline;
    return;
  }
  state.outline = points.map((point) => ({
    x: Math.max(0, Math.min(state.plotWidthMm, Math.round(Number(point.x) || 0))),
    y: Math.max(0, Math.min(state.plotDepthMm, Math.round(Number(point.y) || 0))),
  }));
}

export function setDesignSiteZoneRect(zoneId: string, rect: SiteRect | null): void {
  if (!rect) {
    if (state.zoneRects) delete state.zoneRects[zoneId];
    return;
  }
  state.zoneRects ??= {};
  state.zoneRects[zoneId] = {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    w: Math.max(0, Math.round(rect.w)),
    h: Math.max(0, Math.round(rect.h)),
  };
}

export function updateCourtyardUse(
  key: keyof Pick<DesignSiteState['courtyard'], 'supportsParking' | 'supportsFarmEquipment' | 'supportsDrying' | 'supportsVegetableGarden'>,
  value: boolean,
): void {
  state.courtyard[key] = value;
}

export function setBuildingFootprint(widthMm: number, depthMm: number, floors: number): void {
  state.buildingWidthMm = Math.max(1800, Math.round(widthMm));
  state.buildingDepthMm = Math.max(1800, Math.round(depthMm));
  state.floors = Math.max(1, Math.round(floors));
}

export function designSiteInput(): DesignSiteInput {
  return {
    landType: state.landType,
    plotWidthMm: state.plotWidthMm,
    plotDepthMm: state.plotDepthMm,
    buildingWidthMm: state.buildingWidthMm,
    buildingDepthMm: state.buildingDepthMm,
    floors: state.floors,
    courtyard: { ...state.courtyard },
  };
}

export function designSiteMetrics() {
  const metrics = calculateDesignSiteMetrics(designSiteInput());
  if (!state.outline || state.outline.length < 3) return metrics;
  let doubled = 0;
  for (let index = 0; index < state.outline.length; index += 1) {
    const a = state.outline[index];
    const b = state.outline[(index + 1) % state.outline.length];
    doubled += a.x * b.y - b.x * a.y;
  }
  const plotAreaM2 = Math.round((Math.abs(doubled) / 2 / 1_000_000) * 10) / 10;
  const courtyardAreaM2 = Math.round(Math.max(0, plotAreaM2 - metrics.buildingFootprintM2) * 10) / 10;
  return {
    ...metrics,
    plotAreaM2,
    courtyardAreaM2,
    buildingCoveragePercent: plotAreaM2 > 0
      ? Math.round((metrics.buildingFootprintM2 / plotAreaM2) * 1000) / 10
      : 0,
    homesteadExceeded: plotAreaM2 > metrics.homesteadLimitM2 + 1e-9,
  };
}

export type DesignSiteSnapshot = DesignSiteState;

export function snapshotDesignSite(): DesignSiteSnapshot {
  return {
    ...state,
    ...(state.outline ? { outline: state.outline.map((point) => ({ ...point })) } : {}),
    ...(state.zoneRects ? {
      zoneRects: Object.fromEntries(
        Object.entries(state.zoneRects).map(([id, rect]) => [id, { ...rect }]),
      ),
    } : {}),
    courtyard: { ...state.courtyard },
  };
}

export function restoreDesignSite(snapshot?: DesignSiteSnapshot): void {
  if (!snapshot) {
    resetDesignSite();
    return;
  }
  state.landType = snapshot.landType;
  state.plotWidthMm = Math.max(1800, Math.round(snapshot.plotWidthMm));
  state.plotDepthMm = Math.max(1800, Math.round(snapshot.plotDepthMm));
  if (Array.isArray(snapshot.outline) && snapshot.outline.length >= 3) {
    state.outline = snapshot.outline.map((point) => ({ ...point }));
  } else {
    delete state.outline;
  }
  if (snapshot.zoneRects && typeof snapshot.zoneRects === 'object') {
    state.zoneRects = Object.fromEntries(
      Object.entries(snapshot.zoneRects).map(([id, rect]) => [id, { ...rect }]),
    );
  } else {
    delete state.zoneRects;
  }
  state.buildingWidthMm = Math.max(1800, Math.round(snapshot.buildingWidthMm));
  state.buildingDepthMm = Math.max(1800, Math.round(snapshot.buildingDepthMm));
  state.floors = Math.max(1, Math.round(snapshot.floors));
  state.courtyard = { ...state.courtyard, ...snapshot.courtyard };
}

export function resetDesignSite(): void {
  state.landType = 'villageVacant';
  state.plotWidthMm = 17000;
  state.plotDepthMm = 10500;
  delete state.outline;
  delete state.zoneRects;
  state.buildingWidthMm = 13600;
  state.buildingDepthMm = 8400;
  state.floors = 2;
  state.courtyard = {
    wallHeightMm: 1800,
    supportsParking: true,
    supportsFarmEquipment: true,
    supportsDrying: true,
    supportsVegetableGarden: true,
  };
}

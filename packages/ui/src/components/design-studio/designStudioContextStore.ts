import { reactive } from 'vue';
import type {
  DesignCompass,
  DesignGeocodeResult,
  DesignSiteContextInput,
} from '@yan-zhi/shared';
import { deriveDesignSiteContext } from '@yan-zhi/shared';

export interface DesignSiteContextState {
  latitude?: number;
  longitude?: number;
  address: string;
  /** 最近一次地址解析结果（来源与精度用于界面提示；解析失败时保持原值或为空） */
  geocode?: DesignGeocodeResult;
  climateZone?: 'coldWinter' | 'hotSummerColdWinter' | 'hotHumid' | 'unknown';
  environment: {
    floodRisk?: 'low' | 'medium' | 'high';
    noisyRoadSide?: DesignCompass;
    pollutionSide?: DesignCompass;
    waterSide?: DesignCompass;
    mountainSide?: DesignCompass;
    adjacentShadingSide?: DesignCompass;
    deadEndSide?: DesignCompass;
    powerLineSide?: DesignCompass;
  };
  doors: {
    mainEntranceOrientation?: DesignCompass;
    mainDoorFacesKitchen?: boolean;
    mainDoorFacesBathroom?: boolean;
    mainDoorAlignedWithLargeWindow?: boolean;
    toiletDoorFacesKitchenOrDining?: boolean;
    bedAgainstWindow?: boolean;
    bedFacesDoor?: boolean;
    beamAboveBed?: boolean;
  };
}

const state = reactive<DesignSiteContextState>({
  latitude: undefined,
  longitude: undefined,
  address: '',
  geocode: undefined,
  climateZone: undefined,
  environment: {},
  doors: {},
});

export function designSiteContextState(): DesignSiteContextState {
  return state;
}

/**
 * 局部更新。★ 经纬度只在 patch 显式带键时才覆盖：
 * 早期实现无条件重置，导致只勾选门/床观察项（toggleDoor）会把用户刚输入的坐标清空。
 */
export function updateDesignSiteContext(patch: Partial<DesignSiteContextState>): void {
  if (patch.address != null) state.address = patch.address;
  if ('latitude' in patch) {
    state.latitude = patch.latitude == null || !Number.isFinite(patch.latitude) ? undefined : patch.latitude;
  }
  if ('longitude' in patch) {
    state.longitude = patch.longitude == null || !Number.isFinite(patch.longitude) ? undefined : patch.longitude;
  }
  if ('geocode' in patch) state.geocode = patch.geocode;
  state.climateZone = patch.climateZone ?? state.climateZone;
  if (patch.environment) Object.assign(state.environment, patch.environment);
  if (patch.doors) Object.assign(state.doors, patch.doors);
}

/** 写入地址解析结果：坐标、来源与精度一起落库，供界面显示"精度到区县/仅省级" */
export function applyDesignGeocode(result: DesignGeocodeResult): void {
  updateDesignSiteContext({
    latitude: result.latitude,
    longitude: result.longitude,
    geocode: result,
  });
}

export function designSiteContextInput(): DesignSiteContextInput {
  return {
    latitude: state.latitude,
    longitude: state.longitude,
    address: state.address,
    hemisphere: undefined,
    climateZone: state.climateZone ?? 'unknown',
    environment: { ...state.environment },
    doors: { ...state.doors },
  };
}

export function designSiteContext() {
  return deriveDesignSiteContext(designSiteContextInput());
}

export type DesignSiteContextSnapshot = DesignSiteContextState;

export function snapshotDesignSiteContext(): DesignSiteContextSnapshot {
  return {
    ...state,
    geocode: state.geocode ? { ...state.geocode } : undefined,
    environment: { ...state.environment },
    doors: { ...state.doors },
  };
}

export function restoreDesignSiteContext(snapshot?: DesignSiteContextSnapshot): void {
  if (!snapshot) {
    resetDesignSiteContext();
    return;
  }
  state.address = snapshot.address ?? '';
  state.latitude = snapshot.latitude;
  state.longitude = snapshot.longitude;
  state.geocode = snapshot.geocode ? { ...snapshot.geocode } : undefined;
  state.climateZone = snapshot.climateZone;
  Object.assign(state.environment, snapshot.environment ?? {});
  Object.assign(state.doors, snapshot.doors ?? {});
}

export function resetDesignSiteContext(): void {
  state.latitude = undefined;
  state.longitude = undefined;
  state.address = '';
  state.geocode = undefined;
  state.climateZone = undefined;
  state.environment = {};
  state.doors = {};
}

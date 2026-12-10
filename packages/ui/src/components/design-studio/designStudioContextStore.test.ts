import { describe, expect, it } from 'vitest';
import {
  applyDesignGeocode,
  designSiteContext,
  designSiteContextState,
  resetDesignSiteContext,
  restoreDesignSiteContext,
  snapshotDesignSiteContext,
  updateDesignSiteContext,
} from './designStudioContextStore';

describe('design site context store', () => {
  it('derives Jiangxi climate guidance from an address label', () => {
    resetDesignSiteContext();
    updateDesignSiteContext({ address: '江西 赣州' });

    const result = designSiteContext();
    expect(result.source).toBe('address-label');
    expect(result.climate.zone).toBe('hotSummerColdWinter');
    expect(result.climate.solarOrientation).toBe('south');
  });

  it('round-trips coordinates, hazards and door observations', () => {
    resetDesignSiteContext();
    updateDesignSiteContext({
      latitude: 27.8,
      longitude: 114.9,
      address: '江西 赣州',
      environment: { floodRisk: 'high', noisyRoadSide: 'south' },
      doors: { mainDoorFacesKitchen: true },
    });
    const snap = snapshotDesignSiteContext();
    resetDesignSiteContext();
    restoreDesignSiteContext(snap);

    expect(designSiteContextState().latitude).toBe(27.8);
    expect(designSiteContextState().environment.floodRisk).toBe('high');
    expect(designSiteContext().findings.some((item) => item.id === 'CTX-FLOOD-01')).toBe(true);
    expect(designSiteContext().findings.some((item) => item.kind === 'folk-preference')).toBe(true);
    resetDesignSiteContext();
  });

  it('clears context when a legacy project has no context snapshot', () => {
    updateDesignSiteContext({ address: '江西 赣州' });
    restoreDesignSiteContext(undefined);

    expect(designSiteContext().source).toBe('unresolved');
    expect(designSiteContextState().address).toBe('');
  });

  it('只更新门/床观察项时不清空已输入的经纬度', () => {
    resetDesignSiteContext();
    updateDesignSiteContext({ latitude: 25.83, longitude: 114.93, address: '江西 赣州 南康' });
    updateDesignSiteContext({ doors: { mainDoorFacesKitchen: true } });

    expect(designSiteContextState().latitude).toBe(25.83);
    expect(designSiteContextState().longitude).toBe(114.93);
    expect(designSiteContextState().doors.mainDoorFacesKitchen).toBe(true);
    resetDesignSiteContext();
  });

  it('显式传 null 才清空经纬度', () => {
    resetDesignSiteContext();
    updateDesignSiteContext({ latitude: 25.83, longitude: 114.93 });
    updateDesignSiteContext({ latitude: undefined, longitude: undefined });

    expect(designSiteContextState().latitude).toBeUndefined();
    expect(designSiteContextState().longitude).toBeUndefined();
    resetDesignSiteContext();
  });

  it('写入地理编码结果并随快照往返', () => {
    resetDesignSiteContext();
    applyDesignGeocode({
      latitude: 25.83,
      longitude: 114.93,
      province: '江西省',
      city: '赣州市',
      district: '南康区',
      source: 'amap',
      precision: 'district',
    });
    const snap = snapshotDesignSiteContext();
    resetDesignSiteContext();
    restoreDesignSiteContext(snap);

    expect(designSiteContextState().latitude).toBe(25.83);
    expect(designSiteContextState().geocode).toMatchObject({ source: 'amap', precision: 'district' });
    expect(designSiteContext().source).toBe('coordinates');
    resetDesignSiteContext();
  });
});

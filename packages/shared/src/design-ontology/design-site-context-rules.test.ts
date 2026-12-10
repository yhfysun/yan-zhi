import { describe, expect, it } from 'vitest';
import { deriveDesignSiteContext, type DesignSiteContextInput } from './design-site-context-rules';

const baseInput: DesignSiteContextInput = {
  latitude: 25.8,
  longitude: 114.9,
  address: '江西 赣州',
  environment: {
    floodRisk: 'high',
    noisyRoadSide: 'south',
    pollutionSide: 'west',
    adjacentShadingSide: 'south',
    waterSide: 'east',
  },
  doors: {
    mainEntranceOrientation: 'south',
    mainDoorFacesKitchen: true,
    mainDoorAlignedWithLargeWindow: true,
    toiletDoorFacesKitchenOrDining: true,
    bedAgainstWindow: true,
    bedFacesDoor: true,
    beamAboveBed: true,
  },
};

describe('deriveDesignSiteContext', () => {
  it('derives a Jiangxi climate profile and solar orientation from coordinates', () => {
    const result = deriveDesignSiteContext(baseInput);

    expect(result.climate.hemisphere).toBe('north');
    expect(result.climate.zone).toBe('hotSummerColdWinter');
    expect(result.climate.solarOrientation).toBe('south');
    expect(result.climate.ventilation).toBe('crossVentilation');
    expect(result.climate.shading).toBe('externalShading');
    expect(result.findings.find((item) => item.id === 'CTX-CLIMATE-01')?.severity).toBe('pass');
  });

  it('can fall back to an address label when coordinates are absent', () => {
    const result = deriveDesignSiteContext({ ...baseInput, latitude: undefined, longitude: undefined });

    expect(result.source).toBe('address-label');
    expect(result.climate.zone).toBe('hotSummerColdWinter');
    expect(result.climate.solarOrientation).toBe('south');
  });

  it('warns about environmental hazards and keeps folk preferences separate', () => {
    const result = deriveDesignSiteContext(baseInput);

    expect(result.findings.find((item) => item.id === 'CTX-FLOOD-01')?.severity).toBe('warning');
    expect(result.findings.find((item) => item.id === 'CTX-NOISE-01')?.severity).toBe('warning');
    expect(result.findings.find((item) => item.id === 'CTX-POLLUTION-01')?.severity).toBe('warning');
    expect(result.findings.filter((item) => item.kind === 'folk-preference').length).toBeGreaterThan(0);
  });

  it('does not invent a climate profile when neither coordinates nor a known address label exist', () => {
    const result = deriveDesignSiteContext({
      address: '自定义备注',
      environment: {},
      doors: {},
    });

    expect(result.source).toBe('unresolved');
    expect(result.climate.zone).toBe('unknown');
    expect(result.findings.find((item) => item.id === 'CTX-CLIMATE-01')?.severity).toBe('warning');
  });
});

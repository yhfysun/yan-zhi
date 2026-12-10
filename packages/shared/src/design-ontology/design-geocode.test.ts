import { describe, expect, it } from 'vitest';
import {
  isDesignGeocodeResult,
  matchOfflineProvinceCentroid,
  normalizeDesignGeocodeResult,
} from './design-geocode';

describe('normalizeDesignGeocodeResult', () => {
  it('接受合法结果并裁掉空字符串字段', () => {
    const result = normalizeDesignGeocodeResult({
      latitude: 25.83,
      longitude: 114.93,
      country: '中国',
      province: ' 江西省 ',
      city: '',
      district: '南康区',
      source: 'amap',
      precision: 'district',
    });
    expect(result).toEqual({
      latitude: 25.83,
      longitude: 114.93,
      country: '中国',
      province: '江西省',
      city: undefined,
      district: '南康区',
      formattedAddress: undefined,
      source: 'amap',
      precision: 'district',
    });
    expect(isDesignGeocodeResult(result)).toBe(true);
  });

  it('坐标越界返回 null', () => {
    expect(normalizeDesignGeocodeResult({
      latitude: 91, longitude: 114, source: 'amap', precision: 'city',
    })).toBeNull();
    expect(normalizeDesignGeocodeResult({
      latitude: 25, longitude: -181, source: 'amap', precision: 'city',
    })).toBeNull();
  });

  it('缺 source 或 precision 非法返回 null', () => {
    expect(normalizeDesignGeocodeResult({ latitude: 25, longitude: 114, precision: 'city' })).toBeNull();
    expect(normalizeDesignGeocodeResult({ latitude: 25, longitude: 114, source: 'amap' })).toBeNull();
    expect(normalizeDesignGeocodeResult({
      latitude: 25, longitude: 114, source: 'baidu', precision: 'city',
    })).toBeNull();
    expect(normalizeDesignGeocodeResult({
      latitude: 25, longitude: 114, source: 'amap', precision: 'building',
    })).toBeNull();
  });

  it('非数字坐标返回 null', () => {
    expect(normalizeDesignGeocodeResult({
      latitude: 'abc', longitude: 114, source: 'amap', precision: 'city',
    })).toBeNull();
  });
});

describe('matchOfflineProvinceCentroid', () => {
  it('识别省份并标记为省级精度', () => {
    const hit = matchOfflineProvinceCentroid('江西省赣州市南康区');
    expect(hit?.province).toBe('江西');
    expect(hit?.source).toBe('offline');
    expect(hit?.precision).toBe('province');
    expect(hit?.latitude).toBeCloseTo(28.68, 2);
  });

  it('长省名优先，避免短前缀误配', () => {
    expect(matchOfflineProvinceCentroid('湖南长沙')?.province).toBe('湖南');
    expect(matchOfflineProvinceCentroid('海南三亚')?.province).toBe('海南');
  });

  it('识别不出省份时返回 null，不编造坐标', () => {
    expect(matchOfflineProvinceCentroid('某村自建地块')).toBeNull();
    expect(matchOfflineProvinceCentroid('   ')).toBeNull();
  });
});

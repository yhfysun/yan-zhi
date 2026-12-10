// 智造设计 · 地址地理编码结果的统一契约（服务端各 provider 与前端表单共用）。
//
// 约定（见 docs/智造设计-基地院子风水上下文-阶段交接-2026-12-08.md 第五节 1）：
//   - 结果必须带 source 与 precision，前端据此决定能否直接采信；
//   - 解析失败由调用方保留用户输入，本模块不做任何"猜一个坐标"的静默兜底；
//   - 离线省级中心点只作为最后兜底，source 固定为 'offline'、precision 固定为 'province'，
//     绝不能伪装成门牌级精度。

export type DesignGeocodeSource = 'amap' | 'tencent' | 'nominatim' | 'offline';

export type DesignGeocodePrecision =
  | 'country'
  | 'province'
  | 'city'
  | 'district'
  | 'street'
  | 'point';

export interface DesignGeocodeResult {
  latitude: number;
  longitude: number;
  country?: string;
  province?: string;
  city?: string;
  district?: string;
  formattedAddress?: string;
  /** 数据来源；offline 表示仅到省级近似中心点 */
  source: DesignGeocodeSource;
  precision: DesignGeocodePrecision;
}

export const DESIGN_GEOCODE_SOURCES: readonly DesignGeocodeSource[] = [
  'amap',
  'tencent',
  'nominatim',
  'offline',
];

export const DESIGN_GEOCODE_PRECISIONS: readonly DesignGeocodePrecision[] = [
  'country',
  'province',
  'city',
  'district',
  'street',
  'point',
];

const SOURCE_SET = new Set<string>(DESIGN_GEOCODE_SOURCES);
const PRECISION_SET = new Set<string>(DESIGN_GEOCODE_PRECISIONS);

function optionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text ? text : undefined;
}

function finiteNumber(value: unknown): number | null {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * 归一化并校验外部 provider 返回的原始结果。
 * 坐标越界、缺 source/precision 或枚举非法时返回 null，由调用方按"解析失败"处理。
 */
export function normalizeDesignGeocodeResult(value: unknown): DesignGeocodeResult | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;

  const latitude = finiteNumber(raw.latitude);
  const longitude = finiteNumber(raw.longitude);
  if (latitude == null || longitude == null) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;

  const source = typeof raw.source === 'string' ? raw.source : '';
  const precision = typeof raw.precision === 'string' ? raw.precision : '';
  if (!SOURCE_SET.has(source) || !PRECISION_SET.has(precision)) return null;

  return {
    latitude,
    longitude,
    country: optionalText(raw.country),
    province: optionalText(raw.province),
    city: optionalText(raw.city),
    district: optionalText(raw.district),
    formattedAddress: optionalText(raw.formattedAddress),
    source: source as DesignGeocodeSource,
    precision: precision as DesignGeocodePrecision,
  };
}

export function isDesignGeocodeResult(value: unknown): value is DesignGeocodeResult {
  return normalizeDesignGeocodeResult(value) != null;
}

interface OfflineProvinceCentroid {
  province: string;
  latitude: number;
  longitude: number;
}

/**
 * 省级近似中心点（兜底用）。坐标为省会/省域几何中心量级，仅用于气候分区与朝向推断，
 * 不代表具体地块位置；precision 恒为 'province'。
 */
const OFFLINE_PROVINCE_CENTROIDS: readonly OfflineProvinceCentroid[] = [
  { province: '北京', latitude: 39.9, longitude: 116.4 },
  { province: '天津', latitude: 39.12, longitude: 117.2 },
  { province: '河北', latitude: 38.04, longitude: 114.51 },
  { province: '山西', latitude: 37.87, longitude: 112.55 },
  { province: '内蒙古', latitude: 40.84, longitude: 111.75 },
  { province: '辽宁', latitude: 41.8, longitude: 123.43 },
  { province: '吉林', latitude: 43.82, longitude: 125.32 },
  { province: '黑龙江', latitude: 45.74, longitude: 126.53 },
  { province: '上海', latitude: 31.23, longitude: 121.47 },
  { province: '江苏', latitude: 32.06, longitude: 118.8 },
  { province: '浙江', latitude: 30.27, longitude: 120.15 },
  { province: '安徽', latitude: 31.82, longitude: 117.23 },
  { province: '福建', latitude: 26.07, longitude: 119.3 },
  { province: '江西', latitude: 28.68, longitude: 115.86 },
  { province: '山东', latitude: 36.65, longitude: 117.12 },
  { province: '河南', latitude: 34.75, longitude: 113.62 },
  { province: '湖北', latitude: 30.59, longitude: 114.31 },
  { province: '湖南', latitude: 28.23, longitude: 112.94 },
  { province: '广东', latitude: 23.13, longitude: 113.26 },
  { province: '广西', latitude: 22.82, longitude: 108.37 },
  { province: '海南', latitude: 20.03, longitude: 110.33 },
  { province: '重庆', latitude: 29.56, longitude: 106.55 },
  { province: '四川', latitude: 30.57, longitude: 104.07 },
  { province: '贵州', latitude: 26.65, longitude: 106.63 },
  { province: '云南', latitude: 25.04, longitude: 102.71 },
  { province: '西藏', latitude: 29.65, longitude: 91.11 },
  { province: '陕西', latitude: 34.34, longitude: 108.94 },
  { province: '甘肃', latitude: 36.06, longitude: 103.83 },
  { province: '青海', latitude: 36.62, longitude: 101.78 },
  { province: '宁夏', latitude: 38.49, longitude: 106.23 },
  { province: '新疆', latitude: 43.79, longitude: 87.62 },
  { province: '台湾', latitude: 25.03, longitude: 121.57 },
  { province: '香港', latitude: 22.32, longitude: 114.17 },
  { province: '澳门', latitude: 22.2, longitude: 113.54 },
];

/**
 * 离线兜底：地址里能识别出省级行政区时返回该省近似中心点。
 * 识别不出返回 null —— 宁可报"未解析"，也不要给出无出处的坐标。
 */
export function matchOfflineProvinceCentroid(address: string): DesignGeocodeResult | null {
  const label = (address || '').trim();
  if (!label) return null;
  // 长名优先，避免"湖南/海南"之类的短前缀误配
  const hit = [...OFFLINE_PROVINCE_CENTROIDS]
    .sort((a, b) => b.province.length - a.province.length)
    .find((item) => label.includes(item.province));
  if (!hit) return null;
  return {
    latitude: hit.latitude,
    longitude: hit.longitude,
    country: '中国',
    province: hit.province,
    source: 'offline',
    precision: 'province',
  };
}

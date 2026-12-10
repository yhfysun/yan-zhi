// 智造设计 · 地址地理编码服务（服务端代理，前端不持有任何第三方 Key）。
//
// 设计取舍：
//   - provider 可插拔：高德 → 腾讯 → Nominatim → 离线省级中心点；前两个需要 Key，未配置即跳过。
//   - 全部走 Node 内置 fetch + AbortSignal.timeout；URL 由本文件常量拼装，不接受调用方传入域名（避免 SSRF）。
//   - 成功结果落 SQLite `design_geocode_cache`，TTL 由读取侧判断，不做后台清理。
//   - 解析失败如实返回 code，绝不静默编造坐标；离线兜底固定 source='offline' + precision='province'。
//
// 环境变量：
//   YZ_GEOCODE_AMAP_KEY      高德 Web 服务 Key（可选，优先级最高）
//   YZ_GEOCODE_TENCENT_KEY   腾讯位置服务 Key（可选，优先级最高）
//   YZ_GEOCODE_NOMINATIM     '0' 关闭 Nominatim（默认启用）
//   YZ_GEOCODE_OFFLINE       '0' 关闭离线省级兜底（默认启用）
//
// Key 存储：环境变量优先；否则读 app_config 里的 AES-256-GCM 密文（utils/crypto.ts，
// 主密钥与 data.db 同目录、机器绑定）。任何接口都不回显明文，只回显来源。

import { db } from '../db.js';
import { decrypt, encrypt } from '../utils/crypto.js';
import {
  matchOfflineProvinceCentroid,
  normalizeDesignGeocodeResult,
  type DesignGeocodeResult,
  type DesignGeocodePrecision,
} from '@yan-zhi/shared';

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_ADDRESS_LENGTH = 200;

const AMAP_HOST = 'restapi.amap.com';
const TENCENT_HOST = 'apis.map.qq.com';
const NOMINATIM_HOST = 'nominatim.openstreetmap.org';
const ALLOWED_HOSTS = new Set([AMAP_HOST, TENCENT_HOST, NOMINATIM_HOST]);

export type DesignGeocodeProvider = 'amap' | 'tencent' | 'nominatim' | 'offline';

export type DesignGeocodeErrorCode =
  | 'GEOCODE_INVALID_ADDRESS'
  | 'GEOCODE_NOT_FOUND'
  | 'GEOCODE_UNAVAILABLE';

export interface DesignGeocodeAttempt {
  provider: DesignGeocodeProvider;
  ok: boolean;
  message?: string;
}

export interface DesignGeocodeOutcome {
  result?: DesignGeocodeResult;
  code?: DesignGeocodeErrorCode;
  message?: string;
  fromCache?: boolean;
  attempts: DesignGeocodeAttempt[];
}

export interface DesignGeocodeProviderStatus {
  provider: DesignGeocodeProvider;
  configured: boolean;
  /** Key 来源：env / db / none（nominatim、offline 不需要 Key） */
  keySource?: 'env' | 'db' | 'none';
  note?: string;
}

type KeyedProvider = 'amap' | 'tencent';

const KEY_CONFIG_KEYS: Record<KeyedProvider, string> = {
  amap: 'design_geocode_amap_key_enc',
  tencent: 'design_geocode_tencent_key_enc',
};

const ENV_KEYS: Record<KeyedProvider, string> = {
  amap: 'YZ_GEOCODE_AMAP_KEY',
  tencent: 'YZ_GEOCODE_TENCENT_KEY',
};

/** 解密结果进程内缓存（避免每次解析都走一次 AES） */
const decryptedKeyCache = new Map<KeyedProvider, string | null>();

function envFlag(name: string, defaultOn: boolean): boolean {
  const raw = process.env[name];
  if (raw == null || raw === '') return defaultOn;
  return raw !== '0' && raw.toLowerCase() !== 'false';
}

function readStoredKey(provider: KeyedProvider): string | null {
  if (decryptedKeyCache.has(provider)) return decryptedKeyCache.get(provider) ?? null;
  let value: string | null = null;
  try {
    const row = db
      .prepare('SELECT value FROM app_config WHERE key = ?')
      .get(KEY_CONFIG_KEYS[provider]) as { value?: string } | undefined;
    if (row?.value) value = decrypt(row.value).trim() || null;
  } catch {
    // 密文损坏或主密钥不匹配：按"未配置"处理，界面提示重填，绝不静默用错 Key
    value = null;
  }
  decryptedKeyCache.set(provider, value);
  return value;
}

/** 取 Key：环境变量优先，其次 DB 密文 */
function providerKey(provider: KeyedProvider): string {
  const fromEnv = (process.env[ENV_KEYS[provider]] || '').trim();
  if (fromEnv) return fromEnv;
  return readStoredKey(provider) ?? '';
}

function keySource(provider: KeyedProvider): 'env' | 'db' | 'none' {
  if ((process.env[ENV_KEYS[provider]] || '').trim()) return 'env';
  return readStoredKey(provider) ? 'db' : 'none';
}

/** 写入 Key（加密落 app_config）；传空串等同清除 */
export function setGeocodeKey(provider: KeyedProvider, plainKey: string): void {
  const value = (plainKey || '').trim();
  if (!value) {
    clearGeocodeKey(provider);
    return;
  }
  db.prepare(
    'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run(KEY_CONFIG_KEYS[provider], encrypt(value), Date.now());
  decryptedKeyCache.set(provider, value);
}

export function clearGeocodeKey(provider: KeyedProvider): void {
  db.prepare('DELETE FROM app_config WHERE key = ?').run(KEY_CONFIG_KEYS[provider]);
  decryptedKeyCache.set(provider, null);
}

export function isKeyedGeocodeProvider(value: unknown): value is KeyedProvider {
  return value === 'amap' || value === 'tencent';
}

function amapKey(): string {
  return providerKey('amap');
}

function tencentKey(): string {
  return providerKey('tencent');
}

/** 当前可用的 provider 清单（给前端显示"能不能解析"）；只回显来源，不回显 Key 本身 */
export function geocodeProviderStatus(): DesignGeocodeProviderStatus[] {
  const amapSource = keySource('amap');
  const tencentSource = keySource('tencent');
  return [
    {
      provider: 'amap',
      configured: amapSource !== 'none',
      keySource: amapSource,
      note: amapSource === 'none' ? '未配置 Key（环境变量 YZ_GEOCODE_AMAP_KEY 或界面设置）' : undefined,
    },
    {
      provider: 'tencent',
      configured: tencentSource !== 'none',
      keySource: tencentSource,
      note: tencentSource === 'none' ? '未配置 Key（环境变量 YZ_GEOCODE_TENCENT_KEY 或界面设置）' : undefined,
    },
    {
      provider: 'nominatim',
      configured: envFlag('YZ_GEOCODE_NOMINATIM', true),
      keySource: 'none',
      note: 'OpenStreetMap 公共接口，限流严格，仅作免 Key 兜底',
    },
    {
      provider: 'offline',
      configured: envFlag('YZ_GEOCODE_OFFLINE', true),
      keySource: 'none',
      note: '仅省级近似中心点，precision=province',
    },
  ];
}

function normalizeAddress(address: string): string {
  return address.replace(/\s+/g, ' ').trim();
}

function cacheKey(address: string): string {
  return normalizeAddress(address).toLowerCase();
}

function readCache(address: string): DesignGeocodeResult | null {
  try {
    const row = db
      .prepare('SELECT result_json, cached_at FROM design_geocode_cache WHERE address_key = ?')
      .get(cacheKey(address)) as { result_json: string; cached_at: number } | undefined;
    if (!row) return null;
    if (Date.now() - row.cached_at > CACHE_TTL_MS) return null;
    return normalizeDesignGeocodeResult(JSON.parse(row.result_json));
  } catch {
    return null;
  }
}

function writeCache(address: string, result: DesignGeocodeResult): void {
  try {
    db.prepare(
      `INSERT INTO design_geocode_cache (address_key, result_json, cached_at)
       VALUES (?, ?, ?)
       ON CONFLICT(address_key) DO UPDATE SET result_json = excluded.result_json, cached_at = excluded.cached_at`,
    ).run(cacheKey(address), JSON.stringify(result), Date.now());
  } catch {
    /* 缓存写失败不影响本次结果 */
  }
}

export function clearGeocodeCache(): void {
  try {
    db.prepare('DELETE FROM design_geocode_cache').run();
  } catch {
    /* 表不存在时忽略 */
  }
}

async function fetchJson(url: URL, headers: Record<string, string> = {}): Promise<unknown> {
  if (!ALLOWED_HOSTS.has(url.hostname)) {
    throw new Error(`拒绝访问未白名单主机：${url.hostname}`);
  }
  const res = await fetch(url, {
    headers: { Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const CN_LEVEL_PRECISION: Record<string, DesignGeocodePrecision> = {
  国家: 'country',
  省: 'province',
  市: 'city',
  城市: 'city',
  区县: 'district',
  区: 'district',
  街道: 'street',
  乡镇: 'street',
  村庄: 'street',
  门牌号: 'point',
  兴趣点: 'point',
  POI: 'point',
  道路: 'street',
};

const NOMINATIM_TYPE_PRECISION: Record<string, DesignGeocodePrecision> = {
  country: 'country',
  state: 'province',
  region: 'province',
  province: 'province',
  city: 'city',
  municipality: 'city',
  town: 'city',
  village: 'city',
  county: 'district',
  district: 'district',
  suburb: 'street',
  neighbourhood: 'street',
  road: 'street',
  building: 'point',
  house: 'point',
  amenity: 'point',
};

/** 级别字段无法识别时，按实际拿到的行政区层级推断，不假装比数据更精确 */
function precisionFromAdmin(fields: {
  district?: string;
  city?: string;
  province?: string;
  country?: string;
}): DesignGeocodePrecision {
  if (fields.district) return 'district';
  if (fields.city) return 'city';
  if (fields.province) return 'province';
  return 'country';
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

async function geocodeViaAmap(address: string): Promise<DesignGeocodeResult | null> {
  const url = new URL('https://restapi.amap.com/v3/geocode/geo');
  url.searchParams.set('key', amapKey());
  url.searchParams.set('address', address);
  url.searchParams.set('output', 'JSON');

  const payload = (await fetchJson(url)) as Record<string, unknown>;
  if (payload.status !== '1') {
    throw new Error(`高德返回 ${String(payload.info || '未知错误')}`);
  }
  const list = Array.isArray(payload.geocodes) ? payload.geocodes : [];
  const first = list[0] as Record<string, unknown> | undefined;
  if (!first) return null;

  const location = typeof first.location === 'string' ? first.location.split(',') : [];
  const longitude = Number(location[0]);
  const latitude = Number(location[1]);
  const admin = {
    country: text(first.country),
    province: text(first.province),
    city: text(first.city),
    district: text(first.district),
  };
  const level = typeof first.level === 'string' ? first.level.trim() : '';
  return normalizeDesignGeocodeResult({
    latitude,
    longitude,
    ...admin,
    formattedAddress: text(first.formatted_address),
    source: 'amap',
    precision: CN_LEVEL_PRECISION[level] ?? precisionFromAdmin(admin),
  });
}

async function geocodeViaTencent(address: string): Promise<DesignGeocodeResult | null> {
  const url = new URL('https://apis.map.qq.com/ws/geocoder/v1/');
  url.searchParams.set('key', tencentKey());
  url.searchParams.set('address', address);

  const payload = (await fetchJson(url)) as Record<string, unknown>;
  if (Number(payload.status) !== 0) {
    throw new Error(`腾讯位置服务返回 ${String(payload.message || payload.status)}`);
  }
  const result = payload.result as Record<string, unknown> | undefined;
  const location = result?.location as Record<string, unknown> | undefined;
  if (!result || !location) return null;

  const components = (result.address_components ?? {}) as Record<string, unknown>;
  const admin = {
    country: text(components.nation),
    province: text(components.province),
    city: text(components.city),
    district: text(components.district),
  };
  const level = typeof result.level === 'string' ? result.level.trim() : '';
  return normalizeDesignGeocodeResult({
    latitude: Number(location.lat),
    longitude: Number(location.lng),
    ...admin,
    formattedAddress: text(result.title) ?? text(result.address),
    source: 'tencent',
    precision: CN_LEVEL_PRECISION[level] ?? precisionFromAdmin(admin),
  });
}

async function geocodeViaNominatim(address: string): Promise<DesignGeocodeResult | null> {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('limit', '1');
  url.searchParams.set('q', address);

  const payload = await fetchJson(url, {
    'User-Agent': 'yan-zhi-design-studio/1.0 (local desktop app)',
    'Accept-Language': 'zh-CN,zh;q=0.9',
  });
  const list = Array.isArray(payload) ? payload : [];
  const first = list[0] as Record<string, unknown> | undefined;
  if (!first) return null;

  const detail = (first.address ?? {}) as Record<string, unknown>;
  const admin = {
    country: text(detail.country),
    province: text(detail.state) ?? text(detail.region),
    city: text(detail.city) ?? text(detail.town) ?? text(detail.village) ?? text(detail.municipality),
    district: text(detail.county) ?? text(detail.city_district) ?? text(detail.district),
  };
  const addresstype = typeof first.addresstype === 'string' ? first.addresstype : '';
  return normalizeDesignGeocodeResult({
    latitude: Number(first.lat),
    longitude: Number(first.lon),
    ...admin,
    formattedAddress: text(first.display_name),
    source: 'nominatim',
    precision: NOMINATIM_TYPE_PRECISION[addresstype] ?? precisionFromAdmin(admin),
  });
}

type RemoteProvider = {
  provider: DesignGeocodeProvider;
  configured: boolean;
  run: (address: string) => Promise<DesignGeocodeResult | null>;
};

/**
 * 解析地址为坐标。
 * 失败时返回 code，不抛异常：调用方（路由）据此保留用户输入并给出可读提示。
 */
export async function geocodeAddress(rawAddress: string): Promise<DesignGeocodeOutcome> {
  const attempts: DesignGeocodeAttempt[] = [];
  const address = normalizeAddress(typeof rawAddress === 'string' ? rawAddress : '');
  if (!address) {
    return {
      code: 'GEOCODE_INVALID_ADDRESS',
      message: '地址不能为空',
      attempts,
    };
  }
  if (address.length > MAX_ADDRESS_LENGTH) {
    return {
      code: 'GEOCODE_INVALID_ADDRESS',
      message: `地址长度不能超过 ${MAX_ADDRESS_LENGTH} 个字符`,
      attempts,
    };
  }

  const cached = readCache(address);
  if (cached) {
    return { result: cached, fromCache: true, attempts: [{ provider: cached.source, ok: true, message: '命中缓存' }] };
  }

  const providers: RemoteProvider[] = [
    { provider: 'amap', configured: !!amapKey(), run: geocodeViaAmap },
    { provider: 'tencent', configured: !!tencentKey(), run: geocodeViaTencent },
    { provider: 'nominatim', configured: envFlag('YZ_GEOCODE_NOMINATIM', true), run: geocodeViaNominatim },
  ];

  let sawNoMatch = false;
  let sawFailure = false;

  for (const item of providers) {
    if (!item.configured) continue;
    try {
      const result = await item.run(address);
      if (result) {
        attempts.push({ provider: item.provider, ok: true });
        writeCache(address, result);
        return { result, attempts };
      }
      sawNoMatch = true;
      attempts.push({ provider: item.provider, ok: false, message: '未匹配到地址' });
    } catch (error) {
      sawFailure = true;
      attempts.push({
        provider: item.provider,
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (envFlag('YZ_GEOCODE_OFFLINE', true)) {
    const offline = matchOfflineProvinceCentroid(address);
    if (offline) {
      attempts.push({ provider: 'offline', ok: true, message: '仅省级近似中心点' });
      // 离线结果精度低，不写缓存，避免污染后续真实解析
      return { result: offline, attempts };
    }
  }

  if (sawNoMatch && !sawFailure) {
    return {
      code: 'GEOCODE_NOT_FOUND',
      message: '没有解析到这个地址，请补充省市区或直接输入经纬度',
      attempts,
    };
  }
  return {
    code: 'GEOCODE_UNAVAILABLE',
    message: '地理编码服务不可用：可在环境变量配置 YZ_GEOCODE_AMAP_KEY / YZ_GEOCODE_TENCENT_KEY，或直接输入经纬度',
    attempts,
  };
}

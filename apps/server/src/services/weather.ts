import { v4 as uuid } from 'uuid';
import { db } from '../db.js';
import { createAppNotification } from './wellbeing-notifications.js';

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const IP_GEOLOCATION_URLS = ['https://ipwho.is/', 'https://ipapi.co/json/'];
const REVERSE_GEOCODE_URL = 'https://api.bigdatacloud.net/data/reverse-geocode-client';
const NOMINATIM_REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse';
const FETCH_TIMEOUT_MS = 9000;
const FORECAST_CACHE_MS = 10 * 60_000;
const GEO_CACHE_MS = 24 * 60 * 60_000;
const NETWORK_LOCATION_CACHE_MS = 30 * 60_000;
const REVERSE_GEO_CACHE_MS = 7 * 24 * 60 * 60_000;
const MAX_LOCATIONS = 8;

let ready = false;
let geoCaches: Map<string, { at: number; items: GeoResult[] }> = new Map();
let networkLocationCache: { at: number; location: GeoResult } | null = null;
const reverseGeoCaches: Map<string, { at: number; location: GeoResult }> = new Map();

function ensureSchema(): void {
  if (ready) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS weather_location (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      geo_key TEXT NOT NULL,
      name TEXT NOT NULL,
      admin1 TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'auto',
      is_primary INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_weather_location_user_geo
      ON weather_location(user_id, geo_key);
    CREATE INDEX IF NOT EXISTS idx_weather_location_user
      ON weather_location(user_id, is_primary DESC, created_at ASC);
    CREATE TABLE IF NOT EXISTS weather_snapshot (
      location_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_weather_snapshot_user
      ON weather_snapshot(user_id);
  `);
  ready = true;
}

export interface GeoResult {
  name: string;
  admin1: string;
  country: string;
  latitude: number;
  longitude: number;
  timezone: string;
}

export interface WeatherLocation extends GeoResult {
  id: string;
  isPrimary: boolean;
}

export interface WeatherCondition {
  label: string;
  icon: 'sunny' | 'partly-cloudy' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'storm';
}

export interface WeatherCurrent {
  time: string;
  temperature: number;
  apparentTemperature: number | null;
  humidity: number | null;
  windSpeed: number | null;
  precipitation: number | null;
  weatherCode: number;
  condition: WeatherCondition;
  isDay: boolean;
}

export interface WeatherHourly {
  time: string;
  temperature: number;
  apparentTemperature: number | null;
  precipitationProbability: number | null;
  weatherCode: number;
  condition: WeatherCondition;
}

export interface WeatherDaily {
  date: string;
  temperatureMax: number;
  temperatureMin: number;
  weatherCode: number;
  condition: WeatherCondition;
  precipitationProbabilityMax: number | null;
  sunrise: string;
  sunset: string;
  windSpeedMax: number | null;
}

export interface WeatherPayload {
  location: WeatherLocation;
  current: WeatherCurrent;
  hourly: WeatherHourly[];
  daily: WeatherDaily[];
  fetchedAt: number;
  timezone: string;
  stale?: boolean;
}

interface WeatherAlertDraft {
  kind: 'cool' | 'warm' | 'rain';
  title: string;
  body: string;
  dedupeKey: string;
}

function round1(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 10) / 10;
}

function round0(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export function decodeWeatherCode(code: number): WeatherCondition {
  const c = Number(code) || 0;
  if (c === 0) return { label: '晴', icon: 'sunny' };
  if (c === 1 || c === 2) return { label: '多云', icon: 'partly-cloudy' };
  if (c === 3) return { label: '阴', icon: 'cloudy' };
  if (c === 45 || c === 48) return { label: '雾', icon: 'fog' };
  if (c >= 51 && c <= 57) return { label: '毛毛雨', icon: 'rain' };
  if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return { label: '雨', icon: 'rain' };
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { label: '雪', icon: 'snow' };
  if (c >= 95) return { label: '雷雨', icon: 'storm' };
  return { label: '多云', icon: 'cloudy' };
}

async function fetchJson(url: string, extraHeaders: Record<string, string> = {}): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        'user-agent': 'YanZhi-Client/0.1 weather',
        ...extraHeaders,
      },
    });
    if (!response.ok) throw new Error(`天气服务返回 ${response.status}`);
    return await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('天气服务响应超时');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function rowToLocation(row: any): WeatherLocation {
  return {
    id: row.id,
    name: row.name,
    admin1: row.admin1 || '',
    country: row.country || '',
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    timezone: row.timezone || 'auto',
    isPrimary: Number(row.is_primary) === 1,
  };
}

function geoKeyOf(latitude: number, longitude: number): string {
  return `${Number(latitude).toFixed(4)},${Number(longitude).toFixed(4)}`;
}

function cleanText(value: unknown, max = 60): string {
  return String(value ?? '').trim().slice(0, max);
}

function validCoordinate(latitude: unknown, longitude: unknown): [number, number] | null {
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return [lat, lon];
}

function makeGeoResult(
  raw: Partial<GeoResult>,
  latitude: number,
  longitude: number,
): GeoResult | null {
  const name = cleanText(raw.name);
  const coords = validCoordinate(latitude, longitude);
  if (!name || !coords) return null;
  return {
    name,
    admin1: cleanText(raw.admin1),
    country: cleanText(raw.country),
    latitude: coords[0],
    longitude: coords[1],
    timezone: cleanText(raw.timezone, 80) || 'auto',
  };
}

export function parseIpWhoLocation(data: any): GeoResult | null {
  if (!data || data.success === false) return null;
  return makeGeoResult(
    {
      name: data.city || data.region || data.country,
      admin1: data.region,
      country: data.country,
      timezone: data.timezone?.id || data.timezone,
    },
    data.latitude,
    data.longitude,
  );
}

export function parseIpApiLocation(data: any): GeoResult | null {
  if (!data || data.error) return null;
  return makeGeoResult(
    {
      name: data.city || data.region || data.country_name,
      admin1: data.region,
      country: data.country_name,
      timezone: data.timezone,
    },
    data.latitude,
    data.longitude,
  );
}

export function parseBigDataCloudLocation(
  data: any,
  latitude: number,
  longitude: number,
): GeoResult | null {
  if (!data) return null;
  return makeGeoResult(
    {
      name: data.city || data.locality || data.principalSubdivision || data.countryName,
      admin1: data.principalSubdivision || data.principalSubdivisionCode,
      country: data.countryName || data.countryCode,
      timezone: data.timeZone?.ianaTimeId || data.timezone,
    },
    latitude,
    longitude,
  );
}

export function parseNominatimLocation(
  data: any,
  latitude: number,
  longitude: number,
): GeoResult | null {
  const address = data?.address || {};
  return makeGeoResult(
    {
      name: address.city || address.town || address.village || address.municipality
        || address.county || address.state || address.country,
      admin1: address.state || address.region || address.county,
      country: address.country,
      timezone: 'auto',
    },
    latitude,
    longitude,
  );
}

/**
 * 按当前公网出口识别大致城市，不需要浏览器定位授权。
 * 两个提供方依次降级，结果在内存中缓存，避免每次打开页面都请求外部服务。
 */
export async function detectNetworkLocation(): Promise<GeoResult> {
  if (networkLocationCache && Date.now() - networkLocationCache.at < NETWORK_LOCATION_CACHE_MS) {
    return networkLocationCache.location;
  }
  let lastError: unknown = null;
  for (const url of IP_GEOLOCATION_URLS) {
    try {
      const data = await fetchJson(url);
      let location = url.includes('ipwho.is')
        ? parseIpWhoLocation(data)
        : parseIpApiLocation(data);
      if (location) {
        // IP 提供方常返回英文城市名；再按坐标反查一次本地化名称，失败则保留原结果。
        try {
          location = await resolveWeatherLocationByCoords(location.latitude, location.longitude);
        } catch { /* 保留网络定位提供方的城市名 */ }
        networkLocationCache = { at: Date.now(), location };
        return location;
      }
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError instanceof Error) throw lastError;
  throw new Error('网络定位暂时不可用，请手动添加城市');
}

/** 把设备授权取得的经纬度反查为城市名；不把客户端坐标当城市名直接展示。 */
export async function resolveWeatherLocationByCoords(
  latitude: number,
  longitude: number,
): Promise<GeoResult> {
  const coords = validCoordinate(latitude, longitude);
  if (!coords) throw new Error('定位坐标无效');
  const cacheKey = `${coords[0].toFixed(3)},${coords[1].toFixed(3)}`;
  const cached = reverseGeoCaches.get(cacheKey);
  if (cached && Date.now() - cached.at < REVERSE_GEO_CACHE_MS) return cached.location;

  let lastError: unknown = null;
  try {
    const query = new URLSearchParams({
      latitude: String(coords[0]),
      longitude: String(coords[1]),
      localityLanguage: 'zh',
    });
    const data = await fetchJson(`${REVERSE_GEOCODE_URL}?${query.toString()}`);
    const location = parseBigDataCloudLocation(data, coords[0], coords[1]);
    if (location) {
      reverseGeoCaches.set(cacheKey, { at: Date.now(), location });
      return location;
    }
  } catch (error) {
    lastError = error;
  }

  try {
    const query = new URLSearchParams({
      format: 'jsonv2',
      lat: String(coords[0]),
      lon: String(coords[1]),
      zoom: '10',
      'accept-language': 'zh-CN',
    });
    const data = await fetchJson(`${NOMINATIM_REVERSE_URL}?${query.toString()}`, {
      'user-agent': 'YanZhi-Client/0.1 (desktop weather lookup)',
    });
    const location = parseNominatimLocation(data, coords[0], coords[1]);
    if (location) {
      reverseGeoCaches.set(cacheKey, { at: Date.now(), location });
      return location;
    }
  } catch (error) {
    lastError = error;
  }

  if (lastError instanceof Error) throw lastError;
  throw new Error('未能识别当前位置，请手动选择城市');
}

export async function searchWeatherLocations(query: string): Promise<GeoResult[]> {
  const q = String(query || '').trim().slice(0, 60);
  if (q.length < 1) return [];
  const cacheKey = q.toLowerCase();
  const cached = geoCaches.get(cacheKey);
  if (cached && Date.now() - cached.at < GEO_CACHE_MS) return cached.items;

  const url = `${GEOCODING_URL}?${new URLSearchParams({
    name: q,
    count: '8',
    language: 'zh',
    format: 'json',
  }).toString()}`;
  const data = await fetchJson(url);
  const items: GeoResult[] = (Array.isArray(data?.results) ? data.results : [])
    .map((item: any): GeoResult | null => {
      const latitude = Number(item?.latitude);
      const longitude = Number(item?.longitude);
      const name = String(item?.name || '').trim();
      if (!name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
      return {
        name: name.slice(0, 60),
        admin1: String(item?.admin1 || '').slice(0, 60),
        country: String(item?.country || '').slice(0, 60),
        latitude,
        longitude,
        timezone: String(item?.timezone || 'auto').slice(0, 80),
      };
    })
    .filter(Boolean) as GeoResult[];

  geoCaches.set(cacheKey, { at: Date.now(), items });
  if (geoCaches.size > 200) {
    const now = Date.now();
    for (const [key, value] of geoCaches) {
      if (now - value.at >= GEO_CACHE_MS) geoCaches.delete(key);
    }
  }
  return items;
}

export function listWeatherLocations(userId: string): WeatherLocation[] {
  ensureSchema();
  const rows = db.prepare(
    `SELECT * FROM weather_location
      WHERE user_id = ?
      ORDER BY is_primary DESC, created_at ASC`,
  ).all(userId) as any[];
  return rows.map(rowToLocation);
}

export function addWeatherLocation(
  userId: string,
  input: Partial<GeoResult> & { isPrimary?: boolean },
): WeatherLocation {
  ensureSchema();
  const name = String(input.name || '').trim().slice(0, 60);
  const latitude = Number(input.latitude);
  const longitude = Number(input.longitude);
  if (!name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error('城市信息不完整');
  }
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Error('城市坐标无效');
  }
  const geoKey = geoKeyOf(latitude, longitude);
  const existing = db.prepare(
    'SELECT * FROM weather_location WHERE user_id = ? AND geo_key = ?',
  ).get(userId, geoKey) as any;
  if (existing) {
    if (input.isPrimary) setPrimaryWeatherLocation(userId, existing.id);
    return rowToLocation(existing);
  }
  const count = Number((db.prepare(
    'SELECT COUNT(*) AS c FROM weather_location WHERE user_id = ?',
  ).get(userId) as { c: number }).c || 0);
  if (count >= MAX_LOCATIONS) throw new Error(`最多关注 ${MAX_LOCATIONS} 个城市`);
  const id = uuid();
  const now = Date.now();
  const makePrimary = count === 0 || input.isPrimary === true;
  const save = db.transaction(() => {
    if (makePrimary) {
      db.prepare('UPDATE weather_location SET is_primary = 0, updated_at = ? WHERE user_id = ?')
        .run(now, userId);
    }
    db.prepare(
      `INSERT INTO weather_location
        (id, user_id, geo_key, name, admin1, country, latitude, longitude, timezone, is_primary, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      userId,
      geoKey,
      name,
      String(input.admin1 || '').trim().slice(0, 60),
      String(input.country || '').trim().slice(0, 60),
      latitude,
      longitude,
      String(input.timezone || 'auto').trim().slice(0, 80) || 'auto',
      makePrimary ? 1 : 0,
      now,
      now,
    );
  });
  save();
  return listWeatherLocations(userId).find((item) => item.id === id)!;
}

export function setPrimaryWeatherLocation(userId: string, locationId: string): boolean {
  ensureSchema();
  const exists = db.prepare(
    'SELECT id FROM weather_location WHERE id = ? AND user_id = ?',
  ).get(locationId, userId);
  if (!exists) return false;
  const now = Date.now();
  const update = db.transaction(() => {
    db.prepare('UPDATE weather_location SET is_primary = 0, updated_at = ? WHERE user_id = ?')
      .run(now, userId);
    db.prepare('UPDATE weather_location SET is_primary = 1, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(now, locationId, userId);
  });
  update();
  return true;
}

export function removeWeatherLocation(userId: string, locationId: string): boolean {
  ensureSchema();
  const row = db.prepare(
    'SELECT * FROM weather_location WHERE id = ? AND user_id = ?',
  ).get(locationId, userId) as any;
  if (!row) return false;
  const remove = db.transaction(() => {
    db.prepare('DELETE FROM weather_snapshot WHERE user_id = ? AND location_id = ?')
      .run(userId, locationId);
    db.prepare('DELETE FROM weather_location WHERE user_id = ? AND id = ?')
      .run(userId, locationId);
    if (Number(row.is_primary) === 1) {
      const next = db.prepare(
        'SELECT id FROM weather_location WHERE user_id = ? ORDER BY created_at ASC LIMIT 1',
      ).get(userId) as { id?: string } | undefined;
      if (next?.id) {
        db.prepare('UPDATE weather_location SET is_primary = 1, updated_at = ? WHERE id = ? AND user_id = ?')
          .run(Date.now(), next.id, userId);
      }
    }
  });
  remove();
  return true;
}

function parseForecast(location: WeatherLocation, data: any, fetchedAt: number): WeatherPayload {
  const current = data?.current || {};
  const weatherCode = Number(current.weather_code) || 0;
  const isDay = Number(current.is_day) !== 0;
  const currentTime = String(current.time || '');
  const hourlyTimes = Array.isArray(data?.hourly?.time) ? data.hourly.time : [];
  const currentHour = currentTime.slice(0, 13);
  const hourly: WeatherHourly[] = [];
  for (let i = 0; i < hourlyTimes.length; i += 1) {
    const time = String(hourlyTimes[i] || '');
    if (currentHour && time.slice(0, 13) < currentHour) continue;
    const code = Number(data?.hourly?.weather_code?.[i]) || 0;
    hourly.push({
      time,
      temperature: round0(data?.hourly?.temperature_2m?.[i]),
      apparentTemperature: round1(data?.hourly?.apparent_temperature?.[i]),
      precipitationProbability: round1(data?.hourly?.precipitation_probability?.[i]),
      weatherCode: code,
      condition: decodeWeatherCode(code),
    });
    if (hourly.length >= 24) break;
  }

  const dailyTimes = Array.isArray(data?.daily?.time) ? data.daily.time : [];
  const daily: WeatherDaily[] = dailyTimes.slice(0, 7).map((dateRaw: unknown, i: number) => {
    const code = Number(data?.daily?.weather_code?.[i]) || 0;
    return {
      date: String(dateRaw || ''),
      temperatureMax: round0(data?.daily?.temperature_2m_max?.[i]),
      temperatureMin: round0(data?.daily?.temperature_2m_min?.[i]),
      weatherCode: code,
      condition: decodeWeatherCode(code),
      precipitationProbabilityMax: round1(data?.daily?.precipitation_probability_max?.[i]),
      sunrise: String(data?.daily?.sunrise?.[i] || ''),
      sunset: String(data?.daily?.sunset?.[i] || ''),
      windSpeedMax: round1(data?.daily?.wind_speed_10m_max?.[i]),
    };
  });

  if (!currentTime || !daily.length) throw new Error('天气数据格式异常');
  return {
    location: { ...location, timezone: String(data?.timezone || location.timezone || 'auto') },
    current: {
      time: currentTime,
      temperature: round0(current.temperature_2m),
      apparentTemperature: round1(current.apparent_temperature),
      humidity: round1(current.relative_humidity_2m),
      windSpeed: round1(current.wind_speed_10m),
      precipitation: round1(current.precipitation),
      weatherCode,
      condition: decodeWeatherCode(weatherCode),
      isDay,
    },
    hourly,
    daily,
    fetchedAt,
    timezone: String(data?.timezone || location.timezone || 'auto'),
  };
}

function readSnapshot(locationId: string): WeatherPayload | null {
  ensureSchema();
  const row = db.prepare(
    'SELECT payload_json FROM weather_snapshot WHERE location_id = ?',
  ).get(locationId) as { payload_json?: string } | undefined;
  if (!row?.payload_json) return null;
  try {
    return JSON.parse(row.payload_json) as WeatherPayload;
  } catch {
    return null;
  }
}

function saveSnapshot(userId: string, payload: WeatherPayload): void {
  ensureSchema();
  db.prepare(
    `INSERT INTO weather_snapshot (location_id, user_id, fetched_at, payload_json)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(location_id) DO UPDATE SET
       user_id = excluded.user_id,
       fetched_at = excluded.fetched_at,
       payload_json = excluded.payload_json`,
  ).run(payload.location.id, userId, payload.fetchedAt, JSON.stringify(payload));
}

async function loadForecast(
  userId: string,
  location: WeatherLocation,
  options: { force?: boolean } = {},
): Promise<{ payload: WeatherPayload; previous: WeatherPayload | null; cached: boolean }> {
  const previous = readSnapshot(location.id);
  if (
    !options.force
    && previous
    && Date.now() - Number(previous.fetchedAt || 0) < FORECAST_CACHE_MS
  ) {
    return { payload: previous, previous: null, cached: true };
  }

  const url = `${FORECAST_URL}?${new URLSearchParams({
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    current: [
      'temperature_2m',
      'apparent_temperature',
      'is_day',
      'precipitation',
      'weather_code',
      'relative_humidity_2m',
      'wind_speed_10m',
    ].join(','),
    hourly: [
      'temperature_2m',
      'apparent_temperature',
      'precipitation_probability',
      'weather_code',
    ].join(','),
    daily: [
      'weather_code',
      'temperature_2m_max',
      'temperature_2m_min',
      'sunrise',
      'sunset',
      'precipitation_probability_max',
      'wind_speed_10m_max',
    ].join(','),
    timezone: 'auto',
    forecast_days: '7',
  }).toString()}`;

  try {
    const raw = await fetchJson(url);
    const payload = parseForecast(location, raw, Date.now());
    saveSnapshot(userId, payload);
    return { payload, previous, cached: false };
  } catch (error) {
    if (previous) {
      return {
        payload: { ...previous, stale: true },
        previous: null,
        cached: true,
      };
    }
    throw error;
  }
}

export async function getWeatherOverview(
  userId: string,
  locationId?: string,
  options: { force?: boolean } = {},
): Promise<WeatherPayload> {
  const locations = listWeatherLocations(userId);
  const location = locationId
    ? locations.find((item) => item.id === locationId)
    : locations[0];
  if (!location) throw new Error('请先添加关注城市');
  const result = await loadForecast(userId, location, options);
  return result.payload;
}

export function deriveWeatherAlerts(
  previous: WeatherPayload | null,
  next: WeatherPayload,
): WeatherAlertDraft[] {
  const city = next.location.name || '当地';
  const today = next.daily[0];
  const tomorrow = next.daily[1];
  if (!today) return [];
  const dayKey = today.date || next.current.time.slice(0, 10);
  const locationKey = next.location.id;
  const alerts: WeatherAlertDraft[] = [];

  const previousToday = previous?.daily?.find((day) => day.date === today.date) || null;
  if (previousToday) {
    const highDelta = round0(today.temperatureMax - previousToday.temperatureMax);
    const lowDelta = round0(today.temperatureMin - previousToday.temperatureMin);
    const delta = Math.abs(highDelta) >= Math.abs(lowDelta) ? highDelta : lowDelta;
    if (Math.abs(delta) >= 5) {
      const warming = delta > 0;
      alerts.push({
        kind: warming ? 'warm' : 'cool',
        title: `${city}${warming ? '升温' : '降温'}提醒`,
        body: warming
          ? `今天最高温预报升至 ${today.temperatureMax}°C，比上次高 ${Math.abs(delta)}°C。`
          : `今天最低温预报降至 ${today.temperatureMin}°C，比上次低 ${Math.abs(delta)}°C。`,
        dedupeKey: `weather:${locationKey}:${dayKey}:trend:${warming ? 'warm' : 'cool'}`,
      });
    }
  }

  if (!alerts.length && tomorrow) {
    const lowDelta = round0(tomorrow.temperatureMin - today.temperatureMin);
    const highDelta = round0(tomorrow.temperatureMax - today.temperatureMax);
    if (lowDelta <= -6) {
      alerts.push({
        kind: 'cool',
        title: `${city}降温提醒`,
        body: `明天最低温 ${tomorrow.temperatureMin}°C，比今天低 ${Math.abs(lowDelta)}°C。`,
        dedupeKey: `weather:${locationKey}:${dayKey}:tomorrow-cool`,
      });
    } else if (highDelta >= 6) {
      alerts.push({
        kind: 'warm',
        title: `${city}升温提醒`,
        body: `明天最高温 ${tomorrow.temperatureMax}°C，比今天高 ${Math.abs(highDelta)}°C。`,
        dedupeKey: `weather:${locationKey}:${dayKey}:tomorrow-warm`,
      });
    }
  }

  if (!alerts.length) {
    const candidate = tomorrow && (tomorrow.precipitationProbabilityMax || 0) >= 60
      ? { label: '明天', day: tomorrow }
      : (today.precipitationProbabilityMax || 0) >= 70
        ? { label: '今天', day: today }
        : null;
    if (candidate) {
      const prevProb = previous?.daily?.find((day) => day.date === candidate.day.date)
        ?.precipitationProbabilityMax ?? 0;
      const nextProb = candidate.day.precipitationProbabilityMax || 0;
      if (nextProb >= 60 && nextProb - prevProb >= 25) {
        alerts.push({
          kind: 'rain',
          title: `${city}降雨提醒`,
          body: `${candidate.label}降水概率 ${Math.round(nextProb)}%，出门带伞。`,
          dedupeKey: `weather:${locationKey}:${candidate.day.date}:rain`,
        });
      }
    }
  }

  return alerts;
}

export async function checkWeatherAlerts(
  userId: string,
  options: { force?: boolean } = {},
): Promise<{
  checkedAt: number;
  alerts: ReturnType<typeof createAppNotification>[];
  failed: Array<{ locationId: string; error: string }>;
}> {
  const locations = listWeatherLocations(userId);
  const alerts: ReturnType<typeof createAppNotification>[] = [];
  const failed: Array<{ locationId: string; error: string }> = [];
  const checkedAt = Date.now();
  for (const location of locations) {
    try {
      const result = await loadForecast(userId, location, options);
      if (result.cached) {
        if (result.payload.stale) {
          failed.push({ locationId: location.id, error: '天气服务暂时不可用' });
        }
        continue;
      }
      for (const draft of deriveWeatherAlerts(result.previous, result.payload)) {
        const notification = createAppNotification(userId, {
          kind: 'weather',
          title: draft.title,
          body: draft.body,
          at: result.payload.fetchedAt,
          actionRoute: '/efficiency',
          actionQuery: { tab: 'calendar', weather: '1', city: location.id },
          dedupeKey: draft.dedupeKey,
          metadata: {
            city: location.name,
            temperature: result.payload.current.temperature,
            alertKind: draft.kind,
          },
        });
        if (notification) alerts.push(notification);
      }
    } catch (error) {
      failed.push({
        locationId: location.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { checkedAt, alerts, failed };
}

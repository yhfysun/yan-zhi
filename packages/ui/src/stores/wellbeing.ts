import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { api } from '../api/client';
import { useAuthStore } from './auth';

export type AppNotificationKind = 'weather' | 'break' | 'system';

export interface AppNotification {
  id: string;
  kind: AppNotificationKind;
  title: string;
  body: string;
  at: number;
  readAt: number | null;
  actionRoute: string;
  actionQuery: Record<string, string>;
  metadata: Record<string, unknown>;
}

export interface WellbeingPreferences {
  enabled: boolean;
  remindAfterMinutes: number;
  breakMinutes: number;
  aiVariety: boolean;
  timeCategories: Array<{ key: string; label: string; color: string }>;
}

export interface WeatherLocation {
  id: string;
  name: string;
  admin1: string;
  country: string;
  latitude: number;
  longitude: number;
  timezone: string;
  isPrimary: boolean;
}

const DEFAULT_PREFERENCES: WellbeingPreferences = {
  enabled: true,
  remindAfterMinutes: 55,
  breakMinutes: 5,
  aiVariety: false,
  timeCategories: [],
};

function unwrapData<T>(response: unknown): T | null {
  if (!response || typeof response !== 'object') return null;
  if ('data' in response) return ((response as { data?: T }).data ?? null);
  return null;
}

function errorOf(response: unknown): string {
  if (response && typeof response === 'object' && 'error' in response) {
    return String((response as { error?: unknown }).error || '');
  }
  return '';
}

export const useWellbeingStore = defineStore('wellbeing', () => {
  const notifications = ref<AppNotification[]>([]);
  const unreadCount = ref(0);
  const preferences = ref<WellbeingPreferences>({ ...DEFAULT_PREFERENCES });
  const locations = ref<WeatherLocation[]>([]);
  const selectedLocationId = ref('');
  const lastError = ref('');
  const loadedIdentity = ref('');
  const locating = ref(false);
  const locateError = ref('');
  const locateSource = ref<'' | 'network' | 'device'>('');
  const autoLocateAttempted = ref('');

  const auth = useAuthStore();
  const identity = computed(() => auth.user?.id || '');
  const selectedLocation = computed(() => (
    locations.value.find((item) => item.id === selectedLocationId.value)
    || locations.value.find((item) => item.isPrimary)
    || locations.value[0]
    || null
  ));

  function selectedStorageKey(): string {
    return `yz:weather:selected:${identity.value || 'local'}`;
  }

  function readSelectedLocationId(): string {
    try {
      return localStorage.getItem(selectedStorageKey()) || '';
    } catch {
      return '';
    }
  }

  function writeSelectedLocationId(id: string): void {
    try {
      if (id) localStorage.setItem(selectedStorageKey(), id);
      else localStorage.removeItem(selectedStorageKey());
    } catch { /* 隐私模式 */ }
  }

  function reconcileSelectedLocation(preferredId = ''): void {
    const available = new Set(locations.value.map((item) => item.id));
    const remembered = readSelectedLocationId();
    const preferred = preferredId && available.has(preferredId) ? preferredId : '';
    const next = preferred || (available.has(remembered) ? remembered : '')
      || locations.value.find((item) => item.isPrimary)?.id
      || locations.value[0]?.id
      || '';
    selectedLocationId.value = next;
    writeSelectedLocationId(next);
  }

  async function refreshNotifications(): Promise<void> {
    const response = await api.get<{ ok: boolean; data: { items: AppNotification[]; unreadCount: number } }>(
      '/wellbeing/notifications?limit=40',
    );
    const data = unwrapData<{ items: AppNotification[]; unreadCount: number }>(response);
    if (!data) {
      lastError.value = errorOf(response);
      return;
    }
    notifications.value = Array.isArray(data.items) ? data.items : [];
    unreadCount.value = Math.max(0, Number(data.unreadCount) || 0);
    lastError.value = '';
  }

  async function loadPreferences(): Promise<void> {
    const response = await api.get<{ ok: boolean; data: WellbeingPreferences }>('/wellbeing/preferences');
    const data = unwrapData<WellbeingPreferences>(response);
    if (data) {
      preferences.value = { ...DEFAULT_PREFERENCES, ...data };
    }
  }

  async function savePreferences(patch: Partial<WellbeingPreferences>): Promise<WellbeingPreferences> {
    preferences.value = { ...preferences.value, ...patch };
    const response = await api.put<{ ok: boolean; data: WellbeingPreferences }>(
      '/wellbeing/preferences',
      preferences.value,
    );
    const data = unwrapData<WellbeingPreferences>(response);
    if (data) {
      preferences.value = { ...DEFAULT_PREFERENCES, ...data };
      return preferences.value;
    }
    lastError.value = errorOf(response);
    return preferences.value;
  }

  async function loadLocations(): Promise<void> {
    const response = await api.get<{ ok: boolean; data: { items: WeatherLocation[] } }>(
      '/wellbeing/weather/locations',
    );
    const data = unwrapData<{ items: WeatherLocation[] }>(response);
    if (!data) {
      lastError.value = errorOf(response);
      return;
    }
    locations.value = Array.isArray(data.items) ? data.items : [];
    reconcileSelectedLocation(selectedLocationId.value);
  }

  function devicePosition(): Promise<GeolocationPosition> {
    return new Promise((resolve, reject) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        reject(new Error('当前环境不支持系统定位'));
        return;
      }
      navigator.geolocation.getCurrentPosition(resolve, (error) => {
        if (error.code === 1) reject(new Error('未获得位置授权'));
        else if (error.code === 2) reject(new Error('暂时无法取得当前位置'));
        else if (error.code === 3) reject(new Error('系统定位超时'));
        else reject(new Error('系统定位失败'));
      }, {
        enableHighAccuracy: false,
        timeout: 9000,
        maximumAge: 10 * 60_000,
      });
    });
  }

  async function ensureLoaded(force = false): Promise<boolean> {
    if (!identity.value) return false;
    if (!force && loadedIdentity.value === identity.value) return true;
    await Promise.all([refreshNotifications(), loadPreferences(), loadLocations()]);
    loadedIdentity.value = identity.value;
    if (!locations.value.length && autoLocateAttempted.value !== identity.value) {
      autoLocateAttempted.value = identity.value;
      void locateAndAdd(false);
    }
    return true;
  }

  function reset(): void {
    notifications.value = [];
    unreadCount.value = 0;
    preferences.value = { ...DEFAULT_PREFERENCES };
    locations.value = [];
    selectedLocationId.value = '';
    lastError.value = '';
    loadedIdentity.value = '';
    locating.value = false;
    locateError.value = '';
    locateSource.value = '';
    autoLocateAttempted.value = '';
  }

  async function markRead(id: string): Promise<void> {
    const item = notifications.value.find((entry) => entry.id === id);
    if (!item || item.readAt) return;
    const now = Date.now();
    item.readAt = now;
    unreadCount.value = Math.max(0, unreadCount.value - 1);
    const response = await api.post<{ ok: boolean; data: { unreadCount: number } }>(
      `/wellbeing/notifications/${encodeURIComponent(id)}/read`,
      {},
    );
    const data = unwrapData<{ unreadCount: number }>(response);
    if (data) unreadCount.value = Math.max(0, Number(data.unreadCount) || 0);
  }

  async function markAllRead(): Promise<void> {
    if (!unreadCount.value) return;
    const now = Date.now();
    notifications.value = notifications.value.map((item) => ({ ...item, readAt: item.readAt || now }));
    unreadCount.value = 0;
    const response = await api.post('/wellbeing/notifications/read-all', {});
    if (errorOf(response)) await refreshNotifications();
  }

  async function checkWeather(force = false): Promise<AppNotification[]> {
    if (!identity.value) return [];
    const response = await api.post<{
      ok: boolean;
      data: { alerts: AppNotification[]; failed?: unknown[] };
    }>('/wellbeing/weather/check', { force });
    const data = unwrapData<{ alerts: AppNotification[]; failed?: unknown[] }>(response);
    if (!data) {
      lastError.value = errorOf(response);
      return [];
    }
    const alerts = Array.isArray(data.alerts) ? data.alerts : [];
    if (alerts.length) await refreshNotifications();
    return alerts;
  }

  async function createBreakReminder(input: {
    sessionId: string;
    cycle: number;
    activeMinutes: number;
  }): Promise<AppNotification | null> {
    const response = await api.post<{ ok: boolean; data: { item: AppNotification | null } }>(
      '/wellbeing/break-reminder',
      input,
    );
    const data = unwrapData<{ item: AppNotification | null }>(response);
    const item = data?.item || null;
    if (item) {
      notifications.value = [item, ...notifications.value.filter((entry) => entry.id !== item.id)]
        .slice(0, 40);
      unreadCount.value += 1;
    }
    return item;
  }

  function selectLocation(id: string): void {
    if (!locations.value.some((item) => item.id === id)) return;
    selectedLocationId.value = id;
    writeSelectedLocationId(id);
  }

  async function addLocation(payload: Omit<WeatherLocation, 'id' | 'isPrimary'>): Promise<WeatherLocation | null> {
    const response = await api.post<{
      ok: boolean;
      data: { item: WeatherLocation; items: WeatherLocation[] };
    }>('/wellbeing/weather/locations', payload);
    const data = unwrapData<{ item: WeatherLocation; items: WeatherLocation[] }>(response);
    if (!data?.item) {
      lastError.value = errorOf(response);
      return null;
    }
    locations.value = Array.isArray(data.items) ? data.items : [...locations.value, data.item];
    selectLocation(data.item.id);
    return data.item;
  }

  /**
   * 自动定位默认走网络出口，不弹系统授权；用户点击定位时才使用设备坐标。
   * 设备定位被拒绝或失败时会自动退回到网络定位。
   */
  async function locateAndAdd(useDevice = false): Promise<WeatherLocation | null> {
    if (!identity.value) return null;
    if (locating.value) return selectedLocation.value;
    locating.value = true;
    locateError.value = '';
    locateSource.value = '';
    let endpoint = '/wellbeing/weather/locate';
    try {
      if (useDevice) {
        try {
          const position = await devicePosition();
          const params = new URLSearchParams({
            lat: position.coords.latitude.toFixed(5),
            lon: position.coords.longitude.toFixed(5),
          });
          endpoint = `/wellbeing/weather/locate?${params.toString()}`;
        } catch (error) {
          locateError.value = error instanceof Error ? error.message : '系统定位失败';
        }
      }

      let response = await api.get<{
        ok: boolean;
        data: { location: Omit<WeatherLocation, 'id' | 'isPrimary'>; source: 'network' | 'device' };
      }>(endpoint);
      let data = unwrapData<{
        location: Omit<WeatherLocation, 'id' | 'isPrimary'>;
        source: 'network' | 'device';
      }>(response);
      if (!data && endpoint !== '/wellbeing/weather/locate') {
        response = await api.get<{
          ok: boolean;
          data: { location: Omit<WeatherLocation, 'id' | 'isPrimary'>; source: 'network' | 'device' };
        }>('/wellbeing/weather/locate');
        data = unwrapData<{
          location: Omit<WeatherLocation, 'id' | 'isPrimary'>;
          source: 'network' | 'device';
        }>(response);
      }
      if (!data?.location) {
        locateError.value = errorOf(response) || '暂时无法获取当前位置';
        return null;
      }
      const added = await addLocation(data.location);
      if (!added) {
        locateError.value = lastError.value || '定位结果保存失败';
        return null;
      }
      locateSource.value = endpoint.includes('lat=') && data.source === 'device' ? 'device' : 'network';
      locateError.value = '';
      return added;
    } catch (error) {
      locateError.value = error instanceof Error ? error.message : '定位失败';
      return null;
    } finally {
      locating.value = false;
    }
  }

  async function removeLocation(id: string): Promise<boolean> {
    const response = await api.delete<{ ok: boolean; data: { items: WeatherLocation[] } }>(
      `/wellbeing/weather/locations/${encodeURIComponent(id)}`,
    );
    const data = unwrapData<{ items: WeatherLocation[] }>(response);
    if (!data) {
      lastError.value = errorOf(response);
      return false;
    }
    locations.value = Array.isArray(data.items) ? data.items : [];
    reconcileSelectedLocation();
    return true;
  }

  async function setPrimaryLocation(id: string): Promise<void> {
    const response = await api.patch<{ ok: boolean; data: { items: WeatherLocation[] } }>(
      `/wellbeing/weather/locations/${encodeURIComponent(id)}`,
      {},
    );
    const data = unwrapData<{ items: WeatherLocation[] }>(response);
    if (data?.items) locations.value = data.items;
  }

  return {
    notifications,
    unreadCount,
    preferences,
    locations,
    selectedLocationId,
    selectedLocation,
    lastError,
    locating,
    locateError,
    locateSource,
    ensureLoaded,
    refreshNotifications,
    loadPreferences,
    savePreferences,
    loadLocations,
    reset,
    markRead,
    markAllRead,
    checkWeather,
    createBreakReminder,
    selectLocation,
    addLocation,
    locateAndAdd,
    removeLocation,
    setPrimaryLocation,
  };
});

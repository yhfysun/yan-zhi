<template>
  <section ref="rootRef" class="weather-card" :class="{ 'is-compact': compact }" aria-label="天气">
    <button v-if="compact" type="button" class="weather-compact-line" @click="emit('open-calendar')">
      <MapPin :size="14" class="weather-compact-pin" />
      <span class="weather-compact-city">{{ selectedLocation?.name || '当前位置' }}</span>
      <template v-if="payload">
        <component :is="weatherIcon(payload.current.condition.icon, payload.current.isDay)" :size="18" class="weather-compact-icon" />
        <strong>{{ payload.current.temperature }}°</strong>
        <span class="weather-compact-condition">{{ payload.current.condition.label }}</span>
        <span class="weather-compact-range">{{ payload.daily[0]?.temperatureMax }}°/{{ payload.daily[0]?.temperatureMin }}°</span>
      </template>
      <span v-else class="weather-compact-state">
        {{ store.locating ? '定位中…' : loading ? '更新中…' : '设置天气' }}
      </span>
      <ChevronRight :size="15" class="weather-compact-arrow" />
    </button>

    <div class="weather-main">
      <div class="weather-locale">
        <button
          v-if="selectedLocation"
          type="button"
          class="weather-city-btn"
          :title="selectedLocation.name"
          :aria-expanded="panel === 'cities'"
          @click="togglePanel('cities')"
        >
          <MapPin :size="15" />
          <span>{{ selectedLocation.name }}</span>
          <ChevronDown :size="14" />
        </button>
        <span v-else class="weather-city-idle">{{ store.locating ? '定位中…' : '未添加城市' }}</span>
        <button
          type="button"
          class="weather-icon-btn"
          :class="{ 'is-locating': store.locating }"
          title="使用系统定位（需要授权；失败时自动按网络定位）"
          aria-label="使用系统定位"
          @click="locateMe"
        >
          <LocateFixed :size="16" />
        </button>
        <button v-if="selectedLocation" type="button" class="weather-icon-btn" title="添加城市" aria-label="添加城市" @click="openSearch">
          <Plus :size="16" />
        </button>
      </div>

      <div v-if="loading || (store.locating && !selectedLocation)" class="weather-loading" aria-busy="true">
        <LoaderCircle :size="20" class="weather-spin" />
      </div>

      <div v-else-if="payload" class="weather-now">
        <component :is="weatherIcon(payload.current.condition.icon, payload.current.isDay)" :size="36" class="weather-now-icon" />
        <strong class="weather-temp">{{ payload.current.temperature }}°</strong>
        <div class="weather-now-copy">
          <b>{{ payload.current.condition.label }}</b>
          <span>
            {{ payload.daily[0]?.temperatureMax }}° / {{ payload.daily[0]?.temperatureMin }}°
            <template v-if="payload.current.apparentTemperature != null"> · 体感 {{ payload.current.apparentTemperature }}°</template>
          </span>
        </div>
      </div>

      <div v-else class="weather-empty">
        <span>{{ store.locateError || error || '添加城市后查看实时天气' }}</span>
        <button v-if="!selectedLocation" type="button" @click="locateMe">使用当前位置</button>
        <button type="button" @click="openSearch">添加城市</button>
      </div>

      <div v-if="payload" class="weather-meta">
        <span v-if="payload.current.humidity != null"><Droplets :size="14" />{{ payload.current.humidity }}%</span>
        <span v-if="payload.current.windSpeed != null"><Wind :size="14" />{{ payload.current.windSpeed }} km/h</span>
        <button
          type="button"
          class="weather-refresh"
          :class="{ spinning: loading }"
          title="刷新天气"
          aria-label="刷新天气"
          @click="loadSelected(true)"
        >
          <RefreshCw :size="14" />
        </button>
      </div>
    </div>

    <div v-if="panel === 'search'" class="weather-panel weather-search-panel">
      <div class="weather-search-row">
        <Search :size="15" />
        <input
          ref="searchInput"
          v-model="searchQuery"
          type="search"
          placeholder="搜索城市"
          autocomplete="off"
          @input="queueSearch"
          @keydown.esc="closePanel"
        />
        <button type="button" title="关闭" aria-label="关闭" @click="closePanel"><X :size="16" /></button>
      </div>
      <div v-if="searching" class="weather-panel-state">搜索中…</div>
      <div v-else-if="searchResults.length" class="weather-search-results">
        <button
          v-for="item in searchResults"
          :key="`${item.name}-${item.latitude}-${item.longitude}`"
          type="button"
          @click="addCity(item)"
        >
          <span>{{ item.name }}</span>
          <small>{{ [item.admin1, item.country].filter(Boolean).join(' · ') }}</small>
          <Plus :size="15" />
        </button>
      </div>
      <div v-else-if="searchQuery.trim() && !searching" class="weather-panel-state">{{ searchError || '没有找到这个城市' }}</div>
      <div v-else class="weather-panel-state">输入城市名或拼音</div>
    </div>

    <div v-if="panel === 'cities'" class="weather-panel weather-city-panel">
      <div class="weather-city-rows">
        <div v-for="city in store.locations" :key="city.id" class="weather-city-row">
          <button type="button" class="weather-city-pick" @click="chooseCity(city.id)">
            <MapPin :size="14" />
            <span>{{ city.name }}<small>{{ city.admin1 }}</small></span>
          </button>
          <button
            type="button"
            class="weather-city-action"
            :class="{ primary: city.isPrimary }"
            title="设为默认城市"
            aria-label="设为默认城市"
            @click="setPrimary(city.id)"
          >
            <Star :size="15" :fill="city.isPrimary ? 'currentColor' : 'none'" />
          </button>
          <button
            type="button"
            class="weather-city-action danger"
            title="移除城市"
            aria-label="移除城市"
            @click="removeCity(city.id)"
          >
            <Trash2 :size="15" />
          </button>
        </div>
      </div>
      <button type="button" class="weather-add-more" @click="openSearch">
        <Plus :size="15" />添加城市
      </button>
    </div>

    <div v-if="!compact && visibleDaily.length" class="weather-days" aria-label="未来七天">
      <div v-for="(day, index) in visibleDaily" :key="day.date" class="weather-day">
        <span class="weather-day-name">{{ dayName(day.date, index) }}</span>
        <component :is="weatherIcon(day.condition.icon, true)" :size="19" />
        <strong>{{ day.temperatureMax }}°</strong>
        <small>{{ day.temperatureMin }}°</small>
        <em v-if="(day.precipitationProbabilityMax || 0) >= 30">{{ Math.round(day.precipitationProbabilityMax || 0) }}%</em>
      </div>
    </div>
    <div v-if="payload?.stale" class="weather-stale">
      <span>实时更新暂时不可用，显示上次天气</span>
      <button type="button" @click="loadSelected(true)">重试</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  ChevronDown,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  LoaderCircle,
  LocateFixed,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Star,
  Sun,
  Trash2,
  Wind,
  X,
  ChevronRight,
} from 'lucide-vue-next';
import { api } from '../../api/client';
import { useWellbeingStore, type WeatherLocation } from '../../stores/wellbeing';

type WeatherIconKey = 'sunny' | 'partly-cloudy' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'storm';
type PanelMode = '' | 'search' | 'cities';

interface GeoResult {
  name: string;
  admin1: string;
  country: string;
  latitude: number;
  longitude: number;
  timezone: string;
}

interface WeatherOverview {
  location: WeatherLocation;
  current: {
    temperature: number;
    apparentTemperature: number | null;
    humidity: number | null;
    windSpeed: number | null;
    condition: { label: string; icon: WeatherIconKey };
    isDay: boolean;
  };
  daily: Array<{
    date: string;
    temperatureMax: number;
    temperatureMin: number;
    condition: { label: string; icon: WeatherIconKey };
    precipitationProbabilityMax: number | null;
  }>;
  fetchedAt: number;
  stale?: boolean;
}

const props = withDefaults(defineProps<{ compact?: boolean }>(), { compact: false });
const emit = defineEmits<{ (event: 'open-calendar'): void }>();

const store = useWellbeingStore();
const route = useRoute();
const rootRef = ref<HTMLElement>();
const searchInput = ref<HTMLInputElement>();
const panel = ref<PanelMode>('');
const payload = ref<WeatherOverview | null>(null);
const loading = ref(false);
const error = ref('');
const searchQuery = ref('');
const searchResults = ref<GeoResult[]>([]);
const searching = ref(false);
const searchError = ref('');
const adding = ref(false);
let searchTimer: ReturnType<typeof setTimeout> | null = null;
let searchSeq = 0;

const selectedLocation = computed(() => store.selectedLocation);
const visibleDaily = computed(() => (
  props.compact ? (payload.value?.daily || []).slice(0, 3) : (payload.value?.daily || [])
));

function unwrap<T>(response: unknown): T | null {
  if (!response || typeof response !== 'object' || !('data' in response)) return null;
  return ((response as { data?: T }).data ?? null);
}

function weatherIcon(icon: WeatherIconKey, isDay: boolean) {
  if (icon === 'sunny') return isDay ? Sun : CloudSun;
  if (icon === 'partly-cloudy') return CloudSun;
  if (icon === 'rain') return CloudRain;
  if (icon === 'snow') return CloudSnow;
  if (icon === 'fog') return CloudFog;
  if (icon === 'storm') return CloudLightning;
  return Cloud;
}

function dayName(date: string, index: number): string {
  if (index === 0) return '今天';
  if (index === 1) return '明天';
  const value = new Date(`${date}T12:00:00`);
  if (!Number.isFinite(value.getTime())) return date.slice(5);
  return `周${'日一二三四五六'[value.getDay()]}`;
}

async function loadSelected(force = false): Promise<void> {
  const location = selectedLocation.value;
  if (!location) {
    payload.value = null;
    error.value = '';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const params = new URLSearchParams({ locationId: location.id });
    if (force) params.set('force', '1');
    const response = await api.get<{ ok: boolean; data: WeatherOverview }>(
      `/wellbeing/weather/overview?${params.toString()}`,
    );
    const data = unwrap<WeatherOverview>(response);
    if (!data) {
      error.value = String((response as { error?: string })?.error || '天气暂时不可用');
      if (!payload.value || payload.value.location.id !== location.id) payload.value = null;
      return;
    }
    payload.value = data;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '天气暂时不可用';
  } finally {
    loading.value = false;
  }
}

async function locateMe(): Promise<void> {
  if (store.locating) return;
  const location = await store.locateAndAdd(true);
  if (location) await loadSelected();
}

function closePanel(): void {
  panel.value = '';
}

function togglePanel(next: PanelMode): void {
  panel.value = panel.value === next ? '' : next;
}

async function openSearch(): Promise<void> {
  panel.value = 'search';
  await nextTick();
  searchInput.value?.focus();
}

function queueSearch(): void {
  if (searchTimer) clearTimeout(searchTimer);
  searchError.value = '';
  const query = searchQuery.value.trim();
  if (!query) {
    searchResults.value = [];
    searching.value = false;
    return;
  }
  searchTimer = setTimeout(() => { void runSearch(query); }, 320);
}

async function runSearch(query: string): Promise<void> {
  const seq = ++searchSeq;
  searching.value = true;
  searchError.value = '';
  try {
    const response = await api.get<{ ok: boolean; data: { items: GeoResult[] } }>(
      `/wellbeing/weather/search?q=${encodeURIComponent(query)}`,
    );
    if (seq !== searchSeq) return;
    const data = unwrap<{ items: GeoResult[] }>(response);
    if (!data) {
      searchResults.value = [];
      searchError.value = String((response as { error?: string })?.error || '搜索失败');
      return;
    }
    searchResults.value = data.items || [];
  } catch {
    if (seq === searchSeq) {
      searchResults.value = [];
      searchError.value = '搜索失败';
    }
  } finally {
    if (seq === searchSeq) searching.value = false;
  }
}

async function addCity(item: GeoResult): Promise<void> {
  if (adding.value) return;
  adding.value = true;
  try {
    const added = await store.addLocation(item);
    if (!added) {
      searchError.value = store.lastError || '添加失败';
      return;
    }
    panel.value = '';
    searchQuery.value = '';
    searchResults.value = [];
    await loadSelected();
  } finally {
    adding.value = false;
  }
}

async function chooseCity(id: string): Promise<void> {
  store.selectLocation(id);
  panel.value = '';
  await loadSelected();
}

async function setPrimary(id: string): Promise<void> {
  await store.setPrimaryLocation(id);
}

async function removeCity(id: string): Promise<void> {
  const ok = await store.removeLocation(id);
  if (!ok) return;
  if (selectedLocation.value) await loadSelected();
  else payload.value = null;
  if (!store.locations.length) panel.value = '';
}

watch(
  () => store.selectedLocationId,
  (id, old) => {
    if (id && id !== old && payload.value?.location.id !== id) void loadSelected();
  },
);

watch(
  () => route.query.city,
  (city) => {
    if (typeof city === 'string' && store.locations.some((item) => item.id === city)) {
      store.selectLocation(city);
    }
  },
);

onMounted(async () => {
  await store.ensureLoaded();
  await loadSelected();
  if (route.query.weather === '1') {
    await nextTick();
    rootRef.value?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
});
</script>

<style scoped>
.weather-card {
  margin-bottom: 12px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-card);
  background: color-mix(
    in srgb,
    var(--color-primary) 4%,
    color-mix(in srgb, var(--skin-surface-raised, var(--color-surface)) 90%, transparent)
  );
  color: var(--color-text);
  overflow: hidden;
  box-shadow: var(--shadow-sm);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
}

.weather-main {
  display: grid;
  grid-template-columns: minmax(110px, 0.75fr) minmax(220px, 1.4fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 78px;
  padding: 10px 12px;
}

.weather-locale {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.weather-city-btn,
.weather-city-idle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  min-height: 34px;
  padding: 0 8px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--skin-surface-raised, var(--color-surface)) 86%, transparent);
  color: var(--color-text);
  font: inherit;
  font-size: 13px;
  font-weight: 620;
}

.weather-city-btn {
  cursor: pointer;
}

.weather-city-btn span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.weather-city-btn:hover {
  border-color: color-mix(in srgb, var(--color-primary) 40%, var(--glass-border, var(--color-border)));
  background: var(--color-surface-hover);
}

.weather-city-idle {
  color: var(--color-text-tertiary);
  border-style: dashed;
}

.weather-icon-btn,
.weather-refresh,
.weather-search-row button,
.weather-city-action {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 34px;
  height: 34px;
  border: 1px solid var(--glass-border, var(--color-border));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--skin-surface-raised, var(--color-surface)) 86%, transparent);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.weather-icon-btn:hover,
.weather-refresh:hover,
.weather-search-row button:hover,
.weather-city-action:hover {
  color: var(--color-primary);
  border-color: color-mix(in srgb, var(--color-primary) 38%, var(--glass-border, var(--color-border)));
  background: var(--color-surface-hover);
}

.weather-icon-btn.is-locating svg {
  animation: weather-spin 0.9s linear infinite;
}

.weather-now {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.weather-now-icon {
  flex: none;
  color: var(--color-warning);
}

.weather-temp {
  font-size: 31px;
  font-weight: 720;
  line-height: 1;
  letter-spacing: 0;
  font-variant-numeric: tabular-nums;
}

.weather-now-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}

.weather-now-copy b {
  font-size: 13px;
}

.weather-now-copy span {
  color: var(--color-text-secondary);
  font-size: 11.5px;
  white-space: nowrap;
}

.weather-meta {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  color: var(--color-text-secondary);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.weather-meta > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.weather-loading {
  display: flex;
  align-items: center;
  min-height: 48px;
  color: var(--color-primary);
}

.weather-spin,
.weather-refresh.spinning svg {
  animation: weather-spin 0.9s linear infinite;
}

.weather-empty {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  color: var(--color-text-secondary);
  font-size: 12.5px;
}

.weather-empty button,
.weather-add-more,
.weather-stale button {
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 40%, var(--glass-border, var(--color-border)));
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-primary) 9%, var(--color-surface));
  color: var(--color-primary);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.weather-panel {
  padding: 10px 12px 12px;
  border-top: 1px solid var(--glass-border, var(--color-border));
  background: color-mix(in srgb, var(--skin-surface-raised, var(--color-surface)) 88%, transparent);
}

.weather-search-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 3px 4px 3px 10px;
  border: 1px solid var(--glass-border-strong, var(--color-border-strong));
  border-radius: 9px;
  background: var(--el-fill-color-blank, var(--color-bg));
  color: var(--color-text-secondary);
}

.weather-search-row input {
  flex: 1;
  min-width: 0;
  height: 34px;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 13px;
}

.weather-search-row button {
  width: 32px;
  height: 32px;
  border-color: transparent;
  background: transparent;
}

.weather-search-results,
.weather-city-rows {
  display: grid;
  gap: 5px;
  max-height: 190px;
  margin-top: 8px;
  overflow-y: auto;
}

.weather-search-results button {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 2px 10px;
  align-items: center;
  min-height: 44px;
  padding: 6px 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text);
  text-align: left;
  cursor: pointer;
}

.weather-search-results button:hover {
  background: var(--color-surface-hover);
}

.weather-search-results span {
  font-size: 13px;
  font-weight: 600;
}

.weather-search-results small {
  grid-column: 1;
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.weather-search-results svg {
  grid-column: 2;
  grid-row: 1 / 3;
  color: var(--color-primary);
}

.weather-panel-state {
  padding: 12px 4px 2px;
  color: var(--color-text-tertiary);
  font-size: 12px;
}

.weather-city-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.weather-city-pick {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 5px 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text);
  text-align: left;
  cursor: pointer;
}

.weather-city-pick:hover {
  background: var(--color-surface-hover);
}

.weather-city-pick span {
  display: flex;
  min-width: 0;
  flex-direction: column;
  font-size: 12.5px;
  font-weight: 600;
}

.weather-city-pick small {
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 10.5px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.weather-city-action {
  width: 32px;
  height: 32px;
}

.weather-city-action.primary {
  color: var(--color-warning);
}

.weather-city-action.danger:hover {
  color: var(--color-danger);
  border-color: color-mix(in srgb, var(--color-danger) 35%, var(--color-border));
}

.weather-add-more {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 8px;
}

.weather-days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  border-top: 1px solid var(--glass-border, var(--color-border));
}

.weather-day {
  position: relative;
  display: grid;
  min-width: 0;
  min-height: 62px;
  place-items: center;
  align-content: center;
  gap: 2px;
  padding: 7px 3px;
  border-right: 1px solid color-mix(in srgb, var(--glass-border, var(--color-border)) 72%, transparent);
  color: var(--color-text-secondary);
}

.weather-day:last-child {
  border-right: 0;
}

.weather-day svg {
  color: var(--color-warning);
}

.weather-day-name {
  font-size: 10.5px;
  color: var(--color-text-tertiary);
}

.weather-day strong {
  color: var(--color-text);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.weather-day small {
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.weather-day em {
  position: absolute;
  top: 4px;
  right: 4px;
  color: var(--color-primary);
  font-size: 8.5px;
  font-style: normal;
}

.weather-stale {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 12px;
  border-top: 1px solid var(--glass-border, var(--color-border));
  color: var(--color-warning);
  font-size: 11px;
}

.weather-stale button {
  min-height: 28px;
}

.weather-compact-line { display: none; }

.weather-card.is-compact {
  margin-bottom: 10px;
  border-radius: var(--radius-md);
}

.weather-card.is-compact > :not(.weather-compact-line) {
  display: none;
}

.weather-card.is-compact .weather-compact-line {
  display: flex;
  width: 100%;
  min-height: 42px;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border: 0;
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
  font: inherit;
  text-align: left;
}

.weather-compact-line:hover {
  background: var(--color-primary-soft);
}

.weather-compact-pin {
  flex: none;
  color: var(--color-primary);
}

.weather-compact-city {
  min-width: 0;
  max-width: 82px;
  overflow: hidden;
  color: var(--color-text);
  font-size: 12.5px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.weather-compact-icon {
  flex: none;
  color: var(--color-warning);
}

.weather-compact-line strong {
  flex: none;
  color: var(--color-text);
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.weather-compact-condition {
  flex: none;
  color: var(--color-text-secondary);
  font-size: 12px;
  white-space: nowrap;
}

.weather-compact-range {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.weather-compact-state {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.weather-compact-arrow {
  flex: none;
  margin-left: 2px;
  color: var(--color-text-tertiary);
}

@keyframes weather-spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 900px) {
  .weather-main {
    grid-template-columns: 1fr auto;
    gap: 8px 10px;
    min-height: 0;
    padding: 10px;
  }

  .weather-locale {
    grid-column: 1;
  }

  .weather-now,
  .weather-loading,
  .weather-empty {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .weather-meta {
    grid-column: 2;
    grid-row: 1;
  }

  .weather-now-icon {
    width: 30px;
    height: 30px;
  }

  .weather-temp {
    font-size: 28px;
  }

  .weather-days {
    display: flex;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    -webkit-overflow-scrolling: touch;
  }

  .weather-day {
    flex: 0 0 72px;
  }
}

@media (max-width: 520px) {
  .weather-meta > span {
    display: none;
  }

  .weather-now-copy span {
    white-space: normal;
  }

  .weather-panel {
    padding: 9px 10px 10px;
  }

  .weather-stale {
    align-items: flex-start;
  }
}

@media (prefers-reduced-motion: reduce) {
  .weather-spin,
  .weather-refresh.spinning svg {
    animation: none;
  }
}
</style>

<template>
  <div class="qs-panel" aria-label="按尺寸选择本地模板">
    <div class="qs-card">
      <div class="qs-pick">
        <label class="qs-pick-field">
          <span>面宽</span>
          <span class="qs-select-wrap">
            <select v-model.number="widthMeters">
              <option v-for="m in WIDTH_OPTIONS" :key="m" :value="m">{{ m }} 米</option>
            </select>
            <ChevronDown :size="12" aria-hidden="true" />
          </span>
        </label>
        <label class="qs-pick-field">
          <span>进深</span>
          <span class="qs-select-wrap">
            <select v-model.number="depthMeters">
              <option v-for="m in DEPTH_OPTIONS" :key="m" :value="m">{{ m }} 米</option>
            </select>
            <ChevronDown :size="12" aria-hidden="true" />
          </span>
        </label>
        <label class="qs-pick-field">
          <span>层数</span>
          <span class="qs-select-wrap">
            <select v-model.number="floors">
              <option :value="0">不限</option>
              <option :value="1">1 层</option>
              <option :value="2">2 层</option>
              <option :value="3">3 层</option>
            </select>
            <ChevronDown :size="12" aria-hidden="true" />
          </span>
        </label>
      </div>

      <section class="qs-library" aria-live="polite">
        <header>
          <div>
            <strong>本地模板</strong>
            <span>按当前尺寸和层数即时匹配</span>
          </div>
          <small v-if="loading">读取中…</small>
          <small v-else-if="busy">载入中…</small>
          <small v-else-if="records.length">{{ records.length }} 套</small>
        </header>

        <p v-if="error && !records.length" class="qs-status warning">{{ error }}</p>
        <p v-else-if="!loading && !records.length" class="qs-status">当前筛选条件下暂无模板。</p>
        <div v-else class="qs-library-grid">
          <button
            v-for="item in records.slice(0, visibleCount)"
            :key="item.id"
            type="button"
            class="qs-library-item"
            :class="{ 'is-selected': selectedSourceKey === item.sourceKey }"
            :disabled="busy"
            :aria-pressed="selectedSourceKey === item.sourceKey"
            :aria-label="`下载使用${item.name}，${item.floors}层，右侧生成未保存草稿`"
            @mouseenter="showPreview(item, $event.currentTarget)"
            @mouseleave="hidePreview"
            @focus="showPreview(item, $event.currentTarget)"
            @blur="hidePreview"
            @click="emit('use-template', item)"
          >
            <img
              v-if="images[planUrl(item)]"
              :src="images[planUrl(item)]"
              :alt="`${item.name} 平面图`"
            />
            <span v-else class="qs-library-placeholder"><ImageIcon :size="18" /></span>
            <span v-if="selectedSourceKey === item.sourceKey" class="qs-selected-mark" aria-hidden="true">
              <Check :size="13" />
            </span>
            <span class="qs-library-action">
              <Download :size="12" />
              下载使用 · {{ item.floors }} 层
            </span>
          </button>
        </div>
        <button
          v-if="records.length > visibleCount"
          type="button"
          class="qs-load-more"
          @click="loadMore"
        >
          加载更多（剩余 {{ records.length - visibleCount }}）
        </button>
      </section>
    </div>
    <Teleport to="body">
      <div
        v-if="hovered"
        class="qs-hover-preview"
        :style="{ left: hovered.left + 'px', top: hovered.top + 'px', width: hovered.width + 'px' }"
      >
        <img
          v-if="images[planUrl(hovered.item)]"
          :src="images[planUrl(hovered.item)]"
          :alt="`${hovered.item.name} 大图预览`"
        />
        <div v-else class="qs-hover-placeholder">正在加载大图…</div>
        <footer>
          <strong>{{ hovered.item.name }}</strong>
          <span>{{ hovered.item.widthMm / 1000 }}×{{ hovered.item.depthMm / 1000 }}m · {{ hovered.item.floors }} 层 · {{ hovered.item.bedrooms }} 卧</span>
        </footer>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { Check, ChevronDown, Download, Image as ImageIcon } from 'lucide-vue-next';
import type { DesignTemplateFloorplan } from '@yan-zhi/shared';
import {
  fetchLocalTemplateImage,
  listLocalDesignTemplates,
} from './designStudioFloorplanApi';

const props = withDefaults(defineProps<{
  busy?: boolean;
  selectedSourceKey?: string;
}>(), {
  busy: false,
  selectedSourceKey: '',
});
const emit = defineEmits<{
  (event: 'use-template', record: DesignTemplateFloorplan): void;
}>();

function halfMeterRange(min: number, max: number): number[] {
  const values: number[] = [];
  for (let tenths = Math.round(min * 10); tenths <= Math.round(max * 10); tenths += 5) {
    values.push(tenths / 10);
  }
  return values;
}

const WIDTH_OPTIONS = halfMeterRange(5, 25);
const DEPTH_OPTIONS = halfMeterRange(5, 25);

const widthMeters = ref(12);
const depthMeters = ref(10);
const floors = ref(0);
const loading = ref(false);
const error = ref('');
const records = ref<DesignTemplateFloorplan[]>([]);
const images = reactive<Record<string, string>>({});
const visibleCount = ref(8);
const hovered = ref<{ item: DesignTemplateFloorplan; left: number; top: number; width: number } | null>(null);
let requestId = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

function planUrl(item: DesignTemplateFloorplan): string {
  return Array.isArray(item.planImageUrls) ? (item.planImageUrls[0] || '') : '';
}

async function loadImage(url: string): Promise<void> {
  if (!url || images[url]) return;
  const result = await fetchLocalTemplateImage(url);
  if (result.ok) images[url] = result.dataUrl;
}

async function loadTemplates(): Promise<void> {
  const currentRequest = ++requestId;
  loading.value = true;
  error.value = '';
  try {
    const result = await listLocalDesignTemplates({
      widthMm: widthMeters.value * 1000,
      depthMm: depthMeters.value * 1000,
      ...(floors.value ? { floors: floors.value } : {}),
    });
    if (currentRequest !== requestId) return;
    if (!result.ok) {
      records.value = [];
      error.value = result.message;
      return;
    }
    records.value = result.data.records.filter((item) => !!planUrl(item));
    visibleCount.value = Math.min(8, records.value.length);
    for (const item of records.value.slice(0, 8)) {
      void loadImage(planUrl(item));
    }
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

function loadMore(): void {
  const start = visibleCount.value;
  visibleCount.value = Math.min(records.value.length, start + 8);
  for (const item of records.value.slice(start, visibleCount.value)) {
    void loadImage(planUrl(item));
  }
}

function showPreview(item: DesignTemplateFloorplan, target: EventTarget | null): void {
  const rect = (target as HTMLElement | null)?.getBoundingClientRect();
  if (!rect) return;
  const width = Math.min(420, window.innerWidth - 24);
  const panelRect = (target as HTMLElement | null)?.closest('.ds-picker-panel')?.getBoundingClientRect();
  let left = (panelRect?.right ?? rect.right) + 12;
  if (left + width > window.innerWidth - 12) left = Math.max(12, rect.left - width - 12);
  const top = Math.max(12, Math.min(rect.top - 8, window.innerHeight - 480));
  hovered.value = { item, left, top, width };
  void loadImage(planUrl(item));
}

function hidePreview(): void {
  hovered.value = null;
}

onMounted(() => {
  void loadTemplates();
});

watch([widthMeters, depthMeters, floors], () => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void loadTemplates();
  }, 300);
});

watch([() => props.selectedSourceKey, records], () => {
  if (!props.selectedSourceKey) return;
  const selectedIndex = records.value.findIndex((item) => item.sourceKey === props.selectedSourceKey);
  if (selectedIndex >= visibleCount.value) {
    visibleCount.value = selectedIndex + 1;
    for (const item of records.value.slice(0, visibleCount.value)) {
      void loadImage(planUrl(item));
    }
  }
});

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
});
</script>

<style scoped>
.qs-panel { display: block; width: 100%; }
.qs-card { width: 100%; display: flex; flex-direction: column; gap: 12px; color: var(--color-text); }
.qs-pick { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.qs-pick-field { display: flex; flex-direction: column; gap: 4px; color: var(--color-text-tertiary); font-size: 12px; }
.qs-select-wrap { position: relative; display: block; }
.qs-select-wrap select { width: 100%; height: 32px; padding: 0 22px 0 8px; border: 1px solid var(--color-border); border-radius: 7px; color: var(--color-text); background: var(--color-surface); font-size: 12px; font-weight: 600; appearance: none; cursor: pointer; }
.qs-select-wrap :deep(svg) { position: absolute; top: 50%; right: 7px; color: var(--color-text-tertiary); pointer-events: none; transform: translateY(-50%); }
.qs-library { display: flex; flex-direction: column; gap: 8px; }
.qs-library > header { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.qs-library > header div { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.qs-library > header strong { font-size: 13px; }
.qs-library > header span, .qs-library > header small { color: var(--color-text-tertiary); font-size: 11px; }
.qs-status { margin: 4px 0 0; color: var(--color-text-tertiary); font-size: 12px; }
.qs-status.warning { color: var(--color-error, #b00020); }
.qs-library-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.qs-library-item { position: relative; min-width: 0; display: block; padding: 4px; overflow: hidden; border: 1px solid var(--color-border); border-radius: 8px; color: var(--color-text); background: var(--color-surface); cursor: pointer; transition: border-color .16s ease, box-shadow .16s ease, background .16s ease; }
.qs-library-item:hover, .qs-library-item:focus-visible { border-color: var(--color-primary); outline: none; }
.qs-library-item.is-selected { border-color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 8%, var(--color-surface)); box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 24%, transparent), 0 6px 16px color-mix(in srgb, var(--color-primary) 14%, transparent); }
.qs-library-item.is-selected:hover, .qs-library-item.is-selected:focus-visible { border-color: var(--color-primary); }
.qs-library-item:disabled { cursor: wait; opacity: .58; }
.qs-library-item img, .qs-library-placeholder { width: 100%; height: 86px; display: grid; place-items: center; object-fit: contain; border-radius: 5px; color: var(--color-text-tertiary); background: var(--color-bg-secondary); }
.qs-library-action { min-height: 26px; display: flex; align-items: center; justify-content: center; gap: 4px; margin-top: 5px; color: var(--color-text-secondary); font-size: 11px; font-weight: 650; }
.qs-library-item:hover .qs-library-action, .qs-library-item:focus-visible .qs-library-action, .qs-library-item.is-selected .qs-library-action { color: var(--color-primary); }
.qs-selected-mark { position: absolute; top: 7px; right: 7px; width: 22px; height: 22px; display: grid; place-items: center; border: 2px solid var(--color-surface); border-radius: 999px; color: #fff; background: var(--color-primary); box-shadow: 0 2px 8px rgb(0 0 0 / 20%); }
.qs-load-more { width: 100%; min-height: 34px; border: 1px solid var(--color-border); border-radius: 8px; color: var(--color-text-secondary); background: var(--color-surface); font-size: 12px; cursor: pointer; }
.qs-load-more:hover, .qs-load-more:focus-visible { color: var(--color-primary); border-color: var(--color-primary); outline: none; }
.qs-hover-preview { position: fixed; z-index: 9000; padding: 10px; border: 1px solid rgb(255 255 255 / 14%); border-radius: 12px; color: #e5edf6; background: #111827; box-shadow: 0 18px 50px rgb(0 0 0 / 38%); pointer-events: none; }
.qs-hover-preview img { width: 100%; max-height: 410px; display: block; object-fit: contain; border-radius: 7px; background: var(--color-surface); }
.qs-hover-placeholder { height: 280px; display: grid; place-items: center; color: #94a3b8; background: #0b1017; font-size: 12px; }
.qs-hover-preview footer { display: flex; flex-direction: column; gap: 3px; padding: 9px 3px 2px; }
.qs-hover-preview strong { overflow: hidden; font-size: 13px; text-overflow: ellipsis; white-space: nowrap; }
.qs-hover-preview span { color: #94a3b8; font-size: 11px; }
@media (max-width: 560px) { .qs-pick { grid-template-columns: 1fr 1fr; } .qs-library-grid { grid-template-columns: 1fr; } }
</style>

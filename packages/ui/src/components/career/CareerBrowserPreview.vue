<template>
  <aside class="career-browser-preview" aria-label="招聘渠道预览">
    <header class="career-browser-preview-head">
      <div class="career-browser-preview-title">
        <Globe2 :size="15" />
        <span>
          <strong>{{ source?.name || '浏览器预览' }}</strong>
          <small>{{ previewStatus }}</small>
        </span>
      </div>
      <div class="career-browser-preview-actions">
        <button
          type="button"
          aria-label="刷新预览页"
          title="刷新"
          :disabled="!hasBrowserTab"
          @click="reload"
        >
          <RefreshCw :size="14" />
        </button>
        <button type="button" aria-label="关闭浏览器预览" title="关闭预览" @click="emit('close')">
          <X :size="15" />
        </button>
      </div>
    </header>

    <div v-if="supportsBrowser" ref="browserRuntimeSlot" class="career-browser-preview-runtime">
      <div v-if="!hasBrowserTab" class="career-browser-preview-empty" role="status">
        <Globe2 :size="20" />
        <span>
          <strong>{{ opening ? '正在打开渠道页面…' : '预览还没有打开页面' }}</strong>
          <small>从左侧选择渠道，页面会在这里直接打开并保留登录态。</small>
        </span>
      </div>
    </div>

    <div v-else class="career-browser-preview-empty">
      <Globe2 :size="20" />
      <span>
        <strong>当前环境不支持应用内浏览器</strong>
        <small>浏览器打开时仍会使用系统默认浏览器，不会中断当前工作台。</small>
      </span>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Globe2, RefreshCw, X } from 'lucide-vue-next';
import type { CareerJobSource } from './career-sources';
import { usePlatform } from '../../composables/usePlatform';
import { useBrowserRuntimeStore } from '../../stores/browser-runtime';
import { useBrowserStore } from '../../stores/browser';
import type { BrowserTab } from '../../stores/browser';

const props = defineProps<{
  source: CareerJobSource | null;
  opening: boolean;
}>();
const emit = defineEmits<{ close: [] }>();

const { supportsBrowser } = usePlatform();
const browserStore = useBrowserStore('preview') as unknown as {
  tabs: BrowserTab[];
  activeTabId: string;
};
const browserRuntimeStore = useBrowserRuntimeStore();
const browserRuntimeSlot = ref<HTMLElement | null>(null);
let resizeObserver: ResizeObserver | null = null;

const hasBrowserTab = computed(() => browserStore.tabs.length > 0);
const previewStatus = computed(() => {
  if (props.opening) return '正在连接应用浏览器';
  if (!supportsBrowser) return '应用内预览不可用';
  if (!hasBrowserTab.value) return '等待选择页面';
  const active = browserStore.tabs.find((tab) => tab.id === browserStore.activeTabId);
  if (active?.loading) return '页面加载中';
  try {
    return new URL(active?.url || '').hostname;
  } catch {
    return active?.title || '应用内浏览器';
  }
});

async function syncRuntimeSlot(): Promise<void> {
  if (!supportsBrowser) {
    browserRuntimeStore.hide();
    return;
  }
  await nextTick();
  browserRuntimeStore.showFor(browserRuntimeSlot.value);
}

async function reload(): Promise<void> {
  const tabId = browserStore.activeTabId;
  const browserView = (window as any).electronAPI?.browserView;
  if (!tabId || !browserView?.action) return;
  await browserView.action(tabId, 'reload');
}

watch(
  [() => props.opening, hasBrowserTab, () => browserStore.activeTabId],
  () => { void syncRuntimeSlot(); },
  { flush: 'post' },
);

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && browserRuntimeSlot.value) {
    resizeObserver = new ResizeObserver(() => { void syncRuntimeSlot(); });
    resizeObserver.observe(browserRuntimeSlot.value);
  }
  window.addEventListener('resize', syncRuntimeSlot);
  void syncRuntimeSlot();
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  window.removeEventListener('resize', syncRuntimeSlot);
  browserRuntimeStore.hide();
});
</script>

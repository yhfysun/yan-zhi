<template>
  <Transition name="career-inline">
    <section
      v-if="open"
      class="career-sheet career-import-sheet career-source-sheet career-import-inline"
      role="region"
      aria-labelledby="career-import-title"
    >
          <header class="career-sheet-head">
            <div>
              <p>新增求职机会 · 公开来源优先</p>
              <h2 id="career-import-title">选择招聘渠道</h2>
            </div>
            <button ref="closeRef" class="career-icon-button" type="button" aria-label="关闭添加岗位" @click="requestClose">
              <X :size="20" />
            </button>
          </header>

          <div class="career-source-body">
            <aside class="career-source-directory" aria-label="招聘渠道目录">
              <label class="career-source-search">
                <Search :size="15" />
                <input v-model="sourceQuery" type="search" placeholder="搜索平台、地区或岗位类型" />
              </label>
              <div class="career-source-categories" role="tablist" aria-label="渠道分类">
                <button
                  v-for="category in CAREER_SOURCE_CATEGORIES"
                  :key="category.key"
                  type="button"
                  role="tab"
                  :aria-selected="categoryKey === category.key"
                  :class="{ active: categoryKey === category.key }"
                  @click="categoryKey = category.key"
                >
                  {{ category.label }}
                </button>
              </div>
              <div class="career-source-list">
                <button
                  v-for="item in filteredSources"
                  :key="item.id"
                  type="button"
                  class="career-source-item"
                  :class="{ active: selectedSource?.id === item.id }"
                  @click="selectSource(item)"
                >
                  <span class="career-source-item-icon">
                    <component :is="sourceIcon(item.category)" :size="17" />
                  </span>
                  <span>
                    <strong>{{ item.name }}</strong>
                    <small>{{ item.tags.slice(0, 2).join(' · ') }}</small>
                  </span>
                  <em :class="item.access">{{ accessLabel(item.access) }}</em>
                </button>
                <div v-if="!filteredSources.length" class="career-source-empty">
                  没有匹配的渠道，可使用下方自定义链接。
                </div>
              </div>
            </aside>

            <main class="career-source-detail">
              <section v-if="selectedSource" class="career-source-overview">
                <div>
                  <span class="career-source-detail-icon">
                    <component :is="sourceIcon(selectedSource.category)" :size="22" />
                  </span>
                  <div>
                    <div class="career-source-title-line">
                      <h3>{{ selectedSource.name }}</h3>
                      <span :class="`access-${selectedSource.access}`">{{ accessLabel(selectedSource.access) }}</span>
                    </div>
                    <p>{{ selectedSource.description }}</p>
                  </div>
                </div>
                <div class="career-source-tags">
                  <span v-for="tag in selectedSource.tags" :key="tag">{{ tag }}</span>
                </div>
                <div class="career-source-channel-actions">
                  <button
                    v-if="selectedSource.url"
                    class="career-button primary"
                    type="button"
                    :disabled="browserOpening"
                    @click="emit('open-source', selectedSource)"
                  >
                    <LoaderCircle v-if="browserOpening" class="career-spin" :size="15" />
                    <ExternalLink v-else :size="15" />
                    {{
                      browserOpening
                        ? '正在右侧打开…'
                        : selectedSource.access === 'login'
                          ? '在右侧预览登录并打开'
                          : '在右侧预览打开'
                    }}
                  </button>
                  <button class="career-button" type="button" :disabled="busy" @click="readCurrentPage">
                    <ScanText :size="15" />
                    {{ busy ? '正在读取…' : '读取当前浏览器页' }}
                  </button>
                </div>
                <p class="career-source-security">
                  <ShieldCheck :size="14" />
                  登录在右侧应用浏览器中完成，Cookie 只保存在隔离分区；后端不导出、不记录。
                </p>
              </section>

              <section v-else class="career-source-overview career-source-overview-empty">
                <Globe2 :size="24" />
                <div>
                  <h3>从左侧选择渠道，或直接粘贴岗位</h3>
                  <p>国家公共平台可直接打开；BOSS、智联、猎聘会保留你的登录态，再读取当前岗位页。</p>
                </div>
              </section>

              <section v-if="feedSourceId" class="career-feed-panel">
                <header>
                  <div>
                    <h3>公开岗位库</h3>
                    <p v-if="feed">
                      {{ feed.total }} 个岗位 · {{ feed.cached ? '来自 30 分钟缓存' : '刚刚同步' }}
                      · 查询“{{ feed.query }}”
                    </p>
                    <p v-else>按目标岗位拉取；查询结果会自动同步到岗位池并去重。</p>
                  </div>
                  <div class="career-feed-actions">
                    <label>
                      <Search :size="14" />
                      <input v-model="feedQuery" type="search" placeholder="换一个岗位关键词" @keydown.enter.prevent="loadFeed()" />
                    </label>
                    <button type="button" class="career-button small" :disabled="feedLoading" @click="loadFeed(true)">
                      <RefreshCw :size="14" />
                      {{ feedLoading ? '同步中' : '刷新' }}
                    </button>
                  </div>
                </header>
                <div v-if="feedLoading && !feedJobs.length" class="career-feed-loading" role="status">
                  正在请求岗位库并自动识别新岗位…
                </div>
                <div v-else-if="feedJobs.length" class="career-feed-filter-row">
                  <div class="career-feed-filter-buttons" role="group" aria-label="岗位库筛选">
                    <button
                      v-for="item in feedFilters"
                      :key="item.key"
                      type="button"
                      :class="{ active: feedFilter === item.key }"
                      @click="feedFilter = item.key"
                    >
                      {{ item.label }}
                    </button>
                  </div>
                  <span class="career-feed-auto-label">查询结果自动同步</span>
                </div>
                <div v-if="visibleFeedJobs.length" class="career-feed-list">
                  <div v-for="job in visibleFeedJobs" :key="job.externalId" class="career-feed-job">
                    <span class="career-feed-main">
                      <strong>{{ job.title }}</strong>
                      <small>{{ job.company }} · {{ job.location }} · {{ job.education }}</small>
                      <em v-if="job.matchReasons.length">{{ job.matchReasons.slice(0, 2).join(' · ') }}</em>
                    </span>
                    <span class="career-feed-salary">{{ job.salary }}</span>
                    <b>{{ job.matchScore }}</b>
                  </div>
                </div>
                <div v-else-if="feedJobs.length" class="career-feed-empty">
                  当前筛选下没有岗位，切换到“全部”或调整关键词。
                </div>
                <div v-else class="career-feed-empty">
                  暂未获取到岗位，可调整关键词后刷新，或使用下方链接/JD 导入。
                </div>
                <footer>
                  <span class="career-feed-sync-note" role="status" aria-live="polite">
                    <LoaderCircle v-if="feedSyncLoading" class="career-spin" :size="14" />
                    <ShieldCheck v-else :size="14" />
                    {{ feedSyncMessage || '新岗位会自动同步；重复来源、公司、岗位和地点会被跳过。' }}
                  </span>
                </footer>
              </section>

              <form class="career-source-form" @submit.prevent="submit">
                <div class="career-source-form-head">
                  <div>
                    <h3>岗位内容</h3>
                    <p>{{ sourceHint }}</p>
                  </div>
                  <button type="button" class="career-text-button" @click="clearContent">清空</button>
                </div>
                <label class="career-form-field">
                  <span>岗位链接</span>
                  <input v-model="url" type="url" inputmode="url" placeholder="https://company.example/jobs/backend" />
                </label>
                <label class="career-form-field">
                  <span>JD 正文</span>
                  <textarea v-model="text" rows="10" placeholder="岗位职责、任职要求、地点、薪资等信息…" />
                  <small>{{ text.length }} 字 · 导入后先做来源核验，再进入评估</small>
                </label>
                <label class="career-form-field">
                  <span>来源标记</span>
                  <input v-model="source" type="text" maxlength="80" placeholder="例如：国聘 · 央企校招" />
                </label>
                <p v-if="error" class="career-form-error" role="alert">{{ error }}</p>
              </form>
            </main>
          </div>

          <footer class="career-sheet-footer">
            <span>导入不会自动投递、自动发信或联系招聘方</span>
            <div>
              <button class="career-button ghost" type="button" @click="requestClose">取消</button>
              <button class="career-button primary" type="button" :disabled="busy" @click="submit">
                <ScanText :size="16" />
                加入待评估队列
              </button>
            </div>
          </footer>
    </section>
  </Transition>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import {
  BriefcaseBusiness,
  Building2,
  ExternalLink,
  Globe2,
  GraduationCap,
  Landmark,
  LoaderCircle,
  RefreshCw,
  ScanText,
  Search,
  ShieldCheck,
  X,
} from 'lucide-vue-next';
import { api } from '../../api/client';
import { useBrowserStore } from '../../stores/browser';
import type {
  CareerAutoSyncResult,
  CareerFeedJob,
  CareerFeedResult,
  CareerJob,
} from '@yan-zhi/shared';
import {
  CAREER_JOB_SOURCES,
  CAREER_SOURCE_CATEGORIES,
  type CareerJobSource,
  type CareerSourceAccess,
  type CareerSourceCategory,
} from './career-sources';

const PENDING_SOURCE_KEY = 'yz:career:pending-source';

const props = defineProps<{
  open: boolean;
  browserOpening?: boolean;
}>();
const emit = defineEmits<{
  close: [];
  submit: [payload: { url: string; text: string; source: string }];
  'open-source': [source: CareerJobSource];
  'jobs-synced': [payload: { jobs: CareerJob[]; message: string }];
}>();

const closeRef = ref<HTMLButtonElement | null>(null);
let lastFocusedElement: HTMLElement | null = null;
const browserStore = useBrowserStore('preview');
const sourceQuery = ref('');
const categoryKey = ref<CareerSourceCategory | 'all'>('all');
const selectedSource = ref<CareerJobSource | null>(null);
const url = ref('');
const text = ref('');
const source = ref('');
const busy = ref(false);
const error = ref('');
const feedQuery = ref('');
const feedLoading = ref(false);
const feedSyncLoading = ref(false);
const feedSyncMessage = ref('');
const feed = ref<CareerFeedResult | null>(null);
const feedJobs = ref<CareerFeedJob[]>([]);
const feedFilter = ref<'all' | 'high' | 'location' | 'salary'>('all');
const feedFilters = [
  { key: 'all' as const, label: '全部' },
  { key: 'high' as const, label: '匹配 45+' },
  { key: 'location' as const, label: '地点匹配' },
  { key: 'salary' as const, label: '薪资匹配' },
];
const visibleFeedJobs = computed(() => feedJobs.value.filter((job) => {
  if (feedFilter.value === 'high') return job.matchScore >= 45;
  if (feedFilter.value === 'location') return job.matchReasons.some((reason) => reason.includes('地点'));
  if (feedFilter.value === 'salary') return job.matchReasons.some((reason) => reason.includes('薪资下限符合'));
  return true;
}));
const filteredSources = computed(() => {
  const keyword = sourceQuery.value.trim().toLowerCase();
  return CAREER_JOB_SOURCES.filter((item) => {
    if (categoryKey.value !== 'all' && item.category !== categoryKey.value) return false;
    if (!keyword) return true;
    return `${item.name} ${item.description} ${item.tags.join(' ')}`.toLowerCase().includes(keyword);
  });
});
const feedSourceId = computed(() => (
  selectedSource.value?.id === 'ncss' || selectedSource.value?.id === 'mohrss-public'
    ? selectedSource.value.id
    : ''
));
const sourceHint = computed(() => selectedSource.value
  ? `${selectedSource.value.name}：${selectedSource.value.access === 'login' ? '先登录，再读取当前打开的岗位页。' : '可打开来源后读取当前岗位页，也可以直接粘贴。'}`
  : '支持任何公开岗位 URL 或手动粘贴的 JD。');

function sourceIcon(category: CareerSourceCategory) {
  if (category === 'graduate') return GraduationCap;
  if (category === 'state') return Building2;
  if (category === 'civil') return Landmark;
  if (category === 'market') return BriefcaseBusiness;
  return Globe2;
}

function accessLabel(access: CareerSourceAccess): string {
  if (access === 'login') return '需登录';
  if (access === 'portal') return '官方入口';
  return '公开职位';
}

function selectSource(item: CareerJobSource): void {
  if (selectedSource.value?.id !== item.id) {
    feed.value = null;
    feedJobs.value = [];
    feedSyncMessage.value = '';
    feedFilter.value = 'all';
  }
  selectedSource.value = item;
  source.value = item.name;
  if (item.url) url.value = item.url;
  error.value = '';
  try {
    localStorage.setItem(PENDING_SOURCE_KEY, JSON.stringify({ id: item.id, url: item.url }));
  } catch { /* local cache is optional */ }
  if ((item.id === 'ncss' || item.id === 'mohrss-public') && !feed.value) void loadFeed();
}

async function loadFeed(refresh = false): Promise<void> {
  if (feedLoading.value || !feedSourceId.value) return;
  feedLoading.value = true;
  error.value = '';
  try {
    const params = new URLSearchParams();
    if (feedQuery.value.trim()) params.set('query', feedQuery.value.trim());
    if (refresh) params.set('refresh', '1');
    const result = await api.get<CareerFeedResult>(
      `/plugin/career-mode/sources/${feedSourceId.value}/jobs${params.toString() ? `?${params.toString()}` : ''}`,
    );
    if ('error' in result) {
      error.value = `公开岗位库读取失败：${result.error}`;
      return;
    }
    feed.value = result.data;
    feedJobs.value = result.data.jobs;
    await autoSyncFeed(result.data);
  } finally {
    feedLoading.value = false;
  }
}

async function autoSyncFeed(result: CareerFeedResult): Promise<void> {
  if (feedSyncLoading.value) return;
  feedSyncLoading.value = true;
  feedSyncMessage.value = '';
  try {
    const synced = await api.post<CareerAutoSyncResult>('/plugin/career-mode/auto-sync', {
      query: feedQuery.value.trim() || result.query,
      sourceId: result.sourceId,
      maxJobs: 20,
      minimumScore: 0,
    });
    if ('error' in synced) {
      feedSyncMessage.value = `自动同步失败：${synced.error}`;
      return;
    }
    const data = synced.data;
    if (data.jobs.length) {
      emit('jobs-synced', {
        jobs: data.jobs,
        message: data.imported
          ? `查询结果已自动同步 ${data.imported} 个岗位。`
          : `查询结果已同步，${data.duplicates} 个重复岗位已跳过。`,
      });
    }
    feedSyncMessage.value = data.imported
      ? `已自动同步 ${data.imported} 个新岗位，跳过 ${data.duplicates} 个重复岗位。`
      : `没有新增岗位，已跳过 ${data.duplicates} 个重复岗位。`;
  } catch (syncError) {
    feedSyncMessage.value = `自动同步失败：${syncError instanceof Error ? syncError.message : String(syncError)}`;
  } finally {
    feedSyncLoading.value = false;
  }
}

async function readCurrentPage(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    let tabId = browserStore.activeTabId;
    if (!tabId) {
      const target = url.value.trim() || selectedSource.value?.url || '';
      if (!target) {
        error.value = '右侧预览还没有打开页面。请先打开招聘渠道并完成登录或岗位搜索。';
        return;
      }
      if (!selectedSource.value) {
        error.value = '请先从左侧选择招聘渠道，再打开右侧预览。';
        return;
      }
      emit('open-source', selectedSource.value);
      for (let attempt = 0; attempt < 80 && !tabId; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 100));
        tabId = browserStore.activeTabId;
      }
    }
    const browserView = (window as any).electronAPI?.browserView;
    if (!tabId || !browserView?.action) {
      error.value = '当前环境无法读取应用浏览器页面。请先打开右侧预览，再重试。';
      return;
    }
    const result = await browserView.action(tabId, 'get_page_content', {
      maxTextLength: 30000,
      maxInteractive: 0,
    });
    if (result?.error) {
      error.value = `读取当前页面失败：${result.error}`;
      return;
    }
    url.value = String(result?.url || url.value);
    text.value = String(result?.text || '').slice(0, 30000);
    if (selectedSource.value) source.value = selectedSource.value.name;
    if (!text.value.trim()) error.value = '当前页没有读到可见岗位正文，请确认页面仍在招聘详情页。';
    else {
      try { localStorage.removeItem(PENDING_SOURCE_KEY); } catch { /* ignore */ }
      submit();
    }
  } finally {
    busy.value = false;
  }
}

function clearContent(): void {
  url.value = selectedSource.value?.url || '';
  text.value = '';
  error.value = '';
}

function requestClose(): void {
  if (!busy.value) emit('close');
}

function submit(): void {
  if (!url.value.trim() && !text.value.trim()) {
    error.value = '请至少提供一个岗位链接或 JD 正文。';
    return;
  }
  error.value = '';
  emit('submit', {
    url: url.value.trim(),
    text: text.value.trim(),
    source: source.value.trim() || selectedSource.value?.name || '公开岗位导入',
  });
}

function reset(): void {
  sourceQuery.value = '';
  categoryKey.value = 'all';
  selectedSource.value = null;
  url.value = '';
  text.value = '';
  source.value = '';
  error.value = '';
  busy.value = false;
  feedQuery.value = '';
  feedLoading.value = false;
  feedSyncLoading.value = false;
  feedSyncMessage.value = '';
  feed.value = null;
  feedJobs.value = [];
  feedFilter.value = 'all';
  try {
    const raw = localStorage.getItem(PENDING_SOURCE_KEY);
    if (raw) {
      const pending = JSON.parse(raw) as { id?: string };
      const sourceItem = CAREER_JOB_SOURCES.find((item) => item.id === pending.id);
      if (sourceItem) selectSource(sourceItem);
    }
  } catch { /* ignore a damaged pending source */ }
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      lastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      reset();
      await nextTick();
      closeRef.value?.focus();
    } else {
      lastFocusedElement?.focus({ preventScroll: true });
      lastFocusedElement = null;
    }
  },
  { immediate: true },
);
</script>

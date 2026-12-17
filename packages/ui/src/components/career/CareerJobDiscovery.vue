<template>
  <section class="career-discovery" aria-labelledby="career-discovery-title">
    <header class="career-discovery-head">
      <div class="career-discovery-heading">
        <p class="career-discovery-kicker">
          <Sparkles :size="13" />
          AI 自动同步岗位
          <span v-if="feed">· {{ updatedLabel }}</span>
        </p>
        <h2 id="career-discovery-title">岗位发现</h2>
        <p class="career-discovery-summary">{{ summaryText }}</p>
      </div>
      <div class="career-discovery-head-actions">
        <button class="career-button small" type="button" @click="emit('open-platforms')">
          <Building2 :size="14" />
          渠道目录
        </button>
        <button class="career-button small discovery-refresh" type="button" :disabled="loading" @click="emit('refresh')">
          <RefreshCw :size="14" :class="{ 'career-spin': loading }" />
          {{ loading ? '同步中' : '刷新' }}
        </button>
      </div>
    </header>

    <div class="career-discovery-hint" :class="{ 'is-unset': !profileConfigured }">
      <Info :size="14" />
      <p v-if="profileConfigured">
        已按「{{ targetLabel }}」优先匹配，同时保留全行业探索，避免只看得到单一方向。
      </p>
      <p v-else>
        还没有设置求职目标，已按全行业热门与新岗位为你混排；设置后会优先匹配你的方向。
      </p>
      <button type="button" @click="emit('edit-profile')">
        {{ profileConfigured ? '调整目标' : '设置求职目标' }}
      </button>
    </div>

    <nav class="career-discovery-categories" aria-label="岗位分类">
      <button
        v-for="item in categories"
        :key="item.key"
        type="button"
        :class="{ active: category === item.key }"
        :aria-current="category === item.key ? 'page' : undefined"
        @click="emit('update:category', item.key)"
      >
        {{ item.label }}
        <span>{{ item.count }}</span>
      </button>
    </nav>

    <div class="career-discovery-toolbar">
      <label class="career-discovery-search">
        <Search :size="15" aria-hidden="true" />
        <span class="sr-only">搜索岗位、公司或城市</span>
        <input
          :value="query"
          type="search"
          placeholder="搜索岗位、公司、城市或技能"
          autocomplete="off"
          @input="onQueryInput"
          @keydown.enter.prevent="emit('refresh')"
        />
      </label>
      <div class="career-discovery-sorts" role="group" aria-label="岗位排序">
        <button
          v-for="item in sortOptions"
          :key="item.key"
          type="button"
          :class="{ active: sort === item.key }"
          :aria-pressed="sort === item.key"
          :disabled="item.key === 'match' && !profileConfigured"
          :title="item.key === 'match' && !profileConfigured ? '设置求职目标后可按匹配度排序' : undefined"
          @click="emit('update:sort', item.key)"
        >
          <component :is="item.icon" :size="14" />
          {{ item.label }}
        </button>
      </div>
    </div>

    <div class="career-discovery-sources" role="group" aria-label="岗位平台">
      <button
        type="button"
        class="career-discovery-source"
        :class="{ active: source === 'all' }"
        @click="emit('update:source', 'all')"
      >
        全部平台
        <b>{{ totalCount }}</b>
      </button>
      <button
        v-for="item in feed?.sources || []"
        :key="item.id"
        type="button"
        class="career-discovery-source"
        :class="{ active: source === item.id, 'is-error': item.status === 'error' }"
        :title="item.status === 'error' ? item.error || `${item.name} 暂时不可用` : `${item.name} · ${item.count} 个岗位`"
        @click="emit('update:source', item.id)"
      >
        <span class="career-source-dot" aria-hidden="true"></span>
        {{ item.name }}
        <b>{{ item.count }}</b>
      </button>
      <button type="button" class="career-discovery-source more" @click="emit('open-platforms')">
        更多平台
        <ChevronRight :size="13" />
      </button>
    </div>

    <div v-if="error && jobs.length" class="career-discovery-warning" role="status">
      <AlertTriangle :size="14" />
      <span>{{ error }}，当前展示最近一次同步结果。</span>
      <button type="button" @click="emit('refresh')">重试</button>
    </div>

    <div v-if="loading && !jobs.length" class="career-discovery-loading" role="status" aria-live="polite">
      <div v-for="index in 6" :key="index" class="career-discovery-skeleton">
        <span></span><span></span><span></span>
      </div>
      <p><LoaderCircle class="career-spin" :size="15" /> 正在从多个公开平台汇总并去重岗位…</p>
    </div>

    <div v-else-if="error && !jobs.length" class="career-discovery-empty is-error" role="status">
      <AlertTriangle :size="22" />
      <strong>岗位同步暂时失败</strong>
      <span>{{ error }}</span>
      <div>
        <button class="career-button primary" type="button" @click="emit('refresh')">
          <RefreshCw :size="15" />
          重新同步
        </button>
        <button class="career-button" type="button" @click="emit('open-platforms')">
          <Building2 :size="15" />
          打开渠道目录
        </button>
      </div>
    </div>

    <div v-else-if="!jobs.length" class="career-discovery-empty" role="status">
      <SearchX :size="22" />
      <strong>当前条件下没有岗位</strong>
      <span>换一个关键词或放宽筛选，也可以直接打开渠道目录去原平台检索。</span>
      <div>
        <button class="career-button primary" type="button" @click="resetFilters">查看全部岗位</button>
        <button class="career-button" type="button" @click="emit('open-platforms')">打开渠道目录</button>
      </div>
    </div>

    <div v-else class="career-discovery-list" role="list">
      <article
        v-for="job in visibleJobs"
        :key="jobKey(job)"
        class="career-discovery-row"
        :class="{ 'is-busy': busyJobId === jobKey(job) }"
        role="listitem"
      >
        <div class="career-discovery-row-main">
          <div class="career-discovery-row-title">
            <h3>{{ job.title }}</h3>
            <span v-if="job.isNew" class="career-discovery-badge new">新发布</span>
            <span v-if="(job.heatScore || 0) >= 60" class="career-discovery-badge hot">
              <Flame :size="11" />
              热门
            </span>
            <span class="career-discovery-badge source">{{ job.sourceName }}</span>
          </div>
          <div class="career-discovery-row-meta">
            <span><Building2 :size="13" /> {{ job.company }}</span>
            <span><MapPin :size="13" /> {{ job.location }}</span>
            <span class="salary"><Wallet :size="13" /> {{ job.salary }}</span>
            <span>{{ job.education }}</span>
          </div>
          <div class="career-discovery-row-reasons">
            <span
              v-if="profileConfigured"
              class="career-discovery-match"
              :class="`band-${careerBand(job.matchScore).toLowerCase()}`"
            >
              {{ job.matchScore }} 分
            </span>
            <template v-if="profileConfigured && job.matchReasons.length">
              <span v-for="reason in job.matchReasons.slice(0, 2)" :key="reason">{{ reason }}</span>
            </template>
            <template v-else>
              <span v-for="tag in job.tags.slice(0, 3)" :key="tag">{{ tag }}</span>
            </template>
            <span class="career-discovery-time">{{ publishedLabel(job.publishedAt) }}</span>
          </div>
        </div>
        <div class="career-discovery-row-actions">
          <button
            class="career-button small"
            :class="job.inFunnel ? 'soft' : 'primary'"
            type="button"
            :disabled="busyJobId === jobKey(job)"
            @click="emit('join', job)"
          >
            <LoaderCircle v-if="busyJobId === jobKey(job)" class="career-spin" :size="14" />
            <CheckCircle2 v-else-if="job.inFunnel" :size="14" />
            <Plus v-else :size="14" />
            {{ job.inFunnel ? '查看协作' : busyJobId === jobKey(job) ? '加入中' : '加入协作' }}
          </button>
          <button
            class="career-icon-button career-discovery-open"
            type="button"
            aria-label="去原平台查看"
            title="去原平台查看"
            @click="emit('open-source', job)"
          >
            <ExternalLink :size="15" />
          </button>
        </div>
      </article>

      <button
        v-if="jobs.length > visibleLimit"
        class="career-discovery-more"
        type="button"
        @click="visibleLimit += 18"
      >
        显示更多岗位
        <span>剩余 {{ jobs.length - visibleLimit }} 个</span>
        <ChevronDown :size="14" />
      </button>
    </div>

    <footer v-if="jobs.length" class="career-discovery-foot">
      <span><ShieldCheck :size="13" /> 岗位来自公开平台，投递与联系始终由你确认。</span>
      <span>数据来源：{{ sourceNames }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  ExternalLink,
  Flame,
  Info,
  LoaderCircle,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  SearchX,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Wallet,
} from 'lucide-vue-next';
import type {
  CareerDiscoveryCategory,
  CareerDiscoveryResult,
  CareerDiscoverySort,
  CareerFeedJob,
  CareerProfile,
} from '@yan-zhi/shared';
import { careerBand } from './career-model';

const props = defineProps<{
  feed: CareerDiscoveryResult | null;
  loading: boolean;
  error: string;
  category: CareerDiscoveryCategory;
  sort: CareerDiscoverySort;
  source: string;
  query: string;
  profile: CareerProfile | null;
  profileConfigured: boolean;
  busyJobId: string;
}>();

const emit = defineEmits<{
  'update:category': [value: CareerDiscoveryCategory];
  'update:sort': [value: CareerDiscoverySort];
  'update:source': [value: string];
  'update:query': [value: string];
  refresh: [];
  join: [job: CareerFeedJob];
  'open-source': [job: CareerFeedJob];
  'open-platforms': [];
  'edit-profile': [];
}>();

const DEFAULT_CATEGORIES: Array<{ key: CareerDiscoveryCategory; label: string; count: number }> = [
  { key: 'all', label: '推荐', count: 0 },
  { key: 'tech', label: '互联网/技术', count: 0 },
  { key: 'sales', label: '销售/市场', count: 0 },
  { key: 'finance', label: '金融/财务', count: 0 },
  { key: 'design', label: '设计/创意', count: 0 },
  { key: 'operations', label: '运营/客服', count: 0 },
  { key: 'education', label: '教育/医疗', count: 0 },
  { key: 'engineering', label: '制造/工程', count: 0 },
  { key: 'office', label: '行政/人力', count: 0 },
  { key: 'remote', label: '远程/出海', count: 0 },
];

const sortOptions: Array<{
  key: CareerDiscoverySort;
  label: string;
  icon: typeof Sparkles;
}> = [
  { key: 'recommended', label: '推荐', icon: Sparkles },
  { key: 'latest', label: '最新', icon: Clock3 },
  { key: 'hot', label: '热门', icon: TrendingUp },
  { key: 'match', label: '高匹配', icon: Target },
];

const visibleLimit = ref(18);
const categories = computed(() => props.feed?.categories?.length ? props.feed.categories : DEFAULT_CATEGORIES);
const jobs = computed(() => props.feed?.jobs || []);
const visibleJobs = computed(() => jobs.value.slice(0, visibleLimit.value));
const totalCount = computed(() => props.feed?.categories?.find((item) => item.key === 'all')?.count
  ?? props.feed?.total
  ?? 0);
const okSources = computed(() => (props.feed?.sources || []).filter((item) => item.status === 'ok').length);
const sourceNames = computed(() => (props.feed?.sources || []).map((item) => item.name).join(' / '));
const targetLabel = computed(() => {
  const roles = props.profile?.targetRoles?.map((role) => role.trim()).filter(Boolean).slice(0, 2) || [];
  return roles.length ? roles.join(' / ') : (props.profile?.headline?.trim() || '未设置');
});
const updatedLabel = computed(() => {
  const time = props.feed?.updatedAt || 0;
  if (!time) return '';
  const date = new Date(time);
  return `${date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })} 更新`;
});
const summaryText = computed(() => {
  if (props.loading && !props.feed) return '正在聚合多个公开平台的最新岗位…';
  if (!props.feed) return '公开岗位聚合流';
  const sourceText = okSources.value ? `${okSources.value} 个平台已同步` : '等待平台同步';
  const modeText = props.profileConfigured ? '按画像优先混排' : '全行业热门与新岗位混排';
  return `共 ${props.feed.total} 个岗位 · ${sourceText} · ${modeText}`;
});

watch(
  () => [props.category, props.sort, props.source, props.query],
  () => {
    visibleLimit.value = 18;
  },
);

function jobKey(job: CareerFeedJob): string {
  return `${job.sourceId}:${job.externalId}`;
}

function onQueryInput(event: Event): void {
  emit('update:query', (event.target as HTMLInputElement).value);
}

function resetFilters(): void {
  emit('update:category', 'all');
  emit('update:source', 'all');
  emit('update:query', '');
}

function publishedLabel(value: number): string {
  const timestamp = Number(value) || 0;
  if (!timestamp) return '时间待核验';
  const diff = Math.max(0, Date.now() - timestamp);
  if (diff < 60 * 60_000) return '刚刚发布';
  if (diff < 24 * 60 * 60_000) return '今天发布';
  if (diff < 48 * 60 * 60_000) return '昨天发布';
  if (diff < 7 * 24 * 60 * 60_000) return `${Math.floor(diff / (24 * 60 * 60_000))} 天前`;
  return new Date(timestamp).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}
</script>

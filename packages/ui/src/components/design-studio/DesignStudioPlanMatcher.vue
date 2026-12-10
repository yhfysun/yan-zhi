<template>
  <section class="ds-plan-matcher" aria-label="图纸推荐与需求匹配">
    <header class="ds-matcher-head">
      <span>PLAN MATCHER</span>
      <strong>{{ records.length }} 套图纸</strong>
    </header>

    <div class="ds-matcher-tabs" role="tablist" aria-label="图纸来源">
      <button
        type="button"
        role="tab"
        :aria-selected="activeTab === 'recommended'"
        :class="{ active: activeTab === 'recommended' }"
        @click="activeTab = 'recommended'"
      >
        推荐图纸
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="activeTab === 'trending'"
        :class="{ active: activeTab === 'trending' }"
        @click="activeTab = 'trending'"
      >
        网红案例
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="activeTab === 'matches'"
        :class="{ active: activeTab === 'matches' }"
        @click="activeTab = 'matches'"
      >
        匹配结果
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="activeTab === 'remote'"
        :class="{ active: activeTab === 'remote' }"
        @click="openRemoteTab"
      >
        在线图库
      </button>
    </div>

    <div class="ds-matcher-form">
      <label>
        <span>层数</span>
        <input v-model.number="profile.floors" type="number" min="1" max="6" step="1" placeholder="不限" />
      </label>
      <label>
        <span>面宽下限</span>
        <input v-model.number="profile.minWidthMm" type="number" min="1800" step="100" placeholder="不限" />
      </label>
      <label>
        <span>面宽上限</span>
        <input v-model.number="profile.maxWidthMm" type="number" min="1800" step="100" placeholder="不限" />
      </label>
      <label>
        <span>进深下限</span>
        <input v-model.number="profile.minDepthMm" type="number" min="1800" step="100" placeholder="不限" />
      </label>
      <label>
        <span>进深上限</span>
        <input v-model.number="profile.maxDepthMm" type="number" min="1800" step="100" placeholder="不限" />
      </label>
      <label class="ds-matcher-wide">
        <span>关键词</span>
        <input v-model.trim="profile.keyword" type="search" placeholder="三居 / 前院 / 新中式" />
      </label>
    </div>

    <div class="ds-matcher-chips" aria-label="需求标签">
      <button
        v-for="tag in availableTags"
        :key="tag"
        type="button"
        :class="{ active: profile.tags?.includes(tag) }"
        @click="toggleTag(tag)"
      >
        {{ tag }}
      </button>
    </div>

    <div class="ds-matcher-chips" aria-label="必备房间">
      <button
        v-for="kind in roomKinds"
        :key="kind.value"
        type="button"
        :class="{ active: profile.requiredRoomKinds?.includes(kind.value) }"
        @click="toggleRoomKind(kind.value)"
      >
        {{ kind.label }}
      </button>
    </div>

    <div v-if="loading" class="ds-matcher-status" role="status">读取中…</div>
    <div v-else-if="loadError" class="ds-matcher-status warning" role="alert">{{ loadError }}</div>
    <div v-else-if="activeTab === 'remote'" class="ds-remote-panel">
      <div class="ds-remote-query">
        <label><span>面宽 m</span><input v-model.number="remoteWidthMeters" type="number" min="5" max="25" step="0.5" /></label>
        <label><span>进深 m</span><input v-model.number="remoteDepthMeters" type="number" min="5" max="20" step="0.5" /></label>
        <label><span>层数</span><select v-model.number="remoteFloors"><option value="">所有</option><option value="1">1</option><option value="2">2</option><option value="3">3</option></select></label>
        <label><span>卧室</span><select v-model.number="remoteBedrooms"><option value="">所有</option><option v-for="count in 8" :key="count" :value="count">{{ count }}</option></select></label>
        <label><span>楼梯</span><select v-model="remoteStairDirection"><option value="">所有</option><option value="up">上</option><option value="down">下</option><option value="left">左</option><option value="right">右</option></select></label>
        <label><span>露台</span><select v-model="remoteHasTerrace"><option value="">所有</option><option value="1">有</option><option value="0">无</option></select></label>
        <button type="button" class="ds-remote-search" :disabled="remoteLoading" @click="queryRemoteCatalog">
          {{ remoteLoading ? '查询中…' : '按尺寸查询' }}
        </button>
      </div>
      <div v-if="remoteError" class="ds-matcher-status warning" role="alert">{{ remoteError }}</div>
      <div v-else-if="remoteLoaded && remoteCached" class="ds-matcher-status" role="status">已从本地缓存读取</div>
      <div v-else-if="remoteWarnings.length" class="ds-matcher-status">{{ remoteWarnings.join('；') }}</div>
      <div v-else-if="!remoteRecords.length" class="ds-matcher-status">该尺寸暂无在线图纸</div>
      <ul class="ds-remote-list">
        <li v-for="record in visibleRemoteRecords" :key="record.id">
          <div class="ds-remote-images">
            <img
              v-if="record.planImageUrls[0]"
              :src="remoteFloorplanImageUrl(record.planImageUrls[0])"
              :alt="`${record.name} 平面图`"
              loading="lazy"
            />
            <img
              v-if="record.exteriorImageUrls[0]"
              :src="remoteFloorplanImageUrl(record.exteriorImageUrls[0])"
              :alt="`${record.name} 外观图`"
              loading="lazy"
            />
          </div>
          <strong>{{ record.name }}</strong>
          <small>{{ record.widthMm }} × {{ record.depthMm }} mm · {{ record.floors }}F · {{ record.bedrooms }} 卧</small>
          <div class="ds-remote-actions">
            <button type="button" @click="emit('show-exterior', remoteFloorplanImageUrl(record.exteriorImageUrls[0] ?? record.planImageUrls[0]))">查看外观</button>
            <a :href="record.sourceUrl" target="_blank" rel="noopener noreferrer">来源</a>
          </div>
          <small class="ds-remote-license">{{ record.license }}</small>
        </li>
      </ul>
      <button
        v-if="visibleRemoteRecords.length < remoteRecords.length"
        type="button"
        class="ds-remote-more"
        @click="remoteVisibleCount += 12"
      >
        再显示 {{ Math.min(12, remoteRecords.length - visibleRemoteRecords.length) }} 套
      </button>
    </div>
    <div v-else-if="!visibleMatches.length" class="ds-matcher-status">
      {{ activeTab === 'matches' ? '没有符合当前需求的图纸' : '暂无该类图纸' }}
    </div>

    <ul class="ds-matcher-list">
      <li v-for="item in visibleMatches" :key="item.record.id">
        <div class="ds-matcher-item">
          <div class="ds-matcher-copy">
            <strong>{{ item.record.name }}</strong>
            <small>
              {{ item.record.widthMm }} × {{ item.record.depthMm }} mm · {{ item.record.floors }}F
            </small>
            <small v-if="item.record.source.reference">{{ item.record.source.reference }}</small>
          </div>
          <div class="ds-matcher-score">
            <span>{{ item.score }}</span>
            <small>匹配度</small>
          </div>
        </div>
        <div class="ds-matcher-tags">
          <code v-for="tag in item.record.tags" :key="tag">{{ tag }}</code>
        </div>
        <div v-if="item.reasons.length" class="ds-matcher-detail">
          {{ item.reasons.join(' · ') }}
        </div>
        <div v-if="item.gaps.length" class="ds-matcher-detail warning">
          缺少：{{ item.gaps.join(' / ') }}
        </div>
        <button type="button" class="ds-matcher-apply" @click="emit('apply-plan', item.record)">
          <View :size="12" />套用并出外观
        </button>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { View } from 'lucide-vue-next';
import {
  DESIGN_ROOM_KINDS,
  matchDesignFloorplans,
  type DesignFloorplanRecord,
  type DesignFloorplanRequirement,
  type DesignRemoteFloorplan,
  type JiangxiRoomKind,
} from '@yan-zhi/shared';
import {
  listDesignFloorplans,
  listRemoteDesignFloorplans,
  remoteFloorplanImageUrl,
} from './designStudioFloorplanApi';

type MatcherTab = 'recommended' | 'trending' | 'matches' | 'remote';

const emit = defineEmits<{
  (event: 'apply-plan', record: DesignFloorplanRecord): void;
  (event: 'show-exterior', imageUrl: string): void;
}>();

const activeTab = ref<MatcherTab>('recommended');
const records = ref<DesignFloorplanRecord[]>([]);
const loading = ref(false);
const loadError = ref('');
const remoteLoading = ref(false);
const remoteError = ref('');
const remoteLoaded = ref(false);
const remoteCached = ref(false);
const remoteRecords = ref<DesignRemoteFloorplan[]>([]);
const remoteWarnings = ref<string[]>([]);
const remoteWidthMeters = ref(13.6);
const remoteDepthMeters = ref(8.4);
const remoteVisibleCount = ref(12);
const remoteFloors = ref<number | ''>('');
const remoteBedrooms = ref<number | ''>('');
const remoteStairDirection = ref<'' | 'up' | 'down' | 'left' | 'right'>('');
const remoteHasTerrace = ref<'' | '1' | '0'>('');

const profile = reactive<DesignFloorplanRequirement>({
  floors: undefined,
  minWidthMm: undefined,
  maxWidthMm: undefined,
  minDepthMm: undefined,
  maxDepthMm: undefined,
  keyword: '',
  tags: [],
  requiredRoomKinds: [],
});

const roomKindLabels: Record<JiangxiRoomKind, string> = {
  living: '客厅',
  bedroom: '卧室',
  elderBedroom: '老人房',
  dining: '餐厨',
  kitchen: '厨房',
  bathroom: '卫生间',
  storage: '储藏',
  farmTool: '农具',
  corridor: '走廊',
  stair: '楼梯',
  terrace: '露台',
};

const roomKinds = DESIGN_ROOM_KINDS.map((kind) => ({ value: kind, label: roomKindLabels[kind] }));

const availableTags = computed(() => {
  const preferred = ['推荐', '网红案例'];
  const rest = [...new Set(records.value.flatMap((record) => record.tags))]
    .filter((tag) => !preferred.includes(tag))
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));
  return [...preferred, ...rest];
});

const recommendedMatches = computed(() => matchDesignFloorplans(records.value, { tags: ['推荐'] }, 12));
const trendingMatches = computed(() => matchDesignFloorplans(records.value, { tags: ['网红案例'] }, 12));
const requirementMatches = computed(() => matchDesignFloorplans(records.value, profile, 12));
const visibleRemoteRecords = computed(() => remoteRecords.value.slice(0, remoteVisibleCount.value));

const visibleMatches = computed(() => {
  if (activeTab.value === 'recommended') return recommendedMatches.value;
  if (activeTab.value === 'trending') return trendingMatches.value;
  return requirementMatches.value;
});

function toggleTag(tag: string): void {
  const current = profile.tags ?? [];
  profile.tags = current.includes(tag)
    ? current.filter((item) => item !== tag)
    : [...current, tag];
}

function toggleRoomKind(kind: JiangxiRoomKind): void {
  const current = profile.requiredRoomKinds ?? [];
  profile.requiredRoomKinds = current.includes(kind)
    ? current.filter((item) => item !== kind)
    : [...current, kind];
}

async function queryRemoteCatalog(): Promise<void> {
  const widthMm = Math.round(remoteWidthMeters.value * 1000);
  const depthMm = Math.round(remoteDepthMeters.value * 1000);
  if (!(widthMm >= 3000 && widthMm <= 30000)) {
    remoteError.value = '面宽需在 5~25 米之间';
    return;
  }
  if (!(depthMm >= 3000 && depthMm <= 25000)) {
    remoteError.value = '进深需在 5~20 米之间';
    return;
  }
  remoteLoading.value = true;
  remoteError.value = '';
  remoteWarnings.value = [];
  try {
    const result = await listRemoteDesignFloorplans({
      widthMm,
      depthMm,
      floors: remoteFloors.value === '' ? undefined : remoteFloors.value,
      bedrooms: remoteBedrooms.value === '' ? undefined : remoteBedrooms.value,
      stairDirection: remoteStairDirection.value || undefined,
      hasTerrace: remoteHasTerrace.value === '' ? undefined : remoteHasTerrace.value === '1',
    });
    if (result.ok) {
      remoteRecords.value = result.data.records;
      remoteWarnings.value = result.data.warnings;
      remoteLoaded.value = true;
      remoteCached.value = result.data.cached;
      remoteVisibleCount.value = 12;
    } else {
      remoteError.value = result.message;
      remoteRecords.value = [];
    }
  } finally {
    remoteLoading.value = false;
  }
}

async function openRemoteTab(): Promise<void> {
  activeTab.value = 'remote';
  if (!remoteLoaded.value) await queryRemoteCatalog();
}

onMounted(async () => {
  loading.value = true;
  loadError.value = '';
  try {
    const result = await listDesignFloorplans();
    if (result.ok) {
      records.value = result.data.records;
    } else {
      loadError.value = result.message;
    }
  } finally {
    loading.value = false;
  }
});
</script>

<style scoped>
.ds-plan-matcher {
  padding: var(--space-2);
  border-top: 1px solid var(--color-border);
}

.ds-matcher-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.ds-matcher-head span {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-matcher-head strong {
  color: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 9px;
}

.ds-matcher-tabs {
  display: flex;
  gap: 3px;
  margin-top: var(--space-2);
}

.ds-matcher-tabs button {
  flex: 1;
  min-height: 28px;
  padding: 0 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 8px;
  cursor: pointer;
}

.ds-matcher-tabs button.active {
  border-color: var(--color-primary-ring);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-matcher-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
  margin-top: var(--space-2);
}

.ds-matcher-form label {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-matcher-form .ds-matcher-wide {
  grid-column: 1 / -1;
}

.ds-matcher-form input {
  width: 100%;
  min-width: 0;
  height: 26px;
  padding: 0 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-surface);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-matcher-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  margin-top: 6px;
}

.ds-matcher-chips button {
  padding: 4px 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 8px;
  cursor: pointer;
}

.ds-matcher-chips button.active {
  border-color: var(--color-primary-ring);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ds-matcher-status {
  margin-top: 6px;
  padding: 5px 6px;
  border-left: 2px solid var(--color-border);
  background: var(--color-bg-secondary);
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.45;
}

.ds-matcher-status.warning {
  color: var(--color-error, #b00020);
}

.ds-matcher-list {
  display: grid;
  gap: 6px;
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}

.ds-matcher-list li {
  padding: 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg);
}

.ds-matcher-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
}

.ds-matcher-copy {
  min-width: 0;
}

.ds-matcher-copy strong,
.ds-matcher-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-matcher-copy strong {
  color: var(--color-text);
  font-size: 9px;
}

.ds-matcher-copy small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-matcher-score {
  flex: none;
  text-align: right;
}

.ds-matcher-score span {
  display: block;
  color: var(--color-primary);
  font-family: var(--font-mono);
  font-size: 10px;
}

.ds-matcher-score small {
  color: var(--color-text-tertiary);
  font-size: 7px;
}

.ds-matcher-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  margin-top: 5px;
}

.ds-matcher-tags code {
  padding: 2px 4px;
  border-radius: var(--radius-xs);
  background: var(--color-bg-secondary);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 7px;
}

.ds-matcher-detail {
  margin-top: 4px;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.45;
}

.ds-matcher-detail.warning {
  color: var(--color-warning, #b7791f);
}

.ds-matcher-apply {
  width: 100%;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  margin-top: 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-surface);
  font-size: 8px;
  cursor: pointer;
}

.ds-matcher-apply:hover,
.ds-matcher-apply:focus-visible {
  border-color: var(--color-primary);
  color: var(--color-primary);
  outline: none;
}

.ds-remote-query {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
  margin-top: var(--space-2);
}

.ds-remote-query label {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.ds-remote-query input,
.ds-remote-query select {
  width: 100%;
  min-width: 0;
  height: 26px;
  padding: 0 5px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-surface);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-remote-search {
  grid-column: 1 / -1;
  height: 28px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text);
  background: var(--color-surface);
  font-size: 8px;
  cursor: pointer;
}

.ds-remote-search:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ds-remote-list {
  display: grid;
  gap: 7px;
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}

.ds-remote-list li {
  padding: 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg);
}

.ds-remote-images {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  margin-bottom: 5px;
}

.ds-remote-images img {
  width: 100%;
  aspect-ratio: 4 / 3;
  object-fit: cover;
  border-radius: var(--radius-xs);
  background: var(--color-bg-secondary);
}

.ds-remote-list strong,
.ds-remote-list small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ds-remote-list strong {
  color: var(--color-text);
  font-size: 9px;
}

.ds-remote-list small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.ds-remote-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  margin-top: 5px;
}

.ds-remote-actions button,
.ds-remote-actions a {
  flex: 1;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  font-size: 8px;
  text-decoration: none;
  cursor: pointer;
}

.ds-remote-actions button:hover,
.ds-remote-actions a:hover,
.ds-remote-actions button:focus-visible,
.ds-remote-actions a:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary);
  outline: none;
}

.ds-remote-license {
  margin-top: 4px;
  color: var(--color-text-tertiary);
  font-size: 7px !important;
  white-space: normal !important;
  line-height: 1.4;
}

.ds-remote-more {
  width: 100%;
  height: 28px;
  margin-top: 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: var(--color-bg);
  font-size: 8px;
  cursor: pointer;
}

@media (max-width: 560px) {
  .ds-remote-query {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 560px) {
  .ds-matcher-form {
    grid-template-columns: 1fr;
  }
}
</style>

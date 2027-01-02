<template>
  <section class="audit-page" :class="{ 'is-embedded': embedded }" aria-label="审计时间线">
    <header class="audit-head">
      <div class="audit-copy">
        <h1 v-if="!embedded">审计时间线</h1>
        <p>它替你做了什么：工具调用、出网动作、审查、路径授权与凭证使用统一留痕。</p>
      </div>
      <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
    </header>

    <div class="audit-filters" role="tablist" aria-label="审计类别">
      <button
        v-for="f in filters"
        :key="f.value"
        type="button"
        class="audit-chip"
        :class="{ active: category === f.value }"
        @click="selectCategory(f.value)"
      >
        {{ f.label }}
        <span v-if="f.value === ''" class="audit-chip-count">{{ totalCount }}</span>
        <span v-else-if="counts[f.value]" class="audit-chip-count">{{ counts[f.value] }}</span>
      </button>
    </div>

    <el-empty v-if="!loading && events.length === 0" description="当前时间范围内没有审计事件，试试放宽筛选" :image-size="100" />
    <ol v-else class="audit-list">
      <li v-for="e in events" :key="e.id" class="audit-item">
        <span class="audit-dot" :class="`is-${e.category}`" aria-hidden="true"></span>
        <div class="audit-body">
          <div class="audit-row">
            <strong class="audit-action">{{ e.action }}</strong>
            <el-tag size="small" effect="plain">{{ categoryLabel(e.category) }}</el-tag>
            <el-tag v-if="e.decision" size="small" :type="decisionType(e.decision)" effect="light">{{ e.decision }}</el-tag>
            <span class="audit-time">{{ formatTime(e.createdAt) }}</span>
          </div>
          <div v-if="e.target" class="audit-target">{{ e.target }}</div>
          <div v-if="e.reason" class="audit-reason">{{ e.reason }}</div>
        </div>
      </li>
    </ol>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import { api } from '../api/client';

defineProps<{ embedded?: boolean }>();

interface AuditEvent {
  id: string;
  category: string;
  action: string;
  target: string | null;
  decision: string | null;
  reason: string | null;
  createdAt: number;
}

const filters = [
  { label: '全部', value: '' },
  { label: '工具', value: 'tool' },
  { label: '审查', value: 'review' },
  { label: '路径', value: 'path' },
  { label: '凭证', value: 'credential' },
  { label: '目标', value: 'goal' },
];

const events = ref<AuditEvent[]>([]);
const counts = ref<Record<string, number>>({});
const category = ref('');
const loading = ref(false);

const totalCount = computed(() => Object.values(counts.value).reduce((sum, n) => sum + (Number(n) || 0), 0));

function categoryLabel(cat: string): string {
  const map: Record<string, string> = {
    tool: '工具', review: '审查', path: '路径', credential: '凭证', goal: '目标', outbound: '出网',
  };
  return map[cat] || cat;
}

function decisionType(decision: string): 'success' | 'warning' | 'danger' | 'info' {
  if (/denied|block|error|failed/i.test(decision)) return 'danger';
  if (/ask|confirm/i.test(decision)) return 'warning';
  if (/ok|allow|done|changed/i.test(decision)) return 'success';
  return 'info';
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return String(ts);
  }
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    const query = category.value ? `&category=${encodeURIComponent(category.value)}` : '';
    const r = await api.get<any>(`/audit/timeline?limit=100${query}`);
    const data = (r as any)?.data || {};
    events.value = Array.isArray(data.events) ? data.events : [];
    counts.value = data.counts && typeof data.counts === 'object' ? data.counts : {};
  } catch {
    events.value = [];
  } finally {
    loading.value = false;
  }
}

function selectCategory(value: string): void {
  category.value = value;
  void load();
}

onMounted(() => { void load(); });
</script>

<style scoped>
.audit-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  max-width: 960px;
  margin: 0 auto;
  width: 100%;
  /* 填满可用高度（2026-12-29 空间审计：桌面底部 88% 空白） */
  flex: 1;
  min-height: 0;
}

/* 无记录时空态在整个时间线区域居中，而不是顶部一小坨 */
.audit-page > .el-empty {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.audit-page.is-embedded {
  padding: 0;
  max-width: none;
}

.audit-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}

.audit-copy h1 {
  margin: 0 0 var(--space-1);
  font-size: var(--font-size-lg);
  color: var(--color-text);
}

.audit-copy p {
  margin: 0;
  font-size: var(--font-size-sm);
  color: var(--color-text-secondary);
}

.audit-filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.audit-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.audit-chip.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.audit-chip-count {
  font-size: var(--font-size-xs);
  opacity: 0.8;
}

.audit-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.audit-item {
  display: flex;
  gap: var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
}

.audit-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--color-text-tertiary);
}

.audit-dot.is-review { background: var(--color-warning); }
.audit-dot.is-credential { background: var(--color-danger); }
.audit-dot.is-tool { background: var(--color-primary); }
.audit-dot.is-goal { background: var(--color-success); }

.audit-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.audit-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.audit-action {
  font-size: var(--font-size-base);
  color: var(--color-text);
}

.audit-time {
  margin-left: auto;
  font-size: var(--font-size-xs);
  color: var(--color-text-tertiary);
  white-space: nowrap;
}

.audit-target {
  font-size: var(--font-size-sm);
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.audit-reason {
  font-size: var(--font-size-sm);
  color: var(--color-text-secondary);
}
</style>

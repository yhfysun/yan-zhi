<template>
  <section class="career-job-panel" aria-label="职位漏斗">
    <div class="career-job-toolbar">
      <div class="career-filter-row" role="group" aria-label="职位筛选">
        <button
          v-for="item in filters"
          :key="item.key"
          type="button"
          class="career-filter"
          :class="{ active: filter === item.key }"
          :aria-pressed="filter === item.key"
          @click="$emit('update:filter', item.key)"
        >
          {{ item.label }}
          <span>{{ countOf(item.key) }}</span>
        </button>
      </div>
      <label class="career-search">
        <Search :size="15" aria-hidden="true" />
        <span class="sr-only">搜索职位或公司</span>
        <input
          :value="query"
          type="search"
          placeholder="搜索职位或公司"
          autocomplete="off"
          @input="$emit('update:query', ($event.target as HTMLInputElement).value)"
        />
      </label>
    </div>

    <div class="career-job-table-head" aria-hidden="true">
      <span>职位 / 公司</span>
      <span>匹配</span>
      <span>层级</span>
      <span>主要风险</span>
      <span>状态</span>
      <span></span>
    </div>

    <div v-if="jobs.length" class="career-job-list" role="list">
      <div v-for="job in jobs" :key="job.id" role="listitem">
        <button
          type="button"
          class="career-job-row"
          :class="{ selected: job.id === selectedId }"
          :aria-pressed="job.id === selectedId"
          @click="$emit('select', job.id)"
        >
        <span class="career-job-main">
          <strong>{{ job.title }}</strong>
          <small>
            {{ job.company }}
            <span aria-hidden="true">·</span>
            {{ job.location }} {{ job.workMode }}
            <span aria-hidden="true">·</span>
            {{ job.verifiedAt }}
          </small>
        </span>
        <span class="career-score" :aria-label="`${job.score} 分，${careerBand(job.score)} 级`">
          <b>{{ job.score }}</b>
          <em :class="`band-${careerBand(job.score).toLowerCase()}`">{{ careerBand(job.score) }}</em>
        </span>
        <span class="career-level">
          {{ job.level }}
          <small>{{ confidenceLabel(job.confidence) }}</small>
        </span>
        <span class="career-risk-chips">
          <span
            v-for="risk in job.risks.slice(0, 2)"
            :key="risk.label"
            :class="{ warn: risk.severity !== 'low' }"
          >
            {{ risk.label }}
          </span>
        </span>
        <span class="career-status" :class="`status-${job.status}`">
          {{ statusLabel(job.status) }}
        </span>
        <ChevronRight class="career-row-arrow" :size="17" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-else class="career-empty" role="status">
      <SearchX :size="24" aria-hidden="true" />
      <strong>没有符合条件的职位</strong>
      <span>调整筛选或搜索词后再试。</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ChevronRight, Search, SearchX } from 'lucide-vue-next';
import type { CareerJob } from './career-types';
import { careerBand, type CareerFilter } from './career-model';

const props = defineProps<{
  jobs: readonly CareerJob[];
  allJobs: readonly CareerJob[];
  selectedId: string;
  filter: CareerFilter;
  query: string;
}>();

defineEmits<{
  select: [id: string];
  'update:filter': [filter: CareerFilter];
  'update:query': [query: string];
}>();

const filters: Array<{ key: CareerFilter; label: string }> = [
  { key: 'all', label: '待处理' },
  { key: 'high', label: '高匹配' },
  { key: 'evidence', label: '待补证据' },
  { key: 'applied', label: '已投递' },
];

function countOf(filter: CareerFilter): number {
  if (filter === 'high') return props.allJobs.filter((job) => job.score >= 75).length;
  if (filter === 'evidence') return props.allJobs.filter((job) => job.needsEvidence).length;
  if (filter === 'applied') return props.allJobs.filter((job) => job.applied).length;
  return props.allJobs.length;
}

function confidenceLabel(value: CareerJob['confidence']): string {
  if (value === 'high') return '高置信度';
  if (value === 'medium') return '中置信度';
  return '低置信度';
}

function statusLabel(value: CareerJob['status']): string {
  if (value === 'invest') return '值得投入';
  if (value === 'prepare') return '准备材料';
  if (value === 'applied') return '已投递';
  if (value === 'interview') return '面试中';
  if (value === 'skip') return '不建议';
  return '待决策';
}
</script>

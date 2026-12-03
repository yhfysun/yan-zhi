<template>
  <div class="career-analytics-layout">
    <section class="career-panel">
      <header class="career-panel-head">
        <div>
          <h2>求职漏斗</h2>
          <p>最近 30 天 · {{ jobs.length }} 个已评估岗位</p>
        </div>
        <span class="career-chip">回复率 {{ responseRate }}%</span>
      </header>
      <div class="career-panel-body">
        <div class="career-funnel">
          <div v-for="row in funnel" :key="row.label" class="career-funnel-row">
            <span>{{ row.label }}</span>
            <i><b :style="{ width: `${row.width}%` }"></b></i>
            <em>{{ row.value }}</em>
          </div>
        </div>
        <div class="career-insight-callout">
          已投递 {{ appliedCount }} 个岗位，进入面试 {{ interviewCount }} 个。
          {{ topGaps.length ? `当前最常出现的证据缺口是“${topGaps[0].requirement}”。` : '当前没有反复出现的证据缺口。' }}
        </div>
      </div>
    </section>
    <section class="career-panel">
      <header class="career-panel-head">
        <div>
          <h2>本周最值得补强</h2>
          <p>来自多次评估中反复出现的证据缺口。</p>
        </div>
      </header>
      <div class="career-panel-body">
        <div class="career-insight-list">
          <div v-for="gap in topGaps" :key="gap.requirement">
            <strong>{{ gap.requirement }}</strong>
            <p>{{ gap.count }} 个岗位仍缺少强证据，建议先补充可核验的项目范围、动作和结果。</p>
          </div>
          <div v-if="!topGaps.length">
            <strong>暂无集中缺口</strong>
            <p>继续导入岗位并完成评估后，这里会按出现频率汇总证据缺口。</p>
          </div>
        </div>
        <button class="career-button soft career-full-button" type="button" @click="$emit('plan')">
          <Route :size="15" />
          生成 7 天补强计划
        </button>
        <button class="career-button career-full-button" type="button" :disabled="evaluating" @click="$emit('evaluate-all')">
          <RefreshCw :size="15" />
          {{ evaluating ? '正在评估…' : '批量重新评估' }}
        </button>
        <button class="career-button career-full-button" type="button" :disabled="revalidating" @click="$emit('revalidate-all')">
          <RefreshCw :size="15" />
          {{ revalidating ? '正在复查岗位…' : '复查全部岗位状态' }}
        </button>
        <div class="career-data-actions">
          <button class="career-button small" type="button" @click="$emit('export-data')">
            <Download :size="14" />
            导出档案
          </button>
          <button class="career-button small" type="button" @click="archiveInput?.click()">
            <Upload :size="14" />
            导入档案
          </button>
          <button class="career-button small danger" type="button" @click="$emit('clear-data')">
            <Trash2 :size="14" />
            清空数据
          </button>
        </div>
        <input
          ref="archiveInput"
          class="sr-only"
          type="file"
          accept=".json,application/json"
          @change="onArchiveFile"
        />
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { Download, RefreshCw, Route, Trash2, Upload } from 'lucide-vue-next';
import { computed, ref } from 'vue';
import type { CareerJob } from './career-types';

const props = defineProps<{
  jobs: readonly CareerJob[];
  evaluating?: boolean;
  revalidating?: boolean;
}>();
const emit = defineEmits<{
  plan: [];
  'evaluate-all': [];
  'revalidate-all': [];
  'export-data': [];
  'import-data': [file: File];
  'clear-data': [];
}>();
const archiveInput = ref<HTMLInputElement | null>(null);

function onArchiveFile(event: Event): void {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (file) emit('import-data', file);
  (event.target as HTMLInputElement).value = '';
}

const appliedCount = computed(() => props.jobs.filter((job) => job.applied).length);
const interviewCount = computed(() => props.jobs.filter((job) => job.status === 'interview').length);
const responseRate = computed(() => appliedCount.value
  ? Math.round((interviewCount.value / appliedCount.value) * 100)
  : 0);
const funnel = computed(() => {
  const rows = [
    { label: '已评估', value: props.jobs.length },
    { label: '值得投入', value: props.jobs.filter((job) => job.score >= 75).length },
    { label: '已投递', value: appliedCount.value },
    { label: '进入面试', value: interviewCount.value },
  ];
  const max = Math.max(1, ...rows.map((row) => row.value));
  return rows.map((row) => ({
    ...row,
    width: Math.max(row.value ? 8 : 0, Math.round((row.value / max) * 100)),
  }));
});
const topGaps = computed(() => {
  const counts = new Map<string, number>();
  for (const job of props.jobs) {
    for (const requirement of job.requirements) {
      if (requirement.strength === 'strong') continue;
      counts.set(requirement.requirement, (counts.get(requirement.requirement) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([requirement, count]) => ({ requirement, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
});
</script>

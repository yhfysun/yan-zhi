<template>
  <div class="career-analytics-layout">
    <section class="career-panel">
      <header class="career-panel-head">
        <div>
          <h2>求职漏斗</h2>
          <p>最近 30 天 · {{ jobs.length }} 个已评估岗位</p>
        </div>
        <span class="career-chip">回复率 21.4%</span>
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
          高匹配岗位的面试转化率是低匹配岗位的 2.4 倍。继续控制投递量，把时间留给 A / B 级岗位和证据补齐。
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
          <div>
            <strong>LLM 评测体系</strong>
            <p>7 个目标岗位要求可视化评测与回归机制。当前只有 1 条部分证据。</p>
          </div>
          <div>
            <strong>管理跨度与组织影响</strong>
            <p>4 个负责人岗位要求 5 人以上团队。现有证据只支持项目协作。</p>
          </div>
          <div>
            <strong>成本与容量治理</strong>
            <p>已有推理成本结果，但缺少可复述的容量规划过程。</p>
          </div>
        </div>
        <button class="career-button soft career-full-button" type="button" @click="$emit('plan')">
          <Route :size="15" />
          生成 7 天补强计划
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { Route } from 'lucide-vue-next';
import type { CareerJob } from './career-types';

const props = defineProps<{ jobs: readonly CareerJob[] }>();
defineEmits<{ plan: [] }>();

const funnel = [
  { label: '已评估', value: props.jobs.length, width: 100 },
  { label: '值得投入', value: props.jobs.filter((job) => job.score >= 75).length, width: 68 },
  { label: '已投递', value: props.jobs.filter((job) => job.applied).length, width: 42 },
  { label: '进入面试', value: props.jobs.filter((job) => job.status === 'interview').length, width: 22 },
];
</script>

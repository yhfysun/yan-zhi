<template>
  <div class="career-vault-layout">
    <section class="career-panel career-vault-main">
      <header class="career-panel-head">
        <div>
          <h2>主简历与证据账本</h2>
          <p>所有定制版本都必须回到主简历和可核验证据。</p>
        </div>
        <span class="career-good-chip">{{ verifiedCount }} / {{ totalEvidence }} 已核验</span>
      </header>
      <div class="career-panel-body">
        <div class="career-master-resume">
          <span><FileText :size="21" /></span>
          <div>
            <strong>陈屿_主简历_v6.md</strong>
            <small>最后更新 2026-12-03 · 本地存储 · 2 个来源附件</small>
          </div>
          <button class="career-button small" type="button" @click="$emit('edit-master')">查看来源</button>
        </div>
        <p class="career-vault-note">
          主简历保留真实职级、团队范围、技术栈和结果数字。生成定制版本时只允许改写顺序与表达，不新增事实。
        </p>
        <div class="career-vault-table" role="table" aria-label="履历证据">
          <div class="head" role="row">
            <span role="columnheader">经历</span>
            <span role="columnheader">可复用证据</span>
            <span role="columnheader">核验</span>
            <span role="columnheader">最近使用</span>
          </div>
          <div v-for="item in evidenceRows" :key="item.title" class="row" role="row">
            <span><strong>{{ item.title }}</strong><small>{{ item.period }}</small></span>
            <span>{{ item.detail }}</span>
            <span><em :class="item.state">{{ item.state === 'complete' ? '证据完整' : '待补 1 项' }}</em></span>
            <span>{{ item.used }}</span>
          </div>
        </div>
      </div>
    </section>

    <aside class="career-vault-side">
      <section class="career-panel">
        <header class="career-panel-head">
          <div>
            <h2>简历版本</h2>
            <p>{{ versions.length }} 个定制版本</p>
          </div>
        </header>
        <div class="career-version-list">
          <article v-for="version in versions" :key="version.id" class="career-version-row">
            <span><FileCheck2 :size="18" /></span>
            <div>
              <strong>{{ version.company }} · {{ version.jobTitle }}</strong>
              <small>{{ formatDate(version.createdAt) }} · {{ version.bullets.length }} 条证据要点</small>
            </div>
            <button type="button" aria-label="查看简历版本" @click="$emit('open-version', version)">
              <ChevronRight :size="17" />
            </button>
          </article>
          <div v-if="!versions.length" class="career-empty compact">
            <FilePenLine :size="22" />
            <strong>还没有定制简历</strong>
            <span>从职位详情开始制作第一份。</span>
          </div>
        </div>
      </section>
      <section class="career-panel career-vault-quality">
        <header class="career-panel-head">
          <div>
            <h2>材料质量</h2>
            <p>当前主简历的可投递性。</p>
          </div>
        </header>
        <div class="career-panel-body">
          <div class="career-quality-score"><strong>92</strong><span>ATS 兼容性 / 100</span></div>
          <div class="career-quality-list">
            <div><CheckCircle2 :size="15" />标题层级清晰，关键词自然分布。</div>
            <div><CheckCircle2 :size="15" />18 条数字和范围均可追溯到来源。</div>
            <div class="warn"><AlertTriangle :size="15" />独立项目缺少一次评测样本量。</div>
            <div class="warn"><AlertTriangle :size="15" />带教经历不能包装成正式管理。</div>
          </div>
        </div>
      </section>
    </aside>
  </div>
</template>

<script setup lang="ts">
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  FileCheck2,
  FilePenLine,
  FileText,
} from 'lucide-vue-next';
import type { CareerResumeVersion } from './career-types';

defineProps<{ versions: readonly CareerResumeVersion[] }>();
defineEmits<{ 'edit-master': []; 'open-version': [version: CareerResumeVersion] }>();

const evidenceRows = [
  { title: '知行智能 · 高级后端工程师', period: '2022-06 至今', detail: '7 条 · Agent 平台、推理网关、稳定性', state: 'complete', used: 'AI 应用平台' },
  { title: '远川科技 · 后端工程师', period: '2019-04 - 2022-05', detail: '6 条 · 高并发交易、缓存、故障演练', state: 'complete', used: '大模型基础设施' },
  { title: '独立项目 · 文档智能体', period: '2025-02 - 2025-09', detail: '3 条 · 检索评测、工具调用、成本控制', state: 'pending', used: 'Agent 平台后端' },
  { title: '团队协作与带教', period: '跨两段经历', detail: '2 条 · 4 人协作、代码评审、故障复盘', state: 'pending', used: '负责人岗位' },
];
const totalEvidence = 20;
const verifiedCount = 18;

function formatDate(value: string | number): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
</script>

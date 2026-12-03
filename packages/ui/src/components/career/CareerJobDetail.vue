<template>
  <aside class="career-detail" aria-labelledby="career-detail-title">
    <header class="career-detail-head">
      <div>
        <p>{{ job.company }} · {{ job.source }}</p>
        <h2 id="career-detail-title">{{ job.title }}</h2>
      </div>
      <button class="career-icon-button career-detail-close" type="button" aria-label="关闭职位详情" @click="$emit('close')">
        <X :size="19" />
      </button>
    </header>

    <div class="career-detail-meta">
      <span><MapPin :size="14" />{{ job.location }} · {{ job.workMode }}</span>
      <span><BadgeDollarSign :size="14" />{{ job.salary }}</span>
      <span><Clock3 :size="14" />{{ job.verifiedAt }}核验</span>
    </div>

    <section class="career-score-hero">
      <div class="career-score-ring" :class="`ring-${careerBand(job.score).toLowerCase()}`">
        <strong>{{ job.score }}</strong>
        <span>{{ careerBand(job.score) }} 级</span>
      </div>
      <div>
        <h3>{{ careerRecommendationLabel(job) }}</h3>
        <p>{{ job.summary }}</p>
        <div class="career-chip-line">
          <span :class="{ good: job.confidence === 'high', warn: job.confidence !== 'high' }">
            {{ job.confidence === 'high' ? '高置信度' : job.confidence === 'medium' ? '中置信度' : '低置信度' }}
          </span>
          <span>{{ job.gates.filter((gate) => !gate.pass).length }} 项门槛待确认</span>
        </div>
      </div>
    </section>

    <section class="career-detail-section">
      <div class="career-section-title">
        <h3>分维度匹配</h3>
        <span>规则 v1.0</span>
      </div>
      <div class="career-dimension-list">
        <div v-for="dimension in job.dimensions" :key="dimension.label" class="career-dimension">
          <span>{{ dimension.label }}</span>
          <i><b :style="{ width: `${dimension.score}%` }"></b></i>
          <em>{{ dimension.score }}</em>
        </div>
      </div>
    </section>

    <section class="career-detail-section">
      <div class="career-section-title">
        <h3>硬性门槛</h3>
        <span>{{ job.gates.filter((gate) => gate.pass).length }}/{{ job.gates.length }} 通过</span>
      </div>
      <div class="career-gate-list">
        <div v-for="gate in job.gates" :key="gate.label" class="career-gate-row">
          <span class="career-gate-icon" :class="gate.pass ? 'pass' : 'warn'">
            <Check v-if="gate.pass" :size="12" />
            <AlertCircle v-else :size="12" />
          </span>
          <span>
            <strong>{{ gate.label }}</strong>
            <small>{{ gate.detail }}</small>
          </span>
        </div>
      </div>
    </section>

    <section class="career-detail-section">
      <div class="career-section-title">
        <h3>要求 → 证据</h3>
        <span>不改事实</span>
      </div>
      <div class="career-evidence-list">
        <div v-for="item in job.requirements" :key="item.requirement" class="career-evidence-row">
          <span class="career-evidence-mark" :class="item.strength">
            <Link2 v-if="item.strength !== 'missing'" :size="13" />
            <CircleDashed v-else :size="13" />
          </span>
          <span class="career-evidence-copy">
            <strong>{{ item.requirement }}</strong>
            <small>{{ item.note }}</small>
          </span>
          <em :class="item.strength">{{ strengthLabel(item.strength) }}</em>
        </div>
      </div>
    </section>

    <section class="career-detail-section">
      <div class="career-section-title">
        <h3>风险与缺口</h3>
        <span>{{ job.risks.length }} 项</span>
      </div>
      <div class="career-risk-list">
        <div v-for="risk in job.risks" :key="risk.label" class="career-risk-row">
          <span class="career-risk-level" :class="risk.severity">{{ risk.severity === 'high' ? '高' : risk.severity === 'medium' ? '中' : '低' }}</span>
          <span>
            <strong>{{ risk.label }}</strong>
            <small>{{ risk.detail }}</small>
          </span>
        </div>
      </div>
    </section>

    <footer class="career-detail-footer">
      <button class="career-button primary career-tailor-cta" type="button" @click="$emit('tailor')">
        <FilePenLine :size="17" />
        定制简历
      </button>
      <div class="career-detail-secondary">
        <span>提交与发送由你确认</span>
        <button type="button" @click="$emit('evaluate')">
          <RefreshCw :size="14" />
          重新评估
        </button>
        <button type="button" @click="$emit('skip')"><ArchiveX :size="14" />不适合</button>
        <button type="button" @click="$emit('mark-applied')">
          <CheckCheck :size="14" />
          标记已投递
        </button>
      </div>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import {
  AlertCircle,
  ArchiveX,
  BadgeDollarSign,
  Check,
  CheckCheck,
  CircleDashed,
  Clock3,
  FilePenLine,
  Link2,
  MapPin,
  RefreshCw,
  X,
} from 'lucide-vue-next';
import type { CareerJob } from './career-types';
import { careerBand, careerRecommendationLabel } from './career-model';

defineProps<{ job: CareerJob }>();
defineEmits<{ close: []; tailor: []; skip: []; evaluate: []; 'mark-applied': [] }>();

function strengthLabel(value: CareerJob['requirements'][number]['strength']): string {
  if (value === 'strong') return '覆盖';
  if (value === 'partial') return '部分';
  return '待补';
}
</script>

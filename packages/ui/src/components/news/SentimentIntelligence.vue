<template>
  <section v-if="intelligence" class="sentiment-intel" aria-label="舆情综合研判">
    <div class="sentiment-intel-grid">
      <section class="sentiment-intel-block">
        <div class="sentiment-intel-block-head">
          <h4>大方向判断</h4>
          <span class="sentiment-intel-stance" :class="stanceClass(intelligence.majorDirection.stance)">
            {{ stanceLabel(intelligence.majorDirection.stance) }}
          </span>
        </div>
        <p class="sentiment-intel-lead">{{ intelligence.majorDirection.summary }}</p>
        <div v-if="intelligence.majorDirection.drivers.length" class="sentiment-intel-list">
          <span class="sentiment-intel-label">核心驱动</span>
          <ul>
            <li v-for="item in intelligence.majorDirection.drivers" :key="item">{{ item }}</li>
          </ul>
        </div>
        <div v-if="intelligence.majorDirection.watchpoints.length" class="sentiment-intel-list">
          <span class="sentiment-intel-label">观察点</span>
          <ul>
            <li v-for="item in intelligence.majorDirection.watchpoints" :key="item">{{ item }}</li>
          </ul>
        </div>
      </section>

      <section class="sentiment-intel-block">
        <div class="sentiment-intel-block-head">
          <h4>行业分析</h4>
          <span class="sentiment-intel-stance" :class="stanceClass(intelligence.industry.stance)">
            {{ stanceLabel(intelligence.industry.stance) }}
          </span>
        </div>
        <p class="sentiment-intel-lead">{{ intelligence.industry.summary }}</p>
        <div class="sentiment-intel-split">
          <div v-if="intelligence.industry.opportunities.length" class="sentiment-intel-list">
            <span class="sentiment-intel-label">机会信号</span>
            <ul>
              <li v-for="item in intelligence.industry.opportunities" :key="item">{{ item }}</li>
            </ul>
          </div>
          <div v-if="intelligence.industry.risks.length" class="sentiment-intel-list">
            <span class="sentiment-intel-label">行业风险</span>
            <ul>
              <li v-for="item in intelligence.industry.risks" :key="item">{{ item }}</li>
            </ul>
          </div>
        </div>
        <div v-if="intelligence.industry.marketSignals.length" class="sentiment-intel-list sentiment-intel-market">
          <span class="sentiment-intel-label">行业板块快照</span>
          <ul>
            <li v-for="item in intelligence.industry.marketSignals" :key="item">{{ item }}</li>
          </ul>
        </div>
      </section>

      <section class="sentiment-intel-block sentiment-intel-trend">
        <div class="sentiment-intel-block-head">
          <h4>趋势判断</h4>
          <span class="sentiment-intel-muted">近期 → 1—3 个月</span>
        </div>
        <div class="sentiment-intel-split">
          <div class="sentiment-intel-list">
            <span class="sentiment-intel-label">近期趋势</span>
            <p>{{ intelligence.trend.shortTerm }}</p>
          </div>
          <div class="sentiment-intel-list">
            <span class="sentiment-intel-label">中期趋势</span>
            <p>{{ intelligence.trend.mediumTerm }}</p>
          </div>
          <div v-if="intelligence.trend.signals.length" class="sentiment-intel-list">
            <span class="sentiment-intel-label">强化信号</span>
            <ul>
              <li v-for="item in intelligence.trend.signals" :key="item">{{ item }}</li>
            </ul>
          </div>
          <div v-if="intelligence.trend.counterSignals.length" class="sentiment-intel-list">
            <span class="sentiment-intel-label">反转信号</span>
            <ul>
              <li v-for="item in intelligence.trend.counterSignals" :key="item">{{ item }}</li>
            </ul>
          </div>
        </div>
      </section>
    </div>

    <section class="sentiment-policy">
      <div class="sentiment-intel-block-head">
        <div class="sentiment-policy-title">
          <h4>政府发文解读</h4>
          <span class="sentiment-policy-status" :class="`status-${intelligence.policy.status}`">
            {{ policyStatusLabel(intelligence.policy.status, intelligence.policy.documents.length) }}
          </span>
        </div>
        <span class="sentiment-intel-muted">要求 → 传导 → 影响 → 落地观察</span>
      </div>
      <p class="sentiment-intel-lead">{{ intelligence.policy.summary }}</p>

      <div v-if="intelligence.policy.documents.length" class="sentiment-policy-documents">
        <article
          v-for="doc in intelligence.policy.documents"
          :key="`${doc.sourceUrl}-${doc.title}`"
          class="sentiment-policy-document"
          :class="{ 'is-media': !doc.isOfficial }"
        >
          <div class="sentiment-policy-document-head">
            <div class="sentiment-policy-document-title">
              <span class="sentiment-policy-source-type" :class="{ official: doc.isOfficial }">
                {{ doc.isOfficial ? '官方原文' : '政策报道' }}
              </span>
              <a :href="doc.sourceUrl" target="_blank" rel="noopener noreferrer">{{ doc.title }}</a>
            </div>
            <span class="sentiment-policy-relevance">{{ relevanceLabel(doc.relevance) }}</span>
          </div>
          <div class="sentiment-policy-meta">
            <span>{{ policyLevelLabel(doc.policyLevel) }}</span>
            <span>{{ doc.issuer }}</span>
            <span v-if="doc.documentNumber">{{ doc.documentNumber }}</span>
            <span v-if="doc.publishedAt">{{ doc.publishedAt }}</span>
            <span>{{ doc.sourceName }}</span>
          </div>
          <div v-if="doc.keyRequirements.length" class="sentiment-policy-field">
            <span class="sentiment-intel-label">核心要求与检索摘要</span>
            <ul>
              <li v-for="item in doc.keyRequirements" :key="item">{{ item }}</li>
            </ul>
          </div>
          <div class="sentiment-policy-field">
            <span class="sentiment-intel-label">影响解读</span>
            <p>{{ doc.impact }}</p>
          </div>
          <div v-if="doc.affectedSegments.length" class="sentiment-policy-tags">
            <span class="sentiment-intel-label">受影响环节</span>
            <span v-for="segment in doc.affectedSegments" :key="segment">{{ segment }}</span>
          </div>
          <div v-if="doc.watchpoints.length" class="sentiment-policy-field">
            <span class="sentiment-intel-label">落地观察点</span>
            <ul>
              <li v-for="item in doc.watchpoints" :key="item">{{ item }}</li>
            </ul>
          </div>
        </article>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import type { PolicyLevel, PolicyRelevance, SentimentIntelligence, TrendBias } from './sentiment-analysis-ui';

defineProps<{
  intelligence?: SentimentIntelligence | null;
}>();

function stanceLabel(stance: TrendBias): string {
  return stance === 'bullish' ? '偏积极' : stance === 'bearish' ? '偏谨慎' : '中性观察';
}

function stanceClass(stance: TrendBias): string {
  return `stance-${stance}`;
}

function policyStatusLabel(status: 'found' | 'none' | 'unavailable', count: number): string {
  if (status === 'found') return `${count} 条已核验来源`;
  return status === 'unavailable' ? '检索暂不可用' : '未发现近期发文';
}

function policyLevelLabel(level: PolicyLevel): string {
  return ({
    national: '中央/国务院',
    ministerial: '部委',
    regulatory: '监管机构',
    local: '地方',
    unknown: '层级待核验',
  } as Record<PolicyLevel, string>)[level] || '层级待核验';
}

function relevanceLabel(relevance: PolicyRelevance): string {
  return relevance === 'high' ? '高相关' : relevance === 'low' ? '低相关' : '中相关';
}
</script>

<style scoped>
.sentiment-intel {
  margin-top: 14px;
  border-top: 1px solid var(--border-color, #ebeef5);
}
.sentiment-intel-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
}
.sentiment-intel-block {
  min-width: 0;
  padding: 14px 0;
}
.sentiment-intel-block:nth-child(odd) {
  padding-right: 16px;
}
.sentiment-intel-block:nth-child(even) {
  padding-left: 16px;
  border-left: 1px solid var(--border-color, #ebeef5);
}
.sentiment-intel-trend {
  grid-column: 1 / -1;
  border-top: 1px solid var(--border-color, #ebeef5);
}
.sentiment-intel-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}
.sentiment-intel-block-head h4,
.sentiment-policy-title h4 {
  margin: 0;
  color: var(--color-text);
  font-size: 13px;
  font-weight: 650;
}
.sentiment-intel-stance,
.sentiment-policy-status,
.sentiment-policy-source-type,
.sentiment-policy-relevance {
  flex: none;
  padding: 1px 8px;
  border: 1px solid var(--border-color, #dedede);
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
}
.sentiment-intel-stance.stance-bullish {
  border-color: rgba(230, 162, 60, 0.35);
  background: rgba(230, 162, 60, 0.09);
  color: #9a6515;
}
.sentiment-intel-stance.stance-bearish {
  border-color: rgba(64, 158, 255, 0.35);
  background: rgba(64, 158, 255, 0.08);
  color: #2f75b5;
}
.sentiment-intel-stance.stance-neutral {
  background: var(--el-fill-color-light, #f5f7fa);
  color: var(--text-secondary, #777);
}
.sentiment-intel-lead {
  margin: 0;
  color: var(--color-text);
  font-size: 13px;
  line-height: 1.7;
}
.sentiment-intel-split {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 18px;
  margin-top: 10px;
}
.sentiment-intel-list {
  min-width: 0;
  margin-top: 9px;
}
.sentiment-intel-split .sentiment-intel-list {
  margin-top: 0;
}
.sentiment-intel-market {
  padding-top: 9px;
  border-top: 1px dashed var(--border-color, #e5e8ed);
}
.sentiment-intel-label {
  display: block;
  margin-bottom: 4px;
  color: var(--text-secondary, #777);
  font-size: 11.5px;
  font-weight: 600;
}
.sentiment-intel-list p,
.sentiment-intel-list ul,
.sentiment-policy-field p,
.sentiment-policy-field ul {
  margin: 0;
  color: var(--text-secondary, #555);
  font-size: 12.5px;
  line-height: 1.65;
}
.sentiment-intel-list ul,
.sentiment-policy-field ul {
  padding-left: 17px;
}
.sentiment-intel-list li + li,
.sentiment-policy-field li + li {
  margin-top: 3px;
}
.sentiment-intel-muted {
  color: var(--text-secondary, #999);
  font-size: 11px;
}
.sentiment-policy {
  padding: 15px 0 2px;
  border-top: 1px solid var(--border-color, #ebeef5);
}
.sentiment-policy-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sentiment-policy-status.status-found {
  border-color: rgba(103, 194, 58, 0.35);
  background: rgba(103, 194, 58, 0.08);
  color: #4c8a2c;
}
.sentiment-policy-status.status-unavailable {
  border-color: rgba(230, 162, 60, 0.35);
  background: rgba(230, 162, 60, 0.08);
  color: #9a6515;
}
.sentiment-policy-documents {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 12px;
}
.sentiment-policy-document {
  padding: 3px 0 3px 12px;
  border-left: 2px solid rgba(230, 162, 60, 0.65);
}
.sentiment-policy-document.is-media {
  border-left-color: var(--border-color, #cfd5dd);
}
.sentiment-policy-document-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.sentiment-policy-document-title {
  display: flex;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
}
.sentiment-policy-document-title a {
  min-width: 0;
  color: var(--el-color-primary, #409eff);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.55;
  text-decoration: none;
  word-break: break-word;
}
.sentiment-policy-document-title a:hover {
  text-decoration: underline;
}
.sentiment-policy-source-type.official {
  border-color: rgba(230, 162, 60, 0.45);
  background: rgba(230, 162, 60, 0.1);
  color: #8a5a12;
}
.sentiment-policy-source-type:not(.official) {
  color: var(--text-secondary, #777);
  background: var(--el-fill-color-light, #f5f7fa);
}
.sentiment-policy-relevance {
  color: var(--text-secondary, #777);
}
.sentiment-policy-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin: 6px 0 8px;
  color: var(--text-secondary, #888);
  font-size: 11.5px;
}
.sentiment-policy-meta span + span::before {
  margin-right: 10px;
  color: var(--border-color, #cfd5dd);
  content: "·";
}
.sentiment-policy-field + .sentiment-policy-field,
.sentiment-policy-field + .sentiment-policy-tags,
.sentiment-policy-tags + .sentiment-policy-field {
  margin-top: 8px;
}
.sentiment-policy-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}
.sentiment-policy-tags .sentiment-intel-label {
  margin: 0 3px 0 0;
}
.sentiment-policy-tags > span:not(.sentiment-intel-label) {
  padding: 1px 6px;
  border: 1px solid var(--border-color, #e2e6ec);
  border-radius: 4px;
  color: var(--text-secondary, #666);
  font-size: 11px;
}

@media (max-width: 768px) {
  .sentiment-intel-grid {
    grid-template-columns: 1fr;
  }
  .sentiment-intel-block,
  .sentiment-intel-block:nth-child(odd),
  .sentiment-intel-block:nth-child(even) {
    padding: 12px 0;
    border-left: 0;
  }
  .sentiment-intel-block + .sentiment-intel-block {
    border-top: 1px solid var(--border-color, #ebeef5);
  }
  .sentiment-intel-trend {
    grid-column: auto;
  }
  .sentiment-intel-split {
    grid-template-columns: 1fr;
  }
  .sentiment-policy-document-head {
    align-items: flex-start;
  }
  .sentiment-policy-document-title {
    align-items: flex-start;
    flex-direction: column;
    gap: 4px;
  }
  .sentiment-policy-document-title a {
    width: 100%;
  }
  .sentiment-policy-relevance {
    display: none;
  }
}
</style>

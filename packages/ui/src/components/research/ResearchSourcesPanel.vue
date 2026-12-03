<template>
  <section class="research-sources-panel" aria-label="本次调研来源">
    <header class="research-panel-head">
      <div class="research-panel-copy">
        <div class="research-panel-eyebrow">
          <el-icon><Search /></el-icon>
          <span>本次调研来源</span>
        </div>
        <p>来源保留原始链接；继续读取只提取公开正文或已有字幕。</p>
      </div>
      <span class="research-panel-count">{{ sources.length }}</span>
    </header>

    <div v-if="budget" class="research-budget-row">
      <span>当前窗口剩余 {{ budget.remaining }}/{{ budget.limit }} 次</span>
      <span>单次最多 {{ budget.maxSources }} 个来源</span>
      <span v-if="budget.truncated" class="is-warning">结果已按上限截取</span>
    </div>

    <div v-if="!sources.length" class="research-panel-empty">
      <el-icon><Search /></el-icon>
      <strong>还没有调研来源</strong>
      <span>智能体执行联网检索后，来源会在这里按渠道汇总。</span>
    </div>

    <div v-else class="research-groups">
      <section v-for="group in groups" :key="group.channel" class="research-group">
        <header class="research-group-head">
          <span>{{ group.label }}</span>
          <span>{{ group.sources.length }}</span>
        </header>
        <article
          v-for="source in group.sources"
          :key="source.sourceId"
          class="research-source-card"
          :data-research-source-id="source.sourceId"
        >
          <div class="research-source-top">
            <button
              type="button"
              class="research-source-id"
              :aria-label="`来源 ${source.sourceId}`"
              @click="focusSource(source.sourceId)"
            >{{ source.sourceId }}</button>
            <span class="research-source-channel">{{ group.label }}</span>
            <span v-if="source.publishedAt" class="research-source-date">{{ formatDate(source.publishedAt) }}</span>
          </div>

          <a
            class="research-source-title"
            :href="source.url"
            target="_blank"
            rel="noopener noreferrer"
            :title="source.title"
          >{{ source.title }}</a>
          <div class="research-source-meta">
            <span v-if="source.author">{{ source.author }}</span>
            <span>{{ source.url }}</span>
          </div>
          <p v-if="!source.contentLoaded" class="research-source-summary">{{ source.summary || '暂无摘要' }}</p>

          <div v-if="source.contentLoaded" class="research-source-body">
            <div
              class="research-source-content"
              :class="{ 'is-expanded': expanded[source.sourceId] }"
            >{{ source.content }}</div>
            <div class="research-source-flags">
              <span v-if="source.truncated" class="is-warning">内容已截断</span>
              <span>{{ source.content.length }} 字符</span>
            </div>
          </div>

          <div v-if="source.images?.length" class="research-source-images" aria-label="来源图片">
            <a
              v-for="(image, index) in source.images"
              :key="image"
              :href="image"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="`打开来源图片 ${index + 1}`"
            >
              <img :src="image" :alt="`${source.title} 图片 ${index + 1}`" loading="lazy" referrerpolicy="no-referrer" />
            </a>
          </div>

          <div v-if="source.comments?.length" class="research-source-comments">
            <strong>公开评论 {{ source.comments.length }}</strong>
            <p v-for="(comment, index) in source.comments.slice(0, 5)" :key="comment.author + index">
              <b>{{ comment.author || '匿名用户' }}</b>
              <span>{{ comment.text }}</span>
              <small v-if="comment.likes">{{ comment.likes }} 赞</small>
            </p>
          </div>

          <div v-if="source.warnings?.length" class="research-source-warning">
            <el-icon><Warning /></el-icon>
            <span>{{ source.warnings.join('；') }}</span>
          </div>

          <div class="research-source-actions">
            <el-button
              size="small"
              :loading="researchStore.sourceLoading(conversationId, source.sourceId)"
              @click="readSource(source)"
            >
              <el-icon><RefreshRight /></el-icon>
              <span>{{ readLabel(source) }}</span>
            </el-button>
            <el-button
              v-if="source.contentLoaded && source.content.length > 420"
              size="small"
              text
              @click="expanded[source.sourceId] = !expanded[source.sourceId]"
            >
              {{ expanded[source.sourceId] ? '收起正文' : '展开正文' }}
            </el-button>
            <a class="research-source-link" :href="source.url" target="_blank" rel="noopener noreferrer">
              <el-icon><Link /></el-icon>
              <span>原始链接</span>
            </a>
          </div>

          <div
            v-if="researchStore.sourceError(conversationId, source.sourceId)"
            class="research-source-error"
            role="alert"
          >
            <el-icon><Warning /></el-icon>
            <span>{{ researchStore.sourceError(conversationId, source.sourceId) }}</span>
          </div>
        </article>
      </section>

      <section v-if="failures.length" class="research-failures">
        <header class="research-group-head">
          <span>未完成渠道</span>
          <span>{{ failures.length }}</span>
        </header>
        <div v-for="(failure, index) in failures" :key="failure.channel + failure.code + index" class="research-failure">
          <el-icon><Warning /></el-icon>
          <div>
            <strong>{{ channelLabel(failure.channel) }} · {{ failure.message }}</strong>
            <span v-if="failure.hint">{{ failure.hint }}</span>
          </div>
        </div>
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { reactive } from 'vue';
import { Link, RefreshRight, Search, Warning } from '@element-plus/icons-vue';
import { useResearchStore } from '../../stores/research';
import {
  RESEARCH_CHANNEL_LABELS,
  type ResearchBudget,
  type ResearchFailure,
  type ResearchSource,
  type ResearchSourceGroup,
} from '../../utils/research-sources';

const props = defineProps<{
  conversationId: string;
  sources: ResearchSource[];
  groups: ResearchSourceGroup[];
  failures: ResearchFailure[];
  budget?: ResearchBudget;
}>();

const researchStore = useResearchStore();
const expanded = reactive<Record<string, boolean>>({});

function channelLabel(channel: string): string {
  return RESEARCH_CHANNEL_LABELS[channel] || channel;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 24);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function readLabel(source: ResearchSource): string {
  if (source.contentLoaded) return '重新读取';
  return source.channel === 'bilibili' || source.channel === 'youtube' ? '读取字幕' : '继续读取';
}

function readSource(source: ResearchSource): void {
  const transcriptOnly = source.channel === 'bilibili' || source.channel === 'youtube';
  void researchStore.readSource(props.conversationId, source, {
    transcriptOnly,
    maxChars: transcriptOnly ? 20_000 : 12_000,
  });
}

function focusSource(sourceId: string): void {
  document.querySelector(`[data-research-source-id="${sourceId}"]`)?.scrollIntoView({
    block: 'nearest',
    behavior: 'smooth',
  });
}
</script>

<style scoped>
.research-sources-panel {
  min-width: 0;
  height: 100%;
  overflow-y: auto;
  padding: 14px;
  background: var(--color-bg);
  color: var(--color-text);
}
.research-panel-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.research-panel-copy {
  min-width: 0;
  flex: 1;
}
.research-panel-eyebrow {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-text);
  font-size: 13px;
  font-weight: 700;
}
.research-panel-eyebrow .el-icon {
  color: var(--color-primary);
}
.research-panel-copy p {
  margin: 5px 0 0;
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 1.55;
}
.research-panel-count {
  display: inline-grid;
  min-width: 28px;
  height: 24px;
  place-items: center;
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
  color: var(--color-primary);
  font-size: 12px;
  font-weight: 700;
}
.research-budget-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 10px;
  margin-top: 10px;
  padding: 7px 9px;
  border: 1px solid var(--color-border, color-mix(in srgb, var(--color-text) 10%, transparent));
  border-radius: 6px;
  color: var(--color-text-secondary);
  font-size: 10.5px;
}
.research-budget-row .is-warning {
  color: var(--color-warning, #b45309);
}
.research-panel-empty {
  display: flex;
  min-height: 180px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  color: var(--color-text-secondary);
  font-size: 11px;
  text-align: center;
}
.research-panel-empty .el-icon {
  color: var(--color-primary);
  font-size: 24px;
}
.research-panel-empty strong {
  color: var(--color-text);
  font-size: 13px;
}
.research-groups {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 14px;
}
.research-group {
  min-width: 0;
}
.research-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 7px;
  color: var(--color-text-secondary);
  font-size: 11px;
  font-weight: 700;
}
.research-group-head span:last-child {
  font-variant-numeric: tabular-nums;
  opacity: 0.72;
}
.research-source-card {
  min-width: 0;
  padding: 10px;
  border: 1px solid var(--color-border, color-mix(in srgb, var(--color-text) 10%, transparent));
  border-radius: 8px;
  background: var(--color-surface, color-mix(in srgb, var(--color-bg) 96%, var(--color-text)));
}
.research-source-card + .research-source-card {
  margin-top: 8px;
}
.research-source-top,
.research-source-meta,
.research-source-actions,
.research-source-flags {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}
.research-source-id {
  flex: none;
  min-width: 27px;
  height: 20px;
  padding: 0 5px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, transparent);
  border-radius: 5px;
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
  color: var(--color-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
}
.research-source-channel {
  color: var(--color-primary);
  font-size: 10.5px;
  font-weight: 650;
}
.research-source-date {
  margin-left: auto;
  color: var(--color-text-tertiary);
  font-size: 10px;
  white-space: nowrap;
}
.research-source-title {
  display: -webkit-box;
  margin-top: 7px;
  overflow: hidden;
  color: var(--color-text);
  font-size: 12.5px;
  font-weight: 650;
  line-height: 1.45;
  text-decoration: none;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.research-source-title:hover {
  color: var(--color-primary);
}
.research-source-meta {
  margin-top: 5px;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 10px;
  white-space: nowrap;
}
.research-source-meta span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.research-source-meta span + span::before {
  content: '·';
  margin-right: 6px;
}
.research-source-summary {
  display: -webkit-box;
  margin: 8px 0 0;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 1.58;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
}
.research-source-body {
  margin-top: 8px;
}
.research-source-content {
  display: -webkit-box;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 1.62;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 7;
}
.research-source-content.is-expanded {
  display: block;
  max-height: 420px;
  overflow-y: auto;
}
.research-source-flags {
  flex-wrap: wrap;
  margin-top: 6px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}
.research-source-flags .is-warning {
  color: var(--color-warning, #b45309);
}
.research-source-images {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin-top: 9px;
}
.research-source-images a {
  display: block;
  min-width: 0;
  aspect-ratio: 1;
  overflow: hidden;
  border: 1px solid var(--color-border, color-mix(in srgb, var(--color-text) 10%, transparent));
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-text) 5%, transparent);
}
.research-source-images img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.research-source-comments {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 6px;
  margin-top: 9px;
  padding: 8px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-text) 4%, transparent);
}
.research-source-comments > strong {
  color: var(--color-text-secondary);
  font-size: 10px;
}
.research-source-comments p {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 3px 6px;
  margin: 0;
  color: var(--color-text-secondary);
  font-size: 10.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.research-source-comments b {
  color: var(--color-text);
  font-weight: 600;
}
.research-source-comments small {
  color: var(--color-text-tertiary);
  font-size: 9.5px;
}
.research-source-warning {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 8px;
  color: var(--color-warning, #b45309);
  font-size: 10.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.research-source-actions {
  flex-wrap: wrap;
  margin-top: 9px;
}
.research-source-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  color: var(--color-text-secondary);
  font-size: 10.5px;
  text-decoration: none;
}
.research-source-link:hover {
  color: var(--color-primary);
}
.research-source-error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 8px;
  padding: 7px 8px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-danger, #dc2626) 7%, transparent);
  color: var(--color-danger, #b91c1c);
  font-size: 10.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.research-failure {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 8px 9px;
  border: 1px solid color-mix(in srgb, var(--color-warning, #d97706) 20%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-warning, #d97706) 6%, transparent);
  color: var(--color-warning, #92400e);
  font-size: 10.5px;
}
.research-failure + .research-failure {
  margin-top: 6px;
}
.research-failure div {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.research-failure strong,
.research-failure span {
  overflow-wrap: anywhere;
}
@media (max-width: 520px) {
  .research-sources-panel {
    padding: 12px;
  }
  .research-source-actions {
    align-items: flex-start;
  }
  .research-source-link {
    width: 100%;
    margin-left: 0;
  }
}
</style>

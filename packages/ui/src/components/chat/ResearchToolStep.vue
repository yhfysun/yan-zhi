<template>
  <div
    class="research-tool-step"
    :class="'is-' + step.status"
    role="group"
  >
    <button type="button" class="research-tool-main" @click="$emit('open-sources')">
      <span class="research-tool-icon">
        <el-icon :size="14">
          <Loading v-if="step.status === 'running'" class="is-loading" />
          <Warning v-else-if="step.status === 'error' || step.status === 'partial'" />
          <VideoCamera v-else-if="step.action === 'transcript'" />
          <Document v-else-if="step.action === 'read'" />
          <Search v-else />
        </el-icon>
      </span>
      <span class="research-tool-copy">
        <span class="research-tool-title">{{ title }}</span>
        <span class="research-tool-meta">
          <span v-if="step.action === 'search'">{{ sourceCount }} 个来源</span>
          <span v-else-if="step.sourceId">{{ step.sourceId }}</span>
          <span v-if="step.budget">配额 {{ step.budget.remaining }}/{{ step.budget.limit }}</span>
          <span v-if="step.budget?.truncated" class="is-warning">已按单次上限截取</span>
        </span>
      </span>
    </button>
    <span v-if="step.sourceIds.length" class="research-source-jump">
      <button
        v-for="sourceId in step.sourceIds.slice(0, 4)"
        :key="sourceId"
        type="button"
        class="research-source-chip"
        :aria-label="`查看来源 ${sourceId}`"
        @click.stop="$emit('open-source', sourceId)"
      >{{ sourceId }}</button>
      <span v-if="step.sourceIds.length > 4" class="research-source-more">+{{ step.sourceIds.length - 4 }}</span>
    </span>
    <span v-if="step.error || step.failures.length" class="research-tool-error">
      {{ errorText }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Document, Loading, Search, VideoCamera, Warning } from '@element-plus/icons-vue';
import {
  parseResearchToolResult,
  researchActionOf,
  researchStepTitle,
  researchToolArgs,
  researchToolName,
  type ResearchFailure,
  type ResearchStep,
} from '../../utils/research-sources';

const props = defineProps<{
  toolCall: Record<string, unknown>;
  result?: string | null;
}>();

defineEmits<{
  (event: 'open-source', sourceId: string): void;
  (event: 'open-sources'): void;
}>();

const parsed = computed(() => parseResearchToolResult(props.result));
const payload = computed(() => parsed.value?.payload || {});
const failures = computed<ResearchFailure[]>(() => {
  const value = payload.value.failures;
  if (!Array.isArray(value)) return [];
  return value.map((entry) => {
    const item = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
    return {
      channel: String(item.channel || ''),
      code: String(item.code || ''),
      message: String(item.message || ''),
      hint: String(item.hint || ''),
    };
  });
});
const step = computed<ResearchStep>(() => {
  const toolName = researchToolName(props.toolCall);
  const action = researchActionOf(toolName) || 'search';
  const args = researchToolArgs(props.toolCall);
  const payloadError = payload.value.error && typeof payload.value.error === 'object'
    ? payload.value.error as Record<string, unknown>
    : null;
  const items = Array.isArray(payload.value.items) ? payload.value.items : [];
  const isError = parsed.value?.isError || !!payloadError || payload.value.ok === false;
  const budgetValue = payload.value.budget && typeof payload.value.budget === 'object'
    ? payload.value.budget as Record<string, unknown>
    : null;
  return {
    toolCallId: String((props.toolCall as any).id || ''),
    action,
    toolName,
    query: String(args.query || ''),
    url: String(payload.value.url || args.url || ''),
    sourceId: String(payload.value.sourceId || args.sourceId || '').toUpperCase(),
    status: !props.result
      ? 'running'
      : isError
        ? 'error'
        : payload.value.partial === true || failures.value.length
          ? 'partial'
          : 'ok',
    sourceIds: items.map((item: any) => String(item?.sourceId || '')).filter(Boolean),
    failures: failures.value,
    budget: budgetValue ? {
      action,
      used: Number(budgetValue.used) || 0,
      limit: Number(budgetValue.limit) || 0,
      remaining: Number(budgetValue.remaining) || 0,
      resetAt: Number(budgetValue.resetAt) || 0,
      maxSources: Number(budgetValue.maxSources) || 0,
      maxChars: Number(budgetValue.maxChars) || 0,
      timeoutMs: Number(budgetValue.timeoutMs) || 0,
      requestedSources: Number(budgetValue.requestedSources) || undefined,
      truncated: budgetValue.truncated === true,
    } : undefined,
    error: payloadError ? {
      code: String(payloadError.code || 'UNAVAILABLE'),
      message: String(payloadError.message || '联网调研失败。'),
      hint: String(payloadError.hint || ''),
    } : undefined,
  };
});
const title = computed(() => researchStepTitle(step.value));
const sourceCount = computed(() => step.value.sourceIds.length);
const errorText = computed(() => {
  if (step.value.error) return step.value.error.hint || step.value.error.message;
  const first = step.value.failures[0];
  return first ? `${first.channel || '渠道'}：${first.message}` : '';
});
</script>

<style scoped>
.research-tool-step {
  width: 100%;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 9px 10px;
  border: 1px solid var(--color-border, color-mix(in srgb, var(--color-text) 10%, transparent));
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 5%, var(--color-bg));
  color: var(--color-text);
}
.research-tool-step:hover {
  border-color: color-mix(in srgb, var(--color-primary) 28%, transparent);
}
.research-tool-step.is-error {
  background: color-mix(in srgb, var(--color-danger, #dc2626) 6%, var(--color-bg));
}
.research-tool-step.is-partial {
  background: color-mix(in srgb, var(--color-warning, #d97706) 6%, var(--color-bg));
}
.research-tool-main {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.research-tool-icon {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-primary) 11%, transparent);
  color: var(--color-primary);
}
.research-tool-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.research-tool-title {
  overflow: hidden;
  color: var(--color-text);
  font-size: 12px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.research-tool-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 9px;
  color: var(--color-text-secondary);
  font-size: 10.5px;
}
.research-tool-meta .is-warning {
  color: var(--color-warning, #d97706);
}
.research-source-jump {
  display: flex;
  align-items: center;
  gap: 3px;
  max-width: 142px;
  overflow: hidden;
}
.research-source-chip {
  flex: none;
  min-width: 25px;
  height: 22px;
  padding: 0 5px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, transparent);
  border-radius: 5px;
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
  color: var(--color-primary);
  font-size: 10.5px;
  font-weight: 700;
  cursor: pointer;
}
.research-source-chip:hover {
  background: color-mix(in srgb, var(--color-primary) 15%, transparent);
}
.research-source-more {
  color: var(--color-text-tertiary);
  font-size: 10px;
}
.research-tool-error {
  grid-column: 1 / -1;
  min-width: 0;
  overflow: hidden;
  color: var(--color-warning, #b45309);
  font-size: 10.5px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.research-tool-step.is-error .research-tool-error {
  color: var(--color-danger, #b91c1c);
}
@media (max-width: 520px) {
  .research-tool-step {
    grid-template-columns: minmax(0, 1fr);
  }
  .research-source-jump {
    grid-column: 1;
    max-width: none;
    flex-wrap: wrap;
  }
}
</style>

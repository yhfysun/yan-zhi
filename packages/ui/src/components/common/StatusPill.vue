<!-- StatusPill.vue —— 任务四态状态徽标（应用全面重构总方案 §四，批次 3，2027-01-02）
     设计契约（对齐行业基准 §C「任务四态」）：
     · 四态：running（进行中）/ needs-input（待确认）/ done（已完成）/ error（失败），外加 idle（待命）
     · 双编码：颜色仅辅助，文字承载语义（无障碍与色盲兜底）
     · 样式全走 tokens.css v2 语义色（--state-*），皮肤层自动生效 -->
<template>
  <span class="yz-status-pill" :data-status="status">{{ label }}</span>
</template>

<script lang="ts" setup>
import { computed } from 'vue';

export type StatusPillState = 'running' | 'needs-input' | 'done' | 'error' | 'idle';

const props = defineProps<{ status: StatusPillState }>();

const LABELS: Record<StatusPillState, string> = {
  running: '进行中',
  'needs-input': '待确认',
  done: '已完成',
  error: '失败',
  idle: '待命',
};

const label = computed(() => LABELS[props.status]);
</script>

<style scoped>
.yz-status-pill {
  display: inline-flex;
  align-items: center;
  height: var(--ctl-h-sm, 24px);
  padding: 0 9px;
  border-radius: var(--radius-pill, 999px);
  font-size: var(--font-size-xs, 11px);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}
.yz-status-pill[data-status='running'] {
  color: var(--state-warn, rgb(217 119 6 / 100%));
  background: var(--state-warn-soft, rgb(217 119 6 / 12%));
}
.yz-status-pill[data-status='needs-input'] {
  color: var(--state-info, var(--color-primary, rgb(59 130 246 / 100%)));
  background: var(--state-info-soft, rgb(59 130 246 / 12%));
}
.yz-status-pill[data-status='done'] {
  color: var(--state-ok, rgb(22 163 74 / 100%));
  background: var(--state-ok-soft, rgb(22 163 74 / 12%));
}
.yz-status-pill[data-status='error'] {
  color: var(--state-err, rgb(220 38 38 / 100%));
  background: var(--state-err-soft, rgb(220 38 38 / 12%));
}
.yz-status-pill[data-status='idle'] {
  color: var(--color-text-tertiary, rgb(139 147 163 / 100%));
  background: var(--color-surface-hover, rgb(240 242 247 / 100%));
}
</style>

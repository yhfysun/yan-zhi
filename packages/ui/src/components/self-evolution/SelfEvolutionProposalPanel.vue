<template>
  <div class="sep">
    <div class="sep-head">
      <div>
        <strong>自进化提案</strong>
        <span>圈选改动、隔离实现、验证与人工应用</span>
      </div>
      <button type="button" class="sep-refresh" title="刷新" aria-label="刷新提案" @click="$emit('refresh')">
        <RefreshCw :size="14" />
      </button>
    </div>

    <div v-if="loading" class="sep-empty">正在读取提案…</div>
    <div v-else-if="!proposals.length" class="sep-empty">还没有提案。圈选一个界面元素开始第一次改进。</div>
    <div v-else class="sep-list">
      <article v-for="item in proposals" :key="item.id" class="sep-item">
        <header class="sep-item-head">
          <span class="sep-status" :class="`is-${item.status}`">{{ statusLabel(item.status) }}</span>
          <strong :title="item.title">{{ item.title || '界面改进' }}</strong>
          <time>{{ formatTime(item.updatedAt) }}</time>
        </header>
        <p class="sep-requirement">{{ item.requirement }}</p>
        <div class="sep-meta">
          <span v-if="item.workcellId">Workcell {{ item.workcellId.slice(0, 10) }}</span>
          <span v-if="item.conversationId">任务 {{ item.conversationId.slice(0, 10) }}</span>
          <span v-if="item.error" class="sep-error">{{ item.error }}</span>
        </div>
        <footer class="sep-actions">
          <button
            v-if="item.conversationId"
            type="button"
            class="sep-btn"
            :disabled="busyKey === item.id"
            @click="$emit('open', item)"
          >
            打开任务
          </button>
          <button
            v-if="canResume(item.status)"
            type="button"
            class="sep-btn is-primary"
            :disabled="busyKey === item.id"
            @click="$emit('resume', item)"
          >
            {{ item.conversationId ? '继续执行' : '在隔离区开始' }}
          </button>
          <button
            v-if="item.conversationId"
            type="button"
            class="sep-btn"
            :disabled="busyKey === item.id"
            @click="$emit('verify', item)"
          >
            验证
          </button>
          <button
            v-if="item.status === 'ready_to_apply'"
            type="button"
            class="sep-btn is-solid"
            :disabled="busyKey === item.id"
            @click="$emit('apply', item)"
          >
            应用到源码
          </button>
          <button
            v-if="!['applied', 'rejected'].includes(item.status)"
            type="button"
            class="sep-btn is-danger"
            :disabled="busyKey === item.id"
            @click="$emit('reject', item)"
          >
            放弃
          </button>
        </footer>
      </article>
    </div>
  </div>
</template>

<script setup lang="ts">
import { RefreshCw } from 'lucide-vue-next';

interface SelfEvolutionProposalSummary {
  id: string;
  status: string;
  title: string;
  requirement: string;
  workcellId: string | null;
  conversationId: string | null;
  error: string | null;
  updatedAt: number;
}

defineProps<{
  proposals: SelfEvolutionProposalSummary[];
  loading?: boolean;
  busyKey?: string;
}>();

defineEmits<{
  (e: 'refresh'): void;
  (e: 'open', proposal: SelfEvolutionProposalSummary): void;
  (e: 'resume', proposal: SelfEvolutionProposalSummary): void;
  (e: 'verify', proposal: SelfEvolutionProposalSummary): void;
  (e: 'apply', proposal: SelfEvolutionProposalSummary): void;
  (e: 'reject', proposal: SelfEvolutionProposalSummary): void;
}>();

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    draft: '草稿',
    preparing: '准备中',
    in_progress: '执行中',
    verifying: '验证中',
    ready_to_apply: '可应用',
    verification_failed: '验证失败',
    applied: '已应用',
    rejected: '已放弃',
    failed: '失败',
  };
  return labels[status] || status;
}

function canResume(status: string): boolean {
  return ['draft', 'failed', 'verification_failed', 'in_progress'].includes(status);
}

function formatTime(ts: number): string {
  if (!ts) return '';
  const date = new Date(ts);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
</script>

<style scoped>
.sep {
  display: flex;
  flex-direction: column;
  min-height: 0;
  gap: 10px;
}

.sep-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.sep-head > div {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.sep-head strong {
  font-size: 13px;
}

.sep-head span {
  color: var(--el-text-color-secondary, #64748b);
  font-size: 11px;
}

.sep-refresh {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--el-text-color-secondary, #64748b);
  cursor: pointer;
}

.sep-refresh:hover {
  background: var(--el-fill-color-light, #f5f7fa);
}

.sep-empty {
  padding: 36px 12px;
  text-align: center;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 12px;
}

.sep-list {
  display: grid;
  gap: 8px;
  max-height: 52vh;
  overflow-y: auto;
  padding-right: 2px;
}

.sep-item {
  display: grid;
  gap: 7px;
  padding: 10px;
  border: 1px solid var(--el-border-color-lighter, #ebeef5);
  border-radius: 7px;
  background: var(--el-fill-color-lighter, #fafafa);
}

.sep-item-head {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.sep-item-head strong {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
}

.sep-item-head time {
  flex-shrink: 0;
  color: var(--el-text-color-tertiary, #94a3b8);
  font-size: 10.5px;
}

.sep-status {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--el-fill-color, #f0f2f5);
  color: var(--el-text-color-secondary, #64748b);
  font-size: 10px;
}

.sep-status.is-in_progress,
.sep-status.is-verifying {
  color: #1d4ed8;
  background: #dbeafe;
}

.sep-status.is-ready_to_apply,
.sep-status.is-applied {
  color: #15803d;
  background: #dcfce7;
}

.sep-status.is-failed,
.sep-status.is-verification_failed {
  color: #b91c1c;
  background: #fee2e2;
}

.sep-requirement {
  margin: 0;
  color: var(--el-text-color-regular, #475569);
  font-size: 11.5px;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.sep-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  color: var(--el-text-color-tertiary, #94a3b8);
  font-size: 10.5px;
}

.sep-error {
  color: #b91c1c;
}

.sep-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.sep-btn {
  height: 27px;
  padding: 0 9px;
  border: 1px solid var(--el-border-color, #d8dee7);
  border-radius: 5px;
  background: var(--el-fill-color-blank, #ffffff);
  color: inherit;
  font-size: 11px;
  cursor: pointer;
}

.sep-btn.is-primary {
  border-color: var(--el-color-primary, #d84a2b);
  color: var(--el-color-primary, #d84a2b);
}

.sep-btn.is-solid {
  border-color: var(--el-color-primary, #d84a2b);
  background: var(--el-color-primary, #d84a2b);
  color: #ffffff;
  font-weight: 600;
}

.sep-btn.is-danger {
  color: #b91c1c;
}

.sep-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>

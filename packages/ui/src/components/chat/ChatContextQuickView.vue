<template>
  <div class="ccq" role="region" :aria-label="title">
    <header class="ccq-head">
      <button type="button" class="ccq-back" @click="emit('back')">← 上下文</button>
      <strong>{{ title }}</strong>
      <button
        type="button"
        class="ccq-open"
        :title="`在独立页打开${title}`"
        @click="emit('open-route', route)"
      >独立页打开 ↗</button>
    </header>

    <div class="ccq-body">
      <!-- 发布中心：直接复用发布队列组件，面板内查看真实采集与队列 -->
      <PublishQueueTab v-if="view === 'publish-queue'" />

      <!-- 审计时间线：复用 embedded 形态（隐藏大页头、去限宽） -->
      <AuditTimeline v-else-if="view === 'audit'" embedded />

      <!-- 任务看板：复用看板 store 的真实项目与议题，窄栏只做只读概览 -->
      <div v-else-if="view === 'task-board'" class="ccq-board">
        <div v-if="boardStore.loading" class="ccq-empty">正在读取看板…</div>
        <template v-else>
          <div class="ccq-board-meta">
            <span>{{ boardStore.activeProject?.name || '全部项目' }}</span>
            <span>{{ boardIssues.length }} 个议题</span>
          </div>
          <div v-if="!boardIssues.length" class="ccq-empty">
            还没有议题，点右上角「独立页打开」进入看板新建。
          </div>
          <button
            v-for="it in boardIssues"
            :key="it.id"
            type="button"
            class="ccq-issue"
            @click="emit('open-route', '/task-board')"
          >
            <span class="ccq-issue-id">{{ it.identifier }}</span>
            <span class="ccq-issue-title">{{ it.title }}</span>
            <span class="ccq-issue-status">{{ BOARD_STATUS_LABELS[it.status] }}</span>
          </button>
        </template>
      </div>

      <!-- 定时任务：从 3 条摘要展开为完整列表 -->
      <div v-else-if="view === 'scheduled'" class="ccq-sched">
        <div v-if="scheduledStore.loading" class="ccq-empty">正在读取定时任务…</div>
        <div v-else-if="!scheduledStore.tasks.length" class="ccq-empty">
          还没有定时任务，点右上角「独立页打开」进入定时任务页创建。
        </div>
        <button
          v-for="t in scheduledStore.tasks"
          :key="t.id"
          type="button"
          class="ccq-issue"
          @click="emit('open-route', '/scheduled-tasks')"
        >
          <span class="ccq-issue-title">{{ t.name }}</span>
          <span class="ccq-issue-status">{{ scheduleLabel(t) }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import PublishQueueTab from '../chat/PublishQueueTab.vue';
import AuditTimeline from '../../views/AuditTimeline.vue';
import { BOARD_STATUS_LABELS, useTaskBoardStore } from '../../stores/taskBoard';
import { useScheduledTaskStore } from '../../stores/scheduledTask';

export type QuickViewKey = 'scheduled' | 'task-board' | 'publish-queue' | 'audit';

const props = defineProps<{ view: QuickViewKey }>();
const emit = defineEmits<{
  back: [];
  'open-route': [path: string];
}>();

const boardStore = useTaskBoardStore();
const scheduledStore = useScheduledTaskStore();

const VIEWS: Record<QuickViewKey, { title: string; route: string }> = {
  scheduled: { title: '定时任务', route: '/scheduled-tasks' },
  'task-board': { title: '任务看板', route: '/task-board' },
  'publish-queue': { title: '发布中心', route: '/publish-queue' },
  audit: { title: '审计时间线', route: '/audit' },
};
const title = computed(() => VIEWS[props.view].title);
const route = computed(() => VIEWS[props.view].route);

const boardIssues = computed(() => {
  const active = boardStore.activeProjectId;
  const list = active
    ? boardStore.issues.filter((i) => i.projectId === active)
    : boardStore.issues;
  return [...list].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30);
});

function scheduleLabel(t: { cronExpr?: string | null; intervalMinutes?: number | null }): string {
  if (t.cronExpr) return `周期 ${t.cronExpr}`;
  if (t.intervalMinutes) return `每 ${t.intervalMinutes} 分钟`;
  return '单次 / 未设周期';
}

onMounted(() => {
  if (props.view === 'task-board') {
    void boardStore.loadProjects().then(() => boardStore.loadIssues());
  }
});
</script>

<style scoped>
.ccq {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
}

.ccq-head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 0 10px;
  border-bottom: 1px solid var(--color-border);
  font-size: 12px;
}

.ccq-head strong {
  color: var(--color-text);
  font-size: 13px;
}

.ccq-back,
.ccq-open {
  border: 0;
  background: transparent;
  color: var(--color-primary);
  font-size: 11px;
  cursor: pointer;
  padding: 2px 4px;
}

.ccq-back:hover,
.ccq-open:hover {
  text-decoration: underline;
}

.ccq-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-top: 10px;
}

.ccq-body :deep(.pq-tab) {
  grid-template-columns: 1fr;
  padding: 0;
}

.ccq-body :deep(.audit-page) {
  max-width: none;
  padding: 0;
}

.ccq-board-meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  color: var(--color-text-secondary);
  font-size: 11px;
}

.ccq-issue {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  margin-bottom: 6px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.ccq-issue:hover {
  border-color: var(--color-primary);
}

.ccq-issue-id {
  flex: none;
  color: var(--color-text-secondary);
  font-size: 11px;
}

.ccq-issue-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ccq-issue-status {
  flex: none;
  color: var(--color-text-secondary);
  font-size: 11px;
}

.ccq-empty {
  padding: 16px 8px;
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.6;
}
</style>

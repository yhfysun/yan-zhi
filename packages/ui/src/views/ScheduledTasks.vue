<template>
  <section class="scheduled-page" aria-labelledby="scheduled-page-title">
    <div class="scheduled-workspace">
      <header class="scheduled-main-head">
        <div class="scheduled-head-left">
          <h1 id="scheduled-page-title">定时任务</h1>
          <nav class="scheduled-nav" aria-label="计划类型">
            <button
              type="button"
              :class="{ active: activeKind === 'scheduled' }"
              @click="activeKind = 'scheduled'"
            >
              <el-icon><Timer /></el-icon>
              <span>定时任务</span>
            </button>
            <button
              type="button"
              :class="{ active: activeKind === 'goal' }"
              @click="activeKind = 'goal'"
            >
              <el-icon><Flag /></el-icon>
              <span>目标计划</span>
            </button>
            <button
              type="button"
              :class="{ active: activeKind === 'track' }"
              @click="activeKind = 'track'"
            >
              <el-icon><Aim /></el-icon>
              <span>目标追踪</span>
            </button>
          </nav>
        </div>
        <el-button
          v-if="activeKind === 'scheduled'"
          type="primary"
          size="small"
          @click="openScheduledCreate"
        >
          <el-icon><Plus /></el-icon>
          新建定时任务
        </el-button>
      </header>

      <div class="scheduled-content">
        <GoalTrackPanel v-if="activeKind === 'track'" />
        <GoalSchedulePanel v-else-if="activeKind === 'goal'" />
        <ScheduledTaskDialog v-else ref="scheduledPanelRef" />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Aim, Flag, Plus, Timer } from '@element-plus/icons-vue';
import GoalSchedulePanel from '../components/chat/GoalSchedulePanel.vue';
import GoalTrackPanel from '../components/chat/GoalTrackPanel.vue';
import ScheduledTaskDialog from '../components/chat/ScheduledTaskDialog.vue';

type PlanKind = 'scheduled' | 'goal' | 'track';

const route = useRoute();
const router = useRouter();
const activeKind = ref<PlanKind>('scheduled');
const scheduledPanelRef = ref<InstanceType<typeof ScheduledTaskDialog> | null>(null);

function openScheduledCreate(): void {
  scheduledPanelRef.value?.openCreate();
}

// 从日历「在此日新建任务」跳转过来：?create=YYYY-MM-DD → 打开新建表单并预填该日期
onMounted(async () => {
  const create = route.query.create;
  if (typeof create === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(create)) {
    activeKind.value = 'scheduled';
    await nextTick();
    scheduledPanelRef.value?.openCreate(undefined, create);
    const q = { ...route.query };
    delete q.create;
    router.replace({ path: route.path, query: q }).catch(() => {});
  }
});
</script>

<style scoped>
/* 空间收口（2026-12-30）：合并双层页头、去掉 220px 空侧栏与 1180px 限宽，
   列表与表单吃满可用宽度；筛选/分类固定在顶部一行，列表区独立滚动。 */
.scheduled-page {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  padding: 12px 16px 16px;
  background: var(--color-bg);
}

.scheduled-workspace {
  display: flex;
  width: 100%;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
}

.scheduled-main-head {
  display: flex;
  min-height: 48px;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--color-border);
}

.scheduled-head-left {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 16px;
}

.scheduled-main-head h1 {
  color: var(--color-text);
  font-size: 16px;
  line-height: 1.2;
  white-space: nowrap;
}

.scheduled-nav {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
}

.scheduled-nav button {
  display: flex;
  min-height: 32px;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
}

.scheduled-nav button:hover {
  background: var(--glass-bg-hover);
  color: var(--color-text);
}

.scheduled-nav button.active {
  background: color-mix(in srgb, var(--color-primary) 10%, var(--color-surface));
  color: var(--color-primary);
  font-weight: 600;
}

.scheduled-content {
  min-width: 0;
  min-height: 0;
  flex: 1;
  overflow: hidden;
}

.scheduled-content :deep(.scheduled-task-panel),
.scheduled-content :deep(.goal-schedule-panel) {
  height: 100%;
  padding: 12px 14px 16px;
}

.scheduled-content :deep(.st-toolbar),
.scheduled-content :deep(.gsp-toolbar) {
  width: min(420px, 100%);
  max-width: none;
}

.scheduled-content :deep(.st-form),
.scheduled-content :deep(.st-form-footer),
.scheduled-content :deep(.gsp-form) {
  width: min(960px, 100%);
  margin: 0 auto;
}

@media (max-width: 900px) {
  .scheduled-page {
    padding: 8px;
  }

  .scheduled-main-head {
    flex-wrap: wrap;
    padding: 8px 10px;
  }

  .scheduled-head-left {
    width: 100%;
    gap: 10px;
  }

  .scheduled-content :deep(.scheduled-task-panel),
  .scheduled-content :deep(.goal-schedule-panel) {
    padding: 10px;
  }
}
</style>

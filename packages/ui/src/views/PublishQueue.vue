<template>
  <section class="publish-page" aria-labelledby="publish-page-title">
    <div class="publish-workspace">
      <header class="publish-workspace-head">
        <div class="publish-head-left">
          <el-icon :size="18"><Promotion /></el-icon>
          <h1 id="publish-page-title">发布中心</h1>
          <small>发布动作仍由你批准</small>
        </div>
        <span class="publish-policy">待确认 → 目标确认 → 发布 → 状态回查</span>
      </header>
      <div class="publish-content">
        <PublishQueueTab />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Promotion } from '@element-plus/icons-vue';
import PublishQueueTab from '../components/chat/PublishQueueTab.vue';
</script>

<style scoped>
/* 空间收口：合并双层页头、去掉 1180px 限宽，与定时任务页保持同一单行头部口径。 */
.publish-page {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  padding: 12px 16px 16px;
  background: var(--color-bg);
}

.publish-workspace {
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

.publish-workspace-head {
  display: flex;
  min-height: 48px;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--color-border);
}

.publish-head-left {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.publish-head-left h1 {
  color: var(--color-text);
  font-size: 16px;
  line-height: 1.2;
  white-space: nowrap;
}

.publish-head-left small,
.publish-policy {
  color: var(--color-text-tertiary);
  font-size: 11px;
}

.publish-content {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  overflow: hidden;
}

.publish-content :deep(.pq-tab) {
  display: grid;
  min-height: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
  gap: 12px;
  padding: 16px;
  overflow-y: auto;
}

.publish-content :deep(.pq-summary),
.publish-content :deep(.pq-empty) {
  grid-column: 1 / -1;
}

/* 队列为空时：采集行固定顶部，空态引导在剩余空间垂直居中 */
.publish-content :deep(.pq-tab:has(.pq-empty)) {
  align-content: stretch;
  grid-template-rows: auto auto 1fr;
}

.publish-content :deep(.pq-tab:has(.pq-empty) .pq-empty) {
  align-self: center;
}

.publish-content :deep(.pq-item) {
  min-width: 0;
  padding: 12px;
  border-radius: 8px;
}

.publish-content :deep(.pq-title) {
  white-space: normal;
}

@media (max-width: 900px) {
  .publish-page {
    padding: 8px;
  }

  .publish-workspace-head {
    flex-wrap: wrap;
    padding: 8px 10px;
  }

  .publish-policy,
  .publish-head-left small {
    display: none;
  }

  .publish-content :deep(.pq-tab) {
    grid-template-columns: minmax(0, 1fr);
    padding: 10px;
  }
}
</style>

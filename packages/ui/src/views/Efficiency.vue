<!-- 效率中心：笔记 / 任务 / 随手记 三段切换 -->
<template>
  <div class="efficiency-page">
    <!-- 顶栏 -->
    <header class="eff-header">
      <h1 class="eff-title">效率</h1>
      <nav class="eff-tabs">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          :class="['eff-tab', { active: activeTab === tab.key }]"
          @click="switchTab(tab.key)"
        >
          <component :is="tab.icon" class="eff-tab-icon" />
          <span>{{ tab.label }}</span>
        </button>
      </nav>
    </header>

    <!-- 内容区 -->
    <main class="eff-content">
      <NotesSection v-show="activeTab === 'notes'" />
      <div v-if="activeTab === 'tasks'" class="task-embed">
        <TaskBoard />
      </div>
      <div v-if="activeTab === 'ledger'" class="ledger-embed">
        <LedgerSection />
      </div>
      <div v-if="activeTab === 'calendar'" class="cal-embed">
        <CalendarSection />
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Notebook, CircleCheck, Wallet, Calendar } from '@element-plus/icons-vue';
import NotesSection from '../components/efficiency/NotesSection.vue';
import TaskBoard from '../views/TaskBoard.vue';
import LedgerSection from '../components/efficiency/LedgerSection.vue';
import CalendarSection from '../components/efficiency/CalendarSection.vue';

type TabKey = 'notes' | 'tasks' | 'ledger' | 'calendar';

const route = useRoute();
const router = useRouter();

const tabs: Array<{ key: TabKey; label: string; icon: any }> = [
  { key: 'notes', label: '笔记', icon: Notebook },
  { key: 'tasks', label: '任务', icon: CircleCheck },
  { key: 'ledger', label: '随手记', icon: Wallet },
  { key: 'calendar', label: '日历', icon: Calendar },
];

function getInitialTab(): TabKey {
  const q = route.query.tab as string;
  if (q === 'tasks' || q === 'ledger' || q === 'notes' || q === 'calendar') return q;
  return 'notes';
}

const activeTab = ref<TabKey>(getInitialTab());

function switchTab(key: TabKey) {
  activeTab.value = key;
  router.replace({ query: { ...route.query, tab: key } });
}

watch(() => route.query.tab, (v) => {
  if (v === 'tasks' || v === 'ledger' || v === 'notes' || v === 'calendar') activeTab.value = v;
});

onMounted(() => {
  // 兼容旧 /notes?xxx 跳转
  if (route.path === '/notes') {
    activeTab.value = 'notes';
  }
});
</script>

<style scoped>
.efficiency-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--yz-bg, #0f1219);
  color: var(--yz-text, #e0e0e0);
}
.eff-header {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  flex-shrink: 0;
}
.eff-title {
  font-size: 18px;
  font-weight: 600;
  margin: 0;
  white-space: nowrap;
}
.eff-tabs {
  display: flex;
  gap: 4px;
  overflow-x: auto;
}
.eff-tab {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--yz-text-2, #aaa);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.15s, color 0.15s;
}
.eff-tab:hover { background: rgba(255, 255, 255, 0.05); }
.eff-tab.active {
  background: rgba(99, 130, 255, 0.15);
  color: #8fa8ff;
}
.eff-tab-icon { width: 14px; height: 14px; }
.eff-content {
  flex: 1;
  overflow: hidden;
  position: relative;
}
.ledger-embed {
  width: 100%;
  height: 100%;
  overflow: hidden;
}
.cal-embed {
  width: 100%;
  height: 100%;
  overflow: hidden;
}
.task-embed {
  width: 100%;
  height: 100%;
  overflow: auto;
  display: flex;
  flex-direction: column;
}
.task-embed :deep(.task-board) {
  flex: 1;
  min-height: 0;
}
.ledger-frame {
  width: 100%;
  height: 100%;
  border: none;
}

/* 移动端紧凑 */
@media (max-width: 768px) {
  .eff-header { padding: 10px 12px; gap: 8px; }
  .eff-title { font-size: 16px; }
  .eff-tab { padding: 5px 10px; font-size: 12px; }
}
</style>

<!-- 效率中心：笔记 / 任务 / 随手记 三段切换 -->
<template>
  <div class="efficiency-page">
    <!-- 顶栏 -->
    <header class="eff-header">
      <h1 class="eff-title">效率</h1>
      <nav class="eff-tabs" role="tablist" aria-label="效率中心" @keydown="onTabsKeydown">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          role="tab"
          :data-eff-tab="tab.key"
          :class="['eff-tab', { active: activeTab === tab.key }]"
          :aria-selected="activeTab === tab.key"
          :tabindex="activeTab === tab.key ? 0 : -1"
          @click="switchTab(tab.key)"
        >
          <component :is="tab.icon" class="eff-tab-icon" />
          <span>{{ tab.label }}</span>
        </button>
      </nav>
      <WellbeingBell v-if="isMobileShell" />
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
      <div v-if="activeTab === 'time'" class="time-embed">
        <TimeTrackingSection />
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Notebook, CircleCheck, Wallet, Calendar, Timer } from '@element-plus/icons-vue';
import NotesSection from '../components/efficiency/NotesSection.vue';
import TaskBoard from '../views/TaskBoard.vue';
import LedgerSection from '../components/efficiency/LedgerSection.vue';
import CalendarSection from '../components/efficiency/CalendarSection.vue';
import TimeTrackingSection from '../components/wellbeing/TimeTrackingSection.vue';
import WellbeingBell from '../components/wellbeing/WellbeingBell.vue';
import { useMobileShell } from '../composables/useMobileShell';

type TabKey = 'notes' | 'tasks' | 'ledger' | 'calendar' | 'time';

const route = useRoute();
const router = useRouter();
const isMobileShell = useMobileShell();

const tabs: Array<{ key: TabKey; label: string; icon: any }> = [
  { key: 'notes', label: '笔记', icon: Notebook },
  { key: 'tasks', label: '任务', icon: CircleCheck },
  { key: 'ledger', label: '随手记', icon: Wallet },
  { key: 'calendar', label: '日历', icon: Calendar },
  { key: 'time', label: '时间', icon: Timer },
];

function getInitialTab(): TabKey {
  const q = route.query.tab as string;
  if (q === 'tasks' || q === 'ledger' || q === 'notes' || q === 'calendar' || q === 'time') return q;
  return 'notes';
}

const activeTab = ref<TabKey>(getInitialTab());

function switchTab(key: TabKey) {
  activeTab.value = key;
  router.replace({ query: { ...route.query, tab: key } });
}

function onTabsKeydown(event: KeyboardEvent) {
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  if (!keys.includes(event.key)) return;
  event.preventDefault();
  const index = tabs.findIndex((tab) => tab.key === activeTab.value);
  let nextIndex = index;
  if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
  if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
  if (event.key === 'Home') nextIndex = 0;
  if (event.key === 'End') nextIndex = tabs.length - 1;
  const next = tabs[nextIndex];
  if (!next) return;
  switchTab(next.key);
  void nextTick(() => {
    document.querySelector<HTMLElement>(`[data-eff-tab="${next.key}"]`)?.focus();
  });
}

watch(() => route.query.tab, (v) => {
  if (v === 'tasks' || v === 'ledger' || v === 'notes' || v === 'calendar' || v === 'time') activeTab.value = v;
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
  background: transparent;
  color: var(--color-text);
}
:global(html[data-skin="on"] .efficiency-page) {
  --color-bg: color-mix(in srgb, var(--skin-surface-sunken) 78%, transparent);
  --color-surface: color-mix(in srgb, var(--skin-surface-raised) 88%, transparent);
  --color-surface-hover: color-mix(in srgb, var(--skin-surface-raised) 96%, transparent);
  --color-border: var(--glass-border);
  --color-border-strong: var(--glass-border-strong);
  --color-bg-elevated: color-mix(in srgb, var(--skin-surface-raised) 96%, transparent);
}
.eff-header {
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 54px;
  padding: 9px 18px;
  border-bottom: 1px solid var(--glass-border, var(--color-border));
  background: var(--color-surface);
  color: var(--color-text);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
  flex-shrink: 0;
}
.eff-title {
  font-size: 17px;
  font-weight: 680;
  margin: 0;
  white-space: nowrap;
}
.eff-tabs {
  display: flex;
  flex: 1;
  min-width: 0;
  gap: 4px;
  overflow-x: auto;
  scrollbar-width: none;
}
.eff-tabs::-webkit-scrollbar { display: none; }
.eff-tab {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: var(--ctl-h);
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--motion-fast) var(--ease-standard), color var(--motion-fast) var(--ease-standard), border-color var(--motion-fast) var(--ease-standard);
}
.eff-tab:hover {
  background: var(--color-surface-hover);
  color: var(--color-text);
}
.eff-tab.active {
  border-color: color-mix(in srgb, var(--color-primary) 22%, var(--glass-border, var(--color-border)));
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 620;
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
.time-embed {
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
  .eff-header { min-height: 50px; padding: 8px 12px; gap: 8px; }
  .eff-title { font-size: 16px; }
  .eff-tabs { gap: 2px; }
  .eff-tab { gap: 4px; min-height: 34px; padding: 0 8px; font-size: 12px; }
  .eff-tab-icon { width: 12px; height: 12px; }
}

@media (max-width: 360px) {
  .eff-header { gap: 6px; padding: 9px 10px; }
  .eff-tab { padding: 6px 4px; font-size: 12px; }
  .eff-tab-icon { display: none; }
}
</style>

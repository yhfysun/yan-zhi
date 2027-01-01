<template>
  <aside class="office-ai-sidebar" aria-label="办公 AI 工作区">
    <section
      v-if="recentTasks.length"
      class="oai-recent"
      :style="{ height: `${recentHeight}px` }"
      aria-label="最近任务"
    >
      <header><span>最近任务</span><small>{{ recentTasks.length }}</small></header>
      <div class="oai-recent-list">
        <button
          v-for="task in visibleRecentTasks"
          :key="task.id"
          class="oai-recent-task"
          :class="{
            'is-current': task.id === chat.store.currentConvId,
            'is-running': isTaskRunning(task.id),
          }"
          type="button"
          :title="task.title || '未命名任务'"
          :aria-label="recentTaskAriaLabel(task)"
          :aria-current="task.id === chat.store.currentConvId ? 'page' : undefined"
          @click="openConversation(task.id)"
        >
          <MessageSquare :size="13" />
          <span class="oai-recent-title">{{ task.title || '未命名任务' }}</span>
          <span class="oai-recent-status" aria-hidden="true">
            <span v-if="isTaskRunning(task.id)" class="oai-running-ring"></span>
            <span v-else-if="task.id === chat.store.currentConvId" class="oai-current-dot"></span>
          </span>
        </button>
        <button
          v-if="remainingRecentTasks"
          class="oai-recent-more"
          type="button"
          @click="loadMoreRecentTasks"
        >
          加载更多
          <span>剩余 {{ remainingRecentTasks }}</span>
        </button>
      </div>
    </section>
    <button
      v-if="recentTasks.length"
      type="button"
      class="oai-recent-resize"
      :class="{ dragging: recentResizing }"
      role="separator"
      aria-label="上下拖动调整最近任务高度"
      aria-orientation="horizontal"
      :aria-valuenow="recentHeight"
      :aria-valuemin="RECENT_MIN_HEIGHT"
      :aria-valuemax="RECENT_MAX_HEIGHT"
      @pointerdown="startRecentResize"
      @keydown="resizeRecentWithKeyboard"
    ></button>

    <div class="oai-directory">
      <ChatSidebar :show-page-conversation-toggle="false" />
    </div>

  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { MessageSquare } from 'lucide-vue-next';
import { useChat } from '../../composables/chat/useChat';
import { setOfficePanel } from '../../stores/officeWorkbench';
import { setMode } from '../../stores/mode';
import { conversationVisibleInMode } from '../../utils/task-mode-visibility';
import ChatSidebar from '../chat/ChatSidebar.vue';

const route = useRoute();
const router = useRouter();
const chat = useChat();
const RECENT_HEIGHT_KEY = 'yz.office.ai.recent-height';
const RECENT_MIN_HEIGHT = 92;
const RECENT_MAX_HEIGHT = 320;
const RECENT_TASK_PAGE_SIZE = 20;
const recentTaskLimit = ref(RECENT_TASK_PAGE_SIZE);
const recentHeight = ref(readRecentHeight());
const recentResizing = ref(false);
let recentResizeStartY = 0;
let recentResizeStartHeight = recentHeight.value;

onMounted(() => {
  chat.sideTab.value = 'chat';
});
onBeforeUnmount(stopRecentResize);

function readRecentHeight(): number {
  try {
    const value = Number(localStorage.getItem(RECENT_HEIGHT_KEY));
    if (Number.isFinite(value)) {
      return Math.min(RECENT_MAX_HEIGHT, Math.max(RECENT_MIN_HEIGHT, value));
    }
  } catch {
    // localStorage is optional in privacy-restricted webviews.
  }
  return 174;
}

function persistRecentHeight(): void {
  try {
    localStorage.setItem(RECENT_HEIGHT_KEY, String(recentHeight.value));
  } catch {
    // localStorage is optional in privacy-restricted webviews.
  }
}

function onRecentResize(event: PointerEvent): void {
  recentHeight.value = Math.min(
    RECENT_MAX_HEIGHT,
    Math.max(RECENT_MIN_HEIGHT, recentResizeStartHeight + event.clientY - recentResizeStartY),
  );
}

function stopRecentResize(): void {
  window.removeEventListener('pointermove', onRecentResize);
  window.removeEventListener('pointerup', stopRecentResize);
  window.removeEventListener('pointercancel', stopRecentResize);
  recentResizing.value = false;
  persistRecentHeight();
}

function startRecentResize(event: PointerEvent): void {
  if (event.button !== 0) return;
  event.preventDefault();
  recentResizeStartY = event.clientY;
  recentResizeStartHeight = recentHeight.value;
  recentResizing.value = true;
  window.addEventListener('pointermove', onRecentResize);
  window.addEventListener('pointerup', stopRecentResize, { once: true });
  window.addEventListener('pointercancel', stopRecentResize, { once: true });
}

function resizeRecentWithKeyboard(event: KeyboardEvent): void {
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'ArrowUp') recentHeight.value -= 16;
  if (event.key === 'ArrowDown') recentHeight.value += 16;
  if (event.key === 'Home') recentHeight.value = RECENT_MIN_HEIGHT;
  if (event.key === 'End') recentHeight.value = RECENT_MAX_HEIGHT;
  recentHeight.value = Math.min(RECENT_MAX_HEIGHT, Math.max(RECENT_MIN_HEIGHT, recentHeight.value));
  persistRecentHeight();
}

const recentTasks = computed(() => [...(chat.store.conversations || [])]
  .filter((task) => !task.archivedAt && !task.deletedAt && conversationVisibleInMode(task, 'office'))
  .sort((a, b) => Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0)));
const visibleRecentTasks = computed(() => recentTasks.value.slice(0, recentTaskLimit.value));
const remainingRecentTasks = computed(() => Math.max(0, recentTasks.value.length - visibleRecentTasks.value.length));

function loadMoreRecentTasks(): void {
  recentTaskLimit.value += RECENT_TASK_PAGE_SIZE;
}

function isTaskRunning(id: string): boolean {
  return chat.store.runningConvIds.has(id);
}

function recentTaskAriaLabel(task: { id: string; title?: string }): string {
  const title = task.title || '未命名任务';
  if (isTaskRunning(task.id)) return `${title}，运行中`;
  if (task.id === chat.store.currentConvId) return `${title}，当前任务`;
  return title;
}

async function openConversation(id: string): Promise<void> {
  if (!id) return;
  chat.sideTab.value = 'chat';
  setOfficePanel('ai');
  setMode('office');
  if (route.path !== '/chat') await router.push('/chat');
  if (id !== chat.store.currentConvId) await chat.selectConv(id);
}
</script>

<style scoped>
.office-ai-sidebar {
  display: flex;
  width: 100%;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  border-right: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
}
.oai-recent {
  flex: none;
  min-height: 92px;
  overflow: hidden;
  padding: 7px 8px;
  border-top: 1px solid var(--el-border-color-lighter);
}
.oai-recent > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 5px 5px;
  color: var(--el-text-color-placeholder);
  font-size: var(--font-size-sm);
  font-weight: 650;
}
.oai-recent > header small { font-size: var(--font-size-xs); }
.oai-recent-list {
  height: calc(100% - 17px);
  overflow-y: auto;
}
.oai-recent-task {
  display: grid;
  width: 100%;
  min-height: 30px;
  grid-template-columns: 14px minmax(0, 1fr) 12px;
  align-items: center;
  gap: 7px;
  padding: 4px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--el-text-color-regular);
  text-align: left;
  cursor: pointer;
}
.oai-recent-task:hover { background: var(--el-fill-color-light); }
.oai-recent-task.is-current { background: color-mix(in srgb, var(--el-color-primary) 6%, transparent); }
.oai-recent-title {
  overflow: hidden;
  font-size: var(--font-size-base);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.oai-recent-status {
  display: grid;
  width: 12px;
  height: 12px;
  place-items: center;
}
.oai-current-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--el-color-primary);
  box-shadow: 0 0 0 0 color-mix(in srgb, var(--el-color-primary) 35%, transparent);
  animation: oai-current-pulse 1.8s ease-out infinite;
}
.oai-running-ring {
  width: 11px;
  height: 11px;
  border: 1.5px solid color-mix(in srgb, var(--el-color-primary) 22%, transparent);
  border-top-color: var(--el-color-primary);
  border-radius: 50%;
  animation: oai-running-spin 0.8s linear infinite;
}
.oai-recent-more {
  display: flex;
  width: 100%;
  min-height: 32px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 4px;
  padding: 5px 8px;
  border: 0;
  border-radius: 6px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
  font: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
}
.oai-recent-more:hover {
  color: var(--el-text-color-primary);
  background: var(--el-fill-color);
}
.oai-recent-more span {
  color: var(--el-text-color-placeholder);
  font-size: var(--font-size-xs);
}
.oai-recent-resize {
  position: relative;
  flex: 0 0 7px;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: row-resize;
  touch-action: none;
}
.oai-recent-resize::after {
  position: absolute;
  top: 2px;
  left: 50%;
  width: 34px;
  height: 2px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--el-border-color) 72%, transparent);
  content: "";
  transform: translateX(-50%);
  transition: background 0.14s ease;
}
.oai-recent-resize:hover::after,
.oai-recent-resize:focus-visible::after,
.oai-recent-resize.dragging::after {
  background: var(--el-color-primary);
}
@keyframes oai-current-pulse {
  0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--el-color-primary) 30%, transparent); }
  70%, 100% { box-shadow: 0 0 0 5px transparent; }
}
@keyframes oai-running-spin {
  to { transform: rotate(360deg); }
}
.oai-directory {
  display: flex;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  border-top: 1px solid var(--el-border-color-lighter);
}
.oai-directory :deep(.sidebar) {
  width: 100%;
  height: auto;
  min-height: 0;
  flex: 1 1 0;
  border-right: 0;
}
/* 入口回显（2026-12-30）：办公 AI 侧栏恢复任务/定时/文件/发布/看板/审计标签。
   侧栏只有 204~240px，六个标签按容器宽度降级后仍可能挤，允许横向滚动且隐藏滚条。 */
.oai-directory :deep(.sidebar-tabs) {
  overflow-x: auto;
  scrollbar-width: none;
  padding: 0 4px;
}
.oai-directory :deep(.sidebar-tabs::-webkit-scrollbar) { display: none; }
.oai-directory :deep(.sidebar-tabs .sb-tab) {
  flex: 0 0 auto;
  min-width: 40px;
  padding: 0 6px;
}
.oai-directory :deep(.conv-list) {
  height: 100%;
  min-height: 0;
}
.oai-directory :deep(.conv-tree) {
  min-height: 0;
  overflow-y: auto;
}
@media (max-width: 1100px) {
  .office-ai-sidebar { width: 204px; }
}
@media (prefers-reduced-motion: reduce) {
  .oai-current-dot,
  .oai-running-ring {
    animation: none;
  }
}
</style>

<!-- WorkforceSpace.vue —— 独立模式：大厦办公 (/tower) 与 星系办公 (/nebula)
     2027-01-02 用户拍板：大厦与星系各是一个独立模式，两者一键切换，
     不放进办公模式的侧栏 Tab。共用 OfficeSurfaces 的真实任务数据源，
     只渲染 tower / nebula 两个 3D 视图。 -->
<template>
  <div class="wf-space">
    <OfficeSurfaces
      :surface="kind"
      :tasks="tasks"
      :running-ids="runningIds"
      :waiting-ids="waitingIds"
      :mobile="mobileShell"
      @switch-view="go"
      @send-task="onSendTask"
      @open-route="onOpenRoute"
      @decide="onDecide"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import OfficeSurfaces from '../components/office/OfficeSurfaces.vue';
import { useChat } from '../composables/chat/useChat';
import { useMobileShell } from '../composables/useMobileShell';
import { conversationVisibleInMode } from '../utils/task-mode-visibility';
import { setForm, setMode } from '../stores/mode';

const route = useRoute();
const router = useRouter();
const chat = useChat();
const mobileShell = useMobileShell();

const kind = computed<'tower' | 'nebula'>(() => (route.path === '/nebula' ? 'nebula' : 'tower'));

const tasks = computed(() => [...(chat.store?.conversations || [])]
  .filter((task) => conversationVisibleInMode(task, 'office'))
  .filter((task) => !task.archivedAt && !task.deletedAt && task.source !== 'browser-page')
  .sort((a, b) => Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0)));

const runningIds = computed(() => chat.store?.runningConvIds || new Set<string>());
const waitingIds = computed(() => new Set(tasks.value.filter((t) => (
  !runningIds.value.has(t.id)
  && (t.taskPlan?.steps || []).some((step) => ['waiting', 'pending', 'blocked', 'paused'].includes(String(step.status)))
)).map((t) => t.id)));

function go(view: 'tower' | 'nebula') {
  void router.push(view === 'nebula' ? '/nebula' : '/tower');
}
/** 星体/楼层派活：回办公对话并预填任务（与办公工作台口径一致） */
async function onSendTask(title: string) {
  const text = String(title || '').trim();
  if (!text) return;
  setMode('office');
  setForm('office', 'work');
  await chat.startNewChat();
  if (chat.store) {
    chat.store.petAutoSend = true;
    chat.store.prefillInput(text);
  }
  await router.push('/chat');
}
function onOpenRoute(path: string) {
  if (path) void router.push(path);
}
function onDecide(payload: { decision: string; floor: string; agent: string; task: string }) {
  ElMessage.info(`${payload.floor} · ${payload.decision === 'accepted' ? '已接受' : '已拒绝'}「${payload.task}」`);
}
</script>

<style scoped>
.wf-space {
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.wf-space :deep(.os-panel) { flex: 1; min-height: 0; }
</style>

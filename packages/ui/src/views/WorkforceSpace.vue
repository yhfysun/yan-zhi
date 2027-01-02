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
import { computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import OfficeSurfaces from '../components/office/OfficeSurfaces.vue';
import { useChat } from '../composables/chat/useChat';
import { useMobileShell } from '../composables/useMobileShell';
import { setForm, setMode } from '../stores/mode';
import { readWorkforceView, saveWorkforceView, type WorkforceView } from '../utils/workforce-view';

const route = useRoute();
const router = useRouter();
const chat = useChat();
const mobileShell = useMobileShell();

const kind = computed<WorkforceView>(() => {
  if (route.path === '/nebula') return 'nebula';
  if (route.path === '/tower') return 'tower';
  return readWorkforceView();
});
// 记住上次视图：在 /tower 与 /nebula 之间切换、或退出后从 Rail 再进来，都回到上次选择
watch(kind, (view) => saveWorkforceView(view), { immediate: true });

// 大厦/星云是全局运行视图：读取所有模式的真实会话（此前按 office 过滤导致其它模式任务在大楼/星云里“消失”）
const tasks = computed(() => [...(chat.store?.conversations || [])]
  .filter((task) => !task.archivedAt && !task.deletedAt && task.source !== 'browser-page')
  .sort((a, b) => Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0))
  .slice(0, 200));

const runningIds = computed(() => chat.store?.runningConvIds || new Set<string>());
const waitingIds = computed(() => new Set(tasks.value.filter((t) => (
  !runningIds.value.has(t.id)
  && (t.taskPlan?.steps || []).some((step) => ['waiting', 'pending', 'blocked', 'paused'].includes(String(step.status)))
)).map((t) => t.id)));

function go(view: WorkforceView) {
  saveWorkforceView(view);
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

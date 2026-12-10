<template>
  <div v-if="visibleGroups.length" class="cu-panel" :class="{ 'is-paused': paused }">
    <ComputerUseSessionCard
      v-for="group in visibleGroups"
      :key="group.key"
      :group="group"
      :saving-draft="savingDraftId === group.sessionId"
      @take="onTake"
      @return="onReturn"
      @stop="onStop"
      @save-draft="onSaveDraft"
      @open-draft="onOpenDraft"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { useRouter } from 'vue-router';
import type { AutomationScriptDraft } from '@yan-zhi/shared';
import { useComputerUseStore } from '../../stores/computer-use';
import { getComputerControlAudit, type ComputerControlAuditRow } from './computer-use-api';
import {
  applyComputerUseAudit,
  type ComputerUseGroup,
} from './computer-use-ui';
import ComputerUseSessionCard from './ComputerUseSessionCard.vue';

const props = defineProps<{
  groups: ComputerUseGroup[];
  conversationId: string;
  autoRefresh?: boolean;
}>();

const store = useComputerUseStore();
const router = useRouter();
const auditRows = ref<ComputerControlAuditRow[]>([]);
const savingDraftId = ref('');
let refreshTimer: ReturnType<typeof setInterval> | null = null;

const auditedGroups = computed(() => applyComputerUseAudit(props.groups, auditRows.value));
const visibleGroups = computed(() => auditedGroups.value.map((group) => {
  const runtime = group.sessionId ? store.sessionState(props.conversationId, group.sessionId) : null;
  if (!runtime) return group;
  const status = runtime.status;
  return {
    ...group,
    phase: runtime.phase,
    status,
    statusLabel: store.statusText(props.conversationId, group.sessionId) || group.statusLabel,
    aiPaused: runtime.aiPaused,
  };
}));
const paused = computed(() => store.isPaused(props.conversationId));
const hasActive = computed(() => visibleGroups.value.some((group) => !['ended', 'blocked'].includes(group.status)));

async function refreshRuntime(): Promise<void> {
  if (props.autoRefresh === false) return;
  if (!props.groups.length) return;
  try {
    auditRows.value = await getComputerControlAudit();
  } catch {
    auditRows.value = [];
  }
  if (hasActive.value) await store.refreshControlSessions(props.conversationId);
}

async function onTake(sessionId: string): Promise<void> {
  try {
    await store.takeControl(props.conversationId, sessionId);
    ElMessage.success('已由你接管，AI 输入已暂停');
    await refreshRuntime();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '接管失败');
  }
}

async function onReturn(sessionId: string): Promise<void> {
  try {
    await store.returnControl(props.conversationId, sessionId);
    ElMessage.success('已交还控制，AI 需要重新观察后才能继续');
    await refreshRuntime();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '交还控制失败');
  }
}

async function onStop(sessionId: string): Promise<void> {
  try {
    const ended = await store.stopControl(props.conversationId, sessionId);
    ElMessage.success(ended ? `已停止 ${ended} 个控制会话` : '控制已停止');
    await refreshRuntime();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '停止失败');
  }
}

async function onSaveDraft(sessionId: string): Promise<void> {
  if (!sessionId || savingDraftId.value) return;
  savingDraftId.value = sessionId;
  try {
    const group = visibleGroups.value.find((item) => item.sessionId === sessionId);
    const name = `${group?.appName || '电脑操作'}自动化草稿`;
    const staged = await store.saveDraftAndStage(props.conversationId, sessionId, name);
    ElMessage.success('草稿已保存，正在打开自动化工作台');
    await router.push({
      path: '/automation',
      query: { source: 'computer-control', draftId: staged.draftId },
    });
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存草稿失败');
  } finally {
    savingDraftId.value = '';
  }
}

async function onOpenDraft(group: ComputerUseGroup): Promise<void> {
  const pending = group.draft;
  if (!pending?.draft) return;
  store.stageAutomationDraft({
    draftId: pending.draftId,
    name: pending.name,
    draft: pending.draft as unknown as AutomationScriptDraft,
  });
  await router.push({
    path: '/automation',
    query: { source: 'computer-control', draftId: pending.draftId },
  });
}

watch(
  () => props.groups,
  (groups) => {
    store.syncGroups(props.conversationId, groups);
    void refreshRuntime();
  },
  { immediate: true, deep: true },
);

onMounted(() => {
  refreshTimer = setInterval(() => {
    if (hasActive.value) void refreshRuntime();
  }, 5000);
});

onBeforeUnmount(() => {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
});
</script>

<style scoped>
.cu-panel {
  display: grid;
  gap: 9px;
  min-width: 0;
  max-width: 100%;
  padding: 0 2px;
}
.cu-panel.is-paused { position: sticky; top: 0; z-index: 2; }
@media (max-width: 640px) {
  .cu-panel { width: 100%; overflow-x: clip; }
}
</style>

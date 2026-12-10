import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { AutomationScriptDraft } from '@yan-zhi/shared';
import type { ComputerUseGroup, ComputerUseStatus } from '../components/computer-use/computer-use-ui';
import {
  getComputerControlSessions,
  returnComputerControl,
  saveComputerControlDraft,
  stopComputerControl,
  takeComputerControl,
} from '../components/computer-use/computer-use-api';

export type ComputerUseStopReason = 'user' | 'panic' | 'channel-closed';

export interface ComputerUseRuntimeState {
  sessionId: string;
  phase: string;
  status: ComputerUseStatus;
  aiPaused: boolean;
  stopReason?: ComputerUseStopReason;
  updatedAt: number;
}

export interface PendingComputerAutomationDraft {
  draftId: string;
  name: string;
  draft: AutomationScriptDraft;
  createdAt: number;
}

function stateFromGroup(group: ComputerUseGroup): ComputerUseRuntimeState {
  return {
    sessionId: group.sessionId,
    phase: group.phase,
    status: group.status,
    aiPaused: group.aiPaused,
    updatedAt: Date.now(),
  };
}

export const useComputerUseStore = defineStore('computer-use', () => {
  const sessionsByConv = ref<Record<string, Record<string, ComputerUseRuntimeState>>>({});
  const pendingDraft = ref<PendingComputerAutomationDraft | null>(null);
  const refreshingConversations = ref<Record<string, boolean>>({});

  function ensureConversation(convId: string): Record<string, ComputerUseRuntimeState> {
    const key = String(convId || '');
    sessionsByConv.value[key] ||= {};
    return sessionsByConv.value[key];
  }

  function syncGroups(convId: string, groups: ReadonlyArray<ComputerUseGroup>): void {
    const key = String(convId || '');
    if (!key || !groups.length) return;
    const bucket = ensureConversation(key);
    for (const group of groups) {
      const sessionId = String(group.sessionId || group.key);
      if (!sessionId) continue;
      const previous = bucket[sessionId];
      if (previous?.stopReason && !['paused', 'waiting-action', 'waiting-app'].includes(group.status)) {
        continue;
      }
      bucket[sessionId] = stateFromGroup({ ...group, sessionId });
    }
  }

  function isPaused(convId: string): boolean {
    const bucket = sessionsByConv.value[String(convId || '')] || {};
    return Object.values(bucket).some((state) => state.aiPaused && state.status === 'paused');
  }

  function sessionState(convId: string, sessionId: string): ComputerUseRuntimeState | null {
    return sessionsByConv.value[String(convId || '')]?.[String(sessionId || '')] || null;
  }

  function statusText(convId: string, sessionId: string): string {
    const state = sessionState(convId, sessionId);
    if (!state) return '';
    if (state.aiPaused || state.status === 'paused') return 'AI 已暂停，等待你交还控制';
    if (state.status === 'blocked') {
      return state.stopReason === 'panic'
        ? '已停止 · 全局急停已生效'
        : state.stopReason === 'channel-closed'
          ? '已停止 · 控制通道已关闭'
          : '已停止';
    }
    if (state.status === 'ended') return '控制已结束';
    if (state.status === 'waiting-app') return '等待应用授权';
    if (state.status === 'waiting-action') return '等待高危动作确认';
    if (state.status === 'foreground') return '前台降级执行中';
    if (state.status === 'failed') return '执行失败';
    return '后台执行';
  }

  function setSessionTakeover(convId: string, sessionId: string, paused: boolean): void {
    const bucket = ensureConversation(String(convId || ''));
    const key = String(sessionId || '');
    if (!key) return;
    bucket[key] = {
      sessionId: key,
      phase: paused ? 'handoff' : 'observing',
      status: paused ? 'paused' : 'running',
      aiPaused: paused,
      updatedAt: Date.now(),
    };
  }

  function markStopped(convId: string, sessionId: string, reason: ComputerUseStopReason = 'user'): void {
    const bucket = ensureConversation(String(convId || ''));
    const key = String(sessionId || '');
    if (!key) return;
    bucket[key] = {
      sessionId: key,
      phase: 'ended',
      status: 'blocked',
      aiPaused: false,
      stopReason: reason,
      updatedAt: Date.now(),
    };
  }

  function markConversationStopped(convId: string, reason: ComputerUseStopReason): void {
    const bucket = sessionsByConv.value[String(convId || '')] || {};
    for (const sessionId of Object.keys(bucket)) markStopped(convId, sessionId, reason);
  }

  async function refreshControlSessions(convId: string): Promise<void> {
    const key = String(convId || '');
    if (!key || refreshingConversations.value[key]) return;
    refreshingConversations.value[key] = true;
    try {
      const sessions = await getComputerControlSessions();
      const active = sessions.filter((session) => session.phase !== 'ended');
      const bucket = ensureConversation(key);
      if (!active.length) {
        for (const state of Object.values(bucket)) {
          if (state.status !== 'ended' && state.status !== 'blocked') {
            markStopped(key, state.sessionId, 'channel-closed');
          }
        }
        return;
      }
      for (const session of active) {
        const paused = session.phase === 'handoff';
        bucket[session.id] = {
          sessionId: session.id,
          phase: session.phase,
          status: paused ? 'paused' : 'running',
          aiPaused: paused,
          updatedAt: Date.now(),
        };
      }
    } catch {
      const bucket = sessionsByConv.value[key] || {};
      if (Object.values(bucket).some((state) => state.aiPaused || state.status === 'running')) {
        markConversationStopped(key, 'channel-closed');
      }
    } finally {
      refreshingConversations.value[key] = false;
    }
  }

  async function takeControl(convId: string, sessionId: string): Promise<void> {
    await takeComputerControl(sessionId);
    setSessionTakeover(convId, sessionId, true);
  }

  async function returnControl(convId: string, sessionId: string): Promise<void> {
    await returnComputerControl(sessionId);
    setSessionTakeover(convId, sessionId, false);
  }

  async function stopControl(convId: string, sessionId: string): Promise<number> {
    const ended = await stopComputerControl(convId);
    markStopped(convId, sessionId, 'user');
    return ended;
  }

  function stageAutomationDraft(input: {
    draftId: string;
    name: string;
    draft: AutomationScriptDraft;
  }): void {
    pendingDraft.value = {
      draftId: String(input.draftId || ''),
      name: String(input.name || input.draft?.name || '电脑操作草稿'),
      draft: input.draft,
      createdAt: Date.now(),
    };
  }

  function takePendingDraft(draftId?: string): PendingComputerAutomationDraft | null {
    const current = pendingDraft.value;
    if (!current) return null;
    if (draftId && current.draftId !== draftId) return null;
    pendingDraft.value = null;
    return current;
  }

  async function saveDraftAndStage(
    convId: string,
    sessionId: string,
    name: string,
  ): Promise<PendingComputerAutomationDraft> {
    const result = await saveComputerControlDraft(sessionId, name, convId);
    if (!result?.ok || !result.draft) {
      throw new Error(result?.message || '当前会话还不能生成自动化草稿');
    }
    stageAutomationDraft({
      draftId: result.draftId,
      name: String(result.draft.name || name),
      draft: result.draft as unknown as AutomationScriptDraft,
    });
    return pendingDraft.value!;
  }

  const hasPausedSession = computed(() => Object.values(sessionsByConv.value)
    .some((bucket) => Object.values(bucket).some((state) => state.aiPaused)));

  return {
    sessionsByConv,
    pendingDraft,
    hasPausedSession,
    syncGroups,
    isPaused,
    sessionState,
    statusText,
    setSessionTakeover,
    markStopped,
    markConversationStopped,
    refreshControlSessions,
    takeControl,
    returnControl,
    stopControl,
    stageAutomationDraft,
    takePendingDraft,
    saveDraftAndStage,
  };
});

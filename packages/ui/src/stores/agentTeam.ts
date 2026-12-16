import { defineStore } from 'pinia';
import { ref } from 'vue';
import type {
  AgentSearchCandidateView,
  ModeTeamView,
} from '@yan-zhi/shared';
import { api } from '../api/client';

export interface TeamBlackboardEntry {
  id: string;
  conversationId: string;
  taskId?: string | null;
  authorAgentId?: string | null;
  authorName: string;
  kind: string;
  content: string;
  metadata?: Record<string, unknown>;
  createdAt: number;
}

export interface ConversationAgentLink {
  id: string;
  conversationId: string;
  sourceAgentId: string;
  sourceName: string;
  targetAgentId: string;
  targetName: string;
  accessMode: 'read_only' | 'interactive';
  createdAt: number;
  updatedAt: number;
}

function failMessage(result: any, fallback: string): string {
  return String(result?.error || fallback);
}

export const useAgentTeamStore = defineStore('agentTeam', () => {
  const team = ref<ModeTeamView | null>(null);
  const candidates = ref<AgentSearchCandidateView[]>([]);
  const blackboard = ref<TeamBlackboardEntry[]>([]);
  const links = ref<ConversationAgentLink[]>([]);
  const loading = ref(false);
  const searching = ref(false);
  const boardLoading = ref(false);
  const boardPosting = ref(false);
  const error = ref('');
  let lastTeamKey = '';

  async function loadTeam(mode: string, conversationId = '', force = false): Promise<ModeTeamView | null> {
    const key = `${mode}:${conversationId}`;
    if (!force && lastTeamKey === key && team.value) return team.value;
    loading.value = true;
    error.value = '';
    try {
      const query = conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : '';
      const r = await api.get<ModeTeamView>(`/agent-teams/${encodeURIComponent(mode)}${query}`);
      if (r && 'error' in r) throw new Error(failMessage(r, '读取模式团队失败'));
      team.value = (r as any)?.data || null;
      lastTeamKey = key;
      return team.value;
    } catch (e) {
      error.value = (e as Error)?.message || '读取模式团队失败';
      return team.value;
    } finally {
      loading.value = false;
    }
  }

  async function search(mode: string, query: string, conversationId = ''): Promise<AgentSearchCandidateView[]> {
    searching.value = true;
    error.value = '';
    try {
      const params = new URLSearchParams({
        mode,
        q: query,
        limit: '10',
      });
      if (conversationId) params.set('conversationId', conversationId);
      const r = await api.get<{ team: ModeTeamView; candidates: AgentSearchCandidateView[] }>(
        `/agent-teams/search?${params.toString()}`,
      );
      if (r && 'error' in r) throw new Error(failMessage(r, '搜索智能体失败'));
      const payload = (r as any)?.data || {};
      if (payload.team) {
        team.value = payload.team;
        lastTeamKey = `${mode}:${conversationId}`;
      }
      candidates.value = Array.isArray(payload.candidates) ? payload.candidates : [];
      return candidates.value;
    } catch (e) {
      error.value = (e as Error)?.message || '搜索智能体失败';
      candidates.value = [];
      return [];
    } finally {
      searching.value = false;
    }
  }

  async function addConversationMember(
    conversationId: string,
    agentId: string,
    mode: string,
  ): Promise<boolean> {
    try {
      const r = await api.post<ModeTeamView>(
        `/agent-teams/conversations/${encodeURIComponent(conversationId)}/members`,
        { agentId },
      );
      if (r && 'error' in r) throw new Error(failMessage(r, '加入会话团队失败'));
      team.value = (r as any)?.data || team.value;
      lastTeamKey = `${mode}:${conversationId}`;
      return true;
    } catch (e) {
      error.value = (e as Error)?.message || '加入会话团队失败';
      return false;
    }
  }

  async function removeConversationMember(
    conversationId: string,
    agentId: string,
    mode: string,
  ): Promise<boolean> {
    try {
      const r = await api.delete<{ team: ModeTeamView }>(
        `/agent-teams/conversations/${encodeURIComponent(conversationId)}/members/${encodeURIComponent(agentId)}?mode=${encodeURIComponent(mode)}`,
      );
      if (r && 'error' in r) throw new Error(failMessage(r, '移出会话团队失败'));
      team.value = (r as any)?.data?.team || team.value;
      return true;
    } catch (e) {
      error.value = (e as Error)?.message || '移出会话团队失败';
      return false;
    }
  }

  async function addModeMember(mode: string, agentId: string): Promise<boolean> {
    try {
      const r = await api.post<ModeTeamView>(
        `/agent-teams/${encodeURIComponent(mode)}/members`,
        { agentId },
      );
      if (r && 'error' in r) throw new Error(failMessage(r, '设为模式默认成员失败'));
      team.value = (r as any)?.data || team.value;
      return true;
    } catch (e) {
      error.value = (e as Error)?.message || '设为模式默认成员失败';
      return false;
    }
  }

  async function removeModeMember(mode: string, agentId: string): Promise<boolean> {
    try {
      const r = await api.delete<{ team: ModeTeamView }>(
        `/agent-teams/${encodeURIComponent(mode)}/members/${encodeURIComponent(agentId)}`,
      );
      if (r && 'error' in r) throw new Error(failMessage(r, '移除模式默认成员失败'));
      team.value = (r as any)?.data?.team || team.value;
      return true;
    } catch (e) {
      error.value = (e as Error)?.message || '移除模式默认成员失败';
      return false;
    }
  }

  async function loadBlackboard(conversationId: string): Promise<TeamBlackboardEntry[]> {
    if (!conversationId) {
      blackboard.value = [];
      return [];
    }
    boardLoading.value = true;
    try {
      const r = await api.get<TeamBlackboardEntry[]>(
        `/agent-teams/conversations/${encodeURIComponent(conversationId)}/blackboard?limit=100`,
      );
      if ('error' in r) throw new Error(failMessage(r, '读取共享黑板失败'));
      blackboard.value = Array.isArray(r.data) ? r.data : [];
      return blackboard.value;
    } catch (e) {
      error.value = (e as Error)?.message || '读取共享黑板失败';
      return [];
    } finally {
      boardLoading.value = false;
    }
  }

  async function addBlackboardEntry(
    conversationId: string,
    input: { kind?: string; content: string; authorAgentId?: string },
  ): Promise<TeamBlackboardEntry | null> {
    if (!conversationId || !input.content.trim() || boardPosting.value) return null;
    boardPosting.value = true;
    try {
      const r = await api.post<TeamBlackboardEntry>(
        `/agent-teams/conversations/${encodeURIComponent(conversationId)}/blackboard`,
        input,
      );
      if ('error' in r) throw new Error(failMessage(r, '写入共享黑板失败'));
      blackboard.value = [...blackboard.value, r.data];
      return r.data;
    } catch (e) {
      error.value = (e as Error)?.message || '写入共享黑板失败';
      return null;
    } finally {
      boardPosting.value = false;
    }
  }

  async function deleteBlackboardEntry(conversationId: string, entryId: string): Promise<boolean> {
    try {
      const r = await api.delete<{ removed: boolean }>(
        `/agent-teams/conversations/${encodeURIComponent(conversationId)}/blackboard/${encodeURIComponent(entryId)}`,
      );
      if ('error' in r) throw new Error(failMessage(r, '删除黑板条目失败'));
      blackboard.value = blackboard.value.filter((entry) => entry.id !== entryId);
      return !!r.data?.removed;
    } catch (e) {
      error.value = (e as Error)?.message || '删除黑板条目失败';
      return false;
    }
  }

  async function loadLinks(conversationId: string): Promise<ConversationAgentLink[]> {
    if (!conversationId) {
      links.value = [];
      return [];
    }
    try {
      const r = await api.get<ConversationAgentLink[]>(
        `/agent-teams/conversations/${encodeURIComponent(conversationId)}/links`,
      );
      if ('error' in r) throw new Error(failMessage(r, '读取临时连线失败'));
      links.value = Array.isArray(r.data) ? r.data : [];
      return links.value;
    } catch (e) {
      error.value = (e as Error)?.message || '读取临时连线失败';
      return [];
    }
  }

  async function connectAgent(
    conversationId: string,
    targetAgentId: string,
    accessMode: 'read_only' | 'interactive',
    mode: string,
  ): Promise<ConversationAgentLink | null> {
    try {
      const r = await api.post<ConversationAgentLink>(
        `/agent-teams/conversations/${encodeURIComponent(conversationId)}/links`,
        { targetAgentId, accessMode },
      );
      if ('error' in r) throw new Error(failMessage(r, '连接智能体失败'));
      links.value = [...links.value.filter((item) => item.targetAgentId !== targetAgentId), r.data];
      if (accessMode === 'interactive') {
        await loadTeam(mode, conversationId, true);
      }
      return r.data;
    } catch (e) {
      error.value = (e as Error)?.message || '连接智能体失败';
      return null;
    }
  }

  async function disconnectAgent(conversationId: string, linkId: string): Promise<boolean> {
    try {
      const r = await api.delete<{ removed: boolean }>(
        `/agent-teams/conversations/${encodeURIComponent(conversationId)}/links/${encodeURIComponent(linkId)}`,
      );
      if ('error' in r) throw new Error(failMessage(r, '断开连线失败'));
      links.value = links.value.filter((item) => item.id !== linkId);
      return true;
    } catch (e) {
      error.value = (e as Error)?.message || '断开连线失败';
      return false;
    }
  }

  async function addSpaceMember(spaceId: string, agentId: string): Promise<boolean> {
    try {
      const r = await api.post(
        `/agent-teams/spaces/${encodeURIComponent(spaceId)}/members`,
        { agentId },
      );
      if ('error' in r) throw new Error(failMessage(r, '加入项目团队失败'));
      return true;
    } catch (e) {
      error.value = (e as Error)?.message || '加入项目团队失败';
      return false;
    }
  }

  async function removeSpaceMember(spaceId: string, agentId: string): Promise<boolean> {
    try {
      const r = await api.delete(
        `/agent-teams/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(agentId)}`,
      );
      if ('error' in r) throw new Error(failMessage(r, '移出项目团队失败'));
      return true;
    } catch (e) {
      error.value = (e as Error)?.message || '移出项目团队失败';
      return false;
    }
  }

  function resetSearch(): void {
    candidates.value = [];
    error.value = '';
  }

  return {
    team,
    candidates,
    blackboard,
    links,
    loading,
    searching,
    boardLoading,
    boardPosting,
    error,
    loadTeam,
    search,
    addConversationMember,
    removeConversationMember,
    addModeMember,
    removeModeMember,
    loadBlackboard,
    addBlackboardEntry,
    deleteBlackboardEntry,
    loadLinks,
    connectAgent,
    disconnectAgent,
    addSpaceMember,
    removeSpaceMember,
    resetSearch,
  };
});

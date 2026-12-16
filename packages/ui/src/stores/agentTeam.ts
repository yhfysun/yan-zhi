import { defineStore } from 'pinia';
import { ref } from 'vue';
import type {
  AgentSearchCandidateView,
  ModeTeamView,
} from '@yan-zhi/shared';
import { api } from '../api/client';

function failMessage(result: any, fallback: string): string {
  return String(result?.error || fallback);
}

export const useAgentTeamStore = defineStore('agentTeam', () => {
  const team = ref<ModeTeamView | null>(null);
  const candidates = ref<AgentSearchCandidateView[]>([]);
  const loading = ref(false);
  const searching = ref(false);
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

  function resetSearch(): void {
    candidates.value = [];
    error.value = '';
  }

  return {
    team,
    candidates,
    loading,
    searching,
    error,
    loadTeam,
    search,
    addConversationMember,
    removeConversationMember,
    addModeMember,
    removeModeMember,
    resetSearch,
  };
});

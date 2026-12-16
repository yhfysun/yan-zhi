<template>
  <el-popover
    v-model:visible="visible"
    trigger="click"
    placement="bottom-start"
    popper-class="mode-team-picker-popper"
    :width="420"
    @show="onShow"
  >
    <template #reference>
      <button
        type="button"
        class="mode-team-trigger"
        :title="triggerTitle"
        :aria-label="triggerTitle"
        @click.stop
      >
        <el-icon :size="15"><User /></el-icon>
        <span class="mode-team-trigger-count">{{ teamCount }}</span>
      </button>
    </template>

    <div class="mtp">
      <div class="mtp-head">
        <div class="mtp-head-copy">
          <strong>{{ team?.label || modeLabel }}</strong>
          <span>{{ team?.description || '主智能体负责推进，团队成员按任务自动调度' }}</span>
        </div>
        <span class="mtp-primary" :title="primary?.name || '主智能体'">
          {{ primary?.name || '主智能体' }}
        </span>
      </div>

      <div class="mtp-tabs" role="tablist" aria-label="能力搜索类型">
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'agents'"
          :class="{ active: activeTab === 'agents' }"
          @click="activeTab = 'agents'"
        >
          智能体
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'tools'"
          :class="{ active: activeTab === 'tools' }"
          @click="activeTab = 'tools'"
        >
          工具
        </button>
      </div>

      <el-input
        v-model="query"
        size="small"
        :placeholder="activeTab === 'agents' ? '搜索系统智能体' : '搜索工具'"
        clearable
        :prefix-icon="Search"
        class="mtp-search"
      />

      <div class="mtp-body">
        <template v-if="activeTab === 'agents'">
          <div v-if="agentTeamStore.loading && !team" class="mtp-state">正在读取团队…</div>
          <div v-else-if="agentTeamStore.error" class="mtp-state is-error">{{ agentTeamStore.error }}</div>

          <template v-else-if="!query.trim()">
            <div class="mtp-section-label">当前模式团队</div>
            <div v-if="members.length" class="mtp-list">
              <div
                v-for="member in members"
                :key="member.agentId"
                class="mtp-row"
                :title="contractTitle(member)"
              >
                <span class="mtp-avatar">
                  <AgentAvatar
                    :id="member.agentId"
                    :name="member.name"
                    :avatar="member.avatar || ''"
                    :icon-size="16"
                  />
                </span>
                <span class="mtp-copy">
                  <span class="mtp-name-line">
                    <strong>{{ member.name }}</strong>
                    <em>{{ member.roleLabel }}</em>
                    <i v-if="member.source !== 'builtin'">{{ sourceLabel(member.source) }}</i>
                  </span>
                  <span class="mtp-desc">{{ member.summary || member.description }}</span>
                </span>
                <button
                  v-if="member.source !== 'builtin'"
                  type="button"
                  class="mtp-icon-btn"
                  :title="member.source === 'conversation' ? '移出本次会话' : '移出模式默认团队'"
                  aria-label="移除团队成员"
                  @click="removeMember(member)"
                >
                  <el-icon :size="13"><Close /></el-icon>
                </button>
              </div>
            </div>
            <div v-else class="mtp-state">当前模式暂无额外团队成员，可以直接搜索系统专家。</div>
          </template>

          <template v-else>
            <div v-if="agentTeamStore.searching" class="mtp-state">正在搜索…</div>
            <div v-else-if="results.length" class="mtp-list">
              <div
                v-for="agent in results"
                :key="agent.id"
                class="mtp-row is-result"
                :title="contractTitle(agent)"
              >
                <span class="mtp-avatar">
                  <AgentAvatar
                    :id="agent.id"
                    :name="agent.name"
                    :avatar="agent.avatar || ''"
                    :icon-size="16"
                  />
                </span>
                <span class="mtp-copy">
                  <span class="mtp-name-line">
                    <strong>{{ agent.name }}</strong>
                    <em>{{ agent.roleLabel }}</em>
                    <i v-if="agent.inTeam">{{ agent.teamSource === 'conversation' ? '本次加入' : '已挂载' }}</i>
                  </span>
                  <span class="mtp-desc">{{ agent.reason }}</span>
                </span>
                <span class="mtp-actions">
                  <button
                    v-if="!agent.inTeam"
                    type="button"
                    class="mtp-icon-btn"
                    :title="chatStore.currentConvId ? '加入本次会话' : '设为当前模式默认团队'"
                    aria-label="设为当前模式默认团队"
                    @click="makeDefault(agent)"
                  >
                    <el-icon :size="13"><Star /></el-icon>
                  </button>
                  <button
                    v-if="!agent.inTeam"
                    type="button"
                    class="mtp-use-btn"
                    :disabled="!chatStore.currentConvId"
                    :title="chatStore.currentConvId ? '加入并让主智能体调用' : '发送首条消息后可在本次会话使用'"
                    @click="useAgent(agent)"
                  >
                    本次使用
                  </button>
                  <span v-else class="mtp-check"><el-icon><Check /></el-icon></span>
                </span>
              </div>
            </div>
            <div v-else class="mtp-state">没有匹配的智能体。</div>
          </template>
        </template>

        <template v-else>
          <div class="mtp-section-label">系统工具</div>
          <div v-if="filteredTools.length" class="mtp-list">
            <div v-for="tool in filteredTools" :key="tool.name" class="mtp-row is-result">
              <span class="mtp-tool-icon"><el-icon :size="15"><Operation /></el-icon></span>
              <span class="mtp-copy">
                <span class="mtp-name-line">
                  <strong>{{ tool.name }}</strong>
                  <i>{{ tool.source === 'builtin' ? '内置' : '自定义' }}</i>
                </span>
                <span class="mtp-desc">{{ tool.description || '未填写描述' }}</span>
              </span>
              <button type="button" class="mtp-use-btn" @click="useTool(tool.name)">使用</button>
            </div>
          </div>
          <div v-else class="mtp-state">没有匹配的工具。</div>
        </template>
      </div>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  Check,
  Close,
  Operation,
  Search,
  Star,
  User,
} from '@element-plus/icons-vue';
import type { AgentSearchCandidateView, ModeTeamMemberView } from '@yan-zhi/shared';
import { useAgentStore, useAgentTeamStore, useToolsStore } from '../../stores';
import { useChatStore } from '../../stores/chat';
import { activeMode } from '../../stores/mode';
import AgentAvatar from '../AgentAvatar.vue';

const emit = defineEmits<{
  (e: 'delegate', agent: { id: string; name: string }): void;
  (e: 'use-tool', name: string): void;
}>();

const agentStore = useAgentStore();
const agentTeamStore = useAgentTeamStore();
const toolsStore = useToolsStore();
const chatStore = useChatStore();

const visible = ref(false);
const activeTab = ref<'agents' | 'tools'>('agents');
const query = ref('');
let searchTimer: ReturnType<typeof setTimeout> | undefined;

const team = computed(() => {
  const current = agentTeamStore.team;
  return current?.mode === activeMode.value ? current : null;
});
const members = computed<ModeTeamMemberView[]>(() => team.value?.members || []);
const teamCount = computed(() => members.value.length);
const primary = computed(() => agentStore.selectedAgent || null);
const modeLabel = computed(() => team.value?.label || activeMode.value);
const triggerTitle = computed(() => `当前模式团队：${teamCount.value} 人`);
const results = computed<AgentSearchCandidateView[]>(() => agentTeamStore.candidates);

const filteredTools = computed(() => {
  const q = query.value.trim().toLowerCase();
  const builtin = toolsStore.builtinTools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    source: 'builtin' as const,
  }));
  const custom = toolsStore.customTools
    .filter((tool) => tool.enabled)
    .map((tool) => ({
      name: tool.name,
      description: tool.description || tool.category || '',
      source: 'custom' as const,
    }));
  const all = [...builtin, ...custom];
  const matched = q
    ? all.filter((tool) => `${tool.name} ${tool.description}`.toLowerCase().includes(q))
    : all.slice(0, 18);
  return matched.slice(0, 40);
});

function sourceLabel(source: ModeTeamMemberView['source']): string {
  if (source === 'conversation') return '本次加入';
  if (source === 'user-default') return '我的默认';
  return '模式默认';
}

function contractTitle(item: {
  bestFor?: readonly string[];
  avoidWhen?: readonly string[];
  inputContract?: string;
  outputContract?: string;
  permissionNote?: string;
}): string {
  return [
    item.bestFor?.length ? `适合：${item.bestFor.join('、')}` : '',
    item.avoidWhen?.length ? `不适合：${item.avoidWhen.join('、')}` : '',
    item.inputContract ? `输入：${item.inputContract}` : '',
    item.outputContract ? `输出：${item.outputContract}` : '',
    item.permissionNote ? `权限：${item.permissionNote}` : '',
  ].filter(Boolean).join('\n');
}

async function onShow(): Promise<void> {
  await Promise.all([
    agentTeamStore.loadTeam(activeMode.value, chatStore.currentConvId || '', true),
    toolsStore.builtinTools.length ? Promise.resolve() : toolsStore.loadBuiltinTools(),
    toolsStore.loadCustomTools(),
  ]);
}

async function removeMember(member: ModeTeamMemberView): Promise<void> {
  if (member.source === 'conversation' && chatStore.currentConvId) {
    await agentTeamStore.removeConversationMember(chatStore.currentConvId, member.agentId, activeMode.value);
  } else if (member.source === 'user-default') {
    await agentTeamStore.removeModeMember(activeMode.value, member.agentId);
  }
}

async function makeDefault(agent: AgentSearchCandidateView): Promise<void> {
  const ok = await agentTeamStore.addModeMember(activeMode.value, agent.id);
  if (ok && query.value.trim()) await agentTeamStore.search(activeMode.value, query.value.trim(), chatStore.currentConvId || '');
}

async function useAgent(agent: AgentSearchCandidateView): Promise<void> {
  const cid = chatStore.currentConvId || '';
  if (!cid) return;
  const ok = await agentTeamStore.addConversationMember(cid, agent.id, activeMode.value);
  if (!ok) return;
  visible.value = false;
  emit('delegate', { id: agent.id, name: agent.name });
}

function useTool(name: string): void {
  visible.value = false;
  emit('use-tool', name);
}

watch(query, (value) => {
  if (searchTimer) clearTimeout(searchTimer);
  if (activeTab.value !== 'agents') return;
  const q = value.trim();
  if (!q) {
    agentTeamStore.resetSearch();
    return;
  }
  searchTimer = setTimeout(() => {
    void agentTeamStore.search(activeMode.value, q, chatStore.currentConvId || '');
  }, 180);
});

watch(activeTab, () => {
  if (activeTab.value === 'tools') {
    query.value = '';
    agentTeamStore.resetSearch();
  }
});

watch([activeMode, () => chatStore.currentConvId], ([mode, conversationId]) => {
  visible.value = false;
  query.value = '';
  activeTab.value = 'agents';
  agentTeamStore.resetSearch();
  void agentTeamStore.loadTeam(mode, conversationId || '', true);
});

onMounted(() => {
  void agentTeamStore.loadTeam(activeMode.value, chatStore.currentConvId || '', true);
});

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer);
});
</script>

<style scoped>
.mode-team-trigger {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}
.mode-team-trigger:hover {
  border-color: var(--glass-border, var(--el-border-color-light));
  background: var(--glass-bg-hover);
  color: var(--color-text);
}
.mode-team-trigger-count {
  min-width: 15px;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-tertiary);
}

.mtp {
  display: flex;
  flex-direction: column;
  gap: 9px;
  max-height: 510px;
}
.mtp-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.mtp-head-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mtp-head-copy strong {
  font-size: 13px;
  color: var(--color-text);
}
.mtp-head-copy span {
  font-size: 11px;
  line-height: 1.45;
  color: var(--color-text-tertiary);
}
.mtp-primary {
  flex: none;
  max-width: 120px;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--glass-bg-hover);
  color: var(--color-text-secondary);
  font-size: 10.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mtp-tabs {
  display: flex;
  gap: 4px;
  padding: 2px;
  border-radius: 8px;
  background: var(--glass-bg-hover);
}
.mtp-tabs button {
  flex: 1;
  height: 26px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-tertiary);
  font-size: 11.5px;
  cursor: pointer;
}
.mtp-tabs button.active {
  background: var(--el-bg-color, var(--color-bg));
  color: var(--color-text);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}
.mtp-search :deep(.el-input__wrapper) {
  border-radius: 8px;
}
.mtp-body {
  min-height: 96px;
  max-height: 360px;
  overflow: auto;
}
.mtp-section-label {
  padding: 2px 2px 5px;
  color: var(--color-text-tertiary);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
}
.mtp-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mtp-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 5px 6px;
  border-radius: 8px;
}
.mtp-row:hover {
  background: var(--glass-bg-hover);
}
.mtp-avatar,
.mtp-tool-icon {
  flex: none;
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: var(--glass-bg-hover);
  color: var(--color-primary);
}
.mtp-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mtp-name-line {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.mtp-name-line strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text);
  font-size: 12px;
  font-weight: 600;
}
.mtp-name-line em,
.mtp-name-line i {
  flex: none;
  font-style: normal;
  font-size: 9.5px;
  border-radius: 5px;
  padding: 1px 4px;
}
.mtp-name-line em {
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
}
.mtp-name-line i {
  color: var(--color-text-tertiary);
  background: var(--glass-bg-hover);
}
.mtp-desc {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text-tertiary);
  font-size: 10.5px;
}
.mtp-actions {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.mtp-icon-btn {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
}
.mtp-icon-btn:hover {
  background: var(--glass-bg-hover);
  color: var(--color-text);
}
.mtp-use-btn {
  height: 24px;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 30%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
  color: var(--color-primary);
  font-size: 10.5px;
  cursor: pointer;
}
.mtp-use-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.mtp-check {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--color-primary);
}
.mtp-state {
  padding: 20px 8px;
  text-align: center;
  color: var(--color-text-tertiary);
  font-size: 11.5px;
}
.mtp-state.is-error {
  color: var(--el-color-danger);
}
</style>

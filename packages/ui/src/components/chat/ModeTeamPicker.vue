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
          :aria-selected="activeTab === 'blackboard'"
          :class="{ active: activeTab === 'blackboard' }"
          @click="activeTab = 'blackboard'"
        >
          黑板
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
        v-if="activeTab !== 'blackboard'"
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
            <template v-if="links.length">
              <div class="mtp-section-label">本次临时连线</div>
              <div class="mtp-list mtp-links">
                <div v-for="link in links" :key="link.id" class="mtp-row">
                  <span class="mtp-avatar">
                    <AgentAvatar :id="link.targetAgentId" :name="link.targetName" avatar="" :icon-size="16" />
                  </span>
                  <span class="mtp-copy">
                    <span class="mtp-name-line">
                      <strong>{{ link.targetName }}</strong>
                      <em>{{ link.accessMode === 'read_only' ? '只读参考' : '双向协作' }}</em>
                    </span>
                    <span class="mtp-desc">来自 {{ link.sourceName }}</span>
                  </span>
                  <button
                    type="button"
                    class="mtp-icon-btn"
                    title="断开连线"
                    aria-label="断开连线"
                    @click="disconnectLink(link)"
                  >
                    <el-icon :size="13"><Close /></el-icon>
                  </button>
                </div>
              </div>
            </template>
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
                    v-if="!agent.inTeam && currentSpaceId"
                    type="button"
                    class="mtp-icon-btn"
                    title="设为项目固定成员"
                    aria-label="设为项目固定成员"
                    @click="makeProject(agent)"
                  >
                    <el-icon :size="13"><FolderAdd /></el-icon>
                  </button>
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
                    class="mtp-readonly-btn"
                    title="只读连接：对方读取本次任务与共享黑板，不加入可调度团队"
                    @click="connectReadOnly(agent)"
                  >
                    只读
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

        <template v-else-if="activeTab === 'blackboard'">
          <template v-if="!chatStore.currentConvId">
            <div class="mtp-state">发送首条消息创建会话后，团队共享黑板才可用。</div>
          </template>
          <template v-else>
            <div class="mtp-section-label">共享黑板（{{ agentTeamStore.blackboard.length }}）</div>
            <div v-if="agentTeamStore.boardLoading" class="mtp-state">正在读取黑板…</div>
            <div v-else-if="agentTeamStore.blackboard.length" class="mtp-board-list">
              <div v-for="entry in agentTeamStore.blackboard" :key="entry.id" class="mtp-board-item">
                <header>
                  <span class="mtp-board-kind">{{ boardKindLabel(entry.kind) }}</span>
                  <strong>{{ entry.authorName }}</strong>
                  <time>{{ boardTime(entry.createdAt) }}</time>
                  <button
                    type="button"
                    class="mtp-icon-btn"
                    title="删除条目"
                    aria-label="删除黑板条目"
                    @click="removeBoardEntry(entry)"
                  >
                    <el-icon :size="12"><Close /></el-icon>
                  </button>
                </header>
                <p>{{ entry.content }}</p>
              </div>
            </div>
            <div v-else class="mtp-state">黑板还是空的。主智能体和团队专家写入后，会在这里共享。</div>

            <div class="mtp-board-composer">
              <select v-model="boardKind" aria-label="黑板条目标签">
                <option value="note">备注</option>
                <option value="fact">事实</option>
                <option value="decision">决定</option>
                <option value="question">问题</option>
                <option value="artifact">产物</option>
                <option value="result">结果</option>
              </select>
              <textarea
                v-model="boardDraft"
                rows="3"
                placeholder="写入一条供团队共享的信息"
                @keydown.ctrl.enter.prevent="submitBoardEntry"
                @keydown.meta.enter.prevent="submitBoardEntry"
              ></textarea>
              <button
                type="button"
                class="mtp-use-btn mtp-board-submit"
                :disabled="!boardDraft.trim() || agentTeamStore.boardPosting"
                @click="submitBoardEntry"
              >
                {{ agentTeamStore.boardPosting ? '写入中…' : '写入黑板' }}
              </button>
            </div>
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
  FolderAdd,
  Operation,
  Search,
  Star,
  User,
} from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import type { AgentSearchCandidateView, ModeTeamMemberView } from '@yan-zhi/shared';
import { useAgentStore, useAgentTeamStore, useToolsStore } from '../../stores';
import type { ConversationAgentLink, TeamBlackboardEntry } from '../../stores/agentTeam';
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
const activeTab = ref<'agents' | 'blackboard' | 'tools'>('agents');
const query = ref('');
const boardKind = ref('note');
const boardDraft = ref('');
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
const links = computed<ConversationAgentLink[]>(() => agentTeamStore.links);
const currentSpaceId = computed(() => {
  const cid = chatStore.currentConvId;
  if (!cid) return '';
  return String(chatStore.conversations.find((conv) => conv.id === cid)?.spaceId || '');
});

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
  if (source === 'project') return '项目固定';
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
    chatStore.currentConvId ? agentTeamStore.loadLinks(chatStore.currentConvId) : Promise.resolve([]),
    chatStore.currentConvId ? agentTeamStore.loadBlackboard(chatStore.currentConvId) : Promise.resolve([]),
    toolsStore.builtinTools.length ? Promise.resolve() : toolsStore.loadBuiltinTools(),
    toolsStore.loadCustomTools(),
  ]);
}

async function removeMember(member: ModeTeamMemberView): Promise<void> {
  if (member.source === 'conversation' && chatStore.currentConvId) {
    await agentTeamStore.removeConversationMember(chatStore.currentConvId, member.agentId, activeMode.value);
  } else if (member.source === 'project' && currentSpaceId.value) {
    const ok = await agentTeamStore.removeSpaceMember(currentSpaceId.value, member.agentId);
    if (ok) await agentTeamStore.loadTeam(activeMode.value, chatStore.currentConvId || '', true);
  } else if (member.source === 'user-default') {
    await agentTeamStore.removeModeMember(activeMode.value, member.agentId);
  }
}

async function makeDefault(agent: AgentSearchCandidateView): Promise<void> {
  const ok = await agentTeamStore.addModeMember(activeMode.value, agent.id);
  if (ok && query.value.trim()) await agentTeamStore.search(activeMode.value, query.value.trim(), chatStore.currentConvId || '');
}

async function makeProject(agent: AgentSearchCandidateView): Promise<void> {
  const spaceId = currentSpaceId.value;
  if (!spaceId) {
    ElMessage.info('请先在项目空间里打开任务');
    return;
  }
  const ok = await agentTeamStore.addSpaceMember(spaceId, agent.id);
  if (!ok) {
    ElMessage.error(agentTeamStore.error || '加入项目团队失败');
    return;
  }
  ElMessage.success(`已把 ${agent.name} 加入当前项目团队`);
  await agentTeamStore.loadTeam(activeMode.value, chatStore.currentConvId || '', true);
  if (query.value.trim()) {
    await agentTeamStore.search(activeMode.value, query.value.trim(), chatStore.currentConvId || '');
  }
}

async function useAgent(agent: AgentSearchCandidateView): Promise<void> {
  const cid = chatStore.currentConvId || '';
  if (!cid) return;
  const link = await agentTeamStore.connectAgent(cid, agent.id, 'interactive', activeMode.value);
  if (!link) return;
  visible.value = false;
  emit('delegate', { id: agent.id, name: agent.name });
}

async function connectReadOnly(agent: AgentSearchCandidateView): Promise<void> {
  const cid = chatStore.currentConvId || '';
  if (!cid) return;
  const link = await agentTeamStore.connectAgent(cid, agent.id, 'read_only', activeMode.value);
  if (link) ElMessage.success(`已建立到 ${agent.name} 的只读连线`);
}

async function disconnectLink(link: ConversationAgentLink): Promise<void> {
  const cid = chatStore.currentConvId || '';
  if (!cid) return;
  const ok = await agentTeamStore.disconnectAgent(cid, link.id);
  if (ok) await agentTeamStore.loadTeam(activeMode.value, cid, true);
}

async function submitBoardEntry(): Promise<void> {
  const cid = chatStore.currentConvId || '';
  const content = boardDraft.value.trim();
  if (!cid || !content) return;
  const entry = await agentTeamStore.addBlackboardEntry(cid, {
    kind: boardKind.value,
    content,
  });
  if (!entry) {
    ElMessage.error(agentTeamStore.error || '写入共享黑板失败');
    return;
  }
  boardDraft.value = '';
}

async function removeBoardEntry(entry: TeamBlackboardEntry): Promise<void> {
  const cid = chatStore.currentConvId || '';
  if (!cid) return;
  await agentTeamStore.deleteBlackboardEntry(cid, entry.id);
}

function boardKindLabel(kind: string): string {
  const labels: Record<string, string> = {
    note: '备注',
    fact: '事实',
    question: '问题',
    decision: '决定',
    artifact: '产物',
    result: '结果',
  };
  return labels[kind] || kind;
}

function boardTime(ts: number): string {
  if (!ts) return '';
  const date = new Date(ts);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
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
  if (activeTab.value !== 'agents') {
    query.value = '';
    agentTeamStore.resetSearch();
  }
  if (activeTab.value === 'blackboard' && chatStore.currentConvId) {
    void agentTeamStore.loadBlackboard(chatStore.currentConvId);
  }
});

watch([activeMode, () => chatStore.currentConvId], ([mode, conversationId]) => {
  visible.value = false;
  query.value = '';
  activeTab.value = 'agents';
  agentTeamStore.resetSearch();
  void agentTeamStore.loadTeam(mode, conversationId || '', true);
  if (conversationId) {
    void agentTeamStore.loadLinks(conversationId);
    void agentTeamStore.loadBlackboard(conversationId);
  } else {
    agentTeamStore.links = [];
    agentTeamStore.blackboard = [];
  }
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
.mtp-readonly-btn {
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--glass-border, var(--el-border-color-light));
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 10px;
  cursor: pointer;
}
.mtp-readonly-btn:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}
.mtp-links {
  margin-bottom: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--glass-border, var(--el-border-color-lighter));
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
.mtp-board-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
  margin-bottom: 8px;
}
.mtp-board-item {
  padding: 7px 8px;
  border: 1px solid var(--glass-border, var(--el-border-color-lighter));
  border-radius: 7px;
  background: var(--glass-bg);
}
.mtp-board-item header {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.mtp-board-item header strong {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
}
.mtp-board-item header time {
  flex: none;
  color: var(--color-text-tertiary);
  font-size: 9.5px;
}
.mtp-board-kind {
  flex: none;
  padding: 1px 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
  font-size: 9.5px;
}
.mtp-board-item p {
  margin: 5px 0 0;
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.mtp-board-composer {
  display: grid;
  grid-template-columns: 78px 1fr auto;
  align-items: end;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--glass-border, var(--el-border-color-lighter));
}
.mtp-board-composer select,
.mtp-board-composer textarea {
  min-width: 0;
  border: 1px solid var(--glass-border, var(--el-border-color));
  border-radius: 6px;
  background: var(--el-fill-color-blank, #fff);
  color: var(--color-text);
  font: 11px/1.45 var(--font-body, inherit);
  outline: none;
}
.mtp-board-composer select {
  height: 28px;
  padding: 0 5px;
}
.mtp-board-composer textarea {
  min-height: 52px;
  resize: vertical;
  padding: 6px 7px;
}
.mtp-board-composer select:focus,
.mtp-board-composer textarea:focus {
  border-color: var(--color-primary);
}
.mtp-board-submit {
  height: 28px;
  white-space: nowrap;
}
</style>

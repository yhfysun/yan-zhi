<!--
  智能体选择器（openspec 8b.4–8b.9）
  - 替代原 el-dropdown：改用 el-popover（dropdown-menu 被 el-scrollbar 包裹会裁剪限高）
  - 按 config.mode 分组（办公/开发/运维/安全/工作流），当前模式分组默认展开
  - 搜索匹配 name + description；命中自动展开所在分组
  - 折叠态持久化 yz:agentGroups:collapsed；子智能体由 chatAgents 过滤
-->
<template>
  <el-popover
    v-model:visible="visible"
    trigger="click"
    placement="bottom-start"
    popper-class="agent-picker-popper"
    :width="360"
    @show="onShow"
  >
    <template #reference>
      <!-- ★ 2026-12-15：默认只显图标，名字 hover 浮层出（用户实报「默认就展示个图标，hover 出现文字就行」）。
           名字用 absolute 浮层，不占工具条宽度；title 兜底无障碍。 -->
      <div
        class="agent-trigger"
        :title="agentStore.selectedAgent?.name || '选择智能体'"
        @click.stop
      >
        <span class="agent-trigger-avatar">
          <AgentAvatar :id="agentStore.selectedAgent?.id" :name="agentStore.selectedAgent?.name" :avatar="agentStore.selectedAgent?.avatar" :icon-size="17" />
        </span>
        <span class="agent-trigger-name">{{ agentStore.selectedAgent?.name || '选择智能体' }}</span>
        <el-icon class="agent-trigger-caret"><ArrowDown /></el-icon>
      </div>
    </template>

    <div class="ap">
      <button type="button" class="ap-auto" :class="{ active: isModeAuto }" @click="pickAuto">
        <span class="ap-auto-icon"><el-icon><MagicStick /></el-icon></span>
        <span class="ap-info">
          <span class="ap-name">自动选择<em class="ap-rec">推荐</em></span>
          <span class="ap-desc">{{ autoAgent?.name || '由系统按任务选择合适专家' }}</span>
        </span>
        <el-icon v-if="isModeAuto" class="ap-check"><Check /></el-icon>
      </button>
      <button type="button" class="ap-manual-toggle" @click="manualOpen = !manualOpen">
        <span>手动指定专家</span>
        <span class="ap-caret">{{ manualOpen || query ? '▾' : '▸' }}</span>
      </button>
      <el-input
        v-model="query"
        size="small"
        placeholder="搜索智能体（名称 / 描述）"
        clearable
        class="ap-search"
        @focus="manualOpen = true"
      />
      <div v-if="manualOpen || query" class="ap-list">
        <div v-for="g in groups" :key="g.mode" class="ap-group">
          <div class="ap-group-head" @click="toggle(g.mode)">
            <span class="ap-group-label">{{ g.label }}</span>
            <span class="ap-count">{{ g.agents.length }}</span>
            <span class="ap-caret">{{ isCollapsed(g.mode) ? '▸' : '▾' }}</span>
          </div>
          <template v-if="!isCollapsed(g.mode)">
            <button
              v-for="ag in g.agents"
              :key="ag.id"
              type="button"
              class="ap-item"
              :class="{ active: ag.id === agentStore.selectedId }"
              @click="pick(ag.id)"
            >
              <span class="ap-avatar">
                <AgentAvatar :id="ag.id" :name="ag.name" :avatar="ag.avatar" :icon-size="16" />
              </span>
              <span class="ap-info">
                <span class="ap-name">
                  <el-icon v-if="ag.isDefault" class="ap-lock"><Lock /></el-icon>
                  {{ ag.name }}<em v-if="ag.shared" class="yz-team-tag">团队</em>
                </span>
                <span class="ap-desc">{{ ag.description || '未填写描述' }}</span>
              </span>
              <el-icon v-if="ag.id === agentStore.selectedId" class="ap-check"><Check /></el-icon>
            </button>
          </template>
        </div>
        <div v-if="!groups.length" class="ap-empty">没有匹配的智能体</div>
      </div>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ArrowDown, Check, Lock, MagicStick } from '@element-plus/icons-vue';
import { useAgentStore } from '../../stores/agent';
import { activeMode } from '../../stores/mode';
import { fallbackAgentForMode } from '../../utils/modeAgent';
import AgentAvatar from '../AgentAvatar.vue';

const agentStore = useAgentStore();
const emit = defineEmits<{
  (e: 'select', id: string): void;
}>();
const query = ref('');
const visible = ref(false);
const manualOpen = ref(false);
const COLLAPSE_KEY = 'yz:agentGroups:collapsed';

function readStored(): Set<string> | null {
  try {
    const raw = localStorage.getItem(COLLAPSE_KEY);
    if (raw === null) return null;
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : []);
  } catch {
    return null;
  }
}
/** null = 用户从未调整过 → 除当前模式分组外默认折叠 */
const collapsed = ref<Set<string> | null>(readStored());

/** AppMode → 智能体分组 mode */
const activeGroup = computed(() => (activeMode.value === 'wf' ? 'workflow' : activeMode.value));
const searching = computed(() => !!query.value.trim());
const autoAgentId = computed(() => {
  const preferred = fallbackAgentForMode(activeMode.value);
  if (agentStore.chatAgents.some((agent) => agent.id === preferred)) return preferred;
  return agentStore.chatAgents.find((agent) =>
    String((agent.config as Record<string, unknown> | undefined)?.mode || 'office') === activeGroup.value,
  )?.id || agentStore.selectedAgent?.id || '';
});
const autoAgent = computed(() => agentStore.chatAgents.find((agent) => agent.id === autoAgentId.value));
const isModeAuto = computed(() => agentStore.selectedId === autoAgentId.value);

const groups = computed(() => {
  const q = query.value.trim().toLowerCase();
  return agentStore.groupedChatAgents
    .map((g) => ({
      ...g,
      agents: q
        ? g.agents.filter((a) => `${a.name} ${a.description || ''}`.toLowerCase().includes(q))
        : g.agents,
    }))
    .filter((g) => g.agents.length > 0);
});

function isCollapsed(mode: string): boolean {
  if (searching.value) return false;
  if (collapsed.value) return collapsed.value.has(mode);
  return mode !== activeGroup.value;
}
function toggle(mode: string): void {
  const base = collapsed.value
    ? new Set(collapsed.value)
    : new Set(agentStore.groupedChatAgents.map((g) => g.mode).filter((m) => m !== activeGroup.value));
  if (base.has(mode)) base.delete(mode); else base.add(mode);
  collapsed.value = base;
  try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...base])); } catch { /* ignore */ }
}
function pick(id: string): void {
  visible.value = false;
  emit('select', id);
}
function pickAuto(): void {
  if (autoAgentId.value) pick(autoAgentId.value);
}
function onShow(): void {
  void agentStore.ensureAgents();
}

watch(activeMode, () => {
  visible.value = false;
  query.value = '';
  manualOpen.value = false;
});
</script>

<style scoped>
/* ★ 触发区默认只显图标：名字收进 absolute 浮层，hover 才出现（2026-12-15）。
   scoped 属性选择器特异度高于 chat.css 的全局同名类，这里直接覆盖。 */
.agent-trigger {
  position: relative;
  gap: 4px;
  padding: 3px 5px;
  max-width: none;
}
.agent-trigger-avatar { width: 24px; height: 24px; }
.agent-trigger-caret { font-size: 11px; }
.agent-trigger-name {
  position: absolute;
  left: 50%; bottom: calc(100% + 6px);
  transform: translateX(-50%);
  z-index: 30;
  max-width: 180px;
  padding: 4px 9px;
  border-radius: 6px;
  background: var(--el-popper-bg-color, var(--glass-bg-panel-sm, var(--color-surface)));
  border: 1px solid var(--glass-border, var(--el-border-color-light));
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
  font-size: 12px; font-weight: 500; white-space: nowrap;
  pointer-events: none;
  opacity: 0; visibility: hidden;
  transition: opacity 0.12s ease;
}
.agent-trigger:hover .agent-trigger-name { opacity: 1; visibility: visible; }

.ap { display: flex; flex-direction: column; gap: 8px; max-height: 420px; }
.ap-auto {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 8px; border: 1px solid color-mix(in srgb, var(--color-primary) 24%, transparent);
  border-radius: 8px; background: color-mix(in srgb, var(--color-primary) 7%, transparent);
  text-align: left; cursor: pointer;
}
.ap-auto:hover { background: color-mix(in srgb, var(--color-primary) 12%, transparent); }
.ap-auto.active { border-color: color-mix(in srgb, var(--color-primary) 48%, transparent); }
.ap-auto-icon {
  flex: none; width: 22px; height: 22px; border-radius: 6px;
  display: inline-flex; align-items: center; justify-content: center;
  color: var(--color-primary); background: var(--glass-bg-hover);
}
.ap-rec {
  font-style: normal; font-size: 9.5px; color: var(--color-primary);
  padding: 0 4px; border-radius: 6px; background: color-mix(in srgb, var(--color-primary) 12%, transparent);
}
.ap-manual-toggle {
  display: flex; align-items: center; justify-content: space-between;
  border: 0; background: transparent; padding: 2px 4px;
  color: var(--color-text-secondary); font-size: 11.5px; cursor: pointer;
}
.ap-search :deep(.el-input__wrapper) { border-radius: 8px; }
.ap-list { display: flex; flex-direction: column; gap: 6px; overflow: auto; min-height: 0; }
.ap-group { display: flex; flex-direction: column; gap: 2px; }
.ap-group-head {
  display: flex; align-items: center; gap: 6px; cursor: pointer;
  font-size: 11.5px; color: var(--color-text-secondary); padding: 2px 4px;
}
.ap-group-label { font-weight: 600; }
.ap-count {
  font-size: 10.5px; padding: 0 5px; border-radius: 8px;
  background: var(--glass-bg-hover); color: var(--color-text-tertiary);
}
.ap-caret { margin-left: auto; font-size: 10px; }
.ap-item {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 6px 8px; border: 1px solid transparent; border-radius: 8px;
  background: transparent; text-align: left; cursor: pointer;
}
.ap-item:hover { background: var(--glass-bg-hover); }
.ap-item.active { background: color-mix(in srgb, var(--color-primary) 10%, transparent); border-color: color-mix(in srgb, var(--color-primary) 35%, transparent); }
.ap-avatar {
  flex: none; width: 16px; height: 16px; border-radius: 4px;
  display: inline-flex; align-items: center; justify-content: center;
  color: var(--color-primary); overflow: hidden;
}
.ap-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.ap-name { display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; color: var(--color-text); }
.ap-lock { font-size: 11px; color: var(--color-text-tertiary); }
.ap-desc {
  font-size: 11px; color: var(--color-text-tertiary);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.ap-check { flex: none; color: var(--color-primary); }
.ap-empty { text-align: center; font-size: 11px; color: var(--color-text-tertiary); padding: 12px 0; }
</style>

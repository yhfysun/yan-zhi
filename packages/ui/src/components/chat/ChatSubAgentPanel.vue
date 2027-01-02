<!-- ChatSubAgentPanel.vue —— 右侧栏「子智能体」执行详情（2027-01-02）
     用户口径：「子智能体干了啥点击右侧栏也能看见」。
     复用 ChatContextSidebar 所在的右侧栏；步骤树走 store.requestSubAgentDetails 按需拉取，
     默认只给概览，展开受 SUB_AGENT_PANEL_STEP_LIMIT 限制（防 193 步 / 124KB 全量进 DOM）。
     样式全部走 semantic token，零硬编码 hex（tokenHygiene 基线外文件约束）。 -->
<template>
  <div
    class="sub-agent-panel"
    data-yz-id="chat-sub-agent-panel"
    tabindex="0"
    role="region"
    aria-label="子智能体执行详情"
    @keydown="onKeydown"
  >
    <div class="sap-head">
      <button v-if="selectedId" type="button" class="sap-back" aria-label="返回子智能体列表" @click="closeDetail">←</button>
      <span class="sap-title">{{ selectedId ? '子智能体详情' : '子智能体' }}</span>
      <span class="sap-count">{{ items.length }}</span>
      <button v-if="selectedId" type="button" class="sap-close" aria-label="关闭详情" @click="closeDetail">×</button>
    </div>

    <div v-if="!selectedId" class="sap-list">
      <div v-if="!items.length" class="sap-empty">本轮暂无子智能体调用</div>
      <button
        v-for="(item, idx) in items"
        :key="item.toolCallId"
        type="button"
        class="sap-item"
        :class="{ 'is-active': idx === activeIndex, 'is-running': item.status === 'running' }"
        :data-tool-call-id="item.toolCallId"
        @click="selectItem(item.toolCallId)"
      >
        <span class="sap-status" :class="item.status">{{ item.status === 'running' ? '执行中' : '已完成' }}</span>
        <span class="sap-name">{{ item.name }}</span>
        <span class="sap-meta">{{ formatSubAgentSummary(item) }}</span>
        <span class="sap-summary">{{ item.summary }}</span>
      </button>
    </div>

    <div v-else-if="selected" class="sap-detail">
      <div class="sap-detail-head">
        <b>{{ selected.name }}</b>
        <span class="sap-status" :class="selected.status">{{ selected.status === 'running' ? '执行中' : '已完成' }}</span>
        <span class="sap-meta">第 {{ selected.roundIndex }} 轮 · 第 {{ selected.depth }} 层</span>
      </div>

      <section class="sap-section">
        <div class="sap-section-title">① 下发任务详情</div>
        <pre class="sap-pre">{{ selected.taskPrompt || '（未记录下发参数）' }}</pre>
      </section>

      <section class="sap-section">
        <div class="sap-section-title">② 做了哪些步骤（按需加载）</div>
        <div class="sap-empty" v-if="!selected.steps.length">步骤尚未加载，执行结束后自动同步</div>
        <template v-else>
          <div v-for="s in visibleSteps" :key="s.index" class="sap-step">
            <span class="sap-step-no">{{ s.index }}</span>
            <div class="sap-step-copy">
              <div v-if="s.reasoning" class="sap-step-reasoning">{{ s.reasoning }}</div>
              <div v-if="s.content" class="sap-step-content">{{ s.content }}</div>
              <div v-if="s.tools.length" class="sap-step-tools">
                <span v-for="(t, ti) in s.tools" :key="ti" class="sap-tool-chip">{{ t.name }}</span>
              </div>
            </div>
          </div>
          <button
            v-if="selected.steps.length > SUB_AGENT_PANEL_STEP_LIMIT"
            type="button"
            class="sap-more"
            @click="showAllSteps = !showAllSteps"
          >
            {{ showAllSteps ? '收起更早的步骤' : `已折叠更早的 ${selected.steps.length - SUB_AGENT_PANEL_STEP_LIMIT} 步 · 点击展开` }}
          </button>
        </template>
      </section>

      <section class="sap-section" v-if="allTools.length">
        <div class="sap-section-title">③ 工具调用与参数</div>
        <div v-for="(t, ti) in allTools" :key="ti" class="sap-tool-row">
          <b>{{ t.name }}</b>
          <pre class="sap-pre">{{ t.args }}</pre>
        </div>
      </section>

      <section class="sap-section" v-if="selected.conclusion">
        <div class="sap-section-title">④ 产出与结论</div>
        <div class="sap-conclusion">{{ selected.conclusion }}</div>
      </section>

      <section class="sap-section" v-if="selected.errors.length">
        <div class="sap-section-title">⑤ 失败与异常</div>
        <div v-for="(err, ei) in selected.errors" :key="ei" class="sap-error">{{ err }}</div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useChat } from '../../composables/chat/useChat';
import { useChatStore } from '../../stores';
import {
  collectSubAgentPanelItems,
  formatSubAgentSummary,
  SUB_AGENT_PANEL_STEP_LIMIT,
} from '../../utils/sub-agent-panel';

const { messageRounds, requestSubAgentDetails } = useChat();
const store = useChatStore();

const selectedId = ref<string>('');
const activeIndex = ref(0);
const showAllSteps = ref(false);

const items = computed(() =>
  collectSubAgentPanelItems(messageRounds.value, store.runningToolCallIds),
);
const selected = computed(() => items.value.find((i) => i.toolCallId === selectedId.value) || null);
const visibleSteps = computed(() => {
  const steps = selected.value?.steps || [];
  return showAllSteps.value ? steps : steps.slice(-SUB_AGENT_PANEL_STEP_LIMIT);
});
const allTools = computed(() =>
  (selected.value?.steps || []).flatMap((s) => s.tools).slice(0, SUB_AGENT_PANEL_STEP_LIMIT),
);

watch(items, (list) => {
  if (selectedId.value && !list.some((i) => i.toolCallId === selectedId.value)) selectedId.value = '';
  if (activeIndex.value >= list.length) activeIndex.value = Math.max(0, list.length - 1);
});

function selectItem(toolCallId: string): void {
  selectedId.value = toolCallId;
  showAllSteps.value = false;
  // 按需拉取子智能体内部步骤（点开右侧栏条目时才请求）
  requestSubAgentDetails(toolCallId);
}
function closeDetail(): void {
  selectedId.value = '';
  showAllSteps.value = false;
}
function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && selectedId.value) { e.stopPropagation(); closeDetail(); return; }
  if (selectedId.value || !items.value.length) return;
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    activeIndex.value = Math.min(items.value.length - 1, activeIndex.value + 1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    activeIndex.value = Math.max(0, activeIndex.value - 1);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const item = items.value[activeIndex.value];
    if (item) selectItem(item.toolCallId);
  }
}
</script>

<style scoped>
.sub-agent-panel { display: flex; flex-direction: column; min-height: 0; outline: none; color: var(--color-text); }
.sap-head { display: flex; align-items: center; gap: 6px; padding: 6px 10px; border-bottom: 1px solid var(--color-border); }
.sap-title { font-size: 12px; font-weight: 650; }
.sap-count { margin-left: auto; font-size: 11px; color: var(--color-text-tertiary); }
.sap-back, .sap-close { border: 0; background: transparent; color: var(--color-text-secondary); cursor: pointer; font-size: 14px; padding: 0 4px; }
.sap-list, .sap-detail { overflow-y: auto; padding: 8px; }
.sap-item { display: flex; flex-direction: column; width: 100%; text-align: left; gap: 3px; padding: 8px; margin-bottom: 6px; border: 1px solid var(--color-border); border-radius: var(--radius-xs); background: var(--color-surface); cursor: pointer; color: inherit; }
.sap-item:hover, .sap-item.is-active { background: var(--color-surface-hover); border-color: var(--color-primary-ring); }
.sap-status { font-size: 10px; padding: 0 5px; border-radius: var(--radius-xs); background: var(--color-success-soft); color: var(--color-success); }
.sap-status.running { background: var(--color-warning-soft); color: var(--color-warning); }
.sap-name { font-size: 12px; font-weight: 600; }
.sap-meta { font-size: 11px; color: var(--color-text-tertiary); }
.sap-summary { font-size: 11px; color: var(--color-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sap-empty { font-size: 11px; color: var(--color-text-tertiary); padding: 8px 4px; }
.sap-detail-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding-bottom: 8px; border-bottom: 1px solid var(--color-border); }
.sap-section { margin-top: 10px; }
.sap-section-title { font-size: 11px; font-weight: 650; color: var(--color-text-secondary); margin-bottom: 6px; }
.sap-pre { font-size: 11px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; background: var(--color-surface-hover); border-radius: var(--radius-xs); padding: 6px; max-height: 120px; overflow: auto; color: var(--color-text-secondary); }
.sap-step { display: flex; gap: 6px; padding: 5px 0; border-bottom: 1px solid var(--color-border); }
.sap-step-no { font-size: 11px; color: var(--color-text-tertiary); min-width: 16px; }
.sap-step-copy { flex: 1; min-width: 0; font-size: 11px; color: var(--color-text-secondary); }
.sap-step-reasoning, .sap-step-content { word-break: break-word; }
.sap-step-tools { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 3px; }
.sap-tool-chip, .sap-tool-row b { font-size: 10px; padding: 1px 5px; border-radius: var(--radius-xs); background: var(--color-primary-soft); color: var(--color-primary); }
.sap-more { border: 0; background: transparent; color: var(--color-primary); font-size: 11px; cursor: pointer; padding: 6px 0; }
.sap-tool-row { margin-bottom: 6px; }
.sap-conclusion { font-size: 11px; line-height: 1.6; color: var(--color-text); word-break: break-word; }
.sap-error { font-size: 11px; color: var(--color-danger); margin-bottom: 4px; word-break: break-word; }
</style>

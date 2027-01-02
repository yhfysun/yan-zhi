<template>
  <section class="cnc-assistant" :class="{ 'is-main': main, 'is-compact': compact }" aria-label="数控工作室 AI 打印工程师">
    <header class="cnc-assistant__head">
      <span class="cnc-assistant__mark" aria-hidden="true">
        <Sparkles :size="15" />
      </span>
      <div>
        <strong>AI 打印工程师</strong>
        <span>{{ contextLine }}</span>
      </div>
      <button
        type="button"
        class="cnc-assistant__focus"
        title="把当前模型上下文放入输入框"
        aria-label="把当前模型上下文放入输入框"
        @click="insertContext"
      >
        <Focus :size="14" />
      </button>
    </header>

    <div class="cnc-assistant__context">
      <span>当前对象</span>
      <strong :data-context="contextLine">{{ templateName }}</strong>
      <small>{{ contextLine }}</small>
    </div>

    <div class="cnc-assistant__suggestions" aria-label="建议问题">
      <button
        v-for="item in suggestions"
        :key="item.title"
        type="button"
        @click="fillPrompt(item.prompt)"
      >
        <component :is="item.icon" :size="14" />
        <span>
          <strong>{{ item.title }}</strong>
          <small>{{ item.detail }}</small>
        </span>
      </button>
    </div>

    <div class="cnc-assistant__chat">
      <ChatMessageList>
        <template #welcome>
          <div class="cnc-assistant__welcome">
            <Sparkles :size="19" />
            <strong>先看检查，再改参数</strong>
            <span>我会读取当前模型、打印机和估算结果。涉及尺寸、壁厚或摆放的修改，先给提案，由你确认后再写入。</span>
          </div>
        </template>
      </ChatMessageList>
      <ChatInputArea hide-agent-bar />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import {
  Focus,
  Gauge,
  Layers3,
  Scale,
  ShieldAlert,
  Sparkles,
} from 'lucide-vue-next';
import { useChat } from '../../composables/chat/useChat';
import { useChatStore } from '../../stores/chat';
import { conversationVisibleInMode } from '../../utils/task-mode-visibility';
import ChatInputArea from '../chat/ChatInputArea.vue';
import ChatMessageList from '../chat/ChatMessageList.vue';
import {
  formatCncDuration,
  formatCncGrams,
  placedDimensionsMm,
  templateMeta,
  type CncCheck,
  type CncParams,
  type CncPrintEstimate,
  type CncPrinterPreset,
} from './cncStudioModel';

const props = withDefaults(defineProps<{
  params: CncParams;
  printer: CncPrinterPreset;
  checks: CncCheck[];
  estimate: CncPrintEstimate;
  main?: boolean;
  compact?: boolean;
}>(), {
  main: false,
  compact: false,
});

const chat = useChat();
const chatStore = useChatStore();
let staleConversationTimer: ReturnType<typeof setTimeout> | null = null;

function clearStaleConversation(): void {
  const currentId = chatStore.currentConvId;
  if (!currentId) return;
  if (!chatStore.conversations.some((item) => item.id === currentId)) {
    chatStore.currentConvId = '';
  }
}

onMounted(() => {
  staleConversationTimer = setTimeout(clearStaleConversation, 1500);
});

onBeforeUnmount(() => {
  if (staleConversationTimer) clearTimeout(staleConversationTimer);
});

watch(
  () => [chatStore.conversations.length, chatStore.currentConvId] as const,
  () => {
    const currentId = chatStore.currentConvId;
    if (!currentId || !chatStore.conversations.length) return;
    const current = chatStore.conversations.find((item) => item.id === currentId) as
      | { mode?: string }
      | undefined;
    if (current) {
      if (conversationVisibleInMode(current, 'cnc-studio')) return;
      const cncConversation = [...chatStore.conversations]
        .reverse()
        .find((item) =>
          !item.archivedAt
          && !item.deletedAt
          && conversationVisibleInMode(item, 'cnc-studio'),
        );
      if (cncConversation) void chat.selectConv(cncConversation.id);
      else chatStore.currentConvId = '';
      return;
    }
    chatStore.currentConvId = '';
  },
  { immediate: true },
);

const templateName = computed(() => templateMeta(props.params.template).label);

const contextLine = computed(() => {
  const [x, y, z] = placedDimensionsMm(props.params).map((n) => Math.round(n));
  return `${x} × ${y} × ${z} mm · ${props.params.material} · ${props.params.layerHeightMm.toFixed(2)} mm 层高`;
});

const suggestions = computed(() => {
  const errors = props.checks.filter((item) => item.status === 'error');
  const warnings = props.checks.filter((item) => item.status === 'warn');
  const firstIssue = errors[0] || warnings[0];
  return [
    {
      icon: ShieldAlert,
      title: firstIssue ? `解释：${firstIssue.label}` : '复核当前检查',
      detail: firstIssue ? firstIssue.short : `当前耗材约 ${formatCncGrams(props.estimate.materialGrams)}`,
      prompt: firstIssue
        ? `请解释 ${templateName.value} 的“${firstIssue.label}”为什么是${firstIssue.status === 'error' ? '阻断项' : '警告'}：${firstIssue.detail}。请给出最小改动的可审阅参数提案，不要直接覆盖模型。`
        : `请复核 ${templateName.value} 当前 ${contextLine.value} 的打印检查，说明哪些结论来自几何规则，哪些仍必须在切片器中验证。`,
    },
    {
      icon: Layers3,
      title: '检查悬垂与摆放',
      detail: `当前${props.params.orientation === 'upright' ? '直立' : props.params.orientation === 'flat' ? '平放' : '侧放'} · ${props.params.supports ? '已开支撑' : '未开支撑'}`,
      prompt: `请检查 ${templateName.value} 的摆放方向和支撑策略，比较直立、平放、侧放的悬垂风险，先给出变更前后对照，再等我确认。`,
    },
    {
      icon: Scale,
      title: '给出减重方案',
      detail: `${props.params.infillPercent}% 填充 · 预计 ${formatCncGrams(props.estimate.materialGrams)}`,
      prompt: `仅针对 ${templateName.value} 的展示件用途，给出不改外部尺寸的减重建议。不得降低功能件所需的结构安全，并说明预计耗材、时间与风险变化。`,
    },
    {
      icon: Gauge,
      title: '估算是否合理',
      detail: `约 ${formatCncDuration(props.estimate.printMinutes)} · 成本约 ¥${props.estimate.costCny.toFixed(1)}`,
      prompt: `请审阅 ${templateName.value} 的切片估算：${props.estimate.layerCount} 层、${formatCncGrams(props.estimate.materialGrams)}、约 ${formatCncDuration(props.estimate.printMinutes)}。说明这些数值属于原型估算，不能替代真实切片器，并列出我在切片器里还要复核的项目。`,
    },
  ];
});

function fillPrompt(prompt: string): void {
  chat.input.value = prompt;
}

function insertContext(): void {
  fillPrompt(`基于当前 ${templateName.value}（${contextLine.value}），继续检查尺寸、壁厚、摆放、支撑与估算结果。任何修改先给提案，不要直接覆盖参数。`);
}
</script>

<style scoped>
.cnc-assistant {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-surface);
}

.cnc-assistant.is-main {
  height: 100%;
  border: 0;
}

.cnc-assistant__head {
  flex: none;
  min-height: 52px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.cnc-assistant__mark {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.cnc-assistant__head > div {
  min-width: 0;
  flex: 1;
}

.cnc-assistant__head strong,
.cnc-assistant__head span {
  display: block;
}

.cnc-assistant__head strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.cnc-assistant__head span {
  margin-top: 1px;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cnc-assistant__focus {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  flex: none;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  color: var(--color-text-tertiary);
  background: transparent;
  cursor: pointer;
}

.cnc-assistant__focus:hover,
.cnc-assistant__focus:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-border);
  outline: none;
}

.cnc-assistant__context {
  flex: none;
  margin: var(--space-2) var(--space-3) 0;
  padding: 9px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cnc-assistant__context span,
.cnc-assistant__context strong,
.cnc-assistant__context small {
  display: block;
}

.cnc-assistant__context span {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.cnc-assistant__context strong {
  margin-top: 2px;
  color: var(--color-text);
  font-size: var(--font-size-xs);
}

.cnc-assistant__context small {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: 9px;
  line-height: 1.45;
}

.cnc-assistant__suggestions {
  flex: none;
  display: flex;
  gap: 5px;
  padding: var(--space-2) var(--space-3);
  overflow-x: auto;
  scrollbar-width: none;
}

.cnc-assistant__suggestions::-webkit-scrollbar {
  display: none;
}

.cnc-assistant__suggestions button {
  flex: 0 0 min(170px, 52%);
  min-width: 146px;
  min-height: 48px;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: var(--color-surface);
  text-align: left;
  cursor: pointer;
}

.cnc-assistant.is-main .cnc-assistant__suggestions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  overflow: visible;
}

.cnc-assistant.is-main .cnc-assistant__suggestions button {
  min-width: 0;
}

/* 窄栏不堆大卡：上下文压成一行、建议卡 2×2 全可见、欢迎语压成一行，避免聊天区被裁只剩图标 */
.cnc-assistant.is-compact .cnc-assistant__context {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 6px var(--space-3) 0;
  padding: 5px 8px;
}

.cnc-assistant.is-compact .cnc-assistant__context span,
.cnc-assistant.is-compact .cnc-assistant__context small {
  display: none;
}

.cnc-assistant.is-compact .cnc-assistant__context strong {
  margin: 0;
  font-size: 10px;
}

.cnc-assistant.is-compact .cnc-assistant__context strong::after {
  content: ' · ' attr(data-context);
  color: var(--color-text-tertiary);
  font-weight: 400;
}

.cnc-assistant.is-compact .cnc-assistant__suggestions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  padding-top: 6px;
  padding-bottom: 6px;
  overflow: visible;
}

.cnc-assistant.is-compact .cnc-assistant__suggestions button {
  flex: initial;
  min-width: 0;
  min-height: 34px;
  padding: 5px 7px;
}

.cnc-assistant.is-compact .cnc-assistant__suggestions small {
  display: none;
}

.cnc-assistant.is-compact .cnc-assistant__welcome {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 10px;
  text-align: left;
}

.cnc-assistant.is-compact .cnc-assistant__welcome svg {
  display: none;
}

.cnc-assistant.is-compact .cnc-assistant__welcome strong {
  font-size: 11px;
}

.cnc-assistant.is-compact .cnc-assistant__welcome span {
  display: none;
}

.cnc-assistant__suggestions button:hover,
.cnc-assistant__suggestions button:focus-visible {
  color: var(--color-primary);
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
  outline: none;
}

.cnc-assistant__suggestions svg {
  flex: none;
  margin-top: 1px;
}

.cnc-assistant__suggestions span {
  min-width: 0;
}

.cnc-assistant__suggestions strong,
.cnc-assistant__suggestions small {
  display: block;
}

.cnc-assistant__suggestions strong {
  overflow: hidden;
  color: var(--color-text);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cnc-assistant__suggestions small {
  margin-top: 2px;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cnc-assistant__chat {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--color-border);
}

.cnc-assistant__welcome {
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 22px 14px;
  color: var(--color-text-secondary);
  text-align: center;
}

.cnc-assistant__welcome svg {
  color: var(--color-primary);
}

.cnc-assistant__welcome strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.cnc-assistant__welcome span {
  max-width: 280px;
  font-size: var(--font-size-xs);
  line-height: 1.55;
}

</style>

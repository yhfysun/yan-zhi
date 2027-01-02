<template>
  <section class="design-assistant" :class="{ 'is-main': main }" aria-label="智造设计 AI 助手">
    <header class="assistant-head">
      <span class="assistant-mark" aria-hidden="true">
        <Sparkles :size="15" />
      </span>
      <div>
        <strong>{{ domain === 'mechanical' ? 'AI 工程师' : 'AI 设计师' }}</strong>
        <span>{{ assistantModeLine }}</span>
      </div>
      <button
        type="button"
        class="assistant-refresh"
        title="构图参考 · 按编号试排"
        aria-label="构图参考"
        @click="compositionOpen = true"
      >
        <Grid :size="14" />
      </button>
      <button
        type="button"
        class="assistant-refresh"
        title="把当前上下文放入输入框"
        aria-label="把当前上下文放入输入框"
        @click="insertContext"
      >
        <Focus :size="14" />
      </button>
    </header>
    <CompositionReferencePanel v-model:visible="compositionOpen" @apply="fillPrompt" />

    <div class="assistant-context" :class="{ 'is-empty': !selectedObject }">
      <span>当前上下文</span>
      <strong>{{ selectedObject?.name || '未选择对象' }}</strong>
      <small>{{ contextLine }}</small>
    </div>

    <div class="assistant-suggestions" aria-label="设计建议">
      <button
        v-for="item in suggestions"
        :key="item.title"
        type="button"
        :disabled="!selectedObject"
        @click="fillPrompt(item.prompt)"
      >
        <component :is="item.icon" :size="14" />
        <span>
          <strong>{{ item.title }}</strong>
          <small>{{ item.detail }}</small>
        </span>
      </button>
    </div>

    <div class="assistant-chat">
      <ChatMessageList>
        <template #welcome>
          <div class="assistant-welcome">
            <Sparkles :size="19" />
            <strong>{{ domain === 'mechanical' ? '从当前特征开始' : '从当前视图开始' }}</strong>
            <span>{{ domain === 'mechanical'
              ? '描述尺寸、孔位或装配目标；所有几何修改都会先给出可审阅变更。'
              : '描述空间、材质和采光目标；AI 只提出变更，接受后才写入当前 revision。' }}</span>
          </div>
        </template>
      </ChatMessageList>
      <ChatInputArea hide-agent-bar />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Focus, Grid, Ruler, ScanSearch, Sparkles, SwatchBook } from 'lucide-vue-next';
import CompositionReferencePanel from './CompositionReferencePanel.vue';
import { useChat } from '../../composables/chat/useChat';
import { useChatStore } from '../../stores/chat';
import { conversationVisibleInMode } from '../../utils/task-mode-visibility';
import { api } from '../../api/client';
import ChatInputArea from '../chat/ChatInputArea.vue';
import ChatMessageList from '../chat/ChatMessageList.vue';
import type { DesignDomain, DesignObject } from './designStudioModel';

const props = withDefaults(defineProps<{
  domain: DesignDomain;
  selectedObject?: DesignObject | null;
  main?: boolean;
}>(), {
  selectedObject: null,
  main: false,
});

const chat = useChat();
const chatStore = useChatStore();
const compositionOpen = ref(false);
let staleConversationTimer: ReturnType<typeof setTimeout> | null = null;
const preferredConnectorLabel = ref('');
const ONE_SHOT_WEB_AGENT_ID = 'a_builtin_web_connector_agent';

interface WebPlatformRow {
  id: string;
  name: string;
  protocol: string;
  preset_key?: string | null;
  llm_enabled?: boolean;
}

interface WebPlatformModelRow {
  id: string;
  model_id: string;
  alias?: string | null;
  type?: string;
}

function clearStaleConversation(): void {
  const currentId = chatStore.currentConvId;
  if (!currentId) return;
  const exists = chatStore.conversations.some((item) => item.id === currentId);
  if (!exists) chatStore.currentConvId = '';
}

onMounted(() => {
  staleConversationTimer = setTimeout(clearStaleConversation, 1500);
  void bindPreferredOneShotConnector();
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
      if (conversationVisibleInMode(current, 'design-studio')) return;
      const designConversation = [...chatStore.conversations]
        .reverse()
        .find((item) =>
          !item.archivedAt
          && !item.deletedAt
          && conversationVisibleInMode(item, 'design-studio'),
        );
      if (designConversation) void chat.selectConv(designConversation.id);
      else chatStore.currentConvId = '';
      return;
    }
    // 历史残留指向不存在的会话时先清空，首条消息再由 ChatInputArea 正常创建。
    chatStore.currentConvId = '';
  },
  { immediate: true },
);
const contextLine = computed(() => {
  if (!props.selectedObject) return '从左侧模型树或中央视口选择一个对象';
  return `${props.selectedObject.type} · ${props.selectedObject.dimensions} · ${props.selectedObject.material}`;
});
const assistantModeLine = computed(() => {
  if (preferredConnectorLabel.value) return `一问一答 · ${preferredConnectorLabel.value}`;
  return props.selectedObject ? `正在读取 ${props.selectedObject.name}` : '读取当前专业域与视图';
});

async function bindPreferredOneShotConnector(): Promise<void> {
  try {
    const platforms = await api.get<WebPlatformRow[]>('/platforms');
    if ('error' in platforms) return;
    const connector = (platforms.data || []).find((item) => (
      item.protocol === 'web-session'
      && item.preset_key === 'tiancai-web'
      && item.llm_enabled !== false
    ));
    if (!connector) return;

    const models = await api.get<WebPlatformModelRow[]>(
      `/platforms/${encodeURIComponent(connector.id)}/models`,
    );
    if ('error' in models) return;
    const available = (models.data || []).filter((item) => item.type === 'llm');
    const selected = available.find((item) => item.model_id === 'gpt-5-mini') || available[0];
    if (!selected) return;

    chat.setWebConnectorSelection({
      connectorId: connector.id,
      connectorName: connector.name,
      modelRowId: selected.id,
      modelId: selected.model_id,
      modelName: selected.alias || selected.model_id,
      modelType: selected.type || 'llm',
    });
    chat.onAgentSwitch(ONE_SHOT_WEB_AGENT_ID, false, true);
    preferredConnectorLabel.value = `${connector.name} / ${selected.alias || selected.model_id}`;
  } catch {
    // 没有网页连接器时继续使用当前普通模型，不影响设计助手启动。
  }
}

const suggestions = computed(() => {
  const name = props.selectedObject?.name || '当前对象';
  if (props.domain === 'mechanical') {
    return [
      {
        icon: Ruler,
        title: '检查尺寸链',
        detail: '孔径、公差与装配间隙',
        prompt: `检查 ${name} 的孔位、尺寸链、公差与装配间隙，并列出受影响的工程图视图。`,
      },
      {
        icon: ScanSearch,
        title: '复核制造风险',
        detail: '圆角、刀具与最小壁厚',
        prompt: `复核 ${name} 的圆角、最小壁厚、刀具可达性和可能需要 CAM 确认的制造风险。`,
      },
      {
        icon: Sparkles,
        title: '生成变更计划',
        detail: '不直接覆盖特征树',
        prompt: `针对 ${name} 生成一个结构化变更计划，先显示变更前后、对象范围和检查结果，不直接覆盖特征树。`,
      },
    ];
  }
  return [
    {
      icon: SwatchBook,
      title: '材质变体',
      detail: '保留当前几何与尺寸',
      prompt: `只修改 ${name} 的材质方向，保留几何、尺寸和空间关系，先给出三个可审阅变体。`,
    },
    {
      icon: ScanSearch,
      title: '检查空间风险',
      detail: '尺度、采光与门扇开启',
      prompt: `检查 ${name} 所在空间的尺度、动线、采光和门扇开启风险，先说明会影响哪些对象。`,
    },
    {
      icon: Sparkles,
      title: '生成改造提案',
      detail: '变更前后对照',
      prompt: `围绕 ${name} 生成一个可审阅的空间改造提案，列出变更前后、受影响对象和规范检查。`,
    },
  ];
});

function fillPrompt(prompt: string): void {
  chat.input.value = prompt;
}

function insertContext(): void {
  const name = props.selectedObject?.name || (props.domain === 'mechanical' ? '当前机械特征' : '当前设计视图');
  fillPrompt(`基于${name}，继续检查当前设计的尺寸、约束、材质与可交付风险。先给变更计划，不要直接覆盖模型。`);
}
</script>

<style scoped>
.design-assistant {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-surface);
}

.design-assistant.is-main {
  height: 100%;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
}

.assistant-head {
  flex: none;
  min-height: 52px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.assistant-mark {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.assistant-head > div {
  min-width: 0;
  flex: 1;
}

.assistant-head strong,
.assistant-head span {
  display: block;
}

.assistant-head strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.assistant-head span {
  margin-top: 2px;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.assistant-refresh {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  flex: none;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-surface);
  cursor: pointer;
}

.assistant-refresh:hover,
.assistant-refresh:focus-visible {
  border-color: var(--color-primary);
  outline: none;
}

.assistant-context {
  flex: none;
  margin: var(--space-2) var(--space-3) 0;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--chat-sidebar-bg);
}

.assistant-context span,
.assistant-context strong,
.assistant-context small {
  display: block;
}

.assistant-context span {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.assistant-context strong {
  margin-top: 3px;
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.assistant-context small {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  line-height: var(--line-height-sm);
}

.assistant-context.is-empty {
  border-style: dashed;
}

.assistant-suggestions {
  flex: none;
  display: grid;
  gap: 5px;
  padding: var(--space-2) var(--space-3);
}

.assistant-suggestions button {
  min-width: 0;
  min-height: 40px;
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  align-items: start;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-surface);
  text-align: left;
  cursor: pointer;
}

.assistant-suggestions button:hover,
.assistant-suggestions button:focus-visible {
  border-color: var(--color-primary);
  outline: none;
}

.assistant-suggestions button:disabled {
  cursor: default;
  opacity: .5;
}

.assistant-suggestions strong,
.assistant-suggestions small {
  display: block;
}

.assistant-suggestions strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: 550;
}

.assistant-suggestions small {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.assistant-chat {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top: 1px solid var(--color-border);
}

.assistant-welcome {
  display: grid;
  justify-items: center;
  gap: var(--space-2);
  margin: auto;
  padding: var(--space-5) var(--space-4);
  color: var(--color-primary);
  text-align: center;
}

.assistant-welcome strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.assistant-welcome span {
  max-width: 260px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  line-height: 1.55;
}

@media (max-width: 760px) {
  .assistant-suggestions {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .assistant-suggestions button {
    min-height: 48px;
    grid-template-columns: 1fr;
    justify-items: center;
    text-align: center;
  }

  .assistant-suggestions small {
    display: none;
  }
}
</style>

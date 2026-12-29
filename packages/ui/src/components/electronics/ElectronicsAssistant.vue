<template>
  <section class="ela-assistant" :class="{ 'is-main': main, 'is-compact': compact }" aria-label="电子工坊 AI 硬件工程师">
    <header class="ela-head">
      <span class="ela-mark"><Sparkles :size="15" /></span>
      <div>
        <strong>AI 硬件工程师</strong>
        <span>{{ contextLine }}</span>
      </div>
      <button type="button" title="把当前上下文放入输入框" aria-label="把当前上下文放入输入框" @click="insertContext">
        <Focus :size="14" />
      </button>
    </header>

    <div v-if="!compact" class="ela-context">
      <span>{{ tabLabel }} · 当前上下文</span>
      <strong>{{ title }}</strong>
      <small>{{ stats }}</small>
    </div>

    <div class="ela-suggestions">
      <button v-for="item in suggestions" :key="item.title" type="button" @click="fillPrompt(item.prompt)">
        <component :is="item.icon" :size="14" />
        <span><strong>{{ item.title }}</strong><small>{{ item.detail }}</small></span>
      </button>
    </div>

    <div class="ela-chat">
      <ChatMessageList>
        <template #welcome>
          <div class="ela-welcome">
            <Sparkles :size="19" />
            <strong>先复核边界，再交付文件</strong>
            <span>我会读取当前工作面摘要和结构化原理图上下文，帮助检查 ERC/DRC、BOM、供电、固件和断电安全；涉及投板、烧录或强电接线时必须由你现场确认。</span>
          </div>
        </template>
      </ChatMessageList>
      <ChatInputArea hide-agent-bar />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { Cpu, Focus, ShieldAlert, Sparkles, Wrench } from 'lucide-vue-next';
import { useChat } from '../../composables/chat/useChat';
import { useChatStore } from '../../stores/chat';
import { conversationVisibleInMode } from '../../utils/task-mode-visibility';
import ChatInputArea from '../chat/ChatInputArea.vue';
import ChatMessageList from '../chat/ChatMessageList.vue';

const props = withDefaults(defineProps<{
  tab: string;
  title: string;
  stats: string;
  detail: string;
  ready?: boolean;
  context?: string;
  main?: boolean;
  compact?: boolean;
}>(), {
  ready: true,
  context: '',
  main: false,
  compact: false,
});

const chat = useChat();
const chatStore = useChatStore();
let staleTimer: ReturnType<typeof setTimeout> | null = null;

const tabLabel = computed(() => {
  if (props.tab === 'board') return '打板设计';
  if (props.tab === 'robot') return '机器人工坊';
  return '智能开关';
});

const contextLine = computed(() => `${tabLabel.value} · ${props.title} · ${props.stats}`);

const suggestions = computed(() => {
  if (props.tab === 'board') {
    return [
      { icon: ShieldAlert, title: '复核原理图 ERC', detail: '网络图、电压域、保护与投板边界', prompt: `请基于当前完整原理图上下文复核“${props.title}”的 ERC、悬空引脚、驱动冲突、电压域、LED 限流、I2C 上拉和继电器保护，区分确定错误、待确认项与必须在 KiCad/板厂 DFM 中核实的内容。${props.context ? `\n\n当前原理图上下文：${props.context}` : ''}` },
      { icon: Wrench, title: '整理投板清单', detail: 'BOM、层文件和现场复核项', prompt: '请根据当前打板项目整理一份投板前清单，区分可直接导出的文件、必须人工复核的制造项，以及不能由原型工具保证的生产参数。' },
      { icon: Cpu, title: '检查强弱电边界', detail: '低电压控制侧与负载侧', prompt: '请解释当前板为什么只布低电压控制侧，继电器负载侧需要哪些隔离、保险丝、阻燃外壳和电气人员验收。' },
    ];
  }
  if (props.tab === 'robot') {
    return [
      { icon: ShieldAlert, title: '检查供电与电平', detail: '舵机、电机、3.3V 逻辑', prompt: `请复核当前机器人“${props.title}”的供电、共地、逻辑电平、舵机峰值电流和超声回波分压，列出真机接线前必须确认的项目。` },
      { icon: Wrench, title: '审阅动作程序', detail: '仿真、停止保护与固件', prompt: '请审阅当前机器人动作序列和生成固件，说明上电停机、障碍保护、舵机保持和仿真无法覆盖的物理风险。' },
      { icon: Cpu, title: '衔接 3D 结构件', detail: '底盘、支架与舵机座', prompt: '请根据当前机器人方案列出需要在数控工作室制作的底盘、支架和外壳件，以及装配前应检查的孔位和间隙。' },
    ];
  }
  return [
    { icon: ShieldAlert, title: '审查 ESPHome YAML', detail: '按键、继电器、OTA 与传感器', prompt: `请审查当前“${props.title}”的 ESPHome YAML，检查 GPIO、上电恢复模式、按键消抖、传感器路径和 Home Assistant API 边界。` },
    { icon: Wrench, title: '检查断电安全', detail: '默认关闭与离线可用', prompt: '请检查这个懒人开关的断电恢复、离线本地按键、继电器极性、自动联动和负载安全边界，指出需要现场确认的项目。' },
    { icon: Cpu, title: '设计 Home Assistant 联动', detail: '不用云的本地自动化', prompt: '请基于当前智能开关，给出一个本地 Home Assistant 自动化方案，说明触发、条件、动作、失效兜底和不应自动控制的高风险负载。' },
  ];
});

function fillPrompt(prompt: string): void {
  chat.input.value = prompt;
}

function insertContext(): void {
  fillPrompt(`基于当前电子工坊上下文：${tabLabel.value} / ${props.title} / ${props.stats}。${props.detail}。${props.context ? `\n\n结构化设计数据：${props.context}` : ''}\n\n请先复核风险，再给可执行的交付步骤。`);
}

function clearStale(): void {
  const id = chatStore.currentConvId;
  if (!id) return;
  if (!chatStore.conversations.some((item) => item.id === id)) chatStore.currentConvId = '';
}

onMounted(() => {
  staleTimer = setTimeout(clearStale, 1500);
});

onBeforeUnmount(() => {
  if (staleTimer) clearTimeout(staleTimer);
});

watch(
  () => [chatStore.conversations.length, chatStore.currentConvId] as const,
  () => {
    const currentId = chatStore.currentConvId;
    if (!currentId || !chatStore.conversations.length) return;
    const current = chatStore.conversations.find((item) => item.id === currentId) as { mode?: string } | undefined;
    if (!current) {
      chatStore.currentConvId = '';
      return;
    }
    if (conversationVisibleInMode(current, 'electronics-studio')) return;
    const conversation = [...chatStore.conversations]
      .reverse()
      .find((item) =>
        !item.archivedAt
        && !item.deletedAt
        && conversationVisibleInMode(item, 'electronics-studio'),
      );
    if (conversation) void chat.selectConv(conversation.id);
    else chatStore.currentConvId = '';
  },
  { immediate: true },
);
</script>

<style scoped>
.ela-assistant {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-surface);
}

.ela-assistant.is-main {
  height: 100%;
}

.ela-head {
  flex: none;
  min-height: 52px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--color-border);
}

.ela-mark {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.ela-head > div {
  min-width: 0;
  flex: 1;
}

.ela-head strong,
.ela-head span { display: block; }
.ela-head strong { font-size: var(--font-size-sm); }
.ela-head span { margin-top: 1px; overflow: hidden; color: var(--color-text-tertiary); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }

.ela-head > button {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  flex: none;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-tertiary);
  background: transparent;
  cursor: pointer;
}

.ela-head > button:hover { color: var(--color-primary); border-color: var(--color-border); }

.ela-context {
  flex: none;
  margin: 8px 12px 0;
  padding: 8px 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.ela-context span,
.ela-context strong,
.ela-context small { display: block; }
.ela-context span { color: var(--color-text-tertiary); font-size: 8px; }
.ela-context strong { margin-top: 2px; font-size: 10px; }
.ela-context small { margin-top: 2px; color: var(--color-text-secondary); font-size: 8px; line-height: 1.4; }

.ela-suggestions {
  flex: none;
  display: flex;
  gap: 5px;
  padding: 8px 12px;
  overflow-x: auto;
  scrollbar-width: none;
}

.ela-suggestions::-webkit-scrollbar { display: none; }

.ela-suggestions button {
  flex: 0 0 min(170px, 52%);
  min-width: 144px;
  min-height: 50px;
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

.ela-suggestions button:hover { color: var(--color-primary); border-color: var(--color-primary-ring); background: var(--color-primary-soft); }
.ela-suggestions svg { flex: none; margin-top: 1px; }
.ela-suggestions span { min-width: 0; }
.ela-suggestions strong,
.ela-suggestions small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ela-suggestions strong { color: var(--color-text); font-size: 9px; }
.ela-suggestions small { margin-top: 2px; color: var(--color-text-tertiary); font-size: 8px; }

.ela-assistant.is-main .ela-suggestions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  overflow: visible;
}

.ela-assistant.is-main .ela-suggestions button { min-width: 0; }

.ela-chat {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--color-border);
  overflow: hidden;
}

.ela-welcome {
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 22px 14px;
  color: var(--color-text-secondary);
  text-align: center;
}

.ela-welcome svg { color: var(--color-primary); }
.ela-welcome strong { color: var(--color-text); font-size: var(--font-size-sm); }
.ela-welcome span { max-width: 280px; font-size: var(--font-size-xs); line-height: 1.55; }
</style>

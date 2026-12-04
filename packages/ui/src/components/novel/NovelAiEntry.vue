<script setup lang="ts">
import { computed, watch } from 'vue';
import { BookOpen, PenLine, Plus, Sparkles } from 'lucide-vue-next';
import type { StoryFoundationBook, StoryProject } from '@yan-zhi/shared';
import { useChat } from '../../composables/chat/useChat';
import { useAgentStore } from '../../stores/agent';
import { useChatStore } from '../../stores/chat';
import ChatInputArea from '../chat/ChatInputArea.vue';
import ChatMessageList from '../chat/ChatMessageList.vue';

const props = defineProps<{
  projects: StoryProject[];
  foundations: StoryFoundationBook[];
}>();

const emit = defineEmits<{
  (event: 'open', projectId: string): void;
  (event: 'read-foundation', libraryBookId: string): void;
  (event: 'adapt-foundation', libraryBookId: string): void;
  (event: 'create'): void;
}>();

const chat = useChat();
const chatStore = useChatStore();
const agentStore = useAgentStore();
const NOVEL_AGENT_ID = 'a_builtin_novel_agent';
const convTitle = computed(
  () => chatStore.conversations.find((item) => item.id === chatStore.currentConvId)?.title || '作者助手',
);
const recentProjects = computed(() => props.projects.slice(0, 6));

// 与游戏工作室同口径：AI 入口默认用作者助手；只在智能体已加载时切，不持久化。
watch(
  () => agentStore.agents.length,
  () => {
    if (agentStore.agents.some((agent) => agent.id === NOVEL_AGENT_ID)) {
      agentStore.selectedId = NOVEL_AGENT_ID;
    }
  },
  { immediate: true },
);

// 当前若停在办公会话，欢迎页会显示办公场景卡；切到本模式最近一条会话（不新建、不弹窗）。
watch(
  () => chatStore.conversations.length,
  () => {
    const current = chatStore.conversations.find((item) => item.id === chatStore.currentConvId);
    const currentMode = (current as { mode?: string } | undefined)?.mode;
    if (currentMode && currentMode !== 'novel') return;
    const novelConv = [...chatStore.conversations]
      .reverse()
      .find((item) => (item as { mode?: string }).mode === 'novel');
    if (novelConv) void chat.selectConv(novelConv.id);
  },
  { immediate: true },
);

const starters = [
  { icon: Sparkles, label: '写一个长篇开局', prompt: '帮我构思一个长篇小说开局：世界观、主角、主要冲突，以及能撑起前十章的悬念。' },
  { icon: PenLine, label: '续写最近一章', prompt: '接着最近一章的正文往下写，保持人称、节奏和已确认的事实设定。' },
  { icon: BookOpen, label: '从底本改编', prompt: '从图书馆选一本公版书做底本，给我三条可行的改编方向，保留什么、改动什么。' },
];

function useStarter(prompt: string): void {
  chat.input.value = prompt;
}
</script>

<template>
  <section class="nai" aria-label="AI 写作入口">
    <div class="nai-main">
      <header class="nai-head">
        <span class="nai-mark"><Sparkles :size="16" /></span>
        <div>
          <strong>{{ convTitle }}</strong>
          <small>{{ projects.length }} 部作品 · {{ foundations.length }} 本底本</small>
        </div>
      </header>
      <div class="nai-starters">
        <button v-for="item in starters" :key="item.label" type="button" @click="useStarter(item.prompt)">
          <component :is="item.icon" :size="14" />
          {{ item.label }}
        </button>
      </div>
      <div class="nai-chat">
        <ChatMessageList />
        <ChatInputArea hide-agent-bar />
      </div>
    </div>

    <aside class="nai-side">
      <section class="nai-side-section">
        <header class="nai-side-head">
          <strong>继续写作</strong>
          <button type="button" aria-label="新建小说" @click="emit('create')"><Plus :size="14" /></button>
        </header>
        <div v-if="recentProjects.length" class="nai-list">
          <button v-for="project in recentProjects" :key="project.id" type="button" @click="emit('open', project.id)">
            <span class="nai-list-mark">{{ project.title.slice(0, 1) }}</span>
            <span>
              <strong>{{ project.title }}</strong>
              <small>{{ project.chapters.length }} 章 · {{ project.updatedAt ? new Date(project.updatedAt).toLocaleDateString() : '' }}</small>
            </span>
          </button>
        </div>
        <div v-else class="nai-empty">还没有作品</div>
      </section>

      <section class="nai-side-section">
        <header class="nai-side-head"><strong>底本</strong></header>
        <div class="nai-foundations">
          <button
            v-for="book in foundations.slice(0, 8)"
            :key="book.libraryBookId"
            type="button"
            :title="book.title"
            @click="emit('read-foundation', book.libraryBookId)"
          >{{ book.title.slice(0, 2) }}</button>
        </div>
      </section>
    </aside>
  </section>
</template>

<style scoped>
.nai {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.nai-main {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}

.nai-head {
  display: flex;
  min-height: 54px;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-4);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.nai-mark {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border-radius: var(--radius-sm);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.nai-head strong {
  font-size: var(--font-size-sm);
}

.nai-head small {
  display: block;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.nai-starters {
  display: flex;
  flex-wrap: wrap;
  flex: 0 0 auto;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--color-border);
}

.nai-starters button {
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  gap: 5px;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.nai-starters button:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.nai-chat {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

.nai-chat > :deep(*) {
  max-width: 920px;
  width: 100%;
  margin-left: auto;
  margin-right: auto;
}

.nai-side {
  display: flex;
  width: 300px;
  min-height: 0;
  flex: 0 0 300px;
  flex-direction: column;
  overflow: auto;
  border-left: 1px solid var(--color-border);
  background: var(--color-surface);
}

.nai-side-section {
  padding: var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.nai-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-2);
  font-size: var(--font-size-xs);
}

.nai-side-head button {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.nai-list {
  display: grid;
  gap: 2px;
}

.nai-list button {
  display: flex;
  min-height: 44px;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.nai-list button:hover {
  background: var(--color-surface-hover);
}

.nai-list-mark {
  display: grid;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: var(--radius-sm);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-family: var(--font-display);
  font-size: 13px;
}

.nai-list strong,
.nai-list small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nai-list strong {
  font-size: var(--font-size-sm);
}

.nai-list small {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.nai-empty {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.nai-foundations {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.nai-foundations button {
  min-height: 30px;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.nai-foundations button:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

@media (max-width: 1100px) {
  .nai-side {
    display: none;
  }
}
</style>

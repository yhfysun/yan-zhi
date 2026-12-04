<script setup lang="ts">
import { computed } from 'vue';
import {
  ArrowLeft,
  ArrowRight,
  Compass,
  PenLine,
  Sparkles,
  UserRoundCheck,
} from 'lucide-vue-next';
import { useChat } from '../../composables/chat/useChat';
import ChatInputArea from '../chat/ChatInputArea.vue';
import ChatMessageList from '../chat/ChatMessageList.vue';
import type {
  StoryChapterMeta,
  StoryFoundationBook,
  StoryProject,
} from '@yan-zhi/shared';

const props = defineProps<{
  project: StoryProject | null;
  chapter: StoryChapterMeta | null;
  book: StoryFoundationBook | null;
  lead: 'human' | 'ai';
  /** 嵌进写作台右栏时用：外层栏头已给出标题与操作，这里不再重复渲染。 */
  compact?: boolean;
}>();

const emit = defineEmits<{
  (event: 'handoff'): void;
  (event: 'takeover'): void;
  (event: 'back'): void;
}>();

const chat = useChat();

const suggestions = computed(() => {
  if (props.book) {
    return [
      { icon: Compass, title: '提炼改编主线', prompt: `以《${props.book.title}》为底本，提炼一条能撑起长篇的改编主线，并说明保留和舍弃哪些原设定。` },
      { icon: PenLine, title: '写开篇三千字', prompt: `基于《${props.book.title}》的底本，写开篇三千字的正文，保留原作的叙事气质但换成新的主角视角。` },
    ];
  }
  if (props.chapter && props.project) {
    return [
      { icon: PenLine, title: '续写本章', prompt: `继续写《${props.project.title}》第 ${props.chapter.no} 章「${props.chapter.title}」，接着现有正文往下写，保持人称和节奏。` },
      { icon: Compass, title: '检查连续性', prompt: `检查《${props.project.title}》第 ${props.chapter.no} 章与已确认事实、伏笔是否冲突，列出具体段落。` },
    ];
  }
  return [
    { icon: Compass, title: '做一个故事设定', prompt: '帮我构思一个长篇小说的核心设定：世界观、主角、主要冲突，以及能撑起前十章的悬念。' },
  ];
});

function fill(prompt: string): void {
  chat.input.value = prompt;
  emit('handoff');
}
</script>

<template>
  <aside class="nap" :class="[`is-lead-${lead}`, { 'is-compact': compact }]" aria-label="作者助手">
    <header v-if="!compact" class="nap-head">
      <div class="nap-title">
        <button
          v-if="lead === 'ai' && project"
          type="button"
          class="nap-back"
          aria-label="返回作品列表"
          @click="emit('back')"
        >
          <ArrowLeft :size="14" />
        </button>
        <Sparkles :size="15" />
        <strong>{{ project && lead === 'ai' ? project.title : '作者助手' }}</strong>
      </div>
      <button
        type="button"
        class="nap-action"
        :title="lead === 'ai' ? '回到人工写作' : '交给助手继续'"
        :aria-label="lead === 'ai' ? '回到人工写作' : '交给助手继续'"
        @click="lead === 'ai' ? emit('takeover') : emit('handoff')"
      >
        <UserRoundCheck v-if="lead === 'ai'" :size="15" />
        <ArrowRight v-else :size="15" />
      </button>
    </header>

    <div v-if="book || (project && chapter)" class="nap-context">
      <template v-if="book">
        <strong>{{ book.title }}</strong>
        <span>{{ book.author }}</span>
      </template>
      <template v-else>
        <strong>{{ project?.title }}</strong>
        <span>第 {{ chapter?.no }} 章 · {{ chapter?.title }}</span>
      </template>
    </div>

    <div class="nap-suggestions">
      <button
        v-for="item in suggestions"
        :key="item.title"
        type="button"
        @click="fill(item.prompt)"
      >
        <component :is="item.icon" :size="14" />
        <span>{{ item.title }}</span>
      </button>
    </div>

    <div class="nap-chat">
      <ChatMessageList />
      <ChatInputArea hide-agent-bar />
    </div>
  </aside>
</template>

<style scoped>
.nap {
  display: flex;
  min-width: 0;
  min-height: 0;
  width: 100%;
  flex-direction: column;
  overflow: hidden;
  background: var(--color-surface);
}

/* 人工主导：右栏固定宽度；AI 主导：占主区（宽度由工作台栅格给） */
.nap.is-lead-human {
  width: var(--novel-chat-w, 380px);
  border-left: 1px solid var(--color-border);
}

.nap.is-lead-ai {
  display: flex;
  width: 100%;
  flex-direction: column;
  background: var(--color-bg);
}

/* AI 主导时只有会话列居中，头部/建议条仍贴满整幅 */
.nap.is-lead-ai .nap-chat {
  max-width: 920px;
  width: 100%;
  margin: 0 auto;
  flex: 1;
  min-height: 0;
}

.nap.is-lead-ai .nap-suggestions {
  max-width: 920px;
  width: 100%;
  margin-left: auto;
  margin-right: auto;
  padding: var(--space-2) 0;
  border-bottom: 0;
}

/* 嵌进写作台右栏：去掉自己的竖栏边框与固定宽度，交给外层容器定宽 */
.nap.is-compact {
  width: 100%;
  border-left: 0;
}

.nap-head {
  display: flex;
  min-height: 48px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 0 var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.nap-back {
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

.nap-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.nap-action {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.nap-action:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.nap-context {
  display: grid;
  gap: 2px;
  flex: 0 0 auto;
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-bg);
  min-width: 0;
}

.nap-context strong {
  overflow: hidden;
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nap-context span {
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nap-suggestions {
  display: flex;
  flex-wrap: wrap;
  flex: 0 0 auto;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.nap-suggestions button {
  display: inline-flex;
  min-height: 32px;
  align-items: center;
  gap: 4px;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.nap-suggestions button:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.nap-chat {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

@media (max-width: 1100px) {
  .nap {
    --novel-chat-w: 340px;
  }
}
</style>

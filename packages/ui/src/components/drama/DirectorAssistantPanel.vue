<template>
  <aside class="dap" aria-label="媒体团队">
    <header class="dap-head">
      <div>
        <strong>媒体团队</strong>
        <span>{{ context ? `多媒体制作人 · 当前 ${context.shotTitle}` : 'AI 导演 · 编剧 · 视觉 · 配音 · 剪辑' }}</span>
      </div>
      <button type="button" class="dap-icon" title="交给 AI 导演继续" aria-label="交给 AI 导演继续" :disabled="!context" @click="emit('handoff')">
        <Sparkles :size="15" />
      </button>
    </header>

    <div class="dap-team" aria-label="工作室团队">
      <span v-for="role in teamRoles" :key="role" :class="{ 'is-primary': role === '多媒体制作人', 'is-director': role === 'AI 导演' }">{{ role }}</span>
    </div>

    <div v-if="context" class="dap-context">
      <small>当前上下文</small>
      <strong>{{ context.projectTitle }} · {{ context.shotTitle }}</strong>
      <span>{{ context.episodeTitle }} · {{ statusLabel(context.shotStatus) }}</span>
    </div>
    <div v-else class="dap-context is-empty">
      <small>当前上下文</small>
      <strong>尚未选择镜头</strong>
      <span>从作品库进入一部短剧后，AI 导演与媒体团队会跟随当前工位。</span>
    </div>

    <div class="dap-suggestions" aria-label="当前镜头建议">
      <button v-for="item in suggestions" :key="item.title" type="button" :disabled="!context" @click="fillPrompt(item.prompt)">
        <component :is="item.icon" :size="15" />
        <span>
          <strong>{{ item.title }}</strong>
          <small>{{ item.detail }}</small>
        </span>
      </button>
    </div>

    <div class="dap-command">
      <button type="button" class="dap-primary" :disabled="!context" @click="emit('handoff')">
        <Sparkles :size="14" />
        交给 AI 导演继续
      </button>
      <span>{{ context ? `影响范围：${context.shotTitle}` : '先选择当前镜头' }}</span>
    </div>

    <div class="dap-chat">
      <ChatMessageList>
        <template #welcome>
          <div class="dap-chat-empty">
            <Sparkles :size="20" />
            <strong>{{ context ? '从当前镜头开始' : '先从作品库选择镜头' }}</strong>
            <span>{{ context
              ? '可以直接描述修改，或把任务交给 AI 导演与媒体团队。'
              : '进入短剧项目后，对话会自动带上当前作品、剧集和镜头。' }}</span>
          </div>
        </template>
      </ChatMessageList>
      <ChatInputArea hide-agent-bar />
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Camera, RefreshCw, ScanSearch, Sparkles } from 'lucide-vue-next';
import type { DramaShotStatus } from '@yan-zhi/shared';
import { useChat } from '../../composables/chat/useChat';
import ChatMessageList from '../chat/ChatMessageList.vue';
import ChatInputArea from '../chat/ChatInputArea.vue';
import type { DirectorWorkbenchContext } from './directorMode';

const props = defineProps<{
  context: DirectorWorkbenchContext | null;
}>();
const emit = defineEmits<{
  (event: 'handoff'): void;
}>();

const chat = useChat();
const teamRoles = ['多媒体制作人', 'AI 导演', '编剧 / 分镜', '视觉设计', '配音', '剪辑师', '发布'];
const suggestions = computed(() => {
  const shot = props.context?.shotTitle || '当前镜头';
  return [
    {
      icon: ScanSearch,
      title: '检查镜头连续性',
      detail: '人物、服装、场景和光线',
      prompt: `检查 ${shot} 与前后镜头的人物、服装、场景和光线是否连续。`,
    },
    {
      icon: Camera,
      title: '调整当前构图',
      detail: '只影响当前镜头',
      prompt: `调整 ${shot} 的机位、景别和构图，保留已锁定的角色与场景资产。`,
    },
    {
      icon: RefreshCw,
      title: '只重做这一段',
      detail: '保留已批准版本',
      prompt: `只重做 ${shot}，保留已批准版本和现有资产绑定。`,
    },
  ];
});

function fillPrompt(prompt: string): void {
  chat.input.value = prompt;
}

function statusLabel(status: DramaShotStatus): string {
  return {
    draft: '草稿',
    ready: '可生产',
    queued: '排队中',
    generating: '生成中',
    review: '待审片',
    approved: '已通过',
    failed: '失败',
  }[status] || status;
}
</script>

<style scoped>
.dap {
  flex: 0 0 var(--dw-chat-w, 360px);
  width: var(--dw-chat-w, 360px);
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-left: 1px solid var(--color-border);
  background: var(--color-surface);
}

.dap-head {
  flex: 0 0 auto;
  min-height: 50px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.dap-head strong,
.dap-head span {
  display: block;
}

.dap-head strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.dap-head span {
  margin-top: 2px;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dap-team {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 8px var(--space-3);
  border-bottom: 1px solid var(--color-border);
}
.dap-team span {
  padding: 2px 6px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.4;
}
.dap-team span.is-primary { border-color: color-mix(in srgb, var(--color-primary) 35%, var(--color-border)); color: var(--color-primary); }
.dap-team span.is-director { color: var(--color-text); font-weight: 600; }

.dap-icon {
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-primary);
  cursor: pointer;
}

.dap-icon:disabled {
  color: var(--color-text-tertiary);
  cursor: default;
  opacity: .5;
}

.dap-context {
  flex: 0 0 auto;
  margin: var(--space-2) var(--space-3) 0;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--chat-sidebar-bg);
}

.dap-context small,
.dap-context strong,
.dap-context span {
  display: block;
}

.dap-context small {
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
}

.dap-context strong {
  margin-top: 3px;
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dap-context span {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  line-height: var(--line-height-sm);
}

.dap-context.is-empty {
  border-style: dashed;
}

.dap-suggestions {
  flex: 0 0 auto;
  display: grid;
  gap: 5px;
  padding: var(--space-2) var(--space-3);
}

.dap-suggestions button {
  min-width: 0;
  min-height: 42px;
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  align-items: start;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-primary);
  text-align: left;
  cursor: pointer;
}

.dap-suggestions button:hover,
.dap-suggestions button:focus-visible {
  border-color: var(--color-primary);
  outline: none;
}

.dap-suggestions button:disabled {
  cursor: default;
  opacity: .52;
}

.dap-suggestions strong,
.dap-suggestions small {
  display: block;
}

.dap-suggestions strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: 550;
}

.dap-suggestions small {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.dap-command {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-3) var(--space-2);
}

.dap-primary {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-sm);
  background: var(--color-primary);
  color: var(--el-color-white);
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.dap-primary:disabled {
  cursor: default;
  opacity: .5;
}

.dap-command > span {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dap-chat {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top: 1px solid var(--color-border);
}

.dap-chat-empty {
  display: grid;
  justify-items: center;
  gap: var(--space-2);
  margin: auto;
  padding: var(--space-6) var(--space-4);
  color: var(--color-primary);
  text-align: center;
}

.dap-chat-empty strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.dap-chat-empty span {
  max-width: 240px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

@media (max-width: 1100px) {
  .dap {
    --dw-chat-w: 320px;
  }
}

@media (max-width: 900px) {
  .dap {
    flex-basis: 300px;
    width: 300px;
  }
}
</style>

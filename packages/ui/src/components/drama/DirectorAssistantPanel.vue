<template>
  <aside class="dap" :class="{ 'is-collapsed': collapsed }" aria-label="媒体团队">
    <div v-if="collapsed" class="dap-rail">
      <button
        type="button"
        class="dap-rail-btn"
        title="展开媒体团队"
        aria-label="展开媒体团队"
        @click="collapsed = false"
      >
        <Sparkles :size="15" />
      </button>
      <span class="dap-rail-text">媒体团队</span>
      <button
        type="button"
        class="dap-rail-btn"
        title="交给 AI 导演继续"
        aria-label="交给 AI 导演继续"
        :disabled="!context"
        @click="emit('handoff')"
      >
        <ArrowRight :size="15" />
      </button>
    </div>

    <template v-else>
      <header class="dap-head">
        <div class="dap-title">
          <span class="dap-title-icon"><Sparkles :size="13" /></span>
          <div>
            <strong>媒体团队</strong>
            <span>{{ context ? `跟随 · ${context.shotTitle}` : '多媒体制作人主导' }}</span>
          </div>
        </div>
        <div class="dap-head-actions">
          <button
            type="button"
            class="dap-handoff"
            :disabled="!context"
            @click="emit('handoff')"
          >
            <Sparkles :size="12" />
            交给 AI 导演
          </button>
          <button
            type="button"
            class="dap-icon"
            title="收起媒体团队"
            aria-label="收起媒体团队"
            @click="collapsed = true"
          >
            <ChevronsRight :size="15" />
          </button>
        </div>
      </header>

      <div class="dap-team" aria-label="工作室团队">
        <span
          v-for="role in teamRoles"
          :key="role"
          :class="{ 'is-primary': role === '多媒体制作人', 'is-director': role === 'AI 导演' }"
        >{{ role }}</span>
      </div>

      <div v-if="context" class="dap-context">
        <div class="dap-context-top">
          <span class="dap-context-label">当前镜头 · {{ context.episodeTitle }}</span>
          <span class="dap-status" :class="`is-${context.shotStatus}`">{{ statusLabel(context.shotStatus) }}</span>
        </div>
        <strong>{{ context.shotTitle }}</strong>
        <span>{{ context.projectTitle }} · {{ context.shotDuration ? `${context.shotDuration.toFixed(1)} 秒` : '时长未定' }}</span>
      </div>
      <div v-else class="dap-context is-empty">
        <strong>尚未选择镜头</strong>
        <span>打开作品后，媒体团队会跟随当前镜头。</span>
      </div>

      <template v-if="context">
        <div class="dap-suggestions" aria-label="当前镜头快捷指令">
          <button
            v-for="item in suggestions"
            :key="item.short"
            type="button"
            :title="`${item.title} · ${item.detail}`"
            :aria-label="item.title"
            @click="fillPrompt(item.prompt)"
          >
            <component :is="item.icon" :size="13" />
            <span>{{ item.short }}</span>
          </button>
        </div>

        <div class="dap-chat">
          <ChatMessageList>
            <template #welcome>
              <div class="dap-chat-empty">
                <Sparkles :size="18" />
                <strong>从当前镜头开始</strong>
                <span>描述修改，或把任务交给 AI 导演与媒体团队。</span>
              </div>
            </template>
          </ChatMessageList>
          <ChatInputArea hide-agent-bar compact />
        </div>
      </template>

      <div v-else class="dap-empty">
        <span>当前没有可跟随的镜头。</span>
      </div>
    </template>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowRight, Camera, ChevronsRight, RefreshCw, ScanSearch, Sparkles } from 'lucide-vue-next';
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
const collapsed = ref(false);
const teamRoles = ['多媒体制作人', 'AI 导演', '编剧/分镜', '视觉', '配音', '剪辑', '发布'];
const suggestions = computed(() => {
  const shot = props.context?.shotTitle || '当前镜头';
  return [
    {
      icon: ScanSearch,
      short: '查连续性',
      title: '检查镜头连续性',
      detail: '人物、服装、场景和光线',
      prompt: `检查 ${shot} 与前后镜头的人物、服装、场景和光线是否连续。`,
    },
    {
      icon: Camera,
      short: '调构图',
      title: '调整当前构图',
      detail: '只影响当前镜头',
      prompt: `调整 ${shot} 的机位、景别和构图，保留已锁定的角色与场景资产。`,
    },
    {
      icon: RefreshCw,
      short: '改此镜',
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
  flex: 0 0 var(--dw-chat-w, 328px);
  width: var(--dw-chat-w, 328px);
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-left: 1px solid var(--color-border);
  background: var(--color-surface);
}

.dap.is-collapsed {
  flex: 0 0 42px;
  width: 42px;
  align-items: center;
}

.dap-rail {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: 10px 0;
}

.dap-rail-btn {
  display: grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-primary);
  cursor: pointer;
}

.dap-rail-btn:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.dap-rail-btn:disabled {
  opacity: .45;
  cursor: default;
}

.dap-rail-text {
  flex: 1 1 auto;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  writing-mode: vertical-rl;
}

.dap-head {
  flex: 0 0 auto;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 8px 0 10px;
  border-bottom: 1px solid var(--color-border);
}

.dap-title {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.dap-title-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.dap-title > div {
  min-width: 0;
}

.dap-title strong,
.dap-title span {
  display: block;
}

.dap-title strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
  line-height: 1.3;
}

.dap-title > div > span {
  max-width: 132px;
  margin-top: 1px;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dap-head-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}

.dap-handoff {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 28%, var(--color-border));
  border-radius: var(--radius-sm);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.dap-handoff:hover:not(:disabled) {
  border-color: var(--color-primary);
}

.dap-handoff:disabled {
  opacity: .45;
  cursor: default;
}

.dap-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.dap-icon:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.dap-team {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 3px;
  padding: 4px 8px 6px;
  overflow-x: auto;
  border-bottom: 1px solid var(--color-border);
  scrollbar-width: none;
}

.dap-team::-webkit-scrollbar {
  display: none;
}

.dap-team span {
  flex: none;
  padding: 0 4px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.5;
  white-space: nowrap;
}

.dap-team span.is-primary {
  border-color: color-mix(in srgb, var(--color-primary) 35%, var(--color-border));
  color: var(--color-primary);
}

.dap-team span.is-director {
  color: var(--color-text);
  font-weight: 600;
}

.dap-context {
  flex: 0 0 auto;
  padding: 7px 10px 8px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-bg);
}

.dap-context-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dap-context-label {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dap-status {
  flex: none;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--color-surface-hover);
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 18px;
}

.dap-status.is-queued,
.dap-status.is-generating {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.dap-status.is-review {
  background: var(--color-warning-soft);
  color: var(--color-warning);
}

.dap-status.is-approved {
  background: var(--color-success-soft);
  color: var(--color-success);
}

.dap-status.is-failed {
  background: var(--color-danger-soft);
  color: var(--color-danger);
}

.dap-context strong {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dap-context > span {
  display: block;
  margin-top: 1px;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 10.5px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dap-context.is-empty {
  border-bottom-style: dashed;
}

.dap-context.is-empty strong {
  margin-top: 0;
}

.dap-context.is-empty span {
  white-space: normal;
}

.dap-suggestions {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--color-border);
}

.dap-suggestions button {
  min-width: 0;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 0 4px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
}

.dap-suggestions button:hover,
.dap-suggestions button:focus-visible {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  outline: none;
}

.dap-suggestions button span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dap-chat {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.dap-chat :deep(.messages) {
  flex: 1 1 0;
  min-height: 0;
  padding: 10px 10px 4px;
}

.dap-chat :deep([data-yz-id="chat-input-area"]) {
  flex: 0 0 auto;
  padding: 4px 8px 8px;
}

.dap-chat :deep([class~="input-box"]) {
  border-radius: var(--radius-sm);
  box-shadow: var(--shadow-1);
}

.dap-chat :deep(.el-textarea__inner) {
  padding: 7px 9px;
  font-size: var(--font-size-sm);
  line-height: 1.5;
}

.dap-chat-empty {
  display: grid;
  justify-items: center;
  gap: 4px;
  margin: auto;
  padding: 12px 8px;
  color: var(--color-primary);
  text-align: center;
}

.dap-chat-empty strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.dap-chat-empty span {
  max-width: 220px;
  color: var(--color-text-tertiary);
  font-size: 11px;
  line-height: 1.45;
}

.dap-empty {
  display: grid;
  flex: 1 1 auto;
  place-items: center;
  padding: var(--space-4);
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  text-align: center;
}

@media (max-width: 1100px) {
  .dap {
    flex-basis: 304px;
    width: 304px;
  }

  .dap.is-collapsed {
    flex-basis: 42px;
    width: 42px;
  }
}
</style>

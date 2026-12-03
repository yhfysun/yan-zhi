<script setup lang="ts">
import { computed } from 'vue';
import { diffStoryChapterText, mergeStoryChapterText } from '@yan-zhi/shared';
import { X } from 'lucide-vue-next';
import type { NovelDraftServerState } from './novel-draft-queue';

const props = defineProps<{
  open: boolean;
  localContent: string;
  baseContent: string;
  serverState: NovelDraftServerState | null;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'resolve', choice: 'local' | 'server' | 'merge', content: string): void;
}>();

const segments = computed(() => (props.serverState
  ? diffStoryChapterText(props.baseContent, props.serverState.content)
  : []));
const merged = computed(() => (props.serverState
  ? mergeStoryChapterText(props.baseContent, props.localContent, props.serverState.content)
  : props.localContent));

function resolve(choice: 'local' | 'server' | 'merge'): void {
  const content = choice === 'local'
    ? props.localContent
    : choice === 'server'
      ? props.serverState?.content || ''
      : merged.value;
  emit('resolve', choice, content);
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open && serverState" class="novel-dialog-mask" @click.self="emit('close')">
      <section class="novel-conflict-dialog" role="dialog" aria-modal="true" aria-labelledby="novel-conflict-title">
        <header class="novel-dialog-head">
          <div>
            <span class="novel-eyebrow">VERSION CONFLICT</span>
            <h2 id="novel-conflict-title">章节已在其他位置更新</h2>
          </div>
          <button type="button" class="novel-icon-button" aria-label="关闭" @click="emit('close')">
            <X :size="16" />
          </button>
        </header>
        <div class="novel-conflict-body">
          <p>服务端已是第 {{ serverState.revision }} 版。选择保留本地修改、使用服务端正文，或把服务端新增段落追加到本地。</p>
          <dl class="novel-conflict-diff">
            <div v-for="(segment, index) in segments" :key="index" :class="`is-${segment.type}`">
              <dt>{{ segment.type === 'added' ? '服务端新增' : segment.type === 'removed' ? '服务端已移除' : '共同内容' }}</dt>
              <dd>{{ segment.text }}</dd>
            </div>
          </dl>
        </div>
        <footer class="novel-dialog-foot novel-conflict-foot">
          <button type="button" class="novel-button" @click="resolve('server')">使用服务端</button>
          <button type="button" class="novel-button" @click="resolve('merge')">追加服务端新增</button>
          <button type="button" class="novel-button novel-button-primary" @click="resolve('local')">保留本地并覆盖</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

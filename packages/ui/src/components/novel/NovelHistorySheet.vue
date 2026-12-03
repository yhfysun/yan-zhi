<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  diffStoryChapterText,
  type StoryChapterVersion,
  type StoryTextDiffSegment,
} from '@yan-zhi/shared';
import { RotateCcw, X } from 'lucide-vue-next';

const props = defineProps<{
  open: boolean;
  versions: StoryChapterVersion[];
  currentContent: string;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'restore', version: number): void;
}>();

const selected = ref<number | null>(null);
const segments = computed<StoryTextDiffSegment[]>(() => {
  const version = props.versions.find((item) => item.version === selected.value);
  return version ? diffStoryChapterText(version.content, props.currentContent) : [];
});

watch(() => props.open, (open) => {
  if (!open) return;
  selected.value = props.versions[props.versions.length - 1]?.version || null;
});
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="novel-sheet-mask" @click.self="emit('close')">
      <section class="novel-work-sheet" role="dialog" aria-modal="true" aria-labelledby="novel-history-title">
        <header class="novel-dialog-head">
          <div>
            <span class="novel-eyebrow">CHAPTER HISTORY</span>
            <h2 id="novel-history-title">章节版本历史</h2>
          </div>
          <button type="button" class="novel-icon-button" aria-label="关闭" @click="emit('close')">
            <X :size="16" />
          </button>
        </header>
        <div class="novel-sheet-body">
          <div v-if="!versions.length" class="novel-public-empty">
            <RotateCcw :size="26" />
            <strong>还没有历史版本</strong>
            <span>保存正文后会自动生成不可变快照。</span>
          </div>
          <div v-else class="novel-history-grid">
            <div class="novel-history-list">
              <button
                v-for="version in versions"
                :key="version.version"
                type="button"
                :class="{ 'is-active': version.version === selected }"
                @click="selected = version.version"
              >
                <strong>第 {{ version.version }} 版</strong>
                <small>{{ version.title || '未命名' }} · {{ version.wordCount }} 字</small>
              </button>
            </div>
            <div class="novel-history-diff">
              <dl>
                <div v-for="(segment, index) in segments" :key="index" :class="`is-${segment.type}`">
                  <dt>{{ segment.type === 'added' ? '当前新增' : segment.type === 'removed' ? '历史版本有' : '相同' }}</dt>
                  <dd>{{ segment.text }}</dd>
                </div>
              </dl>
              <button
                type="button"
                class="novel-button novel-button-primary"
                :disabled="selected === null"
                @click="selected !== null && emit('restore', selected)"
              >
                <RotateCcw :size="15" /> 恢复此版本
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>

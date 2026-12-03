<script setup lang="ts">
import { ref, watch } from 'vue';
import { Check, Plus, X } from 'lucide-vue-next';
import type { StoryReview } from '@yan-zhi/shared';

const props = defineProps<{
  open: boolean;
  review: StoryReview | null;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'save', review: StoryReview): void;
}>();

const summary = ref('');
const issues = ref<StoryReview['issues']>([]);
const excerpt = ref('');
const note = ref('');

watch(() => props.open, (open) => {
  if (!open) return;
  summary.value = props.review?.summary || '';
  issues.value = (props.review?.issues || []).map((issue) => ({ ...issue }));
  excerpt.value = '';
  note.value = '';
}, { immediate: true });

function addIssue(): void {
  if (!note.value.trim()) return;
  issues.value = [...issues.value, {
    id: `issue-${Date.now()}`,
    kind: 'continuity',
    excerpt: excerpt.value.trim(),
    note: note.value.trim(),
    resolved: false,
  }];
  excerpt.value = '';
  note.value = '';
}

function submit(): void {
  if (!props.review) return;
  emit('save', { ...props.review, summary: summary.value.trim(), issues: issues.value });
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open && review" class="novel-sheet-mask" @click.self="emit('close')">
      <section class="novel-work-sheet" role="dialog" aria-modal="true" aria-labelledby="novel-review-title">
        <header class="novel-dialog-head">
          <div>
            <span class="novel-eyebrow">CHAPTER REVIEW</span>
            <h2 id="novel-review-title">本章审稿</h2>
          </div>
          <button type="button" class="novel-icon-button" aria-label="关闭" @click="emit('close')">
            <X :size="16" />
          </button>
        </header>
        <div class="novel-sheet-body">
          <p class="novel-review-source">{{ review.source === 'ai' ? 'AI 审稿评语' : '人工审稿记录' }} · {{ review.score }} 分</p>
          <label class="novel-field"><span>评语</span><textarea v-model="summary" rows="4"></textarea></label>
          <div class="novel-review-issues">
            <div v-for="issue in issues" :key="issue.id" class="novel-review-issue" :class="{ 'is-resolved': issue.resolved }">
              <button
                type="button"
                class="novel-icon-button"
                :aria-label="issue.resolved ? '重新打开问题' : '标记已解决'"
                @click="issue.resolved = !issue.resolved"
              >
                <Check :size="15" />
              </button>
              <div>
                <strong>{{ issue.kind }}</strong>
                <span v-if="issue.excerpt">「{{ issue.excerpt }}」</span>
                <p>{{ issue.note }}</p>
              </div>
            </div>
          </div>
          <div class="novel-form-grid">
            <label class="novel-field"><span>问题定位</span><input v-model="excerpt" placeholder="可选：原文片段"></label>
            <label class="novel-field"><span>问题描述</span><input v-model="note" placeholder="例如：与事实冲突"></label>
          </div>
          <button type="button" class="novel-button" :disabled="!note.trim()" @click="addIssue">
            <Plus :size="15" /> 添加问题
          </button>
        </div>
        <footer class="novel-dialog-foot">
          <button type="button" class="novel-button" @click="emit('close')">取消</button>
          <button type="button" class="novel-button novel-button-primary" @click="submit">保存审稿</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

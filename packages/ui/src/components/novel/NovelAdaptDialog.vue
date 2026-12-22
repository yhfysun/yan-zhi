<script setup lang="ts">
import { ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import type { StoryFoundationBook } from '@yan-zhi/shared';

const props = defineProps<{
  open: boolean;
  book: StoryFoundationBook | null;
  saving?: boolean;
  error?: string;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'create', input: { title: string; logline: string }): void;
}>();

const title = ref('');
const logline = ref('');

watch(() => props.open, (open) => {
  if (!open || !props.book) return;
  title.value = `${props.book.title}·改编`;
  logline.value = '';
}, { immediate: true });

function submit(): void {
  if (!title.value.trim() || props.saving) return;
  emit('create', { title: title.value.trim(), logline: logline.value.trim() });
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open && book" class="nad-mask" @click.self="emit('close')">
      <section class="nad-dialog" role="dialog" aria-modal="true" aria-labelledby="nad-title">
        <header class="nad-head">
          <h2 id="nad-title">以《{{ book.title }}》起笔</h2>
          <button type="button" class="nad-close" aria-label="关闭" @click="emit('close')">
            <X :size="16" />
          </button>
        </header>

        <div class="nad-body">
          <label class="nad-field">
            <span>作品名</span>
            <input v-model="title" maxlength="240" autofocus>
          </label>
          <label class="nad-field">
            <span>一句话故事</span>
            <textarea v-model="logline" rows="3" maxlength="2000" placeholder="主角、冲突、钩子"></textarea>
          </label>
          <p v-if="error" class="nad-error" role="alert">{{ error }}</p>
        </div>

        <footer class="nad-foot">
          <button type="button" class="nad-button" @click="emit('close')">取消</button>
          <button type="button" class="nad-button nad-primary" :disabled="!title.trim() || saving" @click="submit">
            {{ saving ? '建立中…' : '创建改编项目' }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.nad-mask {
  position: fixed;
  inset: 0;
  z-index: calc(var(--z-overlay) + 50);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
  /* ★ 皮肤模式下 --color-surface 自带 alpha，color-mix 仍会透。
     这里必须用不透明的字面色，且前景色固定，避免暗色皮肤把字变黑。 */
  background: rgb(247 248 250);
  color: #1f2430;
}

.nad-dialog {
  display: flex;
  width: min(480px, 100%);
  max-height: calc(100dvh - var(--space-8));
  flex-direction: column;
  overflow: hidden;
  border: 1px solid #d6dae2;
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-3);
  color: #1f2430;
}

.nad-head {
  display: flex;
  min-height: 52px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 0 var(--space-4);
  border-bottom: 1px solid var(--color-border);
}

.nad-head h2 {
  overflow: hidden;
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--font-size-md);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nad-close {
  display: grid;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.nad-body {
  display: grid;
  gap: var(--space-4);
  overflow: auto;
  padding: var(--space-4);
}

.nad-field {
  display: grid;
  min-width: 0;
  gap: var(--space-1);
}

.nad-field > span {
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  font-weight: 600;
}

.nad-field input,
.nad-field textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 40px;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  outline: none;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  line-height: var(--line-height-reading);
}

.nad-field textarea {
  min-height: 88px;
  resize: vertical;
}

.nad-field input:focus,
.nad-field textarea:focus {
  border-color: var(--color-primary);
}

.nad-error {
  margin: 0;
  color: var(--color-danger);
  font-size: var(--font-size-sm);
}

.nad-foot {
  display: flex;
  flex: 0 0 auto;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--color-border);
  background: var(--color-bg);
}

.nad-button {
  min-height: 36px;
  padding: 0 var(--space-4);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  cursor: pointer;
}

.nad-primary {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--viz-on-solid);
}

.nad-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

@media (max-width: 640px) {
  .nad-mask {
    align-items: flex-end;
    padding: 0;
  }

  .nad-dialog {
    width: 100%;
    max-height: calc(100dvh - env(safe-area-inset-top));
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  }
}
</style>

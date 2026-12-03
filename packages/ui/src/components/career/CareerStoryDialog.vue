<template>
  <Teleport to="body">
    <Transition name="career-sheet">
      <div v-if="open" class="career-sheet-mask" @mousedown.self="close">
        <section ref="sheetRef" class="career-sheet career-story-editor" role="dialog" aria-modal="true" aria-labelledby="career-story-editor-title">
          <header class="career-sheet-head">
            <div>
              <p>真实经历、结果与反思</p>
              <h2 id="career-story-editor-title">{{ story ? '编辑面试故事' : '新建面试故事' }}</h2>
            </div>
            <button ref="closeRef" class="career-icon-button" type="button" aria-label="关闭面试故事" @click="close">
              <X :size="20" />
            </button>
          </header>
          <form class="career-sheet-body career-profile-form" @submit.prevent="submit">
            <label class="career-form-field">
              <span>故事标题</span>
              <input v-model="form.title" type="text" maxlength="180" placeholder="例如：统一模型推理网关" />
            </label>
            <label class="career-form-field">
              <span>有证据的结果</span>
              <input v-model="form.result" type="text" maxlength="1000" placeholder="例如：推理成本下降 18%" />
            </label>
            <label class="career-form-field">
              <span>标签</span>
              <input v-model="form.tags" type="text" placeholder="平台、成本、Agent" />
            </label>
            <label class="career-form-field">
              <span>Situation</span>
              <textarea v-model="form.situation" rows="3"></textarea>
            </label>
            <label class="career-form-field">
              <span>Task</span>
              <textarea v-model="form.task" rows="3"></textarea>
            </label>
            <label class="career-form-field">
              <span>Action</span>
              <textarea v-model="form.action" rows="5"></textarea>
            </label>
            <label class="career-form-field">
              <span>Reflection</span>
              <textarea v-model="form.reflection" rows="3"></textarea>
            </label>
            <p v-if="error" class="career-form-error" role="alert">{{ error }}</p>
          </form>
          <footer class="career-sheet-footer">
            <span>结果数字必须能在履历来源中找到</span>
            <div>
              <button class="career-button ghost" type="button" @click="close">取消</button>
              <button class="career-button primary" type="button" @click="submit">
                <Save :size="16" />
                保存故事
              </button>
            </div>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { Save, X } from 'lucide-vue-next';
import type { CareerStory } from '@yan-zhi/shared';

const props = defineProps<{ open: boolean; story?: CareerStory | null }>();
const emit = defineEmits<{ close: []; save: [story: Partial<CareerStory>] }>();
const sheetRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLButtonElement | null>(null);
const error = ref('');
let lastFocusedElement: HTMLElement | null = null;
const form = reactive({
  title: '',
  result: '',
  tags: '',
  situation: '',
  task: '',
  action: '',
  reflection: '',
});

function splitTags(value: string): string[] {
  return [...new Set(value.split(/[,，、\n]/).map((item) => item.trim()).filter(Boolean))];
}

function reset(): void {
  form.title = props.story?.title || '';
  form.result = props.story?.result || '';
  form.tags = props.story?.tags.join('、') || '';
  form.situation = props.story?.situation || '';
  form.task = props.story?.task || '';
  form.action = props.story?.action || '';
  form.reflection = props.story?.reflection || '';
  error.value = '';
}

function close(): void {
  emit('close');
}

function submit(): void {
  if (!form.title.trim() || !form.result.trim() || !form.action.trim()) {
    error.value = '请至少填写标题、结果和 Action。';
    return;
  }
  emit('save', {
    ...(props.story || {}),
    title: form.title.trim(),
    result: form.result.trim(),
    tags: splitTags(form.tags),
    situation: form.situation.trim(),
    task: form.task.trim(),
    action: form.action.trim(),
    reflection: form.reflection.trim(),
  });
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
    return;
  }
  if (event.key !== 'Tab' || !sheetRef.value) return;
  const focusable = [...sheetRef.value.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )].filter((element) => element.getClientRects().length > 0);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

watch(
  () => [props.open, props.story?.id] as const,
  async ([open]) => {
    const app = document.querySelector<HTMLElement>('.app-shell');
    if (open) {
      lastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      reset();
      app?.setAttribute('inert', '');
      document.addEventListener('keydown', onKeydown);
      await nextTick();
      closeRef.value?.focus();
    } else {
      app?.removeAttribute('inert');
      document.removeEventListener('keydown', onKeydown);
      lastFocusedElement?.focus({ preventScroll: true });
      lastFocusedElement = null;
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  document.querySelector<HTMLElement>('.app-shell')?.removeAttribute('inert');
  document.removeEventListener('keydown', onKeydown);
});
</script>

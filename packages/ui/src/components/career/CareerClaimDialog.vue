<template>
  <Teleport to="body">
    <Transition name="career-sheet">
      <div v-if="open" class="career-sheet-mask" @mousedown.self="close">
        <section ref="sheetRef" class="career-sheet career-claim-sheet" role="dialog" aria-modal="true" aria-labelledby="career-claim-title">
          <header class="career-sheet-head">
            <div>
              <p>保存一段可追溯、可复用的真实履历证据</p>
              <h2 id="career-claim-title">{{ claim ? '编辑履历证据' : '新增履历证据' }}</h2>
            </div>
            <button ref="closeRef" class="career-icon-button" type="button" aria-label="关闭履历证据" @click="close">
              <X :size="20" />
            </button>
          </header>
          <form class="career-sheet-body career-profile-form" @submit.prevent="submit">
            <label class="career-form-field">
              <span>证据标题</span>
              <input v-model="form.title" type="text" maxlength="180" placeholder="例如：统一模型推理网关" />
            </label>
            <label class="career-form-field">
              <span>可对外表述</span>
              <textarea
                v-model="form.detail"
                rows="5"
                maxlength="6000"
                placeholder="只写已经发生并可核验的事实、范围和数字。"
              ></textarea>
            </label>
            <label class="career-form-field">
              <span>来源</span>
              <input v-model="form.source" type="text" maxlength="300" placeholder="例如：主简历 · 知行智能项目经历" />
            </label>
            <label class="career-form-field">
              <span>证据强度</span>
              <select v-model="form.strength">
                <option value="strong">强证据：可以直接写入材料</option>
                <option value="partial">部分证据：需要补充或谨慎表述</option>
                <option value="missing">待补证据：暂不写入材料</option>
              </select>
            </label>
            <fieldset class="career-source-options">
              <legend>允许用于</legend>
              <label><input v-model="form.allowedIn" type="checkbox" value="resume" />定制简历</label>
              <label><input v-model="form.allowedIn" type="checkbox" value="cover" />求职信</label>
              <label><input v-model="form.allowedIn" type="checkbox" value="email" />申请邮件</label>
              <label><input v-model="form.allowedIn" type="checkbox" value="interview" />面试故事</label>
            </fieldset>
            <p v-if="error" class="career-form-error" role="alert">{{ error }}</p>
          </form>
          <footer class="career-sheet-footer">
            <span>证据默认留在本人工作区</span>
            <div>
              <button v-if="claim" class="career-button danger" type="button" @click="$emit('delete', claim.id)">
                <Trash2 :size="16" />
                删除
              </button>
              <button class="career-button ghost" type="button" @click="close">取消</button>
              <button class="career-button primary" type="button" :disabled="saving" @click="submit">
                <Save :size="16" />
                {{ saving ? '保存中…' : '保存证据' }}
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
import { Save, Trash2, X } from 'lucide-vue-next';
import type { CareerClaim } from '@yan-zhi/shared';

const props = defineProps<{
  open: boolean;
  claim?: CareerClaim | null;
}>();
const emit = defineEmits<{ close: []; save: [claim: Partial<CareerClaim>]; delete: [id: string] }>();

const sheetRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLButtonElement | null>(null);
const saving = ref(false);
const error = ref('');
let lastFocusedElement: HTMLElement | null = null;
const form = reactive({
  title: '',
  detail: '',
  source: '',
  strength: 'strong' as CareerClaim['strength'],
  allowedIn: ['resume', 'cover', 'email', 'interview'] as CareerClaim['allowedIn'],
});

function reset(): void {
  form.title = props.claim?.title || '';
  form.detail = props.claim?.detail || '';
  form.source = props.claim?.source || '';
  form.strength = props.claim?.strength || 'strong';
  form.allowedIn = props.claim?.allowedIn?.slice() || ['resume', 'cover', 'email', 'interview'];
  saving.value = false;
  error.value = '';
}

function close(): void {
  if (!saving.value) emit('close');
}

function submit(): void {
  if (!form.title.trim() || !form.detail.trim() || !form.source.trim()) {
    error.value = '请完整填写标题、可对外表述和来源。';
    return;
  }
  if (!form.allowedIn.length) {
    error.value = '请至少选择一个使用场景。';
    return;
  }
  saving.value = true;
  emit('save', {
    ...(props.claim || {}),
    title: form.title.trim(),
    detail: form.detail.trim(),
    source: form.source.trim(),
    strength: form.strength,
    allowedIn: form.allowedIn.slice(),
  });
  window.setTimeout(() => { saving.value = false; }, 350);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
    return;
  }
  if (event.key !== 'Tab' || !sheetRef.value) return;
  const focusable = [...sheetRef.value.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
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
  () => [props.open, props.claim?.id] as const,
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

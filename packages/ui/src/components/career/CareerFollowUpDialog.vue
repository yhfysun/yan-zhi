<template>
  <Teleport to="body">
    <Transition name="career-sheet">
      <div v-if="open && job" class="career-sheet-mask" @mousedown.self="close">
        <section ref="sheetRef" class="career-sheet career-followup-sheet" role="dialog" aria-modal="true" aria-labelledby="career-followup-title">
          <header class="career-sheet-head">
            <div>
              <p>{{ job.company }} · {{ job.title }}</p>
              <h2 id="career-followup-title">设置下一步跟进</h2>
            </div>
            <button ref="closeRef" class="career-icon-button" type="button" aria-label="关闭跟进设置" @click="close">
              <X :size="20" />
            </button>
          </header>
          <form class="career-sheet-body career-profile-form" @submit.prevent="submit">
            <label class="career-form-field">
              <span>动作类型</span>
              <select v-model="type">
                <option value="follow-up">联系招聘方 / 跟进</option>
                <option value="interview">面试</option>
                <option value="offer">Offer 沟通</option>
                <option value="note">普通记录</option>
              </select>
            </label>
            <label class="career-form-field">
              <span>下一步动作</span>
              <input v-model="note" type="text" maxlength="300" placeholder="例如：周三前跟进内推进度" />
            </label>
            <label class="career-form-field">
              <span>提醒时间</span>
              <input v-model="at" type="datetime-local" />
            </label>
          </form>
          <footer class="career-sheet-footer">
            <span>提醒只用于本人求职过程</span>
            <div>
              <button class="career-button ghost" type="button" @click="close">取消</button>
              <button class="career-button primary" type="button" @click="submit">
                <CalendarClock :size="16" />
                保存跟进
              </button>
            </div>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { CalendarClock, X } from 'lucide-vue-next';
import type { CareerJob, CareerTimelineEvent } from '@yan-zhi/shared';

const props = defineProps<{ open: boolean; job: CareerJob | null }>();
const emit = defineEmits<{
  close: [];
  save: [payload: { type: CareerTimelineEvent['type']; note: string; at: number }];
}>();
const sheetRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLButtonElement | null>(null);
const type = ref<CareerTimelineEvent['type']>('follow-up');
const note = ref('');
const at = ref('');
let lastFocusedElement: HTMLElement | null = null;

function defaultAt(): string {
  const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
  date.setHours(10, 0, 0, 0);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function reset(): void {
  type.value = 'follow-up';
  note.value = props.job?.nextAction || '';
  at.value = props.job?.nextActionAt
    ? new Date(props.job.nextActionAt - new Date(props.job.nextActionAt).getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16)
    : defaultAt();
}

function close(): void {
  emit('close');
}

function submit(): void {
  const timestamp = new Date(at.value).getTime();
  if (!note.value.trim() || !Number.isFinite(timestamp)) return;
  emit('save', { type: type.value, note: note.value.trim(), at: timestamp });
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
    return;
  }
  if (event.key !== 'Tab' || !sheetRef.value) return;
  const focusable = [...sheetRef.value.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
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
  () => props.open,
  async (open) => {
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

<template>
  <Teleport to="body">
    <Transition name="career-sheet">
      <div v-if="open" class="career-sheet-mask" @mousedown.self="requestClose">
        <section ref="sheetRef" class="career-sheet career-import-sheet" role="dialog" aria-modal="true" aria-labelledby="career-import-title">
          <header class="career-sheet-head">
            <div>
              <p>新增求职机会</p>
              <h2 id="career-import-title">添加岗位</h2>
            </div>
            <button ref="closeRef" class="career-icon-button" type="button" aria-label="关闭添加岗位" @click="requestClose">
              <X :size="20" />
            </button>
          </header>
          <form class="career-sheet-body" @submit.prevent="submit">
            <label class="career-form-field">
              <span>公开岗位链接</span>
              <input v-model="url" type="url" inputmode="url" placeholder="https://company.example/jobs/backend" />
              <small>只读取公开页面或你主动粘贴的内容，不使用登录 Cookie。</small>
            </label>
            <label class="career-form-field">
              <span>或者粘贴 JD 正文</span>
              <textarea v-model="text" rows="7" placeholder="岗位职责、任职要求、地点、薪资等信息…"></textarea>
            </label>
            <fieldset class="career-source-options">
              <legend>来源类型</legend>
              <label><input v-model="source" type="radio" value="官方招聘页" />公司官方招聘页</label>
              <label><input v-model="source" type="radio" value="公开 ATS" />公开 ATS / 招聘页</label>
              <label><input v-model="source" type="radio" value="手动整理" />我手动整理的 JD</label>
            </fieldset>
            <p v-if="error" class="career-form-error" role="alert">请至少提供一个岗位链接或 JD 正文。</p>
          </form>
          <footer class="career-sheet-footer">
            <span>导入不会自动投递或联系招聘方</span>
            <div>
              <button class="career-button ghost" type="button" @click="requestClose">取消</button>
              <button class="career-button primary" type="button" :disabled="busy" @click="submit">
                <ScanText :size="16" />
                {{ busy ? '正在读取…' : '读取并评估' }}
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
import { ScanText, X } from 'lucide-vue-next';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: []; submit: [payload: { url: string; text: string; source: string }] }>();

const sheetRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLButtonElement | null>(null);
let lastFocusedElement: HTMLElement | null = null;
const url = ref('');
const text = ref('');
const source = ref('官方招聘页');
const busy = ref(false);
const error = ref(false);

function requestClose(): void {
  if (!busy.value) emit('close');
}

function submit(): void {
  if (!url.value.trim() && !text.value.trim()) {
    error.value = true;
    return;
  }
  error.value = false;
  busy.value = true;
  window.setTimeout(() => {
    busy.value = false;
    emit('submit', { url: url.value.trim(), text: text.value.trim(), source: source.value });
    url.value = '';
    text.value = '';
  }, 450);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    requestClose();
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
  () => props.open,
  async (open) => {
    const app = document.querySelector<HTMLElement>('.app-shell');
    if (open) {
      lastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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

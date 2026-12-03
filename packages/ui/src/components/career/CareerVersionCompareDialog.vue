<template>
  <Teleport to="body">
    <Transition name="career-sheet">
      <div v-if="open" class="career-sheet-mask" @mousedown.self="emit('close')">
        <section
          ref="sheetRef"
          class="career-sheet career-compare-sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby="career-compare-title"
        >
          <header class="career-sheet-head">
            <div>
              <p>简历资产 · 版本差异</p>
              <h2 id="career-compare-title">对比并恢复历史版本</h2>
            </div>
            <button ref="closeRef" class="career-icon-button" type="button" aria-label="关闭版本对比" @click="emit('close')">
              <X :size="20" />
            </button>
          </header>

          <div class="career-compare-selectors">
            <label>
              <span>基准版本</span>
              <select v-model="beforeId">
                <option v-for="version in versions" :key="version.id" :value="version.id">
                  {{ versionLabel(version) }}
                </option>
              </select>
            </label>
            <ArrowRight :size="18" />
            <label>
              <span>当前版本</span>
              <select v-model="afterId">
                <option v-for="version in versions" :key="version.id" :value="version.id">
                  {{ versionLabel(version) }}
                </option>
              </select>
            </label>
          </div>

          <div class="career-sheet-body career-compare-body">
            <div v-if="before && after" class="career-compare-summary">
              <span :class="{ changed: diff.changed }">
                <GitCompareArrows :size="15" />
                {{ diff.changed ? `${diff.changedLines} 处内容差异` : '内容一致' }}
              </span>
              <span v-if="diff.addedClaims.length">新增证据 {{ diff.addedClaims.join('、') }}</span>
              <span v-if="diff.removedClaims.length">移除证据 {{ diff.removedClaims.join('、') }}</span>
            </div>
            <div v-if="before && after" class="career-compare-grid">
              <section
                v-for="section in diff.sections"
                :key="section.key"
                class="career-compare-section"
                :class="{ changed: section.changed }"
              >
                <header>
                  <h3>{{ section.label }}</h3>
                  <span>{{ section.changed ? '已修改' : '一致' }}</span>
                </header>
                <div class="career-compare-columns">
                  <div>
                    <small>基准版本</small>
                    <p>{{ section.before || '无内容' }}</p>
                  </div>
                  <div>
                    <small>当前版本</small>
                    <p>{{ section.after || '无内容' }}</p>
                  </div>
                </div>
              </section>
            </div>
          </div>

          <footer class="career-sheet-footer">
            <span>恢复会创建新版本，不覆盖历史记录。</span>
            <div>
              <button class="career-button ghost" type="button" @click="emit('close')">关闭</button>
              <button
                class="career-button primary"
                type="button"
                :disabled="!before || !after || before.id === after.id"
                @click="before && emit('restore', before)"
              >
                <History :size="15" />
                恢复基准版本
              </button>
            </div>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { ArrowRight, GitCompareArrows, History, X } from 'lucide-vue-next';
import type { CareerResumeVersion } from '@yan-zhi/shared';
import { diffResumeVersions } from './career-resume-diff';

const props = defineProps<{
  open: boolean;
  versions: readonly CareerResumeVersion[];
  initialVersionId?: string;
}>();
const emit = defineEmits<{
  close: [];
  restore: [version: CareerResumeVersion];
}>();
const beforeId = ref('');
const afterId = ref('');
const sheetRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLButtonElement | null>(null);
let lastFocusedElement: HTMLElement | null = null;

const before = computed(() => props.versions.find((item) => item.id === beforeId.value) || null);
const after = computed(() => props.versions.find((item) => item.id === afterId.value) || null);
const diff = computed(() => before.value && after.value
  ? diffResumeVersions(before.value, after.value)
  : { changed: false, changedLines: 0, addedClaims: [], removedClaims: [], sections: [] });

function resetSelection(): void {
  const selected = props.versions.find((item) => item.id === props.initialVersionId) || props.versions[0];
  const sameJob = props.versions.filter((item) => item.jobId === selected?.jobId);
  beforeId.value = sameJob[1]?.id || sameJob[0]?.id || selected?.id || '';
  afterId.value = sameJob[0]?.id || selected?.id || '';
}

function versionLabel(version: CareerResumeVersion): string {
  return `${version.company} · ${new Date(version.createdAt).toLocaleDateString('zh-CN')} · ${version.id.slice(-6)}`;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
    return;
  }
  if (event.key !== 'Tab' || !sheetRef.value) return;
  const focusable = [...sheetRef.value.querySelectorAll<HTMLElement>(
    'button:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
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
  () => [props.open, props.initialVersionId, props.versions.length] as const,
  async ([open]) => {
    const app = document.querySelector<HTMLElement>('.app-shell');
    if (open) {
      lastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      resetSelection();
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

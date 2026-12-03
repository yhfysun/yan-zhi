<template>
  <Teleport to="body">
    <Transition name="career-sheet">
      <div v-if="open" class="career-sheet-mask" @mousedown.self="requestClose">
        <section
          ref="sheetRef"
          class="career-sheet career-resume-sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby="career-resume-title"
        >
          <header class="career-sheet-head">
            <div>
              <p>{{ job.company }} · 岗位定制</p>
              <h2 id="career-resume-title">定制简历</h2>
            </div>
            <button ref="closeRef" class="career-icon-button" type="button" aria-label="关闭定制简历" @click="requestClose">
              <X :size="20" />
            </button>
          </header>

          <div class="career-resume-steps" aria-label="定制简历步骤">
            <div
              v-for="(label, index) in steps"
              :key="label"
              :class="{ active: step === index + 1, done: step > index + 1 }"
            >
              <span>{{ step > index + 1 ? '✓' : index + 1 }}</span>
              <em>{{ label }}</em>
            </div>
          </div>

          <div class="career-sheet-body">
            <section v-if="step === 1" class="career-resume-stage" aria-labelledby="career-resume-step1">
              <div class="career-stage-intro">
                <h3 id="career-resume-step1">选择可以写进简历的真实证据</h3>
                <p>只改写选中的经历，不补写数字、职级或职责。缺少依据的证据不会被加入草稿。</p>
              </div>
              <label v-for="item in job.evidence" :key="item.id" class="career-evidence-choice" :class="{ disabled: item.strength === 'missing' }">
                <input
                  v-model="selectedEvidenceIds"
                  type="checkbox"
                  :value="item.id"
                  :disabled="item.strength === 'missing'"
                />
                <span>
                  <strong>{{ item.title }} <small>{{ item.id }}</small></strong>
                  <em>{{ item.detail }}</em>
                </span>
                <b :class="item.strength">{{ strengthLabel(item.strength) }}</b>
              </label>
            </section>

            <section v-else-if="step === 2" class="career-resume-stage" aria-labelledby="career-resume-step2">
              <div class="career-stage-intro">
                <h3 id="career-resume-step2">编辑定制简历</h3>
                <p>可以直接修改措辞。黄色标记的句子来自已选证据，保存前会再次核对。</p>
              </div>
              <div class="career-resume-editor">
                <label>
                  <span>简历标题</span>
                  <input v-model="draft.headline" type="text" maxlength="60" />
                </label>
                <label>
                  <span>个人概述</span>
                  <textarea v-model="draft.summary" rows="4" maxlength="260"></textarea>
                  <small>{{ draft.summary.length }}/260</small>
                </label>
                <div class="career-editor-bullets">
                  <div v-for="bullet in draft.bullets" :key="bullet.id" class="career-editor-bullet">
                    <label>
                      <span>经历要点 <em v-for="claim in bullet.claimIds" :key="claim">{{ claim }}</em></span>
                      <textarea v-model="bullet.text" rows="3"></textarea>
                    </label>
                    <button type="button" aria-label="移除这条经历要点" @click="removeBullet(bullet.id)">
                      <Trash2 :size="15" />
                    </button>
                  </div>
                </div>
                <button class="career-button ghost" type="button" @click="regenerateDraft">
                  <RefreshCcw :size="15" />
                  从已选证据重新生成
                </button>
              </div>
            </section>

            <section v-else class="career-resume-stage" aria-labelledby="career-resume-step3">
              <div class="career-stage-intro">
                <h3 id="career-resume-step3">事实核验</h3>
                <p>这份简历只包含你选中的履历证据。保存后可在“简历资产”中继续查看和复用。</p>
              </div>
              <div class="career-verification-box">
                <CheckCircle2 :size="18" />
                <div>
                  <strong>{{ draft.bullets.length }} 条经历要点已绑定真实证据</strong>
                  <span>共 {{ claimCount }} 条证据引用，没有新增未核验事实。</span>
                </div>
              </div>
              <div class="career-resume-preview">
                <header>
                  <strong>{{ draft.headline }}</strong>
                  <span>{{ job.company }} · {{ job.title }}</span>
                </header>
                <p>{{ draft.summary }}</p>
                <ul>
                  <li v-for="bullet in draft.bullets" :key="bullet.id">
                    {{ bullet.text }}
                    <small>{{ bullet.claimIds.join(' · ') }}</small>
                  </li>
                </ul>
                <div v-if="draft.omitted.length" class="career-omitted">
                  <strong>未写入的待补内容</strong>
                  <span v-for="item in draft.omitted" :key="item">{{ item }}</span>
                </div>
              </div>
            </section>
          </div>

          <footer class="career-sheet-footer">
            <span>不自动投递 · 不自动发送</span>
            <div>
              <button v-if="step > 1" class="career-button ghost" type="button" @click="step -= 1">上一步</button>
              <button v-if="step < 3" class="career-button primary" type="button" :disabled="!canContinue" @click="nextStep">
                {{ step === 1 ? '生成定制简历' : '核验简历' }}
              </button>
              <template v-else>
                <button
                  class="career-button ghost"
                  type="button"
                  title="导出 Markdown 简历"
                  aria-label="导出 Markdown 简历"
                  @click="exportMarkdown"
                >
                  <Download :size="16" />
                  导出
                </button>
                <button class="career-button primary" type="button" @click="save">
                  <Save :size="16" />
                  保存简历版本
                </button>
              </template>
            </div>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { CheckCircle2, Download, RefreshCcw, Save, Trash2, X } from 'lucide-vue-next';
import type { CareerEvidence, CareerJob, CareerResumeDraft, CareerResumeVersion } from './career-types';
import { buildTailoredResume } from './career-model';

const props = defineProps<{
  job: CareerJob;
  open: boolean;
  initialVersion?: CareerResumeVersion | null;
}>();
const emit = defineEmits<{ close: []; save: [draft: CareerResumeDraft] }>();

const steps = ['选证据', '编辑简历', '核验保存'];
const step = ref(1);
const selectedEvidenceIds = ref<string[]>([]);
const draft = ref<CareerResumeDraft>(buildTailoredResume(props.job, []));
const sheetRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLButtonElement | null>(null);
let lastFocusedElement: HTMLElement | null = null;

const selectedEvidence = computed(() =>
  props.job.evidence.filter((item) => selectedEvidenceIds.value.includes(item.id)),
);
const claimCount = computed(() =>
  draft.value.bullets.reduce((sum, bullet) => sum + bullet.claimIds.length, 0),
);
const canContinue = computed(() =>
  step.value === 1
    ? selectedEvidence.value.some((item) => item.strength !== 'missing')
    : draft.value.headline.trim().length > 0 && draft.value.bullets.some((item) => item.text.trim()),
);

function reset(): void {
  if (props.initialVersion) {
    selectedEvidenceIds.value = [...new Set(props.initialVersion.bullets.flatMap((item) => item.claimIds))];
    draft.value = {
      jobId: props.initialVersion.jobId,
      company: props.initialVersion.company,
      title: props.initialVersion.jobTitle,
      headline: props.initialVersion.headline,
      summary: props.initialVersion.summary,
      bullets: props.initialVersion.bullets.map((item) => ({ ...item })),
      omitted: [],
    };
    step.value = 3;
    return;
  }
  step.value = 1;
  selectedEvidenceIds.value = props.job.evidence
    .filter((item) => item.strength !== 'missing')
    .map((item) => item.id);
  draft.value = buildTailoredResume(props.job, selectedEvidence.value);
}

function nextStep(): void {
  if (!canContinue.value) return;
  if (step.value === 1) {
    regenerateDraft();
    step.value = 2;
    return;
  }
  step.value = 3;
}

function regenerateDraft(): void {
  const previousTexts = new Map(draft.value.bullets.map((item) => [item.id, item.text]));
  const next = buildTailoredResume(props.job, selectedEvidence.value);
  draft.value = {
    ...next,
    bullets: next.bullets.map((item) => ({
      ...item,
      text: previousTexts.get(item.id) || item.text,
    })),
  };
}

function removeBullet(id: string): void {
  draft.value.bullets = draft.value.bullets.filter((item) => item.id !== id);
}

function requestClose(): void {
  emit('close');
}

function save(): void {
  emit('save', {
    ...draft.value,
    headline: draft.value.headline.trim(),
    summary: draft.value.summary.trim(),
    bullets: draft.value.bullets.filter((item) => item.text.trim()).map((item) => ({ ...item, text: item.text.trim() })),
  });
}

function exportMarkdown(): void {
  const lines = [
    `# ${draft.value.headline}`,
    '',
    `> ${draft.value.company} · ${draft.value.title}`,
    '',
    draft.value.summary,
    '',
    '## 岗位相关经历',
    '',
    ...draft.value.bullets.map((item) => `- ${item.text}（${item.claimIds.join(' / ')}）`),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `定制简历-${draft.value.company}-${jobTitleSlug(draft.value.title)}.md`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function jobTitleSlug(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, '_').slice(0, 40);
}

function strengthLabel(value: CareerEvidence['strength']): string {
  if (value === 'strong') return '强证据';
  if (value === 'partial') return '部分证据';
  return '待补';
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    requestClose();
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
  () => [props.open, props.job.id, props.initialVersion?.id] as const,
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

<template>
  <Teleport to="body">
    <Transition name="career-sheet">
      <div v-if="open" class="career-sheet-mask" @mousedown.self="emit('close')">
        <section
          ref="sheetRef"
          class="career-sheet career-application-sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby="career-application-title"
        >
          <header class="career-sheet-head">
            <div>
              <p>{{ job?.company || '当前岗位' }} · 申请材料</p>
              <h2 id="career-application-title">求职信与邮件草稿</h2>
            </div>
            <button ref="closeRef" class="career-icon-button" type="button" aria-label="关闭申请材料" @click="emit('close')">
              <X :size="20" />
            </button>
          </header>

          <div class="career-application-toolbar">
            <div class="career-application-kinds" role="tablist" aria-label="材料类型">
              <button
                v-for="item in kinds"
                :key="item.key"
                type="button"
                role="tab"
                :aria-selected="kind === item.key"
                :class="{ active: kind === item.key }"
                @click="switchKind(item.key)"
              >
                <component :is="item.icon" :size="15" />
                {{ item.label }}
              </button>
            </div>
            <div class="career-application-actions">
              <button class="career-button small ghost" type="button" :disabled="working" @click="loadTemplate">
                <Wand2 :size="14" />
                模板草稿
              </button>
              <button class="career-button small" type="button" :disabled="working" @click="generateAi">
                <Sparkles :size="14" />
                AI 起草
              </button>
              <button class="career-button small ghost" type="button" :disabled="!content.trim()" @click="exportMarkdown">
                <FileText :size="14" />
                MD
              </button>
              <button class="career-button small ghost" type="button" :disabled="!content.trim()" @click="exportDocx">
                <FileType2 :size="14" />
                DOCX
              </button>
              <button class="career-button small ghost" type="button" :disabled="!content.trim()" @click="exportPdf">
                <FileDown :size="14" />
                PDF
              </button>
            </div>
          </div>

          <div class="career-sheet-body career-application-body">
            <section class="career-application-editor" aria-label="申请材料编辑区">
              <label v-if="kind === 'email'">
                <span>邮件主题</span>
                <input v-model="subject" type="text" maxlength="300" />
              </label>
              <label>
                <span>正文草稿</span>
                <textarea v-model="content" rows="14" maxlength="12000" />
                <small>{{ content.length }}/12000</small>
              </label>
              <p class="career-application-boundary">
                <ShieldCheck :size="14" />
                不自动发送、不自动投递；复制后由你在邮箱或招聘平台确认。
              </p>
            </section>

            <aside class="career-application-side">
              <section>
                <header>
                  <h3>引用履历证据</h3>
                  <span>{{ selectedClaimIds.length }} 条</span>
                </header>
                <label
                  v-for="claim in selectableClaims"
                  :key="claim.id"
                  class="career-application-claim"
                >
                  <input v-model="selectedClaimIds" type="checkbox" :value="claim.id" />
                  <span>
                    <strong>{{ claim.title }}</strong>
                    <small>{{ claim.detail }}</small>
                  </span>
                </label>
                <p v-if="!selectableClaims.length" class="career-empty-inline">
                  还没有可用于此类材料的履历证据。
                </p>
              </section>

              <section class="career-application-check" :class="{ passed: verification.passed }">
                <header>
                  <component :is="verification.passed ? ShieldCheck : AlertTriangle" :size="17" />
                  <div>
                    <h3>{{ verification.passed ? '事实核验通过' : '保存前需要修正' }}</h3>
                    <p>检查数字、职责强度与引用证据。</p>
                  </div>
                </header>
                <ul v-if="verification.issues.length">
                  <li v-for="issue in verification.issues.slice(0, 6)" :key="`${issue.field}-${issue.code}-${issue.message}`">
                    {{ issue.message }}
                  </li>
                </ul>
                <p v-else>
                  已检查 {{ verification.checkedFacts.length }} 个数字或能力事实。
                </p>
              </section>
            </aside>
          </div>

          <footer class="career-sheet-footer">
            <span>{{ verification.passed ? '事实核验通过，可保存草稿' : '高风险事实未通过，仍可保存为待修正草稿' }}</span>
            <div>
              <button class="career-button ghost" type="button" :disabled="!content.trim()" @click="copyDraft">
                <Copy :size="15" />
                复制草稿
              </button>
              <button class="career-button primary" type="button" :disabled="working || !content.trim()" @click="saveDraft">
                <Save :size="15" />
                保存草稿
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
import {
  AlertTriangle,
  Copy,
  FileDown,
  FileText,
  FileType2,
  Mail,
  Save,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from 'lucide-vue-next';
import type {
  CareerApplicationDraft,
  CareerApplicationKind,
  CareerClaim,
  CareerJob,
} from '@yan-zhi/shared';
import { verifyCareerFacts } from '@yan-zhi/shared';
import { api, API_BASE, buildRequestHeaders } from '../../api/client';
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';

const props = defineProps<{
  open: boolean;
  job: CareerJob | null;
  claims: readonly CareerClaim[];
  drafts: readonly CareerApplicationDraft[];
  skills?: readonly string[];
}>();
const emit = defineEmits<{
  close: [];
  saved: [draft: CareerApplicationDraft];
}>();

const kinds = [
  { key: 'cover' as const, label: '求职信', icon: Mail },
  { key: 'email' as const, label: '申请邮件', icon: Mail },
];
const kind = ref<CareerApplicationKind>('cover');
const subject = ref('');
const content = ref('');
const selectedClaimIds = ref<string[]>([]);
const working = ref(false);
const sheetRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLButtonElement | null>(null);
let lastFocusedElement: HTMLElement | null = null;

const selectableClaims = computed(() => props.claims.filter((claim) => (
  claim.allowedIn.includes(kind.value === 'email' ? 'email' : 'cover')
  && claim.strength !== 'missing'
)));
const verification = computed(() => verifyCareerFacts({
  summary: content.value,
  bullets: [{
    id: 'application-body',
    text: content.value,
    claimIds: selectedClaimIds.value,
  }],
}, props.claims, props.skills || []));

function existingDraft(): CareerApplicationDraft | null {
  if (!props.job) return null;
  return props.drafts.find((item) => item.jobId === props.job?.id && item.kind === kind.value) || null;
}

function applyDraft(draft: Partial<CareerApplicationDraft>): void {
  subject.value = String(draft.subject || '');
  content.value = String(draft.content || '');
  selectedClaimIds.value = Array.isArray(draft.claimIds) ? [...draft.claimIds] : [];
}

async function reset(): Promise<void> {
  const draft = existingDraft();
  if (draft) {
    applyDraft(draft);
    return;
  }
  await loadTemplate();
}

async function switchKind(next: CareerApplicationKind): Promise<void> {
  if (kind.value === next) return;
  kind.value = next;
  await reset();
}

async function loadTemplate(): Promise<void> {
  if (!props.job || working.value) return;
  working.value = true;
  try {
    const result = await api.post<CareerApplicationDraft>('/plugin/career-mode/applications/template', {
      jobId: props.job.id,
      kind: kind.value,
    });
    if (!('error' in result)) applyDraft(result.data);
  } finally {
    working.value = false;
  }
}

function selectDefaultClaims(): void {
  if (selectedClaimIds.value.length) return;
  selectedClaimIds.value = selectableClaims.value.slice(0, 4).map((claim) => claim.id);
}

async function generateAi(): Promise<void> {
  if (!props.job || working.value) return;
  selectDefaultClaims();
  if (!selectedClaimIds.value.length) return;
  if (!window.confirm('AI 起草会把当前岗位和选中的履历证据发送到你配置的模型。继续生成草稿？')) return;
  working.value = true;
  try {
    const result = await api.post<CareerApplicationDraft>('/plugin/career-mode/applications/generate', {
      jobId: props.job.id,
      kind: kind.value,
      claimIds: selectedClaimIds.value,
      consent: true,
    });
    if ('error' in result) {
      window.alert(result.error);
      return;
    }
    applyDraft(result.data);
    emit('saved', result.data);
  } finally {
    working.value = false;
  }
}

async function saveDraft(): Promise<void> {
  if (!props.job || working.value) return;
  working.value = true;
  try {
    const result = await api.post<CareerApplicationDraft>('/plugin/career-mode/applications', {
      ...(existingDraft()?.id ? { id: existingDraft()?.id } : {}),
      jobId: props.job.id,
      company: props.job.company,
      jobTitle: props.job.title,
      kind: kind.value,
      subject: subject.value,
      content: content.value,
      claimIds: selectedClaimIds.value,
    });
    if ('error' in result) {
      window.alert(result.error);
      return;
    }
    emit('saved', result.data);
    emit('close');
  } finally {
    working.value = false;
  }
}

async function copyDraft(): Promise<void> {
  const body = kind.value === 'email' && subject.value
    ? `主题：${subject.value}\n\n${content.value}`
    : content.value;
  await navigator.clipboard?.writeText(body);
}

function exportBasename(): string {
  const label = kind.value === 'email' ? '申请邮件' : '求职信';
  return `${props.job?.company || '求职'}-${label}`.replace(/[\\/:*?"<>|]/g, '-');
}

function exportMarkdown(): void {
  if (!content.value.trim()) return;
  const lines = [
    `# ${kind.value === 'email' ? '申请邮件' : '求职信'}`,
    '',
    `> ${props.job?.company || ''} · ${props.job?.title || ''}`,
    '',
    ...(kind.value === 'email' && subject.value ? [`**主题：** ${subject.value}`, ''] : []),
    content.value,
    '',
    '---',
    '由言智求职工作台生成，发送前请核验事实。',
  ];
  downloadBlob(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }), `${exportBasename()}.md`);
}

async function exportDocx(): Promise<void> {
  if (!content.value.trim()) return;
  const children: Paragraph[] = [
    new Paragraph({
      text: kind.value === 'email' ? '申请邮件' : '求职信',
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.LEFT,
    }),
    new Paragraph({
      children: [new TextRun({
        text: `${props.job?.company || ''} · ${props.job?.title || ''}`,
        color: '475569',
      })],
      spacing: { after: 180 },
    }),
    ...(kind.value === 'email' && subject.value
      ? [new Paragraph({ children: [new TextRun({ text: `主题：${subject.value}`, bold: true })] })]
      : []),
    ...content.value.split(/\n/).map((line) => new Paragraph({
      text: line,
      spacing: { after: line.trim() ? 80 : 0 },
    })),
    new Paragraph({
      children: [new TextRun({ text: '由言智求职工作台生成，发送前请核验事实。', color: '64748B', size: 18 })],
      spacing: { before: 260 },
    }),
  ];
  const doc = new Document({ sections: [{ properties: {}, children }] });
  downloadBlob(await Packer.toBlob(doc), `${exportBasename()}.docx`);
}

async function exportPdf(): Promise<void> {
  if (!content.value.trim()) return;
  try {
    const response = await fetch(`${API_BASE}/plugin/career-mode/applications/export/pdf`, {
      method: 'POST',
      headers: buildRequestHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        company: props.job?.company || '',
        jobTitle: props.job?.title || '',
        kind: kind.value,
        subject: subject.value,
        content: content.value,
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    downloadBlob(await response.blob(), `${exportBasename()}.pdf`);
  } catch (error) {
    window.alert(`PDF 导出失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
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
  () => [props.open, props.job?.id] as const,
  async ([open]) => {
    const app = document.querySelector<HTMLElement>('.app-shell');
    if (open) {
      lastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      kind.value = 'cover';
      selectDefaultClaims();
      await reset();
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

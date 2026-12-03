<template>
  <div class="career-vault-layout">
    <section class="career-panel career-vault-main">
      <header class="career-panel-head">
        <div>
          <h2>主简历与证据账本</h2>
          <p>所有定制版本都必须回到主简历和可核验证据。</p>
        </div>
        <div class="career-panel-actions">
          <span class="career-good-chip">{{ verifiedCount }} / {{ totalEvidence }} 已核验</span>
          <button class="career-button small" type="button" @click="resumeInput?.click()">
            <Upload :size="14" />
            导入主简历
          </button>
          <button class="career-button small" type="button" @click="$emit('add-claim')">
            <Plus :size="14" />
            新增证据
          </button>
          <button class="career-button small" type="button" @click="$emit('new-application')">
            <MailPlus :size="14" />
            申请材料
          </button>
        </div>
        <input
          ref="resumeInput"
          class="sr-only"
          type="file"
          accept=".pdf,.docx,.md,.markdown,.txt"
          @change="onResumeFile"
        />
      </header>
      <div class="career-panel-body">
        <div class="career-master-resume">
          <span><FileText :size="21" /></span>
          <div>
            <strong>{{ masterResumeTitle }}</strong>
            <small>{{ masterResumeMeta }}</small>
          </div>
          <button class="career-button small" type="button" @click="$emit('edit-master')">查看来源</button>
        </div>
        <p class="career-vault-note">
          主简历保留真实职级、团队范围、技术栈和结果数字。生成定制版本时只允许改写顺序与表达，不新增事实。
        </p>
        <div class="career-vault-table" role="table" aria-label="履历证据">
          <div class="head" role="row">
            <span role="columnheader">经历</span>
            <span role="columnheader">可复用证据</span>
            <span role="columnheader">核验</span>
            <span role="columnheader">最近使用</span>
          </div>
          <button
            v-for="item in evidenceRows"
            :key="item.id"
            type="button"
            class="row"
            role="row"
            :aria-label="`编辑证据 ${item.title}`"
            @click="$emit('edit-claim', item.claim)"
          >
            <span><strong>{{ item.title }}</strong><small>{{ item.period }}</small></span>
            <span>{{ item.detail }}</span>
            <span><em :class="item.state">{{ item.state === 'complete' ? '证据完整' : '待补 1 项' }}</em></span>
            <span>{{ item.used }}</span>
          </button>
          <div v-if="!evidenceRows.length" class="career-empty compact">
            <FilePenLine :size="22" />
            <strong>还没有履历证据</strong>
            <span>先添加真实经历，再为岗位生成定制简历。</span>
          </div>
        </div>
      </div>
    </section>

    <aside class="career-vault-side">
      <section class="career-panel">
        <header class="career-panel-head">
          <div>
            <h2>简历版本</h2>
            <p>{{ versions.length }} 个定制版本</p>
          </div>
        </header>
        <div class="career-version-list">
          <article v-for="version in versions" :key="version.id" class="career-version-row">
            <span><FileCheck2 :size="18" /></span>
            <div>
              <strong>{{ version.company }} · {{ version.jobTitle }}</strong>
              <small>
                {{ formatDate(version.createdAt) }} · {{ version.bullets.length }} 条证据要点
                <em v-if="version.restoredFromVersionId">· 已恢复</em>
              </small>
            </div>
            <div class="career-version-actions">
              <button type="button" aria-label="对比简历版本" @click="$emit('compare-version', version)">
                <GitCompareArrows :size="16" />
              </button>
              <button type="button" aria-label="查看简历版本" @click="$emit('open-version', version)">
                <ChevronRight :size="17" />
              </button>
            </div>
          </article>
          <div v-if="!versions.length" class="career-empty compact">
            <FilePenLine :size="22" />
            <strong>还没有定制简历</strong>
            <span>从职位详情开始制作第一份。</span>
          </div>
        </div>
      </section>
      <section class="career-panel">
        <header class="career-panel-head">
          <div>
            <h2>申请材料</h2>
            <p>{{ applications.length }} 份求职信与邮件草稿</p>
          </div>
          <button class="career-button small ghost" type="button" @click="$emit('new-application')">
            <MailPlus :size="14" />
            新建
          </button>
        </header>
        <div class="career-version-list">
          <button
            v-for="draft in applications"
            :key="draft.id"
            type="button"
            class="career-application-row"
            @click="$emit('open-application', draft)"
          >
            <Mail :size="17" />
            <span>
              <strong>{{ draft.company }} · {{ draft.kind === 'email' ? '申请邮件' : '求职信' }}</strong>
              <small>{{ formatDate(draft.updatedAt) }} · {{ draft.status === 'verified' ? '事实核验通过' : '待修正草稿' }}</small>
            </span>
            <ChevronRight :size="16" />
          </button>
          <div v-if="!applications.length" class="career-empty compact">
            <MailPlus :size="22" />
            <strong>还没有申请材料</strong>
            <span>从当前岗位生成求职信或邮件草稿。</span>
          </div>
        </div>
      </section>
      <section class="career-panel career-vault-quality">
        <header class="career-panel-head">
          <div>
            <h2>材料质量</h2>
            <p>当前主简历的可投递性。</p>
          </div>
        </header>
        <div class="career-panel-body">
          <div class="career-quality-score"><strong>{{ qualityScore }}</strong><span>证据完整度 / 100</span></div>
          <div class="career-quality-list">
            <div><CheckCircle2 :size="15" />{{ verifiedCount }} 条强证据可用于材料生成。</div>
            <div><CheckCircle2 :size="15" />{{ totalEvidence }} 条证据已声明允许使用场景。</div>
            <div v-if="partialCount" class="warn">
              <AlertTriangle :size="15" />{{ partialCount }} 条证据仍需补充来源或结果。
            </div>
            <div v-if="!claims.length" class="warn">
              <AlertTriangle :size="15" />还没有证据，定制材料不会被导出。
            </div>
          </div>
        </div>
      </section>
    </aside>
  </div>
</template>

<script setup lang="ts">
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  FileCheck2,
  FilePenLine,
  FileText,
  GitCompareArrows,
  Mail,
  MailPlus,
  Plus,
  Upload,
} from 'lucide-vue-next';
import { computed, ref } from 'vue';
import type {
  CareerApplicationDraft,
  CareerClaim,
  CareerProfile,
  CareerResumeVersion,
} from '@yan-zhi/shared';

const props = defineProps<{
  versions: readonly CareerResumeVersion[];
  claims: readonly CareerClaim[];
  applications: readonly CareerApplicationDraft[];
  profile?: CareerProfile | null;
}>();
const emit = defineEmits<{
  'edit-master': [];
  'open-version': [version: CareerResumeVersion];
  'add-claim': [];
  'edit-claim': [claim: CareerClaim];
  'import-master-file': [file: File];
  'compare-version': [version: CareerResumeVersion];
  'new-application': [];
  'open-application': [draft: CareerApplicationDraft];
}>();
const resumeInput = ref<HTMLInputElement | null>(null);

function onResumeFile(event: Event): void {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (file) emit('import-master-file', file);
  (event.target as HTMLInputElement).value = '';
}

const evidenceRows = computed(() => props.claims.map((claim) => ({
  id: claim.id,
  claim,
  title: claim.title,
  period: claim.source,
  detail: claim.detail,
  state: claim.strength === 'strong' ? 'complete' : 'pending',
  used: claim.allowedIn.map((item) => ({
    resume: '简历',
    cover: '求职信',
    email: '邮件',
    interview: '面试',
  })[item]).join(' · '),
})));
const totalEvidence = computed(() => props.claims.length);
const verifiedCount = computed(() => props.claims.filter((claim) => claim.strength === 'strong').length);
const partialCount = computed(() => props.claims.filter((claim) => claim.strength !== 'strong').length);
const qualityScore = computed(() => Math.min(100, Math.round(
  totalEvidence.value
    ? (verifiedCount.value / totalEvidence.value) * 80 + Math.min(20, props.claims.length * 2)
    : 0,
)));
const masterResumeTitle = computed(() => props.profile?.headline || '尚未导入主简历');
const masterResumeMeta = computed(() => props.profile?.masterResumeText
  ? '主简历正文已保存 · 本地加密存储 · 可用于证据提取'
  : '需要先导入主简历，或手动添加可核验经历');

function formatDate(value: string | number): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
</script>

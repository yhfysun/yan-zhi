<template>
  <div class="career-page">
    <header class="career-page-head">
      <div>
        <div class="career-breadcrumb">求职工作台 <span>/</span> {{ currentTabLabel }}</div>
        <h1>{{ currentTabLabel }}</h1>
        <p>先判断是否值得投入，再为值得的岗位制作定制简历。</p>
      </div>
      <div class="career-head-actions">
        <CareerLeadSwitch />
        <button class="career-button" type="button" @click="importOpen = true">
          <Link2 :size="16" />
          导入 JD
        </button>
        <button class="career-button primary" type="button" @click="importOpen = true">
          <Plus :size="16" />
          添加岗位
        </button>
      </div>
    </header>

    <nav v-if="careerLead === 'human'" class="career-tabs" aria-label="求职工作台视图">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        :class="{ active: activeTab === tab.key }"
        :aria-current="activeTab === tab.key ? 'page' : undefined"
        @click="setTab(tab.key)"
      >
        <component :is="tab.icon" :size="16" />
        <span class="career-tab-label">{{ tab.label }}</span>
        <span class="career-tab-label-short">{{ tab.shortLabel }}</span>
        <span v-if="tab.key === 'jobs'" class="career-tab-count">{{ jobs.length }}</span>
      </button>
    </nav>

    <section
      v-if="careerLead === 'ai'"
      class="career-ai-workspace"
      aria-label="AI 求职协作"
    >
      <aside class="career-ai-context">
        <div class="career-ai-context-head">
          <span class="career-ai-mark"><Sparkles :size="18" /></span>
          <div>
            <h2>当前岗位上下文</h2>
            <p>AI 只基于当前岗位、主简历和已核验证据工作。</p>
          </div>
          <button class="career-profile-edit" type="button" aria-label="编辑求职偏好" @click="profileOpen = true">
            <Settings2 :size="15" />
            偏好
          </button>
        </div>
        <label class="career-ai-job-select">
          <span>协作岗位</span>
          <select v-model="selectedJobId">
            <option v-for="job in jobs" :key="job.id" :value="job.id">
              {{ job.company }} · {{ job.title }}
            </option>
          </select>
        </label>
        <article v-if="selectedJob" class="career-ai-job-card">
          <div>
            <span class="career-ai-score">{{ selectedJob.score }}</span>
            <span :class="`band-${careerBand(selectedJob.score).toLowerCase()}`">{{ careerBand(selectedJob.score) }}</span>
          </div>
          <strong>{{ selectedJob.title }}</strong>
          <p>{{ selectedJob.summary }}</p>
          <ul>
            <li><span>门槛</span><b>{{ selectedJob.gates.filter((gate) => gate.pass).length }}/{{ selectedJob.gates.length }} 通过</b></li>
            <li><span>强证据</span><b>{{ selectedJob.requirements.filter((item) => item.strength === 'strong').length }} 条</b></li>
            <li><span>待补缺口</span><b>{{ selectedJob.requirements.filter((item) => item.strength !== 'strong').length }} 项</b></li>
          </ul>
        </article>
        <div class="career-ai-prompts" aria-label="AI 快捷任务">
          <button
            v-for="prompt in careerAiPrompts"
            :key="prompt.label"
            type="button"
            @click="sendCareerPrompt(prompt.prompt)"
          >
            <span>{{ prompt.label }}</span>
            <small>{{ prompt.detail }}</small>
            <ChevronRight :size="15" />
          </button>
        </div>
        <p class="career-ai-boundary">
          <ShieldCheck :size="14" />
          AI 生成内容保持草稿态，投递、发信和最终确认由你完成。
        </p>
      </aside>

      <section class="career-ai-chat" aria-labelledby="career-ai-chat-title">
        <header>
          <div>
            <h2 id="career-ai-chat-title">AI 求职搭档</h2>
            <p>先判断，再核证，最后写材料。</p>
          </div>
          <span class="career-good-chip">当前证据已加载</span>
        </header>
        <div class="career-ai-messages">
          <ChatMessageList>
            <template #welcome>
              <div class="career-ai-welcome">
                <span><Sparkles :size="22" /></span>
                <h3>今天先处理哪个求职动作？</h3>
                <p>我会围绕“{{ selectedJob?.company }} · {{ selectedJob?.title }}”检查硬门槛、匹配证据和定制简历。</p>
                <div>
                  <button
                    v-for="prompt in careerAiPrompts.slice(0, 3)"
                    :key="prompt.label"
                    type="button"
                    @click="sendCareerPrompt(prompt.prompt)"
                  >
                    {{ prompt.label }}
                  </button>
                </div>
              </div>
            </template>
          </ChatMessageList>
        </div>
        <div class="career-ai-composer">
          <ChatInputArea ref="careerAiInput" />
        </div>
      </section>
    </section>

    <template v-else-if="activeTab === 'jobs'">
      <section class="career-metrics" aria-label="求职概览">
        <div><span>已评估</span><strong>{{ jobs.length }}</strong><small>本周 +{{ Math.max(0, jobs.length - 2) }}</small></div>
        <div><span>高匹配</span><strong>{{ highMatchCount }}</strong><small>A / B 级</small></div>
        <div><span>待补证据</span><strong>{{ evidenceGapCount }}</strong><small>影响决策</small></div>
        <div><span>已投递</span><strong>{{ appliedCount }}</strong><small>目标 6</small></div>
        <div><span>面试中</span><strong>{{ interviewCount }}</strong><small>{{ interviewCount ? '继续准备' : '暂无' }}</small></div>
      </section>

      <div class="career-workspace">
        <CareerJobList
          :jobs="filteredJobs"
          :all-jobs="jobs"
          :selected-id="selectedJobId"
          :filter="filter"
          :query="query"
          @select="selectJob"
          @update:filter="filter = $event"
          @update:query="query = $event"
        />

        <button
          v-if="showDetail"
          class="career-detail-backdrop"
          type="button"
          aria-label="关闭职位详情"
          @click="showDetail = false"
        ></button>
        <div v-if="selectedJob" class="career-detail-shell" :class="{ open: showDetail }">
          <CareerJobDetail
            :job="selectedJob"
            @close="showDetail = false"
            @tailor="openResumeStudio(selectedJob)"
            @skip="skipJob(selectedJob.id)"
            @evaluate="evaluateJob(selectedJob.id)"
            @mark-applied="markJobApplied(selectedJob.id)"
          />
        </div>
      </div>
    </template>

    <CareerResumeVault
      v-else-if="activeTab === 'resume'"
      :versions="resumeVersions"
      :claims="claims"
      @edit-master="toastMessage = '主简历来源与证据核对会在正式文件工作台打开。'"
      @open-version="previewResumeVersion"
      @add-claim="openClaimDialog()"
      @edit-claim="openClaimDialog"
    />
    <CareerStoryBank
      v-else-if="activeTab === 'stories'"
      :stories="stories"
      @reuse="reuseStory"
    />
    <CareerAnalytics
      v-else
      :jobs="jobs"
      @plan="toastMessage = '已生成 7 天补强计划，并加入求职待办。'"
    />

    <CareerResumeStudio
      v-if="studioJob"
      :job="studioJob"
      :initial-version="studioInitialVersion"
      :open="resumeStudioOpen"
      @close="resumeStudioOpen = false"
      @save="saveResumeVersion"
    />
    <CareerImportDialog
      :open="importOpen"
      @close="importOpen = false"
      @submit="addImportedJob"
    />
    <CareerProfileDialog
      :open="profileOpen"
      :profile="careerProfile"
      @close="profileOpen = false"
      @save="saveProfile"
    />
    <CareerClaimDialog
      :open="claimOpen"
      :claim="editingClaim"
      @close="claimOpen = false"
      @save="saveClaim"
    />
    <ChatDialogs v-if="careerLead === 'ai'" />

    <Transition name="career-toast">
      <div v-if="toastMessage" class="career-toast" role="status" aria-live="polite">
        <CheckCircle2 :size="16" />
        {{ toastMessage }}
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  BriefcaseBusiness,
  ChartNoAxesCombined,
  ChevronRight,
  CheckCircle2,
  FileBadge2,
  Link2,
  MessagesSquare,
  Plus,
  Settings2,
  ShieldCheck,
  Sparkles,
} from 'lucide-vue-next';
import CareerLeadSwitch from '../components/career/CareerLeadSwitch.vue';
import CareerJobList from '../components/career/CareerJobList.vue';
import CareerJobDetail from '../components/career/CareerJobDetail.vue';
import CareerResumeStudio from '../components/career/CareerResumeStudio.vue';
import CareerImportDialog from '../components/career/CareerImportDialog.vue';
import CareerProfileDialog from '../components/career/CareerProfileDialog.vue';
import CareerClaimDialog from '../components/career/CareerClaimDialog.vue';
import CareerResumeVault from '../components/career/CareerResumeVault.vue';
import CareerStoryBank from '../components/career/CareerStoryBank.vue';
import CareerAnalytics from '../components/career/CareerAnalytics.vue';
import { CAREER_JOBS, CAREER_STORIES, INITIAL_RESUME_VERSIONS } from '../components/career/career-data';
import { api } from '../api/client';
import {
  careerBand,
  createResumeVersion,
  filterCareerJobs,
  type CareerFilter,
} from '../components/career/career-model';
import type { CareerBootstrap, CareerClaim, CareerProfile } from '@yan-zhi/shared';
import type { CareerJob, CareerResumeDraft, CareerResumeVersion, CareerStory } from '../components/career/career-types';
import { leadOf, setLead } from '../stores/mode';
import '../components/career/career-workbench.css';

type CareerTab = 'jobs' | 'resume' | 'stories' | 'analytics';
const ChatMessageList = defineAsyncComponent(() => import('../components/chat/ChatMessageList.vue'));
const ChatInputArea = defineAsyncComponent(() => import('../components/chat/ChatInputArea.vue'));
const ChatDialogs = defineAsyncComponent(() => import('../components/chat/ChatDialogs.vue'));
const STORAGE_KEY = 'yz:career:workbench:v1';
const tabs = [
  { key: 'jobs' as const, label: '职位漏斗', shortLabel: '职位', icon: BriefcaseBusiness },
  { key: 'resume' as const, label: '简历资产', shortLabel: '简历', icon: FileBadge2 },
  { key: 'stories' as const, label: '面试故事', shortLabel: '故事', icon: MessagesSquare },
  { key: 'analytics' as const, label: '求职复盘', shortLabel: '复盘', icon: ChartNoAxesCombined },
];
const activeTab = ref<CareerTab>('jobs');
const filter = ref<CareerFilter>('all');
const query = ref('');
const jobs = ref<CareerJob[]>(structuredClone(CAREER_JOBS));
const stories = ref<CareerStory[]>(structuredClone(CAREER_STORIES));
const resumeVersions = ref<CareerResumeVersion[]>(structuredClone(INITIAL_RESUME_VERSIONS));
const claims = ref<CareerClaim[]>([]);
const careerProfile = ref<CareerProfile | null>(null);
const selectedJobId = ref(jobs.value[0]?.id || '');
const showDetail = ref(false);
const resumeStudioOpen = ref(false);
const studioJob = ref<CareerJob | null>(null);
const studioInitialVersion = ref<CareerResumeVersion | null>(null);
const importOpen = ref(false);
const profileOpen = ref(false);
const claimOpen = ref(false);
const editingClaim = ref<CareerClaim | null>(null);
const toastMessage = ref('');
const careerAiInput = ref<{
  fillInput: (text: string) => void;
  fillAndSend: (text: string) => Promise<void>;
} | null>(null);
let toastTimer = 0;

const currentTabLabel = computed(() => tabs.find((tab) => tab.key === activeTab.value)?.label || '求职工作台');
const careerLead = computed(() => leadOf('career'));
const filteredJobs = computed(() => filterCareerJobs(jobs.value, filter.value, query.value));
const selectedJob = computed(() => jobs.value.find((job) => job.id === selectedJobId.value) || jobs.value[0]);
const highMatchCount = computed(() => jobs.value.filter((job) => ['A', 'B'].includes(careerBand(job.score))).length);
const evidenceGapCount = computed(() => jobs.value.filter((job) => job.needsEvidence).length);
const appliedCount = computed(() => jobs.value.filter((job) => job.applied).length);
const interviewCount = computed(() => jobs.value.filter((job) => job.status === 'interview').length);
const careerAiPrompts = computed(() => {
  const job = selectedJob.value;
  const profile = careerProfile.value;
  const profileContext = profile
    ? `目标岗位：${profile.targetRoles.join('、') || '未设置'}；目标地点：${profile.locations.join('、') || '未设置'}；薪资底线：${profile.salaryFloor ?? '未设置'}${profile.currency === 'CNY_K' ? 'K' : ''}。`
    : '';
  const context = job
    ? `${profileContext} 岗位：${job.company} · ${job.title}；地点：${job.location} ${job.workMode}；薪资：${job.salary}；来源：${job.source}。`
    : `${profileContext} 当前还没有选中岗位。`;
  return [
    {
      label: '判断是否值得投',
      detail: '核验硬门槛、匹配证据和主要风险',
      prompt: `${context} 请先核验岗位和硬性门槛，再判断是否值得投入；逐条给出履历证据和缺口，不要用关键词凑分。`,
    },
    {
      label: '找证据缺口',
      detail: '定位低分要求和可补强材料',
      prompt: `${context} 请对照主简历证据账本，找出最影响决策的 3 个证据缺口，并给出可核验的补强动作。`,
    },
    {
      label: '起草定制简历',
      detail: '只改写真实经历，不新增事实',
      prompt: `${context} 请基于已核验的真实履历起草定制简历。只调整顺序和表达，不新增数字、职级、公司或职责；无法证明的内容标为待补。`,
    },
    {
      label: '准备面试追问',
      detail: '围绕风险与证据准备回答',
      prompt: `${context} 请根据岗位风险和证据缺口，准备 5 个可能的面试追问，并提示每个回答应引用哪段真实经历。`,
    },
  ];
});

function loadLocalState(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) throw new Error('no local career cache');
    const saved = JSON.parse(raw) as {
      jobs?: CareerJob[];
      resumeVersions?: CareerResumeVersion[];
      stories?: CareerStory[];
      profile?: CareerProfile | null;
      claims?: CareerClaim[];
      selectedJobId?: string;
    };
    if (Array.isArray(saved.jobs) && saved.jobs.length) jobs.value = saved.jobs;
    if (Array.isArray(saved.resumeVersions)) resumeVersions.value = saved.resumeVersions;
    if (Array.isArray(saved.stories) && saved.stories.length) stories.value = saved.stories;
    if (saved.profile) careerProfile.value = saved.profile;
    if (Array.isArray(saved.claims)) claims.value = saved.claims;
    if (saved.selectedJobId && jobs.value.some((job) => job.id === saved.selectedJobId)) {
      selectedJobId.value = saved.selectedJobId;
    }
  } catch {
    // Broken local state should not block the workbench; defaults remain usable.
  }
  careerProfile.value ||= {
    headline: '后端与 AI 应用平台工程师',
    targetRoles: ['高级后端工程师', 'AI 应用平台工程师'],
    locations: ['上海'],
    workModes: ['混合办公', '现场办公', '远程'],
    salaryFloor: 30,
    currency: 'CNY_K',
    skills: ['Java', 'Agent', '模型路由', '分布式系统'],
    exclusions: [],
    updatedAt: Date.now(),
  };
}

function applyBootstrap(data: CareerBootstrap): void {
  careerProfile.value = data.profile;
  jobs.value = Array.isArray(data.jobs) ? data.jobs : [];
  resumeVersions.value = Array.isArray(data.resumeVersions) ? data.resumeVersions : [];
  stories.value = Array.isArray(data.stories) ? data.stories : [];
  claims.value = Array.isArray(data.claims) ? data.claims : [];
  if (!jobs.value.some((job) => job.id === selectedJobId.value)) {
    selectedJobId.value = jobs.value[0]?.id || '';
  }
  persist();
}

async function loadState(): Promise<void> {
  try {
    const result = await api.get<CareerBootstrap>('/plugin/career-mode/bootstrap');
    if (!('error' in result) && result.data) {
      applyBootstrap(result.data);
      return;
    }
  } catch {
    // Offline/local mode is expected for the desktop bundle and mobile preview.
  }
  loadLocalState();
}

async function syncAndEvaluateJob(job: CareerJob): Promise<void> {
  try {
    const created = await api.post<CareerJob>('/plugin/career-mode/jobs', job);
    if ('error' in created) return;
    const evaluated = await api.post<CareerJob>(
      `/plugin/career-mode/jobs/${encodeURIComponent(created.data.id)}/evaluate`,
    );
    const next = 'error' in evaluated ? created.data : evaluated.data;
    const index = jobs.value.findIndex((item) => item.id === job.id);
    if (index >= 0) jobs.value[index] = next;
    if (selectedJobId.value === job.id) selectedJobId.value = next.id;
    persist();
  } catch {
    // Keep the local pending job when the backend or plugin is unavailable.
  }
}

function syncJobPatch(job: CareerJob): void {
  void api.patch<CareerJob>(`/plugin/career-mode/jobs/${encodeURIComponent(job.id)}`, {
    status: job.status,
    applied: job.applied,
  }).then((result) => {
    if ('error' in result) return;
    const index = jobs.value.findIndex((item) => item.id === result.data.id);
    if (index >= 0) jobs.value[index] = result.data;
  }).catch(() => {});
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      jobs: jobs.value,
      resumeVersions: resumeVersions.value,
      stories: stories.value,
      profile: careerProfile.value,
      claims: claims.value,
      selectedJobId: selectedJobId.value,
    }));
  } catch {
    // Storage can be unavailable in private browsing; the session still works in memory.
  }
}

function setTab(tab: CareerTab): void {
  activeTab.value = tab;
  showDetail.value = false;
}

function selectJob(id: string): void {
  selectedJobId.value = id;
  if (window.matchMedia('(max-width: 900px)').matches) showDetail.value = true;
  persist();
}

function openResumeStudio(job: CareerJob): void {
  const claimEvidence = claims.value
    .filter((claim) => claim.allowedIn.includes('resume'))
    .map((claim) => ({
    id: claim.id,
    title: claim.title,
    detail: claim.detail,
    strength: claim.strength,
    source: claim.source,
    }));
  studioJob.value = {
    ...job,
    evidence: [
      ...claimEvidence,
      ...job.evidence.filter((item) => !claimEvidence.some((claim) => claim.id === item.id)),
    ],
  };
  studioInitialVersion.value = null;
  resumeStudioOpen.value = true;
}

function saveResumeVersion(draft: CareerResumeDraft): void {
  const version = createResumeVersion(draft);
  resumeVersions.value = [version, ...resumeVersions.value];
  const job = jobs.value.find((item) => item.id === draft.jobId);
  if (job && job.status === 'review') job.status = 'prepare';
  resumeStudioOpen.value = false;
  showDetail.value = false;
  activeTab.value = 'resume';
  persist();
  void api.post<CareerResumeVersion>('/plugin/career-mode/resumes', version).then((result) => {
    if ('error' in result) return;
    const index = resumeVersions.value.findIndex((item) => item.id === result.data.id);
    if (index >= 0) resumeVersions.value[index] = result.data;
  }).catch(() => {});
  notify('定制简历已保存，可在简历资产中继续查看。');
}

function previewResumeVersion(version: CareerResumeVersion): void {
  const job = jobs.value.find((item) => item.id === version.jobId);
  if (job) {
    studioJob.value = job;
    studioInitialVersion.value = version;
    resumeStudioOpen.value = true;
  } else {
    notify(`已打开 ${version.company} 的定制简历版本。`);
  }
}

function skipJob(id: string): void {
  const job = jobs.value.find((item) => item.id === id);
  if (!job) return;
  job.status = 'skip';
  showDetail.value = false;
  persist();
  syncJobPatch(job);
  notify(`已记录“${job.company} · ${job.title}”为不适合。`);
}

function markJobApplied(id: string): void {
  const job = jobs.value.find((item) => item.id === id);
  if (!job) return;
  job.status = 'applied';
  job.applied = true;
  persist();
  syncJobPatch(job);
  notify(`已记录“${job.company} · ${job.title}”为已投递。`);
}

function evaluateJob(id: string): void {
  const job = jobs.value.find((item) => item.id === id);
  if (!job) return;
  void api.post<CareerJob>(`/plugin/career-mode/jobs/${encodeURIComponent(id)}/evaluate`).then((result) => {
    if ('error' in result) {
      notify(`评估失败：${result.error}`);
      return;
    }
    const index = jobs.value.findIndex((item) => item.id === id);
    if (index >= 0) jobs.value[index] = result.data;
    persist();
    notify('岗位已按当前求职偏好重新评估。');
  }).catch(() => notify('服务端暂不可用，保留当前本地评估。'));
}

function saveProfile(input: Partial<CareerProfile>): void {
  const previous = careerProfile.value;
  const fallback: CareerProfile = {
    headline: '',
    targetRoles: [],
    locations: [],
    workModes: [],
    salaryFloor: null,
    currency: 'CNY_K',
    skills: [],
    exclusions: [],
    updatedAt: Date.now(),
  };
  careerProfile.value = { ...(previous || fallback), ...input, updatedAt: Date.now() };
  persist();
  profileOpen.value = false;
  void api.put<CareerProfile>('/plugin/career-mode/profile', input).then((result) => {
    if ('error' in result) {
      notify(`偏好保存失败：${result.error}`);
      return;
    }
    careerProfile.value = result.data;
    persist();
    notify('求职偏好已保存。');
  }).catch(() => notify('服务端暂不可用，偏好仅保存在当前会话。'));
}

function openClaimDialog(claim?: CareerClaim): void {
  editingClaim.value = claim || null;
  claimOpen.value = true;
}

function saveClaim(input: Partial<CareerClaim>): void {
  const now = Date.now();
  const next: CareerClaim = {
    id: input.id || `claim-${now}`,
    title: String(input.title || '').trim(),
    detail: String(input.detail || '').trim(),
    source: String(input.source || '').trim(),
    strength: input.strength || 'strong',
    allowedIn: input.allowedIn?.length ? input.allowedIn : ['resume', 'cover', 'email', 'interview'],
    verifiedAt: input.verifiedAt || now,
    createdAt: input.createdAt || now,
    updatedAt: now,
  };
  const index = claims.value.findIndex((item) => item.id === next.id);
  if (index >= 0) claims.value[index] = next;
  else claims.value = [next, ...claims.value];
  claimOpen.value = false;
  editingClaim.value = null;
  persist();
  void api.post<CareerClaim>('/plugin/career-mode/claims', next).then((result) => {
    if ('error' in result) return;
    const serverIndex = claims.value.findIndex((item) => item.id === result.data.id);
    if (serverIndex >= 0) claims.value[serverIndex] = result.data;
    persist();
    notify('履历证据已保存。');
  }).catch(() => notify('服务端暂不可用，证据仅保存在本地。'));
}

async function addImportedJob(payload: { url: string; text: string; source: string }): Promise<void> {
  const firstLine = payload.text.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  let fromUrl = '';
  if (payload.url) {
    try {
      fromUrl = new URL(payload.url).hostname.replace(/^www\./, '');
    } catch {
      fromUrl = '';
    }
  }
  const id = `career-${Date.now()}`;
  const job: CareerJob = {
    id,
    company: fromUrl || '待核验公司',
    title: firstLine?.slice(0, 40) || '待解析岗位',
    location: '待核验',
    workMode: '待核验',
    salary: '待核验',
    level: '待核验',
    source: payload.source,
    verifiedAt: '刚刚导入',
    capturedAt: new Date().toISOString(),
    score: 0,
    confidence: 'low',
    recommendation: 'observe',
    summary: '岗位已加入待评估队列。先核验来源、硬性门槛和真实履历证据，再决定是否投入。',
    status: 'review',
    needsEvidence: true,
    applied: false,
    dimensions: [
      { label: '核心要求', score: 0 },
      { label: '证据强度', score: 0 },
      { label: '层级成长', score: 0 },
      { label: '领域迁移', score: 0 },
      { label: '薪酬方式', score: 0 },
      { label: '岗位可信度', score: 0 },
    ],
    gates: [
      { label: '来源核验', pass: false, detail: '等待读取公开页面或核对粘贴内容。' },
      { label: '岗位状态', pass: false, detail: '尚未核验是否仍在招聘。' },
    ],
    requirements: [],
    risks: [{ severity: 'medium', label: '尚未评估', detail: '需要先核验 JD 和岗位来源。' }],
    evidence: [],
  };
  jobs.value = [job, ...jobs.value];
  selectedJobId.value = id;
  filter.value = 'all';
  query.value = '';
  importOpen.value = false;
  persist();
  await syncAndEvaluateJob(job);
  notify('岗位已加入待评估队列，不会自动投递。');
  setLead('career', 'ai');
  await nextTick();
  const sourcePrompt = payload.url
    ? `请读取并核验这个公开岗位：${payload.url}。`
    : `请评估我刚粘贴的岗位 JD：\n${payload.text.slice(0, 6000)}`;
  await sendCareerPrompt(`${sourcePrompt}\n先核验来源、硬门槛和岗位状态，再对照主简历证据评分。不要自动投递。`);
}

function reuseStory(story: CareerStory): void {
  story.useCount += 1;
  void api.post<CareerStory>('/plugin/career-mode/stories', story).catch(() => {});
  notify(`“${story.title}”已关联到当前岗位的面试准备。`);
}

function notify(message: string): void {
  toastMessage.value = message;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { toastMessage.value = ''; }, 2800);
}

async function sendCareerPrompt(prompt: string): Promise<void> {
  for (let attempt = 0; attempt < 30 && !careerAiInput.value; attempt += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 50));
  }
  await careerAiInput.value?.fillAndSend(prompt);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && showDetail.value) showDetail.value = false;
}

watch([jobs, resumeVersions, selectedJobId], persist, { deep: true });
onMounted(() => {
  void loadState();
  document.addEventListener('keydown', onKeydown);
});
onBeforeUnmount(() => {
  window.clearTimeout(toastTimer);
  document.removeEventListener('keydown', onKeydown);
});
</script>

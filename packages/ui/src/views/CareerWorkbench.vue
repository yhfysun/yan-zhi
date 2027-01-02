<template>
  <div
    class="career-page"
    :class="{
      'is-importing': importOpen,
      'is-ai-workspace': careerLead === 'ai' && !importOpen,
      'is-discovery-view': discoveryViewActive,
    }"
  >

    <template v-if="!importOpen">
    <CareerReminderBar
      :reminders="dueReminders"
      :notification-permission="notificationPermission"
      @view="openReminder"
      @acknowledge="acknowledgeReminders"
      @enable-notifications="enableCareerNotifications"
    />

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
            <div class="career-head-actions">
        <button v-if="importOpen" class="career-button" type="button" @click="closeCareerImport">
          <ArrowLeft :size="15" />
          返回工作台
        </button>
        <template v-else>
          <button
            v-if="notificationPermission === 'prompt'"
            class="career-button"
            type="button"
            @click="enableCareerNotifications"
          >
            <BellRing :size="15" />
            系统提醒
          </button>
          <button
            v-if="careerLead === 'human' && activeTab === 'jobs' && jobs.length"
            class="career-button"
            type="button"
            @click="openDiscoveryFromFunnel"
          >
            <Compass :size="15" />
            发现新岗位
          </button>
          <button
            v-if="discoveryViewActive && profileConfigured && !showAiRecommendations"
            class="career-button"
            type="button"
            @click="openAiRecommendations"
          >
            <Sparkles :size="15" />
            AI 推荐
          </button>
          <button
            v-if="discoveryViewActive"
            class="career-button"
            type="button"
            @click="importOpen = true"
          >
            <Building2 :size="15" />
            渠道目录
          </button>
          <button
            v-if="discoveryViewActive"
            class="career-button"
            type="button"
            :disabled="discoverySurfaceLoading"
            @click="refreshDiscoverySurface"
          >
            <RefreshCw :size="15" :class="{ 'career-spin': discoverySurfaceLoading }" />
            {{ discoverySurfaceLoading ? '同步中' : '刷新' }}
          </button>
          <button class="career-button" type="button" @click="importOpen = true">
            <Link2 :size="15" />
            {{ importJdLabel }}
          </button>
        </template>
      </div>
    </nav>

    <section
      v-if="careerLead === 'ai'"
      class="career-ai-workspace"
      aria-label="工作形态 · 求职协作"
    >
      <aside class="career-ai-context" :class="{ 'is-empty': showAiDiscovery }">
        <div class="career-ai-context-body">
        <div class="career-ai-context-head">
          <span class="career-ai-mark">
            <Sparkles v-if="aiContextJob" :size="18" />
            <UserRound v-else :size="18" />
          </span>
          <div>
            <h2>{{ aiContextJob ? '当前岗位上下文' : '求职画像' }}</h2>
            <p>{{ aiContextJob ? '仅围绕你主动打开的这个岗位分析。' : '直接聊你的求职目标；信息不够时 AI 会继续追问。' }}</p>
          </div>
          <div class="career-ai-context-actions">
            <button
              v-if="aiContextJob"
              class="career-profile-edit"
              type="button"
              aria-label="返回求职画像"
              @click="clearAiJobContext"
            >
              <UserRound :size="14" />
              画像
            </button>
            <button
              class="career-profile-edit"
              type="button"
              :aria-label="profileConfigured ? '编辑求职偏好' : '填写求职目标'"
              @click="profileOpen = true"
            >
              <Settings2 :size="14" />
              {{ profileConfigured ? '偏好' : '目标' }}
            </button>
          </div>
        </div>
        <template v-if="aiContextJob">
          <article class="career-ai-job-card">
            <div>
              <span class="career-ai-score">{{ aiContextJob.score }}</span>
              <span :class="`band-${careerBand(aiContextJob.score).toLowerCase()}`">{{ careerBand(aiContextJob.score) }}</span>
            </div>
            <strong>{{ aiContextJob.title }}</strong>
            <p>{{ aiContextJob.summary }}</p>
            <ul>
              <li><span>门槛</span><b>{{ aiContextJob.gates.filter((gate) => gate.pass).length }}/{{ aiContextJob.gates.length }} 通过</b></li>
              <li><span>强证据</span><b>{{ aiContextJob.requirements.filter((item) => item.strength === 'strong').length }} 条</b></li>
              <li><span>待补缺口</span><b>{{ aiContextJob.requirements.filter((item) => item.strength !== 'strong').length }} 项</b></li>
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
        </template>
        <template v-else>
          <div class="career-ai-profile-summary">
            <template v-if="profileConfigured">
              <strong>{{ careerProfile?.headline || autoSyncTargetRoles[0] }}</strong>
              <small v-if="autoProfileNote" class="career-ai-auto-profile-note">
                <Sparkles :size="12" />
                已从对话记录：{{ autoProfileNote }}
              </small>
              <div class="career-ai-target-roles" aria-label="已配置目标岗位">
                <span v-for="role in autoSyncTargetRoles" :key="role">{{ role }}</span>
              </div>
              <ul class="career-ai-profile-meta">
                <li><span>目标地点</span><b>{{ careerProfile?.locations.join('、') || '不限' }}</b></li>
                <li><span>薪资底线</span><b>{{ careerProfile?.salaryFloor != null ? `${careerProfile.salaryFloor}K` : '不限' }}</b></li>
                <li><span>核心能力</span><b>{{ careerProfile?.skills.slice(0, 3).join('、') || '未设置' }}</b></li>
                <li v-if="careerProfile?.experiences?.length">
                  <span>职业经历</span>
                  <b>{{ careerProfile.experiences.length }} 段 · {{ careerProfile.experiences[0]?.company }} {{ careerProfile.experiences[0]?.role }}</b>
                </li>
              </ul>
            </template>
            <div v-else class="career-ai-no-profile">
              <strong>还没有设置目标岗位</strong>
              <p>不设置也能浏览全行业岗位；设置目标或导入主简历后，AI 会从岗位池里自动筛选适合你的机会。</p>
              <button class="career-button primary" type="button" @click="profileOpen = true">
                <Settings2 :size="15" />
                设置求职目标
              </button>
            </div>
          </div>
          <div class="career-ai-source-coverage">
            <div class="career-ai-section-title">
              <span>AI 自动同步岗位</span>
              <button type="button" @click="importOpen = true">全部渠道</button>
            </div>
            <ul>
              <li
                v-for="source in discovery?.sources || []"
                :key="source.id"
                :class="{ 'is-error': source.status === 'error' }"
              >
                <span class="career-source-dot" aria-hidden="true"></span>
                <span>{{ source.name }}</span>
                <b>{{ source.count }}</b>
              </li>
            </ul>
            <p class="career-ai-source-note">
              BOSS 直聘、智联招聘、猎聘、国聘等登录型平台可在渠道目录打开浏览器检索。
            </p>
          </div>
        </template>
        </div>
        <div class="career-ai-context-footer">
          <button
            v-if="aiContextJob"
            class="career-ai-deep-evaluate"
            type="button"
            :disabled="aiEvaluatingId === aiContextJob.id"
            @click="evaluateJobWithAi(aiContextJob.id)"
          >
            <Sparkles :size="15" />
            {{ aiEvaluatingId === aiContextJob.id ? '正在结构化深评' : '用模型生成结构化评估' }}
          </button>
          <p class="career-ai-boundary">
            <ShieldCheck :size="14" />
            AI 生成内容保持草稿态，投递、发信和最终确认由你完成。
          </p>
        </div>
      </aside>

      <section
        class="career-ai-chat"
        :class="{ 'is-empty': showAiDiscovery }"
        aria-labelledby="career-ai-chat-title"
      >
        <CareerAiRecommendations
          v-if="showAiRecommendations"
          :result="aiRecommendations"
          :loading="recommendationLoading"
          :error="recommendationError"
          :profile-configured="profileConfigured"
          :busy-job-id="discoveryBusyId"
          @recommend="requestAiRecommendations"
          @preview="openDiscoveryPreview"
          @join="joinDiscoveryJob"
          @show-all="showAllDiscovery"
          @edit-profile="profileOpen = true"
        />
        <CareerJobDiscovery
          v-else-if="showAiDiscovery"
          :feed="discovery"
          :loading="discoveryLoading"
          :error="discoveryError"
          :category="discoveryCategory"
          :sort="discoverySort"
          :source="discoverySource"
          :query="discoveryQuery"
          :profile-configured="profileConfigured"
          @update:category="discoveryCategory = $event"
          @update:sort="discoverySort = $event"
          @update:source="discoverySource = $event"
          @update:query="onDiscoveryQueryInput"
          @refresh="refreshDiscovery"
          @preview="openDiscoveryPreview"
          @open-source="openDiscoverySource"
          @open-platforms="importOpen = true"
        />
        <template v-else>
          <header>
            <div>
              <h2 id="career-ai-chat-title">AI 求职搭档</h2>
              <p>{{ aiContextJob ? '先判断，再核证，最后写材料。' : '从求职画像和当前对话开始，缺信息会继续追问。' }}</p>
            </div>
            <div class="career-ai-chat-actions">
              <div class="career-head-actions">
                <button v-if="importOpen" class="career-button" type="button" @click="closeCareerImport">
                  <ArrowLeft :size="15" />
                  返回工作台
                </button>
                <template v-else>
                  <button
                    v-if="notificationPermission === 'prompt'"
                    class="career-button"
                    type="button"
                    @click="enableCareerNotifications"
                  >
                    <BellRing :size="15" />
                    系统提醒
                  </button>
                  <button
                    v-if="careerLead === 'ai' && discoveryViewActive"
                    class="career-button"
                    type="button"
                    @click="closeAiDiscovery"
                  >
                    <MessagesSquare :size="15" />
                    AI 对话
                  </button>
                  <button
                    v-if="discoveryViewActive && profileConfigured && !showAiRecommendations"
                    class="career-button"
                    type="button"
                    @click="openAiRecommendations"
                  >
                    <Sparkles :size="15" />
                    AI 推荐
                  </button>
                  <button
                    v-if="discoveryViewActive"
                    class="career-button"
                    type="button"
                    @click="importOpen = true"
                  >
                    <Building2 :size="15" />
                    渠道目录
                  </button>
                  <button
                    v-if="discoveryViewActive"
                    class="career-button"
                    type="button"
                    :disabled="discoverySurfaceLoading"
                    @click="refreshDiscoverySurface"
                  >
                    <RefreshCw :size="15" :class="{ 'career-spin': discoverySurfaceLoading }" />
                    {{ discoverySurfaceLoading ? '同步中' : '刷新' }}
                  </button>
                  <button class="career-button" type="button" @click="importOpen = true">
                    <Link2 :size="15" />
                    手动导入 JD
                  </button>
                </template>
              </div>
              <button class="career-button small" type="button" @click="openAiDiscovery">
                <Compass :size="14" />
                {{ profileConfigured ? 'AI 推荐' : '发现岗位' }}
              </button>
              <button class="career-button small career-mobile-profile-button" type="button" @click="profileOpen = true">
                <Settings2 :size="14" />
                画像
              </button>
              <span class="career-good-chip">{{ aiContextJob ? '当前证据已加载' : '画像自动更新' }}</span>
            </div>
          </header>
          <div class="career-ai-messages">
            <ChatMessageList>
              <template #welcome>
                <div class="career-ai-welcome">
                  <span><Sparkles :size="22" /></span>
                  <h3>{{ aiContextJob ? '今天先处理哪个求职动作？' : '直接说说你想找什么工作' }}</h3>
                  <p v-if="aiContextJob">
                    我会围绕“{{ aiContextJob.company }} · {{ aiContextJob.title }}”检查硬门槛、匹配证据和定制简历。
                  </p>
                  <p v-else>
                    目标岗位、地点、薪资或经历没说清也没关系，我会继续问；你的回答会自动记入求职画像。
                  </p>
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
        </template>
      </section>
    </section>

    <template v-else-if="activeTab === 'jobs'">
      <section v-if="!jobs.length" class="career-funnel-discovery" aria-label="职位漏斗 · 岗位发现">
        <CareerAiRecommendations
          v-if="showAiRecommendations"
          :result="aiRecommendations"
          :loading="recommendationLoading"
          :error="recommendationError"
          :profile-configured="profileConfigured"
          :busy-job-id="discoveryBusyId"
          @recommend="requestAiRecommendations"
          @preview="openDiscoveryPreview"
          @join="joinDiscoveryJob"
          @show-all="showAllDiscovery"
          @edit-profile="profileOpen = true"
        />
        <CareerJobDiscovery
          v-else
          :feed="discovery"
          :loading="discoveryLoading"
          :error="discoveryError"
          :category="discoveryCategory"
          :sort="discoverySort"
          :source="discoverySource"
          :query="discoveryQuery"
          :profile-configured="profileConfigured"
          @update:category="discoveryCategory = $event"
          @update:sort="discoverySort = $event"
          @update:source="discoverySource = $event"
          @update:query="onDiscoveryQueryInput"
          @refresh="refreshDiscovery"
          @preview="openDiscoveryPreview"
          @open-source="openDiscoverySource"
          @open-platforms="importOpen = true"
        />
      </section>
      <template v-else>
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
              @revalidate="revalidateJob(selectedJob.id)"
              @evaluate-ai="evaluateJobWithAi(selectedJob.id)"
              @materials="openApplication()"
              @follow-up="followUpOpen = true"
              @mark-applied="markJobApplied(selectedJob.id)"
            />
          </div>
        </div>
      </template>
    </template>

    <CareerResumeVault
      v-else-if="activeTab === 'resume'"
      :versions="resumeVersions"
      :claims="claims"
      :applications="applicationDrafts"
      :profile="careerProfile"
      @edit-master="toastMessage = '主简历来源与证据核对会在正式文件工作台打开。'"
      @open-version="previewResumeVersion"
      @compare-version="openVersionCompare"
      @add-claim="openClaimDialog()"
      @edit-claim="openClaimDialog"
      @import-master-file="importMasterResume"
      @new-application="openApplication()"
      @open-application="openApplication($event)"
    />
    <CareerStoryBank
      v-else-if="activeTab === 'stories'"
      :stories="stories"
      @reuse="reuseStory"
      @add-story="openStoryDialog()"
      @edit-story="openStoryDialog"
    />
    <CareerInterviewStudio
      v-else-if="activeTab === 'interview'"
      :jobs="jobs"
      @toast="toastMessage = $event"
    />
    <CareerAnalytics
      v-else
      :jobs="jobs"
      :evaluating="batchEvaluating"
      :revalidating="batchRevalidating"
      @plan="toastMessage = '已生成 7 天补强计划，并加入求职待办。'"
      @evaluate-all="evaluateAllJobs"
      @revalidate-all="revalidateAllJobs"
      @export-data="exportCareerData"
      @import-data="importCareerData"
      @clear-data="clearCareerData"
    />
    </template>

    <section v-else class="career-import-workspace" aria-label="手动导入岗位工作区">
      <CareerImportDialog
        :open="importOpen"
        :browser-opening="browserOpening"
        @close="closeCareerImport"
        @submit="addImportedJob"
        @open-source="openCareerSource"
        @jobs-synced="handleSyncedJobs"
      />
      <CareerBrowserPreview
        v-if="browserPreviewOpen"
        :source="browserSource"
        :opening="browserOpening"
        @close="browserPreviewOpen = false"
      />
    </section>

    <CareerResumeStudio
      v-if="studioJob"
      :job="studioJob"
      :initial-version="studioInitialVersion"
      :open="resumeStudioOpen"
      :skills="careerProfile?.skills || []"
      @close="resumeStudioOpen = false"
      @save="saveResumeVersion"
    />
    <CareerApplicationDialog
      :open="applicationOpen"
      :job="selectedJob || null"
      :claims="claims"
      :drafts="applicationDrafts"
      :skills="careerProfile?.skills || []"
      @close="applicationOpen = false"
      @saved="upsertApplicationDraft"
    />
    <CareerVersionCompareDialog
      :open="compareOpen"
      :versions="resumeVersions"
      :initial-version-id="compareVersionId"
      @close="compareOpen = false"
      @restore="restoreResumeVersion"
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
      @delete="deleteClaim"
    />
    <CareerFollowUpDialog
      :open="followUpOpen"
      :job="selectedJob || null"
      @close="followUpOpen = false"
      @save="saveFollowUp"
    />
    <CareerStoryDialog
      :open="storyOpen"
      :story="editingStory"
      @close="storyOpen = false"
      @save="saveStory"
    />
    <CareerDiscoveryPreview
      :open="Boolean(previewJob)"
      :job="previewJob"
      :joined="previewJobJoined"
      :busy="previewJobBusy"
      :profile-configured="profileConfigured"
      @close="previewJob = null"
      @join="joinDiscoveryJob"
      @open-source="openDiscoverySource"
      @open-ai="useAiCollaboration"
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
const importJdLabel = ['手动导入', 'JD'].join(' ');
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowLeft,
  BriefcaseBusiness,
  BellRing,
  Building2,
  ChartNoAxesCombined,
  ChevronRight,
  CheckCircle2,
  Compass,
  FileBadge2,
  Link2,
  MessagesSquare,
  Mic,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sparkles,
  UserRound,
} from 'lucide-vue-next';
import CareerJobList from '../components/career/CareerJobList.vue';
import CareerJobDetail from '../components/career/CareerJobDetail.vue';
import CareerResumeStudio from '../components/career/CareerResumeStudio.vue';
import CareerImportDialog from '../components/career/CareerImportDialog.vue';
import CareerProfileDialog from '../components/career/CareerProfileDialog.vue';
import CareerClaimDialog from '../components/career/CareerClaimDialog.vue';
import CareerFollowUpDialog from '../components/career/CareerFollowUpDialog.vue';
import CareerStoryDialog from '../components/career/CareerStoryDialog.vue';
import CareerResumeVault from '../components/career/CareerResumeVault.vue';
import CareerStoryBank from '../components/career/CareerStoryBank.vue';
import CareerAnalytics from '../components/career/CareerAnalytics.vue';
import CareerApplicationDialog from '../components/career/CareerApplicationDialog.vue';
import CareerVersionCompareDialog from '../components/career/CareerVersionCompareDialog.vue';
import CareerReminderBar from '../components/career/CareerReminderBar.vue';
import CareerBrowserPreview from '../components/career/CareerBrowserPreview.vue';
import CareerJobDiscovery from '../components/career/CareerJobDiscovery.vue';
import CareerDiscoveryPreview from '../components/career/CareerDiscoveryPreview.vue';
import CareerAiRecommendations from '../components/career/CareerAiRecommendations.vue';
import CareerInterviewStudio from '../components/career/CareerInterviewStudio.vue';
import { getPlatformAdapter } from '@yan-zhi/core';
import { extractResumeText, parseResumeText } from '../components/career/career-resume-parser';
import { importCareerChatResumes } from '../components/career/career-chat-resume';
import {
  careerProfilePatchFromChat,
  extractCareerChatHints,
  isCareerSyntheticPrompt,
  mergeCareerProfileFromChat,
} from '../components/career/career-chat-profile';
import { CAREER_JOBS, CAREER_STORIES, INITIAL_RESUME_VERSIONS } from '../components/career/career-data';
import { api } from '../api/client';
import {
  careerBand,
  createResumeVersion,
  filterCareerJobs,
  type CareerFilter,
} from '../components/career/career-model';
import type {
  CareerAiRecommendationResult,
  CareerApplicationDraft,
  CareerAutoSyncResult,
  CareerBootstrap,
  CareerClaim,
  CareerDiscoveryCategory,
  CareerDiscoveryResult,
  CareerDiscoverySort,
  CareerFeedJob,
  CareerProfile,
  CareerReminder,
} from '@yan-zhi/shared';
import { base64ToBytes, verifyCareerFacts } from '@yan-zhi/shared';
import type { CareerJob, CareerResumeDraft, CareerResumeVersion, CareerStory } from '../components/career/career-types';
import type { CareerJobSource } from '../components/career/career-sources';
import {
  careerNotificationPermission,
  requestCareerNotificationPermission,
  scheduleCareerNotifications,
} from '../components/career/career-notifications';
import { leadOf, setLead } from '../stores/mode';
import { useChatStore } from '../stores/chat';
import '../components/career/career-workbench.css';

type CareerTab = 'jobs' | 'resume' | 'stories' | 'interview' | 'analytics';
const ChatMessageList = defineAsyncComponent(() => import('../components/chat/ChatMessageList.vue'));
const ChatInputArea = defineAsyncComponent(() => import('../components/chat/ChatInputArea.vue'));
const ChatDialogs = defineAsyncComponent(() => import('../components/chat/ChatDialogs.vue'));
const STORAGE_KEY = 'yz:career:workbench:v1';
const RECOMMEND_STORAGE_KEY = 'yz:career:ai-recommendations:v1';
const CHAT_PROFILE_SEEN_KEY = 'yz:career:chat-profile-seen:v1';
const chatStore = useChatStore();
const tabs = [
  { key: 'jobs' as const, label: '职位漏斗', shortLabel: '职位', icon: BriefcaseBusiness },
  { key: 'resume' as const, label: '简历资产', shortLabel: '简历', icon: FileBadge2 },
  { key: 'stories' as const, label: '面试故事', shortLabel: '故事', icon: MessagesSquare },
  { key: 'interview' as const, label: '模拟面试', shortLabel: '模拟', icon: Mic },
  { key: 'analytics' as const, label: '求职复盘', shortLabel: '复盘', icon: ChartNoAxesCombined },
];
const activeTab = ref<CareerTab>('jobs');
const filter = ref<CareerFilter>('all');
const query = ref('');
const jobs = ref<CareerJob[]>(structuredClone(CAREER_JOBS));
const stories = ref<CareerStory[]>(structuredClone(CAREER_STORIES));
const resumeVersions = ref<CareerResumeVersion[]>(structuredClone(INITIAL_RESUME_VERSIONS));
const applicationDrafts = ref<CareerApplicationDraft[]>([]);
const dueReminders = ref<CareerReminder[]>([]);
const scheduledReminders = ref<CareerReminder[]>([]);
const notificationPermission = ref<'granted' | 'denied' | 'prompt' | 'unsupported'>('prompt');
const autoSyncLoading = ref(false);
const autoSyncError = ref('');
const discovery = ref<CareerDiscoveryResult | null>(null);
const discoveryLoading = ref(false);
const discoveryError = ref('');
const discoveryCategory = ref<CareerDiscoveryCategory>('all');
const discoverySort = ref<CareerDiscoverySort>('recommended');
const discoverySource = ref('all');
const discoveryQuery = ref('');
const discoveryBusyId = ref('');
const aiDiscoveryOpen = ref(false);
const aiRecommendations = ref<CareerAiRecommendationResult | null>(null);
const recommendationLoading = ref(false);
const recommendationError = ref('');
const recommendationRequested = ref(false);
const discoveryBrowseAll = ref(false);
const previewJob = ref<CareerFeedJob | null>(null);
const claims = ref<CareerClaim[]>([]);
const careerProfile = ref<CareerProfile | null>(null);
const selectedJobId = ref(jobs.value[0]?.id || '');
const aiContextJobId = ref('');
const showDetail = ref(false);
const resumeStudioOpen = ref(false);
const studioJob = ref<CareerJob | null>(null);
const studioInitialVersion = ref<CareerResumeVersion | null>(null);
const importOpen = ref(false);
const browserPreviewOpen = ref(false);
const browserOpening = ref(false);
const browserSource = ref<CareerJobSource | null>(null);
const profileOpen = ref(false);
const claimOpen = ref(false);
const editingClaim = ref<CareerClaim | null>(null);
const followUpOpen = ref(false);
const storyOpen = ref(false);
const editingStory = ref<CareerStory | null>(null);
const toastMessage = ref('');
const autoProfileNote = ref('');
const profileHydrated = ref(false);
const batchEvaluating = ref(false);
const batchRevalidating = ref(false);
const applicationOpen = ref(false);
const compareOpen = ref(false);
const compareVersionId = ref('');
const aiEvaluatingId = ref('');
const careerAiInput = ref<{
  fillInput: (text: string) => void;
  fillAndSend: (text: string) => Promise<void>;
} | null>(null);
let toastTimer = 0;
let reminderTimer = 0;
let autoSyncTimer = 0;
let discoveryQueryTimer = 0;
let chatProfileTimer = 0;
let discoveryRequestId = 0;
let chatProfileLearning = false;
let chatProfileLearnPending = false;
const notifiedReminderIds = new Set<string>();
const learnedChatMessageIds = new Set<string>();
let learnedChatMessagesHydrated = false;

const careerLead = computed(() => leadOf('career'));
const currentTabLabel = computed(() => (
  careerLead.value === 'ai'
    ? '求职工作形态'
    : tabs.find((tab) => tab.key === activeTab.value)?.label || '求职工作台'
));
const pageSubtitle = computed(() => (
  careerLead.value === 'ai'
    ? '直接聊求职目标，AI 会结合画像主动筛选；只有你主动打开岗位时才进入单岗分析。'
    : '先判断是否值得投入，再为值得的岗位制作定制简历。'
));
const filteredJobs = computed(() => filterCareerJobs(jobs.value, filter.value, query.value));
const selectedJob = computed(() => jobs.value.find((job) => job.id === selectedJobId.value) || jobs.value[0]);
const aiContextJob = computed(() => jobs.value.find((job) => job.id === aiContextJobId.value) || null);
const profileConfigured = computed(() => {
  const profile = careerProfile.value;
  return Boolean(profile && (
    profile.targetRoles?.some((role) => role.trim())
    || profile.experiences?.some((item) => String(item?.company || '').trim() && String(item?.role || '').trim())
    || profile.skills?.some((skill) => skill.trim())
    || profile.headline?.trim()
    || profile.masterResumeText?.trim()
  ));
});
const showAiDiscovery = computed(() => aiDiscoveryOpen.value);
const discoveryViewActive = computed(() => (
  !importOpen.value && (
    (careerLead.value === 'ai' && showAiDiscovery.value)
    || (careerLead.value === 'human' && activeTab.value === 'jobs' && jobs.value.length === 0)
  )
));
const showAiRecommendations = computed(() => (
  discoveryViewActive.value
  && profileConfigured.value
  && !discoveryBrowseAll.value
  && (
    recommendationRequested.value
    || recommendationLoading.value
    || Boolean(recommendationError.value)
    || Boolean(aiRecommendations.value)
  )
));
const discoverySurfaceLoading = computed(() => (
  showAiRecommendations.value ? recommendationLoading.value : discoveryLoading.value
));
const previewJobJoined = computed(() => {
  const job = previewJob.value;
  if (!job) return false;
  const expectedId = `${job.sourceId}-${job.externalId}`;
  return Boolean(job.inFunnel || jobs.value.some((item) => (
    item.id === expectedId || (job.existingJobId && item.id === job.existingJobId)
  )));
});
const previewJobBusy = computed(() => {
  const job = previewJob.value;
  return Boolean(job && discoveryBusyId.value === `${job.sourceId}:${job.externalId}`);
});
const autoSyncTargetRoles = computed(() => {
  const roles = careerProfile.value?.targetRoles
    ?.map((role) => role.trim())
    .filter(Boolean) || [];
  return roles.length ? roles : ['按核心能力匹配'];
});
const latestChatProfileSource = computed(() => {
  const messages = (chatStore.currentMessages || [])
    .filter((message) => message.role === 'user')
    .slice(-8)
    .map((message) => `${message.id}:${String(message.content || '').length}`);
  return `${chatStore.currentConvId || ''}|${messages.join(',')}`;
});
const highMatchCount = computed(() => jobs.value.filter((job) => ['A', 'B'].includes(careerBand(job.score))).length);
const evidenceGapCount = computed(() => jobs.value.filter((job) => job.needsEvidence).length);
const appliedCount = computed(() => jobs.value.filter((job) => job.applied).length);
const interviewCount = computed(() => jobs.value.filter((job) => job.status === 'interview').length);
const careerAiPrompts = computed(() => {
  const job = aiContextJob.value;
  const profile = careerProfile.value;
  const experienceContext = profile?.experiences?.length
    ? `职业经历：${profile.experiences.slice(0, 8).map((item) => `${item.company} ${item.role} ${item.period}`.trim()).join('；')}。`
    : '';
  const profileContext = profile
    ? `目标岗位：${profile.targetRoles.join('、') || '未设置'}；目标地点：${profile.locations.join('、') || '未设置'}；薪资底线：${profile.salaryFloor ?? '未设置'}${profile.currency === 'CNY_K' ? 'K' : ''}。${experienceContext}`
    : '';
  const evidenceContext = claims.value.length
    ? `已核验证据：${claims.value.slice(0, 20).map((claim) => `${claim.id} ${claim.title}：${claim.detail}`).join('；')}。`
    : '当前还没有已核验履历证据。';
  if (!job) {
    return [
      {
        label: '帮我找适合的工作',
        detail: '信息不足时先追问，再匹配岗位',
        prompt: `${profileContext} ${evidenceContext} 我想找一份适合我的工作。请先根据已有画像判断还缺哪些关键信息；如果目标岗位、地点、薪资、经验或职业经历不清楚，先反问我最重要的 1-3 个问题，不要猜。等我回答后再给岗位方向、匹配理由和下一步。`,
      },
      {
        label: '整理职业经历',
        detail: '一次问清公司、岗位、时间和结果',
        prompt: `${profileContext} ${evidenceContext} 请像职业顾问一样帮我梳理职业经历。一次只问最关键的一组信息，收集公司、岗位、时间段、职责和可验证结果，不要编造，最后汇总成多段职业经历。`,
      },
      {
        label: '盘点我能做什么',
        detail: '基于真实经历找可迁移方向',
        prompt: `${profileContext} ${evidenceContext} 请盘点我目前可以尝试的岗位方向，并区分“有真实经历支撑”和“需要先补经历”的方向。缺少信息时直接问我，不要补造经历。`,
      },
      {
        label: '补强履历短板',
        detail: '找出最影响求职的 3 个缺口',
        prompt: `${profileContext} ${evidenceContext} 请找出最影响我求职的 3 个履历缺口，并针对每个缺口先问我一个关键问题，再给出可执行的补强动作。`,
      },
    ];
  }
  const context = `${profileContext} 岗位：${job.company} · ${job.title}；地点：${job.location} ${job.workMode}；薪资：${job.salary}；来源：${job.source}。`;
  return [
    {
      label: '判断是否值得投',
      detail: '核验硬门槛、匹配证据和主要风险',
      prompt: `${context} ${evidenceContext} 请先核验岗位和硬性门槛，再判断是否值得投入；逐条给出履历证据和缺口，不要用关键词凑分。`,
    },
    {
      label: '找证据缺口',
      detail: '定位低分要求和可补强材料',
      prompt: `${context} ${evidenceContext} 请对照主简历证据账本，找出最影响决策的 3 个证据缺口，并给出可核验的补强动作。`,
    },
    {
      label: '起草定制简历',
      detail: '只改写真实经历，不新增事实',
      prompt: `${context} ${evidenceContext} 请基于已核验的真实履历起草定制简历。只调整顺序和表达，不新增数字、职级、公司或职责；无法证明的内容标为待补。`,
    },
    {
      label: '准备面试追问',
      detail: '围绕风险与证据准备回答',
      prompt: `${context} ${evidenceContext} 请根据岗位风险和证据缺口，准备 5 个可能的面试追问，并提示每个回答应引用哪段真实经历。`,
    },
  ];
});

function emptyCareerProfile(): CareerProfile {
  return {
    headline: '',
    targetRoles: [],
    locations: [],
    workModes: [],
    industries: [],
    experienceYears: null,
    experiences: [],
    educationLevel: '',
    preferredCompanies: [],
    preferredSources: [],
    salaryFloor: null,
    currency: 'CNY_K',
    skills: [],
    exclusions: [],
    updatedAt: Date.now(),
  };
}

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
      applicationDrafts?: CareerApplicationDraft[];
      selectedJobId?: string;
    };
    if (Array.isArray(saved.jobs) && saved.jobs.length) jobs.value = saved.jobs;
    if (Array.isArray(saved.resumeVersions)) resumeVersions.value = saved.resumeVersions;
    if (Array.isArray(saved.stories) && saved.stories.length) stories.value = saved.stories;
    if (saved.profile) careerProfile.value = saved.profile;
    if (Array.isArray(saved.claims)) claims.value = saved.claims;
    if (Array.isArray(saved.applicationDrafts)) applicationDrafts.value = saved.applicationDrafts;
    if (saved.selectedJobId && jobs.value.some((job) => job.id === saved.selectedJobId)) {
      selectedJobId.value = saved.selectedJobId;
    }
  } catch {
    // Broken local state should not block the workbench; defaults remain usable.
  }
  careerProfile.value ||= {
    headline: '',
    targetRoles: [],
    locations: [],
    workModes: [],
    industries: [],
    experienceYears: null,
    experiences: [],
    educationLevel: '',
    preferredCompanies: [],
    preferredSources: [],
    salaryFloor: null,
    currency: 'CNY_K',
    skills: [],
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
  applicationDrafts.value = Array.isArray(data.applicationDrafts) ? data.applicationDrafts : [];
  dueReminders.value = Array.isArray(data.reminders)
    ? data.reminders.filter((item) => item.status === 'pending' && item.dueAt <= Date.now())
    : [];
  scheduledReminders.value = Array.isArray(data.reminders)
    ? data.reminders.filter((item) => item.status === 'pending')
    : [];
  void scheduleCareerNotifications(scheduledReminders.value);
  if (!jobs.value.some((job) => job.id === selectedJobId.value)) {
    selectedJobId.value = jobs.value[0]?.id || '';
  }
  if (aiContextJobId.value && !jobs.value.some((job) => job.id === aiContextJobId.value)) {
    aiContextJobId.value = '';
  }
  persist();
}

async function loadState(): Promise<void> {
  try {
    const result = await api.get<CareerBootstrap>('/plugin/career-mode/bootstrap');
    if (!('error' in result) && result.data) {
      applyBootstrap(result.data);
      restoreAiRecommendations();
      profileHydrated.value = true;
      scheduleChatProfileLearning();
      return;
    }
  } catch {
    // Offline/local mode is expected for the desktop bundle and mobile preview.
  }
  loadLocalState();
  restoreAiRecommendations();
  profileHydrated.value = true;
  scheduleChatProfileLearning();
}

function hydrateLearnedChatMessages(): void {
  if (learnedChatMessagesHydrated) return;
  learnedChatMessagesHydrated = true;
  try {
    const parsed = JSON.parse(localStorage.getItem(CHAT_PROFILE_SEEN_KEY) || '[]');
    if (Array.isArray(parsed)) {
      for (const item of parsed.slice(-240)) {
        if (typeof item === 'string' && item) learnedChatMessageIds.add(item);
      }
    }
  } catch {
    // A damaged learning cursor only means one extra local parse pass.
  }
}

function rememberLearnedChatMessages(keys: readonly string[]): void {
  hydrateLearnedChatMessages();
  for (const key of keys) learnedChatMessageIds.add(key);
  while (learnedChatMessageIds.size > 240) {
    const oldest = learnedChatMessageIds.values().next().value;
    if (typeof oldest !== 'string') break;
    learnedChatMessageIds.delete(oldest);
  }
  try {
    localStorage.setItem(
      CHAT_PROFILE_SEEN_KEY,
      JSON.stringify([...learnedChatMessageIds].slice(-240)),
    );
  } catch {
    // Learning still works in memory when localStorage is unavailable.
  }
}

function scheduleChatProfileLearning(): void {
  window.clearTimeout(chatProfileTimer);
  if (!profileHydrated.value) return;
  chatProfileTimer = window.setTimeout(() => { void learnCareerProfileFromChat(); }, 140);
}

async function learnCareerProfileFromChat(): Promise<void> {
  if (!profileHydrated.value) return;
  if (chatProfileLearning) {
    chatProfileLearnPending = true;
    return;
  }
  chatProfileLearning = true;
  try {
    hydrateLearnedChatMessages();
    const conversationId = String(chatStore.currentConvId || '');
    const conversationMessages = chatStore.currentMessages || [];
    const messages = conversationMessages
      .map((message, index) => ({ message, index }))
      .filter(({ message }) => message.role === 'user' && typeof message.content === 'string')
      .slice(-12);
    if (!conversationId || !messages.length) return;
    const messageKey = (message: typeof messages[number]['message']) => (
      `${conversationId}:${message.id || `${message.createdAt || 0}:${String(message.content || '').length}`}`
    );
    const unseen = messages.filter(({ message }) => {
      const key = messageKey(message);
      return !learnedChatMessageIds.has(key);
    });
    if (!unseen.length) return;
    const keys = unseen.map(({ message }) => messageKey(message));

    const original = careerProfile.value || emptyCareerProfile();
    let working = original;
    const changedFields = new Set<string>();
    const summaries: string[] = [];
    const importedClaims: CareerClaim[] = [];
    const knownClaimIds = new Set(claims.value.map((claim) => claim.id));
    let importedResumeCount = 0;
    let importedParsedExperienceCount = 0;
    let resumeFailure = '';
    const readAttachmentBytes = async (path: string): Promise<Uint8Array> => {
      const encoded = await getPlatformAdapter().fs.readFileBase64(path);
      return base64ToBytes(encoded);
    };

    for (const { message, index } of unseen) {
      const rawContent = String(message.content || '').trim();
      if (!rawContent) continue;
      const resumeImport = await importCareerChatResumes(rawContent, readAttachmentBytes);
      if (resumeImport.failures.length && !resumeFailure) {
        resumeFailure = resumeImport.failures[0].error;
      }
      for (const item of resumeImport.imports) {
        importedResumeCount += 1;
        importedParsedExperienceCount += item.parsed.profile.experiences?.length || 0;
        const mergedResume = mergeCareerProfileFromChat(working, item.parsed.profile);
        if (mergedResume.changed) {
          working = mergedResume.profile;
          for (const field of mergedResume.changedFields) changedFields.add(field);
          if (mergedResume.summary) summaries.push(mergedResume.summary);
        }
        if (working.masterResumeText !== item.parsed.text) {
          working = { ...working, masterResumeText: item.parsed.text, updatedAt: Date.now() };
          changedFields.add('masterResumeText');
        }
        for (const claim of item.parsed.claims.slice(0, 50)) {
          if (knownClaimIds.has(claim.id)) continue;
          knownClaimIds.add(claim.id);
          importedClaims.push(claim);
        }
      }

      const content = resumeImport.text.trim();
      if (!content || isCareerSyntheticPrompt(content)) continue;
      const previousAssistant = conversationMessages
        .slice(0, index)
        .reverse()
        .find((item) => item.role === 'assistant' && typeof item.content === 'string');
      const askedCareerQuestion = /目标岗位|想找什么|工作地点|目标城市|期望薪资|月薪|年薪|工作几年|工作经验|学历|职业经历|上一份工作|公司|岗位方向|行业/.test(
        String(previousAssistant?.content || ''),
      );
      const extracted = extractCareerChatHints(content, {
        forceCareerContext: askedCareerQuestion,
      });
      if (!extracted.labels.length) continue;
      const merged = mergeCareerProfileFromChat(working, extracted.hints);
      if (!merged.changed) continue;
      working = merged.profile;
      for (const field of merged.changedFields) changedFields.add(field);
      if (merged.summary) summaries.push(merged.summary);
    }
    rememberLearnedChatMessages(keys);

    if (importedClaims.length) {
      const nextClaims = new Map(claims.value.map((claim) => [claim.id, claim]));
      for (const claim of importedClaims) nextClaims.set(claim.id, claim);
      claims.value = [...nextClaims.values()];
      persist();
      void Promise.all(importedClaims.slice(0, 50).map((claim) =>
        api.post<CareerClaim>('/plugin/career-mode/claims', claim).catch(() => null),
      ));
    }

    if (!changedFields.size) {
      if (resumeFailure && !importedResumeCount) notify(`简历附件解析失败：${resumeFailure}`);
      return;
    }

    const patch = careerProfilePatchFromChat(original, working, [...changedFields]);
    patch.updatedAt = working.updatedAt;
    careerProfile.value = working;
    autoProfileNote.value = [
      ...(importedResumeCount ? [`简历附件 ${importedParsedExperienceCount} 段经历`] : []),
      ...summaries,
    ].join('、').slice(0, 120);
    discoveryBrowseAll.value = false;
    clearAiRecommendationCache();
    persist();
    if (discoveryViewActive.value && !discovery.value && !discoveryLoading.value) {
      void loadDiscovery();
    }
    if (importedResumeCount) {
      notify(importedParsedExperienceCount
        ? `已从简历附件更新求职画像：${importedParsedExperienceCount} 段经历、${importedClaims.length} 条候选证据。`
        : `已导入简历正文并生成 ${importedClaims.length} 条候选证据；经历段落未识别，可在求职画像中补充。`);
    } else {
      notify(autoProfileNote.value
        ? `已从对话记录求职画像：${autoProfileNote.value}`
        : '已从对话更新求职画像。');
    }
    const requestUpdatedAt = working.updatedAt;
    void api.put<CareerProfile>('/plugin/career-mode/profile', patch).then((result) => {
      if ('error' in result) return;
      if (careerProfile.value?.updatedAt !== requestUpdatedAt) return;
      careerProfile.value = result.data;
      clearAiRecommendationCache();
      persist();
    }).catch(() => {
      // Local state remains usable and will be reconciled on the next manual save.
    });
  } finally {
    chatProfileLearning = false;
    if (chatProfileLearnPending) {
      chatProfileLearnPending = false;
      scheduleChatProfileLearning();
    }
  }
}

async function loadDiscovery(refresh = false): Promise<void> {
  const requestId = ++discoveryRequestId;
  discoveryLoading.value = true;
  discoveryError.value = '';
  try {
    const params = new URLSearchParams();
    if (discoveryCategory.value !== 'all') params.set('category', discoveryCategory.value);
    if (discoverySort.value !== 'recommended') params.set('sort', discoverySort.value);
    if (discoverySource.value !== 'all') params.set('source', discoverySource.value);
    const keyword = discoveryQuery.value.trim();
    if (keyword) params.set('query', keyword);
    if (refresh) params.set('refresh', '1');
    const queryString = params.toString();
    const result = await api.get<CareerDiscoveryResult>(
      `/plugin/career-mode/discovery${queryString ? `?${queryString}` : ''}`,
    );
    if (requestId !== discoveryRequestId) return;
    if ('error' in result) {
      discoveryError.value = result.error || '岗位发现加载失败。';
      return;
    }
    discovery.value = result.data;
  } catch (error) {
    if (requestId !== discoveryRequestId) return;
    discoveryError.value = error instanceof Error ? error.message : String(error);
  } finally {
    if (requestId === discoveryRequestId) discoveryLoading.value = false;
  }
}

function refreshDiscovery(): void {
  void loadDiscovery(true);
}

function restoreAiRecommendations(): void {
  if (!profileConfigured.value) return;
  try {
    const raw = localStorage.getItem(RECOMMEND_STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as {
      profileUpdatedAt?: number;
      data?: CareerAiRecommendationResult;
    };
    if (!saved?.data?.items?.length) return;
    const currentUpdatedAt = careerProfile.value?.updatedAt || 0;
    if (saved.profileUpdatedAt && currentUpdatedAt && saved.profileUpdatedAt !== currentUpdatedAt) {
      return;
    }
    aiRecommendations.value = saved.data;
  } catch {
    // A damaged local recommendation cache should never block the workbench.
  }
}

function clearAiRecommendationCache(): void {
  aiRecommendations.value = null;
  recommendationError.value = '';
  recommendationRequested.value = false;
  try {
    localStorage.removeItem(RECOMMEND_STORAGE_KEY);
  } catch {
    // Storage is optional in private browsing.
  }
}

function persistAiRecommendations(data: CareerAiRecommendationResult): void {
  try {
    localStorage.setItem(RECOMMEND_STORAGE_KEY, JSON.stringify({
      profileUpdatedAt: careerProfile.value?.updatedAt || 0,
      data,
    }));
  } catch {
    // Recommendation cache is optional; the live result remains in memory.
  }
}

async function requestAiRecommendations(refresh = false): Promise<void> {
  if (!profileConfigured.value) {
    profileOpen.value = true;
    return;
  }
  if (recommendationLoading.value) return;
  recommendationRequested.value = true;
  recommendationLoading.value = true;
  recommendationError.value = '';
  try {
    const result = await api.post<CareerAiRecommendationResult>('/plugin/career-mode/recommendations', {
      consent: true,
      refresh,
    });
    if ('error' in result) {
      recommendationError.value = result.error || 'AI 岗位推荐失败。';
      return;
    }
    aiRecommendations.value = result.data;
    discoveryBrowseAll.value = false;
    persistAiRecommendations(result.data);
  } catch (error) {
    recommendationError.value = error instanceof Error ? error.message : String(error);
  } finally {
    recommendationLoading.value = false;
  }
}

function showAllDiscovery(): void {
  discoveryBrowseAll.value = true;
  if (!discovery.value && !discoveryLoading.value) void loadDiscovery();
}

function openAiRecommendations(): void {
  discoveryBrowseAll.value = false;
  if (aiRecommendations.value) {
    recommendationRequested.value = true;
    return;
  }
  void requestAiRecommendations();
}

function refreshDiscoverySurface(): void {
  if (showAiRecommendations.value) {
    void requestAiRecommendations(true);
  } else {
    refreshDiscovery();
  }
}

function onDiscoveryQueryInput(value: string): void {
  discoveryQuery.value = value;
  window.clearTimeout(discoveryQueryTimer);
  discoveryQueryTimer = window.setTimeout(() => {
    if (discoveryViewActive.value) void loadDiscovery();
  }, 280);
}

function openAiDiscovery(): void {
  if (profileConfigured.value) discoverySort.value = 'match';
  aiDiscoveryOpen.value = true;
  discoveryBrowseAll.value = !profileConfigured.value;
  void loadDiscovery();
}

function closeAiDiscovery(): void {
  aiDiscoveryOpen.value = false;
}

function clearAiJobContext(): void {
  aiContextJobId.value = '';
  aiDiscoveryOpen.value = false;
  persist();
}

function openDiscoveryFromFunnel(): void {
  setLead('career', 'ai');
  activeTab.value = 'jobs';
  if (profileConfigured.value) discoverySort.value = 'match';
  aiDiscoveryOpen.value = true;
  discoveryBrowseAll.value = !profileConfigured.value;
  void loadDiscovery();
}

function jobFromFeed(job: CareerFeedJob): CareerJob {
  const now = Date.now();
  return {
    id: `${job.sourceId}-${job.externalId}`,
    company: job.company,
    title: job.title,
    location: job.location,
    workMode: job.workMode || '待核验',
    salary: job.salary,
    level: job.education,
    source: `${job.sourceName} · 公开职位`,
    verifiedAt: new Date(now).toISOString().slice(0, 10),
    capturedAt: new Date(now).toISOString(),
    jdText: job.description || `${job.title}\n${job.tags.join('、')}`,
    score: job.matchScore || 0,
    confidence: 'low',
    recommendation: 'observe',
    summary: '已从岗位发现流加入职位漏斗，等待按职业档案和履历证据评估。',
    status: 'review',
    needsEvidence: true,
    applied: false,
    dimensions: [],
    gates: [],
    requirements: [],
    risks: [{ severity: 'medium', label: '尚未评估', detail: '需要先核验 JD、硬性门槛和岗位状态。' }],
    evidence: [],
    sourceUrl: job.detailUrl,
    availability: 'open',
    lastCheckedAt: now,
    evaluationVersion: 'pending',
  };
}

function openDiscoveryPreview(job: CareerFeedJob): void {
  previewJob.value = job;
}

function markDiscoveryJobInFunnel(sourceId: string, externalId: string, jobId: string): void {
  const matches = (job: CareerFeedJob) => job.sourceId === sourceId && job.externalId === externalId;
  if (discovery.value) {
    discovery.value = {
      ...discovery.value,
      jobs: discovery.value.jobs.map((job) => (
        matches(job) ? { ...job, inFunnel: true, existingJobId: jobId } : job
      )),
    };
  }
  if (aiRecommendations.value) {
    aiRecommendations.value = {
      ...aiRecommendations.value,
      items: aiRecommendations.value.items.map((job) => (
        matches(job) ? { ...job, inFunnel: true, existingJobId: jobId } : job
      )),
    };
    persistAiRecommendations(aiRecommendations.value);
  }
  if (previewJob.value && matches(previewJob.value)) {
    previewJob.value = { ...previewJob.value, inFunnel: true, existingJobId: jobId };
  }
}

async function joinDiscoveryJob(job: CareerFeedJob): Promise<void> {
  const key = `${job.sourceId}:${job.externalId}`;
  if (discoveryBusyId.value) return;
  if (job.inFunnel && job.existingJobId && jobs.value.some((item) => item.id === job.existingJobId)) {
    markDiscoveryJobInFunnel(job.sourceId, job.externalId, job.existingJobId);
    if (careerLead.value === 'human') {
      selectedJobId.value = job.existingJobId;
      showDetail.value = true;
      previewJob.value = null;
      persist();
    }
    return;
  }
  discoveryBusyId.value = key;
  try {
    const imported = await api.post<{ jobs: CareerJob[]; errors: Array<{ id: string; error: string }> }>(
      `/plugin/career-mode/sources/${encodeURIComponent(job.sourceId)}/import`,
      { externalIds: [job.externalId] },
    );
    let targetJob: CareerJob;
    if (!('error' in imported) && imported.data.jobs.length) {
      targetJob = imported.data.jobs[0];
      applySyncedJobs(imported.data.jobs);
    } else {
      targetJob = jobFromFeed(job);
      jobs.value = [targetJob, ...jobs.value.filter((item) => item.id !== targetJob.id)];
      persist();
      await syncAndEvaluateJob(targetJob);
    }
    if (!jobs.value.some((item) => item.id === targetJob.id)) {
      jobs.value = [targetJob, ...jobs.value];
    }
    markDiscoveryJobInFunnel(job.sourceId, job.externalId, targetJob.id);
    if (careerLead.value === 'human') {
      selectedJobId.value = targetJob.id;
      filter.value = 'all';
      query.value = '';
      showDetail.value = true;
      previewJob.value = null;
      persist();
      notify(`已把「${job.title}」加入职位漏斗。`);
    } else {
      aiDiscoveryOpen.value = true;
      persist();
      notify('已加入职位漏斗，可继续浏览或点“用 AI 协作”。');
    }
  } catch (error) {
    notify(`加入失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    discoveryBusyId.value = '';
  }
}

function useAiCollaboration(job: CareerFeedJob): void {
  const targetId = job.existingJobId || `${job.sourceId}-${job.externalId}`;
  if (!jobs.value.some((item) => item.id === targetId)) {
    notify('请先把这个岗位加入职位漏斗。');
    return;
  }
  selectedJobId.value = targetId;
  aiContextJobId.value = targetId;
  aiDiscoveryOpen.value = false;
  previewJob.value = null;
  activeTab.value = 'jobs';
  filter.value = 'all';
  query.value = '';
  setLead('career', 'ai');
  persist();
}

async function openDiscoverySource(job: CareerFeedJob): Promise<void> {
  if (!job.detailUrl) return;
  try {
    const opened = await chatStore.openBrowserUrl(job.detailUrl, `${job.sourceName} · ${job.title}`);
    if (!opened) window.open(job.detailUrl, '_blank', 'noopener,noreferrer');
  } catch {
    window.open(job.detailUrl, '_blank', 'noopener,noreferrer');
  }
}

async function syncAndEvaluateJob(job: CareerJob): Promise<void> {
  try {
    const created = await api.post<CareerJob>('/plugin/career-mode/jobs', job);
    if ('error' in created) return;
    const evaluated = await api.post<CareerJob>(
      `/plugin/career-mode/jobs/${encodeURIComponent(created.data.id)}/evaluate`,
    );
    let next = 'error' in evaluated ? created.data : evaluated.data;
    if (next.sourceUrl) {
      const revalidated = await api.post<CareerJob>(
        `/plugin/career-mode/jobs/${encodeURIComponent(next.id)}/revalidate`,
      ).catch(() => null);
      if (revalidated && !('error' in revalidated)) next = revalidated.data;
    }
    const index = jobs.value.findIndex((item) => item.id === job.id);
    if (index >= 0) jobs.value[index] = next;
    if (selectedJobId.value === job.id) selectedJobId.value = next.id;
    persist();
  } catch {
    // Keep the local pending job when the backend or plugin is unavailable.
  }
}

function syncJobPatch(job: CareerJob, patch: Partial<CareerJob> = {}): void {
  void api.patch<CareerJob>(`/plugin/career-mode/jobs/${encodeURIComponent(job.id)}`, {
    status: job.status,
    applied: job.applied,
    ...patch,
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
      applicationDrafts: applicationDrafts.value,
      selectedJobId: selectedJobId.value,
    }));
  } catch {
    // Storage can be unavailable in private browsing; the session still works in memory.
  }
}

function setTab(tab: CareerTab): void {
  activeTab.value = tab;
  showDetail.value = false;
  if (tab === 'jobs' && careerLead.value === 'human' && !jobs.value.length) {
    void loadDiscovery();
  }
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

function openVersionCompare(version: CareerResumeVersion): void {
  compareVersionId.value = version.id;
  compareOpen.value = true;
}

function restoreResumeVersion(version: CareerResumeVersion): void {
  const now = Date.now();
  const verification = verifyCareerFacts(
    {
      summary: version.summary,
      bullets: version.bullets,
    },
    claims.value,
    careerProfile.value?.skills || [],
    now,
  );
  const restored: CareerResumeVersion = {
    ...structuredClone(version),
    id: `resume-${version.jobId}-${now}`,
    createdAt: now,
    parentVersionId: resumeVersions.value.find((item) => item.jobId === version.jobId)?.id,
    restoredFromVersionId: version.id,
    changeNote: `从 ${new Date(version.createdAt).toLocaleString('zh-CN')} 版本恢复`,
    verification,
  };
  resumeVersions.value = [restored, ...resumeVersions.value];
  compareOpen.value = false;
  persist();
  void api.post<CareerResumeVersion>('/plugin/career-mode/resumes', restored).catch(() => {});
  notify(verification.passed
    ? '历史版本已恢复为新版本。'
    : '历史版本已恢复，但仍有事实核验问题，请打开后修正。');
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

function evaluateJobWithAi(id: string): void {
  if (aiEvaluatingId.value) return;
  const job = jobs.value.find((item) => item.id === id);
  if (!job) return;
  if (!window.confirm('AI 深评会把岗位 JD、职业偏好和已核验履历证据发送到你当前配置的模型。继续？')) return;
  aiEvaluatingId.value = id;
  void api.post<CareerJob>(`/plugin/career-mode/jobs/${encodeURIComponent(id)}/evaluate-ai`, {
    consent: true,
  }).then((result) => {
    if ('error' in result) {
      notify(`AI 深评失败：${result.error}`);
      return;
    }
    const index = jobs.value.findIndex((item) => item.id === id);
    if (index >= 0) jobs.value[index] = result.data;
    persist();
    notify('AI 结构化评估已校验并保存。');
  }).catch(() => notify('AI 深评暂不可用，请检查模型配置后重试。')).finally(() => {
    aiEvaluatingId.value = '';
  });
}

function revalidateAllJobs(): void {
  if (batchRevalidating.value || !jobs.value.length) return;
  batchRevalidating.value = true;
  void api.post<{
    revalidated: number;
    failed: number;
    jobs: CareerJob[];
    errors: Array<{ id: string; error: string }>;
  }>('/plugin/career-mode/jobs/revalidate-batch', {
    ids: jobs.value.map((job) => job.id),
  }).then((result) => {
    if ('error' in result) {
      notify(`岗位状态复查失败：${result.error}`);
      return;
    }
    const byId = new Map(result.data.jobs.map((job) => [job.id, job]));
    jobs.value = jobs.value.map((job) => byId.get(job.id) || job);
    persist();
    const closed = result.data.jobs.filter((job) => job.availability === 'closed').length;
    notify(`岗位复查完成：${result.data.revalidated} 个成功，${closed} 个已关闭，${result.data.failed} 个失败。`);
  }).catch(() => notify('岗位状态复查暂不可用。')).finally(() => {
    batchRevalidating.value = false;
  });
}

function revalidateJob(id: string): void {
  const job = jobs.value.find((item) => item.id === id);
  if (!job) return;
  void api.post<CareerJob>(`/plugin/career-mode/jobs/${encodeURIComponent(id)}/revalidate`).then((result) => {
    if ('error' in result) {
      notify(`岗位复查失败：${result.error}`);
      return;
    }
    const index = jobs.value.findIndex((item) => item.id === id);
    if (index >= 0) jobs.value[index] = result.data;
    persist();
    notify(result.data.availability === 'closed'
      ? '岗位页面已关闭，建议归档。'
      : result.data.availability === 'open'
        ? '岗位页面仍可访问。'
        : '已复查，但岗位状态仍无法确认。');
  }).catch(() => notify('岗位状态复查暂不可用。'));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function evaluateAllJobs(): void {
  if (batchEvaluating.value) return;
  batchEvaluating.value = true;
  void api.post<{
    jobId: string;
    status: string;
    progress?: number | null;
  }>('/plugin/career-mode/jobs/evaluate-batch-async', { ids: jobs.value.map((job) => job.id) }).then(async (result) => {
    if ('error' in result) {
      notify(`批量评估失败：${result.error}`);
      return;
    }
    let job = result.data;
    for (let attempt = 0; attempt < 240; attempt += 1) {
      if (['completed', 'failed', 'cancelled', 'stalled'].includes(job.status)) break;
      await wait(500);
      const status = await api.get<typeof job>(
        `/plugin/career-mode/jobs/evaluate-batch-async/${encodeURIComponent(job.jobId)}`,
      );
      if ('error' in status) break;
      job = status.data;
    }
    const refreshed = await api.get<CareerBootstrap>('/plugin/career-mode/bootstrap');
    if (!('error' in refreshed)) applyBootstrap(refreshed.data);
    if (job.status === 'completed') {
      const payload = job as typeof job & {
        result?: { evaluated?: number; failed?: number };
      };
      notify(`后台批量评估完成：成功 ${payload.result?.evaluated ?? 0}，失败 ${payload.result?.failed ?? 0}。`);
    } else {
      notify('批量评估没有正常完成，请稍后重试。');
    }
  }).catch(() => notify('服务端暂不可用，批量评估未执行。')).finally(() => {
    batchEvaluating.value = false;
  });
}

function saveProfile(input: Partial<CareerProfile>): void {
  const previous = careerProfile.value;
  const fallback: CareerProfile = {
    headline: '',
    targetRoles: [],
    locations: [],
    workModes: [],
    industries: [],
    experiences: [],
    salaryFloor: null,
    currency: 'CNY_K',
    skills: [],
    exclusions: [],
    updatedAt: Date.now(),
  };
  careerProfile.value = { ...(previous || fallback), ...input, updatedAt: Date.now() };
  discoveryBrowseAll.value = false;
  clearAiRecommendationCache();
  persist();
  profileOpen.value = false;
  void api.put<CareerProfile>('/plugin/career-mode/profile', input).then((result) => {
    if ('error' in result) {
      notify(`偏好保存失败：${result.error}`);
      return;
    }
    careerProfile.value = result.data;
    discoveryBrowseAll.value = false;
    clearAiRecommendationCache();
    persist();
    if (careerLead.value === 'ai') {
      if (showAiDiscovery.value) aiDiscoveryOpen.value = true;
      if (profileConfigured.value) void syncTargetJobs(true, true);
      else void loadDiscovery(true);
    }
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

function deleteClaim(id: string): void {
  if (!window.confirm('确认删除这条履历证据？已保存的历史简历版本不会改变。')) return;
  claims.value = claims.value.filter((claim) => claim.id !== id);
  claimOpen.value = false;
  editingClaim.value = null;
  persist();
  void api.delete(`/plugin/career-mode/claims/${encodeURIComponent(id)}`).catch(() => {});
  notify('履历证据已删除。');
}

async function importMasterResume(file: File): Promise<void> {
  try {
    const rawText = await extractResumeText(file);
    const parsed = parseResumeText(rawText, `主简历 · ${file.name}`);
    const nextClaims = new Map(claims.value.map((claim) => [claim.id, claim]));
    for (const claim of parsed.claims) nextClaims.set(claim.id, claim);
    claims.value = [...nextClaims.values()];
    const original = careerProfile.value || emptyCareerProfile();
    const mergedProfile = mergeCareerProfileFromChat(original, parsed.profile);
    careerProfile.value = {
      ...mergedProfile.profile,
      ...(parsed.profile.experiences?.length
        ? { experiences: parsed.profile.experiences }
        : {}),
      masterResumeText: parsed.text,
      updatedAt: Date.now(),
    };
    discoveryBrowseAll.value = false;
    clearAiRecommendationCache();
    persist();
    if (careerProfile.value) {
      await api.put<CareerProfile>('/plugin/career-mode/profile', careerProfile.value).catch(() => null);
    }
    await Promise.all(parsed.claims.slice(0, 50).map((claim) =>
      api.post<CareerClaim>('/plugin/career-mode/claims', claim).catch(() => null),
    ));
    if (careerLead.value === 'ai') {
      if (showAiDiscovery.value) aiDiscoveryOpen.value = true;
      if (profileConfigured.value) void syncTargetJobs(true, true);
      else void loadDiscovery(true);
    }
    notify(`主简历已导入，生成 ${parsed.claims.length} 条候选证据。`);
  } catch (error) {
    notify(`主简历导入失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

function upsertApplicationDraft(draft: CareerApplicationDraft): void {
  const index = applicationDrafts.value.findIndex((item) => item.id === draft.id);
  if (index >= 0) applicationDrafts.value[index] = draft;
  else applicationDrafts.value = [draft, ...applicationDrafts.value];
  persist();
}

function openApplication(draft?: CareerApplicationDraft): void {
  if (draft) {
    if (!jobs.value.some((job) => job.id === draft.jobId)) {
      notify('这份材料关联的岗位已不存在。');
      return;
    }
    selectedJobId.value = draft.jobId;
  }
  if (!selectedJob.value) {
    notify('先选择一个岗位，再准备申请材料。');
    return;
  }
  applicationOpen.value = true;
}

async function openCareerSource(source: CareerJobSource): Promise<void> {
  if (!source.url || browserOpening.value) return;
  browserSource.value = source;
  browserPreviewOpen.value = true;
  browserOpening.value = true;
  await nextTick();
  try {
    const opened = await chatStore.openBrowserUrl(source.url, source.name);
    if (!opened) window.open(source.url, '_blank', 'noopener,noreferrer');
  } catch (error) {
    notify(`右侧预览打开失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    browserOpening.value = false;
  }
}

function closeCareerImport(): void {
  importOpen.value = false;
  browserPreviewOpen.value = false;
  browserOpening.value = false;
}

function saveFollowUp(payload: {
  type: 'follow-up' | 'interview' | 'offer' | 'note';
  note: string;
  at: number;
}): void {
  const job = selectedJob.value;
  if (!job) return;
  const now = Date.now();
  const event = {
    id: `timeline-${now}`,
    type: payload.type,
    at: payload.at,
    note: payload.note,
  };
  job.nextAction = payload.note;
  job.nextActionAt = payload.at;
  job.timeline = [...(job.timeline || []), event].slice(-100);
  scheduledReminders.value = [
    ...scheduledReminders.value.filter((item) => item.jobId !== job.id),
    {
      id: `career-reminder-${job.id}`,
      jobId: job.id,
      company: job.company,
      jobTitle: job.title,
      type: payload.type,
      note: payload.note,
      dueAt: payload.at,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    },
  ];
  followUpOpen.value = false;
  persist();
  syncJobPatch(job, {
    nextAction: job.nextAction,
    nextActionAt: job.nextActionAt,
    timeline: job.timeline,
  });
  notify('下一步跟进已保存。');
  void scheduleCareerNotifications(scheduledReminders.value);
  void pollReminders();
}

async function pollReminders(): Promise<void> {
  try {
    const result = await api.get<{ items: CareerReminder[] }>('/plugin/career-mode/reminders/due');
    if ('error' in result) return;
    dueReminders.value = Array.isArray(result.data.items) ? result.data.items : [];
    for (const reminder of dueReminders.value) {
      if (notifiedReminderIds.has(reminder.id)) continue;
      notifiedReminderIds.add(reminder.id);
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification('求职跟进到期', {
          body: `${reminder.company} · ${reminder.jobTitle}：${reminder.note}`,
        });
      }
    }
  } catch {
    // Reminder polling is best-effort; the unified inbox remains the source of truth.
  }
}

async function acknowledgeReminders(ids: string[]): Promise<void> {
  if (!ids.length) return;
  dueReminders.value = dueReminders.value.filter((item) => !ids.includes(item.id));
  scheduledReminders.value = scheduledReminders.value.filter((item) => !ids.includes(item.id));
  void scheduleCareerNotifications(scheduledReminders.value);
  try {
    await api.post('/plugin/career-mode/reminders/ack', { ids });
  } catch {
    // The next due poll restores any reminder the server did not acknowledge.
  }
}

async function enableCareerNotifications(): Promise<void> {
  const granted = await requestCareerNotificationPermission().catch(() => false);
  notificationPermission.value = await careerNotificationPermission().catch(() => 'unsupported');
  if (granted) {
    await scheduleCareerNotifications(scheduledReminders.value).catch(() => {});
    notify('求职跟进系统提醒已开启。');
  } else {
    notify('系统提醒未开启，可在系统设置中允许通知。');
  }
}

function openReminder(jobId: string): void {
  if (jobs.value.some((job) => job.id === jobId)) {
    activeTab.value = 'jobs';
    selectedJobId.value = jobId;
    if (window.matchMedia('(max-width: 900px)').matches) showDetail.value = true;
  }
  const reminder = dueReminders.value.find((item) => item.jobId === jobId);
  if (reminder) void acknowledgeReminders([reminder.id]);
}

async function addImportedJob(payload: { url: string; text: string; source: string }): Promise<void> {
  let remoteJd: { url: string; title: string; jdText: string; source: string } | null = null;
  if (payload.url && !payload.text) {
    try {
      const imported = await api.post<{ url: string; title: string; jdText: string; source: string }>(
        '/plugin/career-mode/jobs/import-url',
        { url: payload.url },
      );
      if (!('error' in imported)) remoteJd = imported.data;
    } catch {
      // The pending record still lets the user continue in AI or paste the JD manually.
    }
  }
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
    title: firstLine?.slice(0, 40) || remoteJd?.title?.slice(0, 200) || '待解析岗位',
    location: '待核验',
    workMode: '待核验',
    salary: '待核验',
    level: '待核验',
    source: remoteJd?.source || payload.source,
    sourceUrl: payload.url || undefined,
    availability: 'unknown',
    lastCheckedAt: Date.now(),
    verifiedAt: '刚刚导入',
    capturedAt: new Date().toISOString(),
    score: 0,
    confidence: 'low',
    recommendation: 'observe',
    summary: '岗位已加入待评估队列。先核验来源、硬性门槛和真实履历证据，再决定是否投入。',
    jdText: payload.text || remoteJd?.jdText || '',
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
  aiContextJobId.value = id;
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

function applySyncedJobs(incoming: CareerJob[]): void {
  if (!incoming.length) return;
  const byId = new Map(jobs.value.map((job) => [job.id, job]));
  for (const job of incoming) {
    const existing = byId.get(job.id);
    if (existing) {
      byId.set(job.id, { ...existing, ...job });
    } else {
      byId.set(job.id, job);
    }
  }
  jobs.value = [...byId.values()].sort((a, b) => b.score - a.score || (b.updatedAt || 0) - (a.updatedAt || 0));
  if (!jobs.value.some((job) => job.id === selectedJobId.value)) {
    selectedJobId.value = jobs.value[0]?.id || '';
  }
  if (aiContextJobId.value && !jobs.value.some((job) => job.id === aiContextJobId.value)) {
    aiContextJobId.value = '';
  }
  persist();
}

async function syncTargetJobs(refresh = false, notifyUser = false): Promise<void> {
  if (autoSyncLoading.value) return;
  if (!profileConfigured.value) {
    await loadDiscovery(refresh);
    if (notifyUser) {
      const count = discovery.value?.total || 0;
      notify(count ? `已刷新岗位发现，共 ${count} 个公开岗位。` : '暂无公开岗位，可调整筛选或稍后重试。');
    }
    return;
  }
  autoSyncLoading.value = true;
  autoSyncError.value = '';
  try {
    const result = await api.post<CareerAutoSyncResult>('/plugin/career-mode/auto-sync', {
      refresh,
      // 后台只刷新发现流与来源状态；岗位是否进入漏斗由用户明确选择。
      maxJobs: 0,
      minimumScore: 35,
    });
    if ('error' in result) {
      autoSyncError.value = result.error || '自动同步失败';
      discoveryError.value = autoSyncError.value;
      return;
    }
    applySyncedJobs(result.data.jobs);
    if (result.data.discovery) {
      discovery.value = result.data.discovery;
    } else if (result.data.discoveries?.length) {
      await loadDiscovery(false);
    }
    const discovered = result.data.discoveries?.length || result.data.discovery?.jobs.length || 0;
    if (!discovered && result.data.errors.length) {
      autoSyncError.value = result.data.errors[0]?.message || '公开岗位库暂时不可用。';
      discoveryError.value = autoSyncError.value;
    } else {
      discoveryError.value = '';
    }
    if (notifyUser) {
      notify(
        result.data.imported
          ? `已同步 ${result.data.imported} 个匹配岗位，发现流共 ${discovered} 个岗位。`
          : `发现流已更新 ${discovered} 个岗位，已跳过 ${result.data.duplicates} 个已在职位池的岗位。`,
      );
    }
  } catch (error) {
    autoSyncError.value = error instanceof Error ? error.message : String(error);
    discoveryError.value = autoSyncError.value;
    if (notifyUser) notify(`自动同步失败：${autoSyncError.value}`);
  } finally {
    autoSyncLoading.value = false;
  }
}

function handleSyncedJobs(payload: { jobs: CareerJob[]; message: string }): void {
  applySyncedJobs(payload.jobs);
  if (payload.jobs.length) notify(payload.message);
}

function reuseStory(story: CareerStory): void {
  story.useCount += 1;
  void api.post<CareerStory>('/plugin/career-mode/stories', story).catch(() => {});
  notify(`“${story.title}”已关联到当前岗位的面试准备。`);
}

function openStoryDialog(story?: CareerStory): void {
  editingStory.value = story || null;
  storyOpen.value = true;
}

function saveStory(input: Partial<CareerStory>): void {
  const now = Date.now();
  const next: CareerStory = {
    id: input.id || `story-${now}`,
    title: String(input.title || '').trim(),
    result: String(input.result || '').trim(),
    tags: Array.isArray(input.tags) ? input.tags : [],
    useCount: Math.max(0, Number(input.useCount) || 0),
    situation: String(input.situation || '').trim(),
    task: String(input.task || '').trim(),
    action: String(input.action || '').trim(),
    reflection: String(input.reflection || '').trim(),
    createdAt: input.createdAt || now,
    updatedAt: now,
  };
  const index = stories.value.findIndex((item) => item.id === next.id);
  if (index >= 0) stories.value[index] = next;
  else stories.value = [next, ...stories.value];
  storyOpen.value = false;
  editingStory.value = null;
  persist();
  void api.post<CareerStory>('/plugin/career-mode/stories', next).then((result) => {
    if ('error' in result) return;
    const serverIndex = stories.value.findIndex((item) => item.id === result.data.id);
    if (serverIndex >= 0) stories.value[serverIndex] = result.data;
    persist();
    notify('面试故事已保存。');
  }).catch(() => notify('服务端暂不可用，故事仅保存在本地。'));
}

async function exportCareerData(): Promise<void> {
  let snapshot: CareerBootstrap = {
    profile: careerProfile.value || {
      headline: '',
      targetRoles: [],
      locations: [],
      workModes: [],
      salaryFloor: null,
      currency: 'CNY_K',
      skills: [],
      exclusions: [],
      updatedAt: Date.now(),
    },
    jobs: jobs.value,
    claims: claims.value,
    resumeVersions: resumeVersions.value,
    stories: stories.value,
    loadedAt: Date.now(),
  };
  try {
    const result = await api.get<CareerBootstrap>('/plugin/career-mode/export');
    if (!('error' in result)) snapshot = result.data;
  } catch {
    // Local snapshot remains exportable offline.
  }
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, `求职档案-${new Date().toISOString().slice(0, 10)}.json`);
  notify('求职档案已导出，不包含模型密钥或账号凭据。');
}

async function importCareerData(file: File): Promise<void> {
  try {
    const parsed = JSON.parse(await file.text()) as CareerBootstrap;
    const result = await api.post<CareerBootstrap>('/plugin/career-mode/import', parsed);
    applyBootstrap('error' in result ? parsed : result.data);
    notify('求职档案已导入。');
  } catch (error) {
    notify(`档案导入失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function clearCareerData(): Promise<void> {
  if (!window.confirm('确认清空本人的求职档案、岗位、证据、简历版本和面试故事？此操作不可撤销。')) return;
  try {
    await api.delete('/plugin/career-mode/data');
  } catch {
    // Local cleanup still proceeds when the server is offline.
  }
  jobs.value = [];
  claims.value = [];
  resumeVersions.value = [];
  stories.value = [];
  applicationDrafts.value = [];
  dueReminders.value = [];
  scheduledReminders.value = [];
  selectedJobId.value = '';
  aiContextJobId.value = '';
  careerProfile.value = {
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
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
  notify('求职数据已清空。');
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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

watch(latestChatProfileSource, scheduleChatProfileLearning, { immediate: true });

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && showDetail.value) showDetail.value = false;
}

watch([jobs, resumeVersions, applicationDrafts, selectedJobId], persist, { deep: true });
watch([discoveryCategory, discoverySort, discoverySource], () => {
  if (discoveryViewActive.value) void loadDiscovery();
});
watch(profileConfigured, (configured) => {
  if (configured) return;
  if (discoverySort.value === 'match') {
    discoverySort.value = 'recommended';
  }
  clearAiRecommendationCache();
  discoveryBrowseAll.value = false;
});
watch(
  () => careerProfile.value?.updatedAt,
  (updatedAt, previous) => {
    if (previous && updatedAt && updatedAt !== previous) {
      clearAiRecommendationCache();
      discoveryBrowseAll.value = false;
    }
  },
);
watch(careerLead, (lead) => {
  if (lead === 'ai') {
    void loadDiscovery();
    if (profileConfigured.value) void syncTargetJobs();
    return;
  }
  if (activeTab.value === 'jobs' && !jobs.value.length) void loadDiscovery();
});
onMounted(() => {
  void careerNotificationPermission().then((permission) => { notificationPermission.value = permission; });
  void loadState().then(() => {
    void pollReminders();
    if (careerLead.value === 'ai') {
      void loadDiscovery();
      if (profileConfigured.value) void syncTargetJobs();
    } else if (activeTab.value === 'jobs' && !jobs.value.length) {
      void loadDiscovery();
    }
  });
  reminderTimer = window.setInterval(() => { void pollReminders(); }, 30_000);
  autoSyncTimer = window.setInterval(() => {
    if (careerLead.value === 'ai' && !autoSyncLoading.value) void syncTargetJobs(true);
    else if (discoveryViewActive.value && !discoveryLoading.value) void loadDiscovery(true);
  }, 30 * 60_000);
  document.addEventListener('keydown', onKeydown);
});
onBeforeUnmount(() => {
  window.clearTimeout(toastTimer);
  window.clearTimeout(discoveryQueryTimer);
  window.clearTimeout(chatProfileTimer);
  window.clearInterval(reminderTimer);
  window.clearInterval(autoSyncTimer);
  document.removeEventListener('keydown', onKeydown);
});
</script>

<style scoped>
</style>

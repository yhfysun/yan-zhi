<template>
  <section class="career-ai-recommend" aria-label="AI 岗位推荐">
    <template v-if="!profileConfigured">
      <div class="career-ai-recommend-intro">
        <span class="career-ai-recommend-icon"><Sparkles :size="20" /></span>
        <h2>先让 AI 了解你，再找适合的岗位</h2>
        <p>设置目标岗位或导入主简历后，AI 会从公开岗位池里筛选适合你的机会，并说明匹配理由与缺口。</p>
        <div class="career-ai-recommend-intro-actions">
          <button class="career-button primary" type="button" @click="emit('edit-profile')">
            <Settings2 :size="15" />
            设置求职目标
          </button>
          <button class="career-button" type="button" @click="emit('show-all')">
            <BriefcaseBusiness :size="15" />
            先浏览全部岗位
          </button>
        </div>
      </div>
    </template>

    <template v-else>
      <div v-if="result" class="career-ai-recommend-bar">
        <div class="career-ai-recommend-bar-main">
          <span class="career-ai-recommend-icon"><Sparkles :size="15" /></span>
          <div>
            <strong>AI 为你筛出 {{ result.items.length }} 个值得优先看的岗位</strong>
            <small>{{ result.summary }} · {{ result.model }} · 从 {{ result.candidateCount }} 个候选岗位中筛选</small>
          </div>
        </div>
        <div class="career-ai-recommend-bar-actions">
          <button
            class="career-button small"
            type="button"
            :disabled="loading"
            @click="emit('recommend', true)"
          >
            <RefreshCw :size="14" :class="{ 'career-spin': loading }" />
            {{ loading ? '分析中' : '重新分析' }}
          </button>
          <button class="career-button small" type="button" @click="emit('show-all')">
            <BriefcaseBusiness :size="14" />
            全部公开岗位
          </button>
        </div>
      </div>

      <div v-else-if="loading" class="career-ai-recommend-loading" role="status" aria-live="polite">
        <div class="career-ai-recommend-loading-head">
          <LoaderCircle class="career-spin" :size="18" />
          <div>
            <strong>AI 正在分析公开岗位池</strong>
            <small>先按画像预筛候选岗位，再由大模型判断方向、能力和现实条件是否适合。</small>
          </div>
        </div>
        <div v-for="index in 4" :key="index" class="career-ai-recommend-skeleton">
          <span></span><span></span><span></span>
        </div>
      </div>

      <div v-else-if="error" class="career-ai-recommend-empty is-error" role="status">
        <AlertTriangle :size="24" />
        <strong>AI 岗位推荐暂时失败</strong>
        <span>{{ error }}</span>
        <div>
          <button class="career-button primary" type="button" @click="emit('recommend', true)">
            <RefreshCw :size="15" />
            重试
          </button>
          <button class="career-button" type="button" @click="emit('show-all')">浏览全部岗位</button>
        </div>
      </div>

      <div v-else class="career-ai-recommend-intro">
        <span class="career-ai-recommend-icon"><Sparkles :size="20" /></span>
        <h2>让 AI 帮你找适合的岗位</h2>
        <p>不用逐个添加岗位。AI 会先读取公开岗位池，再结合你的目标、技能、地点/薪资偏好和履历证据，筛出更值得优先看的岗位，并解释匹配理由与缺口。</p>
        <small class="career-ai-recommend-consent">
          会发送职业画像、简历摘要和候选岗位摘要到当前模型；只做筛选建议，不会自动投递。
        </small>
        <div class="career-ai-recommend-intro-actions">
          <button class="career-button primary" type="button" @click="emit('recommend', false)">
            <Sparkles :size="15" />
            AI 帮我筛选适合的岗位
          </button>
          <button class="career-button" type="button" @click="emit('show-all')">
            <BriefcaseBusiness :size="15" />
            先浏览全部岗位
          </button>
        </div>
      </div>
    </template>

    <template v-if="profileConfigured && result">
      <div v-if="result.items.length" class="career-ai-recommend-list" role="list">
        <article
          v-for="job in result.items"
          :key="jobKey(job)"
          class="career-ai-recommend-row"
          role="listitem"
        >
          <button
            class="career-ai-recommend-main"
            type="button"
            :aria-label="`查看 AI 推荐详情：${job.title}`"
            @click="emit('preview', job)"
          >
            <div class="career-ai-recommend-title">
              <span class="career-ai-fit" :class="job.ai?.fitLevel || 'possible'">
                {{ fitLabel(job) }} {{ job.ai?.fitScore ?? job.matchScore }}
              </span>
              <h3>{{ job.title }}</h3>
              <span class="career-discovery-badge source">{{ job.sourceName }}</span>
              <span v-if="job.inFunnel" class="career-discovery-badge joined">已在漏斗</span>
            </div>
            <div class="career-ai-recommend-meta">
              <span><Building2 :size="13" /> {{ job.company }}</span>
              <span><MapPin :size="13" /> {{ job.location }}</span>
              <span class="salary"><Wallet :size="13" /> {{ job.salary }}</span>
              <span>{{ job.education }}</span>
            </div>
            <p v-if="job.ai?.reason" class="career-ai-recommend-reason">{{ job.ai.reason }}</p>
            <div v-if="job.ai?.gaps?.length" class="career-ai-recommend-gaps">
              <span v-for="gap in job.ai.gaps.slice(0, 2)" :key="gap">待确认：{{ gap }}</span>
            </div>
          </button>
          <div class="career-ai-recommend-actions">
            <button
              class="career-button small"
              :class="job.inFunnel ? 'soft' : 'primary'"
              type="button"
              :disabled="busyJobId === jobKey(job)"
              @click="emit('join', job)"
            >
              <LoaderCircle v-if="busyJobId === jobKey(job)" class="career-spin" :size="14" />
              <CheckCircle2 v-else-if="job.inFunnel" :size="14" />
              <Plus v-else :size="14" />
              {{ job.inFunnel ? '已在漏斗' : '加入漏斗' }}
            </button>
            <button
              class="career-icon-button career-discovery-open"
              type="button"
              aria-label="查看 AI 分析详情"
              title="查看 AI 分析详情"
              @click="emit('preview', job)"
            >
              <Eye :size="15" />
            </button>
          </div>
        </article>
      </div>

      <div v-else class="career-ai-recommend-empty">
        <SearchX :size="24" />
        <strong>AI 暂时没有筛出明显匹配的岗位</strong>
        <span>可以调整目标岗位或放宽条件，也可以先浏览全部公开岗位。</span>
        <div>
          <button class="career-button" type="button" @click="emit('show-all')">浏览全部岗位</button>
        </div>
      </div>

      <footer class="career-ai-recommend-foot">
        <span><ShieldCheck :size="13" /> AI 推荐只做筛选建议，投递和最终判断由你确认。</span>
        <span>依据职业画像、简历摘要与候选岗位摘要生成</span>
      </footer>
    </template>
  </section>
</template>

<script setup lang="ts">
import {
  AlertTriangle,
  BriefcaseBusiness,
  Building2,
  CheckCircle2,
  Eye,
  LoaderCircle,
  MapPin,
  Plus,
  RefreshCw,
  SearchX,
  Settings2,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-vue-next';
import type {
  CareerAiRecommendationResult,
  CareerFeedJob,
} from '@yan-zhi/shared';

const props = defineProps<{
  result: CareerAiRecommendationResult | null;
  loading: boolean;
  error: string;
  profileConfigured: boolean;
  busyJobId: string;
}>();

const emit = defineEmits<{
  recommend: [refresh: boolean];
  preview: [job: CareerFeedJob];
  join: [job: CareerFeedJob];
  'show-all': [];
  'edit-profile': [];
}>();

function jobKey(job: CareerFeedJob): string {
  return `${job.sourceId}:${job.externalId}`;
}

function fitLabel(job: CareerFeedJob): string {
  const level = job.ai?.fitLevel || 'possible';
  if (level === 'strong') return '强匹配';
  if (level === 'possible') return '可沟通';
  if (level === 'stretch') return '可尝试';
  return '暂不推荐';
}
</script>

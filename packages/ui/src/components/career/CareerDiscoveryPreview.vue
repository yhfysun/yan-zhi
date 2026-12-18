<template>
  <Teleport to="body">
    <Transition name="career-preview">
      <div v-if="open && job" class="career-preview-mask" @mousedown.self="emit('close')">
        <aside
          class="career-preview"
          role="dialog"
          aria-modal="true"
          :aria-label="`岗位详情：${job.title}`"
        >
          <header class="career-preview-head">
            <div class="career-preview-topline">
              <span class="career-preview-source">
                <span class="career-source-dot" aria-hidden="true"></span>
                {{ job.sourceName }}
                <em v-if="job.isNew">新发布</em>
                <em v-else-if="(job.heatScore || 0) >= 60">热门</em>
              </span>
              <button
                ref="closeRef"
                class="career-icon-button"
                type="button"
                aria-label="关闭岗位详情"
                @click="emit('close')"
              >
                <X :size="18" />
              </button>
            </div>
            <h2>{{ job.title }}</h2>
            <p>{{ job.company }}</p>
          </header>

          <div class="career-preview-scroll">
            <div class="career-preview-meta">
              <span><MapPin :size="14" /> {{ job.location }}</span>
              <span class="salary"><Wallet :size="14" /> {{ job.salary }}</span>
              <span>{{ job.education }}</span>
              <span v-if="job.workMode && job.workMode !== '待核验'">{{ job.workMode }}</span>
            </div>

            <div v-if="job.ai" class="career-preview-ai">
              <div class="career-preview-ai-head">
                <span class="career-preview-ai-score" :class="job.ai.fitLevel">{{ job.ai.fitScore }}</span>
                <div>
                  <strong>AI 推荐 · {{ fitLabel(job.ai.fitLevel) }}</strong>
                  <small v-if="job.ai.model">由 {{ job.ai.model }} 结合画像与履历证据判断</small>
                </div>
              </div>
              <p class="career-preview-ai-reason">{{ job.ai.reason }}</p>
              <div v-if="job.ai.gaps.length" class="career-preview-ai-gaps">
                <span v-for="gap in job.ai.gaps" :key="gap">待确认：{{ gap }}</span>
              </div>
              <p v-if="job.ai.nextStep" class="career-preview-ai-next">
                <strong>建议下一步：</strong>{{ job.ai.nextStep }}
              </p>
            </div>
            <div v-else-if="profileConfigured" class="career-preview-match">
              <span class="career-preview-score" :class="`band-${careerBand(job.matchScore).toLowerCase()}`">
                {{ job.matchScore }}
              </span>
              <div>
                <strong>画像匹配度</strong>
                <small>{{ job.matchReasons.join(' · ') || '已按当前目标偏好参与排序' }}</small>
              </div>
            </div>

            <section v-if="displayTags.length" class="career-preview-section">
              <h3>岗位标签</h3>
              <div class="career-preview-tags">
                <span v-for="tag in displayTags" :key="tag">{{ tag }}</span>
              </div>
            </section>

            <section class="career-preview-section">
              <h3>岗位描述</h3>
              <p class="career-preview-desc">{{ descriptionText }}</p>
            </section>

            <div v-if="joined" class="career-preview-status">
              <CheckCircle2 :size="14" />
              <span>已在职位漏斗中。可以继续浏览，或打开 AI 求职搭档围绕这个岗位评估。</span>
            </div>

            <p class="career-preview-note">
              <ShieldCheck :size="14" />
              来源：{{ job.sourceName }}。平台不会自动投递或联系招聘方，最终提交由你确认。
            </p>
          </div>

          <footer class="career-preview-footer">
            <button class="career-button" type="button" @click="emit('open-source', job)">
              <ExternalLink :size="15" />
              去原平台
            </button>
            <button
              v-if="joined"
              class="career-button primary"
              type="button"
              @click="emit('open-ai', job)"
            >
              <Sparkles :size="15" />
              用 AI 协作
            </button>
            <button
              v-else
              class="career-button primary"
              type="button"
              :disabled="busy"
              @click="emit('join', job)"
            >
              <LoaderCircle v-if="busy" class="career-spin" :size="15" />
              <Plus v-else :size="15" />
              {{ busy ? '加入中…' : '加入职位漏斗' }}
            </button>
          </footer>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  MapPin,
  Plus,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from 'lucide-vue-next';
import type { CareerAiFitLevel, CareerFeedJob } from '@yan-zhi/shared';
import { careerBand } from './career-model';

const props = defineProps<{
  open: boolean;
  job: CareerFeedJob | null;
  joined: boolean;
  busy: boolean;
  profileConfigured: boolean;
}>();

const emit = defineEmits<{
  close: [];
  join: [job: CareerFeedJob];
  'open-source': [job: CareerFeedJob];
  'open-ai': [job: CareerFeedJob];
}>();

const closeRef = ref<HTMLButtonElement | null>(null);
let lastFocusedElement: HTMLElement | null = null;

const descriptionText = computed(() => {
  const raw = String(props.job?.description || '').trim();
  if (raw) return raw.slice(0, 1800);
  return '这个来源只提供岗位列表摘要。可以打开原平台查看完整 JD，或先加入职位漏斗再补全岗位信息。';
});

const displayTags = computed(() => {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of props.job?.tags || []) {
    const tag = String(raw || '')
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 28);
    const key = tag.toLowerCase();
    if (tag.length < 2 || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= 6) break;
  }
  return tags;
});

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  emit('close');
}

function fitLabel(level: CareerAiFitLevel): string {
  if (level === 'strong') return '强匹配';
  if (level === 'possible') return '可沟通';
  if (level === 'stretch') return '可尝试';
  return '暂不推荐';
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

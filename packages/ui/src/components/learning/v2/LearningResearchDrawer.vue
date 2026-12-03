<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  AlertCircle,
  Check,
  ExternalLink,
  FileSearch,
  Globe2,
  LoaderCircle,
  Plus,
  Search,
  ShieldCheck,
  Video,
  X,
} from 'lucide-vue-next';
import { api } from '../../../api/client';

interface ResearchStatus {
  available: true;
  provider: 'builtin';
  version: string;
  message: string;
}

interface ResearchChannel {
  key: string;
  name: string;
  tier: 'default' | 'optional' | 'experimental';
  actions: string[];
  status: 'ready' | 'limited' | 'planned';
  limitation: string;
}

interface ResearchItem {
  id: string;
  channel: string;
  title: string;
  url: string;
  author: string;
  publishedAt: string;
  text: string;
}

interface ResearchFailure {
  channel: string;
  code: string;
  message: string;
  hint: string;
}

const props = defineProps<{
  open: boolean;
  subjectName: string;
  courseName: string;
  stepTitle: string;
  objective: string;
  citedUrls: string[];
}>();

const emit = defineEmits<{
  close: [];
  cite: [items: ResearchItem[]];
}>();

const drawerRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLButtonElement | null>(null);
const status = ref<ResearchStatus | null>(null);
const channels = ref<ResearchChannel[]>([]);
const selectedChannels = ref<string[]>(['web', 'bilibili', 'github']);
const query = ref('');
const loadingStatus = ref(false);
const searching = ref(false);
const error = ref('');
const errorHint = ref('');
const results = ref<ResearchItem[]>([]);
const failures = ref<ResearchFailure[]>([]);
const partial = ref(false);

const availableChannels = computed(() => channels.value
  .filter((channel) => channel.actions.includes('search'))
  .slice(0, 10));

const canSearch = computed(() => !!status.value && query.value.trim().length > 0 && selectedChannels.value.length > 0);

function inferenceQuery(): string {
  const title = props.stepTitle.trim();
  const objective = props.objective.trim();
  return title || objective || `核对《${props.courseName}》当前学习判断`;
}

function sourceIcon(channel: string) {
  return ['bilibili', 'youtube'].includes(channel) ? Video : channel === 'github' ? FileSearch : Globe2;
}

function channelLabel(channel: string): string {
  return channels.value.find((item) => item.key === channel)?.name || channel;
}

function sourceTrust(item: ResearchItem): string {
  if (item.channel === 'github') return '官方/代码';
  if (item.channel === 'xiaohongshu') return '个人经验';
  if (['bilibili', 'youtube'].includes(item.channel)) return '视频内容';
  return item.url ? '网页来源' : '检索结果';
}

function toggleChannel(key: string): void {
  selectedChannels.value = selectedChannels.value.includes(key)
    ? selectedChannels.value.filter((item) => item !== key)
    : [...selectedChannels.value, key];
}

async function loadStatus(): Promise<void> {
  loadingStatus.value = true;
  error.value = '';
  try {
    const statusResponse = await api.get<ResearchStatus>('/research/status');
    if ('error' in statusResponse) throw new Error(String(statusResponse.error));
    status.value = statusResponse.data;
    const channelResponse = await api.get<ResearchChannel[]>('/research/channels');
    if ('error' in channelResponse) throw new Error(String(channelResponse.error));
    channels.value = channelResponse.data || [];
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loadingStatus.value = false;
  }
}

async function runSearch(): Promise<void> {
  if (!canSearch.value) return;
  searching.value = true;
  error.value = '';
  errorHint.value = '';
  results.value = [];
  failures.value = [];
  partial.value = false;
  try {
    const response = await api.post<{
      ok: boolean;
      partial: boolean;
      items: ResearchItem[];
      failures: ResearchFailure[];
    }>('/research/search', {
      query: query.value.trim(),
      channels: selectedChannels.value,
      limit: 6,
    });
    if ('error' in response) {
      error.value = String(response.error);
      errorHint.value = String((response as { hint?: unknown }).hint || '');
      return;
    }
    results.value = response.data.items || [];
    failures.value = response.data.failures || [];
    partial.value = response.data.partial;
    if (!results.value.length && !failures.value.length) {
      error.value = '没有找到可用来源。换一个更具体的检索问题再试。';
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    searching.value = false;
  }
}

function cite(item: ResearchItem): void {
  emit('cite', [item]);
  ElMessage.success('已引用到本步');
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
    return;
  }
  if (event.key !== 'Tab' || !drawerRef.value) return;
  const focusable = [...drawerRef.value.querySelectorAll<HTMLElement>(
    'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )];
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

watch(() => props.open, async (open) => {
  if (!open) return;
  query.value = inferenceQuery();
  if (!status.value) await loadStatus();
  await nextTick();
  closeRef.value?.focus();
}, { immediate: true });
</script>

<template>
  <div v-if="open" class="learning-research-layer" @click.self="emit('close')" @keydown="onKeydown">
    <aside ref="drawerRef" class="learning-research-drawer" role="dialog" aria-modal="true" aria-labelledby="learning-research-title">
      <header class="learning-research-head">
        <div><span>当前步骤 · 只读查证</span><h2 id="learning-research-title">联网调研</h2><small>{{ subjectName }} / {{ courseName }}</small></div>
        <button ref="closeRef" type="button" aria-label="关闭联网查证" @click="emit('close')"><X :size="18" /></button>
      </header>

      <section class="learning-research-context">
        <span>待查证判断</span>
        <p>{{ stepTitle || objective || `核对《${courseName}》当前学习判断` }}</p>
      </section>

      <div v-if="loadingStatus" class="learning-research-state" aria-live="polite">
        <LoaderCircle :size="17" class="is-spinning" />正在读取本地联网能力…
      </div>

      <template v-else>
        <form class="learning-research-form" @submit.prevent="runSearch">
          <label>
            <span>检索问题</span>
            <textarea v-model="query" rows="3" placeholder="只检索当前步骤需要核对的信息" />
          </label>
          <div class="learning-research-channels" aria-label="检索渠道">
            <button
              v-for="channel in availableChannels"
              :key="channel.key"
              type="button"
              :class="{ active: selectedChannels.includes(channel.key) }"
              :aria-pressed="selectedChannels.includes(channel.key)"
              @click="toggleChannel(channel.key)"
            >
              {{ channel.name }}<small v-if="channel.status === 'limited'">公开索引</small>
            </button>
          </div>
          <button class="learning-research-submit" type="submit" :disabled="!canSearch || searching">
            <LoaderCircle v-if="searching" :size="15" class="is-spinning" />
            <Search v-else :size="15" />
            {{ searching ? '检索中…' : '查证当前步骤' }}
          </button>
        </form>

        <div v-if="error" class="learning-research-error" role="alert">
          <AlertCircle :size="15" /><span>{{ error }}<small v-if="errorHint">{{ errorHint }}</small></span>
        </div>

        <div class="learning-research-results" aria-live="polite">
          <header v-if="results.length">
            <b>{{ results.length }} 条来源</b>
            <span v-if="partial">部分渠道不可用</span>
            <span v-else>外部内容按可信度分层</span>
          </header>
          <article v-for="item in results" :key="item.id" :class="{ cited: citedUrls.includes(item.url) }">
            <div class="learning-source-meta">
              <span><component :is="sourceIcon(item.channel)" :size="13" />{{ channelLabel(item.channel) }}</span>
              <em>{{ sourceTrust(item) }}</em>
            </div>
            <h3>{{ item.title }}</h3>
            <p>{{ item.text }}</p>
            <div class="learning-source-foot">
              <span>{{ item.author || '来源未标注作者' }}<template v-if="item.publishedAt"> · {{ item.publishedAt }}</template></span>
              <div>
                <a v-if="item.url" :href="item.url" target="_blank" rel="noopener noreferrer" aria-label="打开来源"><ExternalLink :size="14" /></a>
                <button type="button" :class="{ cited: citedUrls.includes(item.url) }" :disabled="citedUrls.includes(item.url)" @click="cite(item)">
                  <Check v-if="citedUrls.includes(item.url)" :size="13" /><Plus v-else :size="13" />
                  {{ citedUrls.includes(item.url) ? '已引用' : '引用到本步' }}
                </button>
              </div>
            </div>
          </article>
          <div v-if="failures.length" class="learning-research-failures">
            <div v-for="failure in failures" :key="`${failure.channel}:${failure.code}`">
              <b>{{ channelLabel(failure.channel) }}</b>
              <span>{{ failure.message }}<template v-if="failure.hint"> {{ failure.hint }}</template></span>
            </div>
          </div>
        </div>
      </template>

      <footer class="learning-research-foot">
        <ShieldCheck :size="14" />
        <span>言智内置只读连接器 · 来源只进入当前课时证据，不自动完成课程。</span>
      </footer>
    </aside>
  </div>
</template>

<style scoped src="./learning-research-drawer.css"></style>

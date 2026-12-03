<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { Check, LoaderCircle, Sparkles, X } from 'lucide-vue-next';
import type { StoryChapter, StoryProject, StoryReview } from '@yan-zhi/shared';
import { api } from '../../api/client';

type StageStatus = 'pending' | 'running' | 'done' | 'failed';

interface GenerationJob {
  id: string;
  status: 'running' | 'completed' | 'failed';
  stages: Record<'plan' | 'context' | 'draft' | 'review' | 'settle', StageStatus>;
  error?: string;
  result?: { project: StoryProject; chapter: StoryChapter; review: StoryReview };
}

const props = defineProps<{
  open: boolean;
  projectId: string;
  chapterId: string;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'done', result: { project: StoryProject; chapter: StoryChapter; review: StoryReview }): void;
}>();

const STAGE_LABELS: Array<{ key: keyof GenerationJob['stages']; label: string; detail: string }> = [
  { key: 'plan', label: '章节规划', detail: '目标、必须保留事实、禁止项与伏笔' },
  { key: 'context', label: '上下文整理', detail: '规则、人物、事实和最近章节摘要' },
  { key: 'draft', label: '草稿生成', detail: '默认模型按上下文写出本章正文' },
  { key: 'review', label: '连续性审稿', detail: '对照事实、规则和章节目标' },
  { key: 'settle', label: '状态结算', detail: '正文、审稿记录与观察事实一起落盘' },
];

const job = ref<GenerationJob | null>(null);
const error = ref('');
let timer: ReturnType<typeof setInterval> | null = null;

function stopPolling(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

async function start(): Promise<void> {
  error.value = '';
  const created = await api.post<{ job: GenerationJob }>(
    `/plugin/novel-studio/projects/${encodeURIComponent(props.projectId)}/chapters/${encodeURIComponent(props.chapterId)}/generate`,
    {},
  );
  if ('error' in created) {
    error.value = created.error;
    return;
  }
  job.value = created.data.job;
  stopPolling();
  timer = setInterval(async () => {
    if (!job.value) return;
    const result = await api.get<{ job: GenerationJob }>(
      `/plugin/novel-studio/generation-jobs/${encodeURIComponent(job.value.id)}`,
    );
    if ('error' in result) {
      error.value = result.error;
      stopPolling();
      return;
    }
    job.value = result.data.job;
    if (job.value.status === 'failed') {
      error.value = job.value.error || '生成失败';
      stopPolling();
    } else if (job.value.status === 'completed' && job.value.result) {
      emit('done', job.value.result);
      stopPolling();
    }
  }, 400);
}

function close(): void {
  stopPolling();
  emit('close');
}

watch(() => props.open, (open) => {
  if (open) void start();
  else stopPolling();
});

onBeforeUnmount(stopPolling);
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="novel-sheet-mask" @click.self="close">
      <section class="novel-work-sheet" role="dialog" aria-modal="true" aria-labelledby="novel-generate-title">
        <header class="novel-dialog-head">
          <div>
            <span class="novel-eyebrow">AI PIPELINE</span>
            <h2 id="novel-generate-title">生成下一章</h2>
          </div>
          <button type="button" class="novel-icon-button" aria-label="关闭" @click="close">
            <X :size="16" />
          </button>
        </header>
        <div class="novel-sheet-body">
          <p class="novel-review-source">阶段来自真实任务状态，不显示模拟进度。</p>
          <ol class="novel-generate-stages">
            <li v-for="stage in STAGE_LABELS" :key="stage.key" :class="`is-${job?.stages[stage.key] || 'pending'}`">
              <span class="novel-generate-icon">
                <Check v-if="job?.stages[stage.key] === 'done'" :size="15" />
                <LoaderCircle v-else-if="job?.stages[stage.key] === 'running'" :size="15" class="is-spinning" />
                <Sparkles v-else :size="15" />
              </span>
              <span>
                <strong>{{ stage.label }}</strong>
                <small>{{ stage.detail }}</small>
              </span>
            </li>
          </ol>
          <div v-if="error" class="novel-inline-error" role="alert">{{ error }}</div>
        </div>
        <footer class="novel-dialog-foot">
          <button type="button" class="novel-button" @click="close">{{ job?.status === 'running' ? '后台继续' : '关闭' }}</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

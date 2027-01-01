<script setup lang="ts">
// 学生守护 · 单步学习台（一次只显示一道题，遵守学习模式设计准则 §2/§3）。
// 不出现规则设置、统计和题库列表；家长控制留在家长端。
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { ArrowLeft, Check, Lock, RotateCcw, ShieldCheck } from 'lucide-vue-next';
import { guardianApi, type EntitlementView, type PublicQuestion } from './guardian-api';

const props = defineProps<{ childId: string; childName: string }>();
const emit = defineEmits<{ (e: 'exit'): void }>();

const loading = ref(false);
const error = ref('');
const entitlement = ref<EntitlementView | null>(null);
const queue = ref<PublicQuestion[]>([]);
const index = ref(0);
const picked = ref<string[]>([]);
const textAnswer = ref('');
const submitted = ref<{
  correct: boolean | null;
  answer: unknown;
  explanation: string;
  rubric: string;
} | null>(null);

const current = computed(() => queue.value[index.value] ?? null);
const startedAt = Date.now();
const STATUS_TEXT: Record<string, string> = {
  study: '学习中', free: '娱乐已解锁', paused: '家长已暂停', locked: '等待解锁',
};

function resetInput() {
  picked.value = [];
  textAnswer.value = '';
  submitted.value = null;
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const data = await guardianApi.study(props.childId);
    entitlement.value = data.entitlement;
    queue.value = data.questions;
    index.value = 0;
    resetInput();
  } catch (e: any) {
    error.value = e.message || '加载任务失败';
  } finally {
    loading.value = false;
  }
}

function selectOption(opt: string) {
  if (!current.value || submitted.value) return;
  if (current.value.kind === 'multi') {
    const i = picked.value.indexOf(opt);
    if (i >= 0) picked.value.splice(i, 1);
    else picked.value.push(opt);
  } else {
    picked.value = [opt];
  }
}

async function submit() {
  if (!current.value || submitted.value) return;
  const q = current.value;
  const answer = q.kind === 'judge'
    ? (q.options?.[Number(picked.value[0])] ?? picked.value[0] ?? '')
    : ['single', 'multi'].includes(q.kind)
      ? (q.kind === 'multi' ? picked.value : picked.value[0] ?? '')
      : textAnswer.value;
  const isEmpty = Array.isArray(answer) ? answer.length === 0 : !String(answer ?? '').trim();
  if (isEmpty) { error.value = '请先作答'; return; }
  try {
    const res = await guardianApi.submitAnswer(props.childId, q.id, answer);
    entitlement.value = res.entitlement;
    let formatted: unknown = res.question.answer;
    if (['single', 'multi', 'judge'].includes(q.kind) && Array.isArray(q.options)) {
      const idx = (v: unknown) => {
        const n = Number(v);
        return Number.isInteger(n) && q.options[n] !== undefined ? q.options[n] : String(v ?? '');
      };
      formatted = Array.isArray(res.question.answer)
        ? res.question.answer.map(idx).join('、')
        : idx(res.question.answer);
    }
    submitted.value = {
      correct: res.grade.correct,
      answer: formatted,
      explanation: res.question.explanation,
      rubric: res.question.rubric,
    };
  } catch (e: any) {
    error.value = e.message || '提交失败';
  }
}

function next() {
  if (index.value + 1 < queue.value.length) {
    index.value += 1;
    resetInput();
    error.value = '';
  } else {
    load();
  }
}

function exit() {
  const mins = Math.min(120, Math.round((Date.now() - startedAt) / 60_000));
  if (mins > 0) guardianApi.usage(props.childId, mins, 0).catch(() => {});
  emit('exit');
}

/** 电视遥控器：方向键切选项，确定键提交 / 下一题 */
function onKeydown(e: KeyboardEvent) {
  if (submitted.value) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'OK') { e.preventDefault(); next(); }
    return;
  }
  const opts = current.value?.options ?? [];
  if (!opts.length) return;
  if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key)) {
    e.preventDefault();
    const dir = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
    const cur = Number(picked.value[0] ?? -1);
    picked.value = [String((cur + dir + opts.length) % opts.length)];
  } else if (e.key === 'Enter' || e.key === ' ' || e.key === 'OK') {
    e.preventDefault();
    submit();
  }
}

onMounted(() => { load(); window.addEventListener('keydown', onKeydown); });
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
  const mins = Math.min(120, Math.round((Date.now() - startedAt) / 60_000));
  if (mins > 0) guardianApi.usage(props.childId, mins, 0).catch(() => {});
});
</script>

<template>
  <section class="gz-session" data-guardian-study>
    <header class="gz-session-head">
      <button type="button" class="gz-link" @click="exit"><ArrowLeft :size="16" />返回家长页</button>
      <span class="gz-session-name">{{ childName }} · 今日任务</span>
      <span class="gz-session-badge">{{ entitlement ? STATUS_TEXT[entitlement.status] : '' }}</span>
    </header>

    <p v-if="error" class="gz-error" role="alert">{{ error }}</p>
    <div v-if="loading" class="gz-muted">正在加载今日任务…</div>

    <template v-else-if="entitlement && !entitlement.canLearn">
      <div class="gz-locked">
        <Lock :size="28" />
        <h3>暂时无法开始学习</h3>
        <p>{{ entitlement.reason }}</p>
        <p class="gz-muted">请找家长处理，或稍后再来。</p>
      </div>
    </template>

    <template v-else-if="current">
      <div class="gz-progress">
        <span>第 {{ index + 1 }} / {{ queue.length }} 题 · {{ current.difficulty }}</span>
        <span v-if="entitlement">今日剩余娱乐 {{ entitlement.remainingPlayMin }} 分钟</span>
      </div>

      <article class="gz-question">
        <div class="gz-stem">{{ current.stem }}</div>

        <div v-if="current.options?.length" class="gz-options">
          <button
            v-for="(opt, i) in current.options"
            :key="i"
            type="button"
            :class="{ active: picked.includes(String(i)) }"
            :disabled="!!submitted"
            @click="selectOption(String(i))"
          >
            <span class="gz-option-letter">{{ String.fromCharCode(65 + i) }}</span>{{ opt }}
          </button>
        </div>

        <div v-else class="gz-input-wrap">
          <textarea
            v-if="current.kind === 'subjective'"
            v-model="textAnswer"
            :disabled="!!submitted"
            rows="4"
            placeholder="写下你的答案（家长会复核）"
          />
          <input
            v-else
            v-model="textAnswer"
            :disabled="!!submitted"
            placeholder="输入答案后提交"
            @keyup.enter="submit"
          />
        </div>

        <div v-if="submitted" class="gz-feedback" :class="{ ok: submitted.correct === true, wait: submitted.correct === null }">
          <div class="gz-feedback-title">
            <Check v-if="submitted.correct === true" :size="16" />
            <ShieldCheck v-else-if="submitted.correct === null" :size="16" />
            <RotateCcw v-else :size="16" />
            <b>{{ submitted.correct === true ? '答对了' : submitted.correct === null ? '已提交，等待家长批改' : '再看看' }}</b>
          </div>
          <p v-if="submitted.correct === false || submitted.correct === null">参考答案：{{ submitted.answer }}</p>
          <p v-if="submitted.explanation">解析：{{ submitted.explanation }}</p>
          <button type="button" class="gz-primary" @click="next">{{ index + 1 < queue.length ? '下一题' : '完成本轮' }}</button>
        </div>
        <button v-else type="button" class="gz-primary" @click="submit">提交答案</button>
      </article>

      <p v-if="entitlement" class="gz-hint">{{ entitlement.reason }}</p>
    </template>

    <div v-else class="gz-locked">
      <ShieldCheck :size="28" />
      <h3>今天的任务已完成</h3>
      <p>没有待作答的题目；家长发布新练习后可继续。</p>
      <button type="button" class="gz-link" @click="exit">返回</button>
    </div>
  </section>
</template>

<style scoped>
.gz-session { max-width: 760px; margin: 0 auto; padding: 24px 20px 48px; }
.gz-session-head { display: flex; align-items: center; gap: 12px; margin-bottom: 20px; }
.gz-session-name { font-weight: 600; flex: 1; }
.gz-session-badge, .gz-progress span:last-child { font-size: 12px; color: var(--color-text-secondary); }
.gz-link { display: inline-flex; align-items: center; gap: 6px; background: none; border: 0; color: var(--color-text-secondary); cursor: pointer; }
.gz-progress { display: flex; justify-content: space-between; font-size: 13px; color: var(--color-text-secondary); margin-bottom: 12px; }
.gz-question { border: 1px solid var(--color-border); border-radius: 12px; padding: 24px; background: var(--el-bg-color); }
.gz-stem { font-size: 17px; line-height: 1.6; margin-bottom: 18px; white-space: pre-wrap; }
.gz-options { display: grid; gap: 10px; margin-bottom: 18px; }
.gz-options button { display: flex; align-items: center; gap: 10px; text-align: left; padding: 12px 14px; border: 1px solid var(--color-border); border-radius: 8px; background: transparent; color: inherit; cursor: pointer; font-size: 14px; }
.gz-options button.active { border-color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 10%, transparent); }
.gz-options button:disabled { cursor: default; }
.gz-option-letter { font-weight: 600; color: var(--color-primary); }
.gz-input-wrap input, .gz-input-wrap textarea { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid var(--color-border); border-radius: 8px; background: transparent; color: inherit; font: inherit; margin-bottom: 18px; }
.gz-primary { padding: 10px 24px; border: 0; border-radius: 8px; background: var(--color-primary); color: #fff; cursor: pointer; font-weight: 600; }
.gz-feedback { margin-top: 16px; padding: 14px; border-radius: 8px; background: color-mix(in srgb, var(--color-danger) 8%, transparent); }
.gz-feedback.ok { background: color-mix(in srgb, var(--color-success, #2e9e5b) 10%, transparent); }
.gz-feedback.wait { background: color-mix(in srgb, var(--color-primary) 8%, transparent); }
.gz-feedback-title { display: flex; align-items: center; gap: 6px; }
.gz-feedback p { font-size: 13px; margin: 6px 0; }
.gz-locked { text-align: center; padding: 64px 20px; color: var(--color-text-secondary); }
.gz-locked h3 { color: inherit; margin: 12px 0 6px; }
.gz-hint, .gz-muted, .gz-error { font-size: 13px; color: var(--color-text-secondary); margin-top: 14px; }
.gz-error { color: var(--color-danger); }
</style>

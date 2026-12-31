<template>
  <div class="career-interview-layout">
    <section class="career-panel">
      <header class="career-panel-head">
        <div>
          <h2>模拟面试 · {{ sessions.length }} 场</h2>
          <p>按岗位 JD 和可量化经历出题，逐题作答，整场结束后自动进复盘。</p>
        </div>
      </header>
      <div class="career-interview-start">
        <select v-model="selectedJobId" class="career-interview-select" aria-label="选择岗位">
          <option value="">选择岗位（JD 出题）</option>
          <option v-for="job in jobs" :key="job.id" :value="job.id">
            {{ job.company }} · {{ job.title }}
          </option>
        </select>
        <input
          v-if="!selectedJobId"
          v-model="freeTitle"
          class="career-interview-select"
          placeholder="还没选岗位？输入目标岗位名，直接开练"
          @keyup.enter="startInterview"
        />
        <button class="career-button primary small" type="button" :disabled="starting || !canStart" @click="startInterview">
          {{ starting ? '出题中…' : '开始模拟' }}
        </button>
      </div>
      <div class="career-interview-list">
        <button
          v-for="session in sessions"
          :key="session.id"
          type="button"
          class="career-interview-item"
          :class="{ selected: activeId === session.id }"
          @click="openSession(session.id)"
        >
          <strong>{{ session.jobTitle }}</strong>
          <small>{{ session.company || '自拟岗位' }} · {{ formatDate(session.createdAt) }}</small>
          <span class="career-interview-status" :class="session.status">{{ session.status === 'ongoing' ? '进行中' : '已复盘' }}</span>
        </button>
        <div v-if="!sessions.length" class="career-empty compact">
          <Mic :size="22" />
          <strong>还没有模拟场次</strong>
          <span>选一个岗位开始第一场模拟面试。</span>
        </div>
      </div>
    </section>

    <div class="career-interview-content">
      <aside class="career-panel career-interview-main">
        <template v-if="activeSession">
          <header class="career-panel-head">
            <div>
              <h2>{{ activeSession.jobTitle }}</h2>
              <p>{{ activeSession.company || '自拟岗位' }} · 共 {{ activeSession.questions.length }} 题 · 已练 {{ answeredCount }} 题</p>
            </div>
            <div class="career-panel-actions">
              <button v-if="activeSession.status === 'ongoing'" class="career-button ghost small" type="button" @click="bankOpen = !bankOpen">
                {{ bankOpen ? '收起题库' : '查看完整题库' }}
              </button>
              <button
                v-if="activeSession.status === 'ongoing'"
                class="career-button small"
                :class="finishArmed ? 'primary' : 'ghost'"
                type="button"
                @click="armFinish"
              >
                {{ finishArmed ? '再点一次确认结束' : '结束本场' }}
              </button>
            </div>
          </header>
          <div class="career-panel-body">
            <details v-if="bankOpen" class="career-interview-bank" open>
              <summary>题库与已练记录（{{ answeredCount }} / {{ activeSession.questions.length }}）</summary>
              <div
                v-for="q in activeSession.questions"
                :key="q.index"
                class="career-interview-bank-item"
                :class="{ answered: !!answerOf(q.index), current: currentQuestion?.index === q.index }"
              >
                <span class="career-interview-bank-mark">{{ answerOf(q.index) ? '✓' : currentQuestion?.index === q.index ? '▶' : q.index + 1 }}</span>
                <div>
                  <strong>{{ q.question }}</strong>
                  <p v-if="answerOf(q.index)">{{ answerOf(q.index)!.answer }}</p>
                  <small v-if="answerOf(q.index)?.stuck">卡壳{{ answerOf(q.index)!.note ? `：${answerOf(q.index)!.note}` : '' }}</small>
                </div>
              </div>
            </details>
            <template v-if="activeSession.status === 'ongoing' && currentQuestion">
              <div class="career-interview-card">
                <div class="career-interview-card-head">
                  <span class="career-interview-progress">第 {{ currentQuestion.index + 1 }} / {{ activeSession.questions.length }} 题</span>
                  <em>{{ currentQuestion.category }}</em>
                </div>
                <p class="career-interview-question">{{ currentQuestion.question }}</p>
                <small class="career-interview-focus">{{ currentQuestion.focus }}</small>
                <textarea
                  v-model="answer"
                  class="career-interview-answer"
                  rows="4"
                  placeholder="按面试官的追问口径作答，写清量化结果…"
                ></textarea>
                <div class="career-interview-card-foot">
                  <label class="career-interview-stuck">
                    <input v-model="stuck" type="checkbox" />
                    这题没答好（记入复盘）
                  </label>
                  <button class="career-button primary" type="button" :disabled="!answer.trim() || submitting" @click="submitAnswer">
                    {{ submitting ? '提交中…' : '提交本题' }}
                  </button>
                </div>
                <input
                  v-if="stuck"
                  v-model="stuckNote"
                  class="career-interview-note"
                  placeholder="卡在哪：口径 / 证据 / 表达…"
                />
              </div>
            </template>
            <template v-else-if="activeSession.status === 'finished'">
              <div class="career-interview-done">
                <strong>本场已结束</strong>
                <span>已练 {{ answeredCount }} / {{ activeSession.questions.length }} 题，结论已并入下方定期复盘。</span>
              </div>
            </template>
            <template v-else>
              <div class="career-interview-done">
                <strong>本场题目都已练完</strong>
                <span>点右上「结束本场」收尾，结论会并入复盘。</span>
              </div>
            </template>
          </div>
        </template>
        <template v-else>
          <div class="career-interview-placeholder">
            <Mic :size="28" />
            <strong>从左侧选一场，或开一场新的模拟</strong>
            <span>逐题作答 · 卡壳即记 · 整场结束自动进复盘。</span>
          </div>
        </template>
      </aside>

      <aside class="career-panel career-interview-retro">
        <header class="career-panel-head">
          <div>
            <h2>定期复盘</h2>
            <p>投递 → 面试 → 复盘 → 改进</p>
          </div>
        </header>
        <div class="career-panel-body">
          <div v-if="summary" class="career-interview-retro-stats">
            <div><b>{{ Math.round(summary.answeredRate * 100) }}%</b><span>已练率</span></div>
            <div><b>{{ summary.totalSessions }}</b><span>已复盘场次</span></div>
            <div><b>{{ summary.answeredCount }}/{{ summary.totalQuestions }}</b><span>已练题数</span></div>
          </div>
          <div class="career-interview-retro-columns">
            <div v-if="summary?.frequentStuckQuestions?.length" class="career-interview-retro-block">
              <h3>高频卡壳</h3>
              <ul>
                <li v-for="item in summary.frequentStuckQuestions" :key="item.question">
                  {{ item.question }}<i>×{{ item.count }}</i>
                </li>
              </ul>
            </div>
            <div v-if="summary?.suggestions?.length" class="career-interview-retro-block">
              <h3>改进重点</h3>
              <ul>
                <li v-for="tip in summary.suggestions" :key="tip">{{ tip }}</li>
              </ul>
            </div>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Mic } from 'lucide-vue-next';
import { api } from '../../api/client';
import type { CareerJob } from '@yan-zhi/shared';

interface CareerInterviewQuestion { index: number; category: string; question: string; focus: string }
interface CareerInterviewAnswer { questionIndex: number; answer: string; stuck: boolean; note?: string | null }
interface CareerInterviewSession {
  id: string; jobId?: string | null; jobTitle: string; company?: string;
  questions: CareerInterviewQuestion[]; status: 'ongoing' | 'finished';
  createdAt: number; finishedAt?: number | null; answers?: CareerInterviewAnswer[];
}
interface CareerRetroSummary {
  totalSessions: number; totalQuestions: number; answeredCount: number; answeredRate: number;
  frequentStuckQuestions: Array<{ question: string; count: number }>;
  suggestions: string[];
}

const props = defineProps<{ jobs: readonly CareerJob[] }>();
const emit = defineEmits<{ toast: [message: string] }>();

const sessions = ref<CareerInterviewSession[]>([]);
const activeId = ref('');
const activeSession = ref<(CareerInterviewSession & { answers?: CareerInterviewAnswer[] }) | null>(null);
const summary = ref<CareerRetroSummary | null>(null);
const selectedJobId = ref('');
const freeTitle = ref('');
const starting = ref(false);
const submitting = ref(false);
const answer = ref('');
const stuck = ref(false);
const stuckNote = ref('');
const bankOpen = ref(false);
const finishArmed = ref(false);
let finishArmTimer: ReturnType<typeof setTimeout> | undefined;

const canStart = computed(() => !!selectedJobId.value || !!freeTitle.value.trim());

const currentQuestion = computed(() => {
  const session = activeSession.value;
  if (!session || session.status !== 'ongoing') return null;
  const answeredIdx = new Set((session.answers || []).map((a) => a.questionIndex));
  return session.questions.find((q) => !answeredIdx.has(q.index)) || null;
});
const answeredCount = computed(() => (activeSession.value?.answers || []).length);

function answerOf(index: number): CareerInterviewAnswer | undefined {
  return (activeSession.value?.answers || []).find((a) => a.questionIndex === index);
}

function armFinish(): void {
  if (finishArmed.value) { void finishSession(); return; }
  finishArmed.value = true;
  if (finishArmTimer) clearTimeout(finishArmTimer);
  finishArmTimer = setTimeout(() => { finishArmed.value = false; }, 3000);
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** apiFetch 双形态统一解包：{ result: { data } | ApiError } → data | null（失败不抛出） */
function unwrap<T>(res: unknown): T | null {
  if (!res || typeof res !== 'object') return null;
  const inner = (res as { result?: unknown }).result !== undefined ? (res as { result: unknown }).result : res;
  if (!inner || typeof inner !== 'object' || 'error' in (inner as Record<string, unknown>)) return null;
  const data = (inner as { data?: T }).data;
  return data === undefined ? null : data;
}

async function loadSessions(): Promise<void> {
  const data = unwrap<CareerInterviewSession[] | { items?: CareerInterviewSession[] }>(await api.get('/plugin/career-mode/interviews').catch(() => null));
  const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
  sessions.value = list;
}

async function loadSummary(): Promise<void> {
  summary.value = unwrap<CareerRetroSummary>(await api.get('/plugin/career-mode/retros/summary').catch(() => null));
}

async function openSession(id: string): Promise<void> {
  activeId.value = id;
  answer.value = '';
  stuck.value = false;
  stuckNote.value = '';
  activeSession.value = unwrap<CareerInterviewSession & { answers: CareerInterviewAnswer[] }>(
    await api.get(`/plugin/career-mode/interviews/${id}`).catch(() => null),
  );
}

async function startInterview(): Promise<void> {
  if (!canStart.value) return;
  starting.value = true;
  try {
    const body = selectedJobId.value
      ? { jobId: selectedJobId.value }
      : { jobTitle: freeTitle.value.trim() };
    const session = unwrap<CareerInterviewSession>(await api.post<CareerInterviewSession>('/plugin/career-mode/interviews', body));
    if (!session) throw new Error('empty');
    await loadSessions();
    await openSession(session.id);
    await loadSummary();
    emit('toast', `题库已生成（${session.questions.length} 题），开始逐题作答。`);
  } catch {
    emit('toast', '开题失败，请稍后再试。');
  } finally {
    starting.value = false;
  }
}

async function submitAnswer(): Promise<void> {
  const session = activeSession.value;
  const question = currentQuestion.value;
  if (!session || !question || !answer.value.trim()) return;
  submitting.value = true;
  try {
    await api.post(`/plugin/career-mode/interviews/${session.id}/answers`, {
      questionIndex: question.index,
      answer: answer.value,
      stuck: stuck.value,
      note: stuck.value ? stuckNote.value || undefined : undefined,
    });
    await openSession(session.id);
    emit('toast', '本题已记录。');
  } catch {
    emit('toast', '记录失败，请稍后再试。');
  } finally {
    submitting.value = false;
  }
}

async function finishSession(): Promise<void> {
  const session = activeSession.value;
  if (!session) return;
  try {
    await api.post(`/plugin/career-mode/interviews/${session.id}/finish`);
    await openSession(session.id);
    await loadSessions();
    await loadSummary();
    emit('toast', '本场已结束，复盘已更新。');
  } catch {
    emit('toast', '结束失败，请稍后再试。');
  }
}

onMounted(() => {
  void loadSessions();
  void loadSummary();
});
</script>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  RotateCcw,
  ShieldCheck,
  Truck,
} from 'lucide-vue-next';
import {
  SORTING_KNOWLEDGE_GAME,
  buildKnowledgeGameEvidence,
  createKnowledgeGameSession,
  verifyKnowledgeGame,
  type KnowledgeGameChoice,
  type KnowledgeGameEvidence,
  type KnowledgeGameMethodId,
  type KnowledgeGameRound,
} from '@yan-zhi/shared/learning/knowledge-game';

const props = defineProps<{
  seed?: number;
  courseName?: string;
}>();

const emit = defineEmits<{
  completed: [evidence: KnowledgeGameEvidence];
  attempted: [evidence: KnowledgeGameEvidence];
}>();

const attempt = ref(0);
const session = ref(createKnowledgeGameSession(props.seed ?? Date.now()));
const roundIndex = ref(0);
const choices = ref<KnowledgeGameChoice[]>([]);
const finished = ref(false);
const emitted = ref(false);
const attemptedRecorded = ref(false);

const currentRound = computed(() => session.value.rounds[roundIndex.value]);
const currentChoice = computed(() => choices.value[roundIndex.value]);
const answered = computed(() => Boolean(currentChoice.value));
const totalCost = computed(() => choices.value.reduce((sum, item) => sum + item.cost, 0));
const automaticVerification = computed(() => verifyKnowledgeGame(session.value));
const evidence = computed(() => choices.value.length === session.value.rounds.length
  ? buildKnowledgeGameEvidence(session.value, choices.value)
  : null);
const maxValue = computed(() => Math.max(...currentRound.value.values));

function methodLabel(methodId: KnowledgeGameMethodId): string {
  return currentRound.value.actions.find((action) => action.id === methodId)?.label || methodId;
}

function bestMethod(round: KnowledgeGameRound): KnowledgeGameMethodId {
  return round.actions
    .map((action) => action.id)
    .sort((left, right) => round.costs[left] - round.costs[right])[0];
}

function choose(methodId: KnowledgeGameMethodId): void {
  if (finished.value || answered.value) return;
  const round = currentRound.value;
  choices.value = [
    ...choices.value,
    {
      roundId: round.id,
      methodId,
      cost: round.costs[methodId],
      tags: round.tags[methodId],
    },
  ];
}

function advance(): void {
  if (!answered.value) return;
  if (roundIndex.value < session.value.rounds.length - 1) {
    roundIndex.value++;
    return;
  }
  finished.value = true;
  const result = evidence.value;
  if (result && !attemptedRecorded.value) {
    attemptedRecorded.value = true;
    emit('attempted', result);
  }
  if (result?.passed && !emitted.value) {
    emitted.value = true;
    emit('completed', result);
  }
}

function restart(): void {
  attempt.value++;
  session.value = createKnowledgeGameSession((props.seed ?? Date.now()) + attempt.value);
  roundIndex.value = 0;
  choices.value = [];
  finished.value = false;
  emitted.value = false;
  attemptedRecorded.value = false;
}

function feedbackFor(round: KnowledgeGameRound, choice: KnowledgeGameChoice): string {
  const best = bestMethod(round);
  const bestCost = round.costs[best];
  if (round.primaryRuleId === 'K1') {
    return choice.methodId === best
      ? `接近有序时，插入排序只用了 ${choice.cost} 次比较；归并仍按分治逐步合并，用了 ${round.costs.merge} 次。`
      : `这批货只错了两对，插入排序只需 ${bestCost} 次比较；你选择的方法用了 ${choice.cost} 次。`;
  }
  if (round.primaryRuleId === 'K2') {
    return choice.methodId === 'quick-last'
      ? `逆序输入让末位基准每次都切出极不均衡的两段，共用了 ${choice.cost} 次比较。`
      : `逆序数据下，${methodLabel(choice.methodId)}用了 ${choice.cost} 次比较，躲开了末位基准快排的平方级退化。`;
  }
  return choice.methodId === 'merge'
    ? `这车有 ${round.values.length} 箱且完全打乱；归并只用了 ${choice.cost} 次比较，稳定保持 n log n。`
    : `这车有 ${round.values.length} 箱且完全打乱；${methodLabel(choice.methodId)}用了 ${choice.cost} 次，而归并只需 ${round.costs.merge} 次。`;
}

function tagLabel(tag: string): string {
  const [rule, verdict] = tag.split(':');
  return `${rule} · ${verdict === 'follow' ? '规则成立' : '误区代价'}`;
}
</script>

<template>
  <section class="kg" data-knowledge-game="sorting-dispatch" :data-seed="session.seed">
    <header class="kg-head">
      <div>
        <span><Truck :size="15" />知识游戏 · 规则影响胜负</span>
        <h2>{{ SORTING_KNOWLEDGE_GAME.title }}</h2>
        <p>{{ SORTING_KNOWLEDGE_GAME.goal }}</p>
      </div>
      <div class="kg-head-status" :class="{ ok: automaticVerification.ok }">
        <ShieldCheck :size="16" />
        <span>{{ automaticVerification.ok ? 'K1–K3 自动验证通过' : '规则尚需检查' }}</span>
      </div>
    </header>

    <template v-if="!finished">
      <div class="kg-progress">
        <div>
          <span>第 {{ roundIndex + 1 }} / {{ session.rounds.length }} 批</span>
          <b>{{ currentRound.title }}</b>
        </div>
        <dl>
          <div><dt>已用比较</dt><dd>{{ totalCost }}</dd></div>
          <div><dt>总预算</dt><dd>{{ session.budget }}</dd></div>
        </dl>
      </div>

      <div class="kg-workbench">
        <section class="kg-load" aria-labelledby="kg-load-title">
          <header>
            <span>当前订单</span>
            <h3 id="kg-load-title">{{ currentRound.prompt }}</h3>
          </header>
          <div class="kg-values" aria-label="当前箱号顺序">
            <i
              v-for="(value, index) in currentRound.values"
              :key="`${roundIndex}-${index}-${value}`"
              :style="{ height: `${Math.max(10, Math.round(value / maxValue * 100))}%` }"
              :title="`第 ${index + 1} 箱：${value}`"
            />
          </div>
          <footer>
            <span>箱号从左到右</span>
            <small>{{ currentRound.values.length }} 箱 · {{ currentRound.pattern }}</small>
          </footer>
        </section>

        <section class="kg-actions" aria-labelledby="kg-actions-title">
          <header>
            <span>选择算法牌</span>
            <h3 id="kg-actions-title">先判断这批数据，再看比较次数</h3>
          </header>
          <div class="kg-action-grid">
            <button
              v-for="action in currentRound.actions"
              :key="action.id"
              type="button"
              :data-knowledge-action="action.id"
              :class="{ selected: currentChoice?.methodId === action.id }"
              :disabled="answered"
              @click="choose(action.id)"
            >
              <span>{{ action.label }}</span>
              <p>{{ action.summary }}</p>
              <footer>
                <small v-if="answered">{{ currentRound.costs[action.id] }} 次比较</small>
                <small v-else>选择后揭晓</small>
                <ArrowRight :size="15" />
              </footer>
            </button>
          </div>
        </section>
      </div>

      <section v-if="currentChoice" class="kg-feedback" aria-live="polite">
        <div>
          <span>{{ answered ? '本轮证据' : '等待选择' }}</span>
          <h3>{{ methodLabel(currentChoice.methodId) }} · {{ currentChoice.cost }} 次比较</h3>
          <p>{{ feedbackFor(currentRound, currentChoice) }}</p>
        </div>
        <div class="kg-tags">
          <span v-for="tag in currentChoice.tags" :key="tag">{{ tagLabel(tag) }}</span>
        </div>
        <button type="button" data-knowledge-next @click="advance">
          {{ roundIndex === session.rounds.length - 1 ? '核对总证据' : '下一批货' }}
          <ArrowRight :size="15" />
        </button>
      </section>
    </template>

    <section v-else class="kg-result" :class="{ passed: evidence?.passed }" data-knowledge-result>
      <header>
        <CheckCircle2 v-if="evidence?.passed" :size="26" />
        <CircleAlert v-else :size="26" />
        <div>
          <span>{{ evidence?.passed ? '实践证据已成立' : '比较预算超支' }}</span>
          <h2>{{ evidence?.passed ? '这次排序判断可以写回本课' : '这批选择还不能证明规则' }}</h2>
          <p>
            总比较 {{ evidence?.totalCost }} 次，预算 {{ evidence?.budget }} 次。
            {{ evidence?.passed ? 'K1–K3 的反事实差距与动作覆盖均通过。' : '请重读比较次数提示，再跑一批。' }}
          </p>
        </div>
      </header>
      <div class="kg-rule-list">
        <article v-for="rule in evidence?.automaticVerification.rules || []" :key="rule.ruleId">
          <span>{{ rule.ruleId }}</span>
          <div>
            <b>{{ rule.ok ? '规则已影响决策结果' : '规则差距不足' }}</b>
            <small>
              正确选择 {{ rule.informedCost }} 次 · 误区选择 {{ rule.misconceptionCost }} 次 ·
              差距 {{ Math.round(rule.gapRatio * 100) }}%
            </small>
          </div>
          <CheckCircle2 v-if="rule.ok" :size="16" />
        </article>
      </div>
      <footer>
        <small>{{ SORTING_KNOWLEDGE_GAME.boundary }}</small>
        <button type="button" @click="restart">
          <RotateCcw :size="15" />{{ evidence?.passed ? '再练一次' : '再来一单' }}
        </button>
        <span v-if="evidence?.passed"><ShieldCheck :size="15" />已记录到本课实践证据</span>
      </footer>
    </section>
  </section>
</template>

<style scoped>
.kg {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  color: #17211e;
  font-family: 'IBM Plex Sans', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}

.kg-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 16px;
  border: 1px solid #d6ddd8;
  border-radius: 8px;
  background:
    linear-gradient(120deg, rgba(15, 118, 110, 0.055), transparent 42%),
    #f8fbf9;
}

.kg-head > div:first-child { min-width: 0; }
.kg-head > div > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #0f766e;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.kg-head h2 {
  margin: 5px 0 0;
  color: #15221f;
  font-size: 22px;
  line-height: 1.2;
}

.kg-head p {
  max-width: 720px;
  margin: 6px 0 0;
  color: #5b6b64;
  font-size: 11px;
  line-height: 1.7;
}

.kg-head-status {
  display: inline-flex;
  min-height: 34px;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  flex: none;
  border: 1px solid #d6ddd8;
  border-radius: 6px;
  color: #6b7872;
  background: var(--color-surface);
  font-size: 10px;
  font-weight: 700;
}

.kg-head-status.ok {
  border-color: rgba(15, 118, 110, 0.3);
  color: #0f766e;
  background: rgba(15, 118, 110, 0.06);
}

.kg-progress {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid #dce2de;
  border-radius: 8px;
  background: var(--color-surface);
}

.kg-progress span,
.kg-progress b { display: block; }
.kg-progress span { color: #738078; font-size: 9px; }
.kg-progress b { margin-top: 2px; color: #1d2b26; font-size: 12px; }
.kg-progress dl { display: flex; gap: 18px; margin: 0; }
.kg-progress dl div { min-width: 64px; }
.kg-progress dt { color: #738078; font-size: 9px; }
.kg-progress dd {
  margin: 1px 0 0;
  color: #0f766e;
  font: 700 18px/1.1 ui-monospace, 'SFMono-Regular', Consolas, monospace;
}

.kg-workbench {
  display: grid;
  grid-template-columns: minmax(250px, 0.82fr) minmax(0, 1.18fr);
  gap: 10px;
}

.kg-load,
.kg-actions,
.kg-feedback,
.kg-result {
  min-width: 0;
  border: 1px solid #dce2de;
  border-radius: 8px;
  background: var(--color-surface);
}

.kg-load { padding: 14px; }
.kg-load header > span,
.kg-actions header > span {
  color: #0f766e;
  font-size: 9px;
  font-weight: 700;
}

.kg-load h3,
.kg-actions h3 {
  margin: 4px 0 0;
  color: #1c2a25;
  font-size: 13px;
  line-height: 1.5;
}

.kg-values {
  height: 150px;
  display: flex;
  align-items: flex-end;
  gap: 3px;
  margin-top: 12px;
  padding: 10px 8px 0;
  overflow: hidden;
  border-bottom: 1px solid #cfd8d3;
  background:
    repeating-linear-gradient(to top, transparent 0 29px, rgba(23, 33, 30, 0.055) 29px 30px),
    #f5f8f6;
}

.kg-values i {
  min-width: 3px;
  flex: 1;
  border-radius: 2px 2px 0 0;
  background: linear-gradient(to top, #0f766e, #5eead4);
}

.kg-load footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 8px;
  color: #738078;
  font-size: 9px;
}

.kg-load footer small { color: #8a958f; }
.kg-actions { padding: 14px; }
.kg-action-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 7px;
  margin-top: 11px;
}

.kg-action-grid button {
  display: flex;
  min-width: 0;
  min-height: 164px;
  flex-direction: column;
  padding: 11px;
  border: 1px solid #d7dfda;
  border-radius: 7px;
  background: #f9fbfa;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.kg-action-grid button:hover:not(:disabled) {
  border-color: rgba(15, 118, 110, 0.55);
  background: rgba(15, 118, 110, 0.045);
}

.kg-action-grid button.selected {
  border-color: #0f766e;
  box-shadow: inset 0 0 0 1px #0f766e;
  background: rgba(15, 118, 110, 0.07);
}

.kg-action-grid button:disabled { cursor: default; opacity: 1; }
.kg-action-grid button > span { color: #17332d; font-size: 12px; font-weight: 700; }
.kg-action-grid button > p {
  flex: 1;
  margin: 7px 0 10px;
  color: #64736c;
  font-size: 10px;
  line-height: 1.65;
}

.kg-action-grid button footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  color: #0f766e;
}

.kg-action-grid button footer small { font-size: 9px; }
.kg-feedback {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 14px;
  align-items: center;
  padding: 13px 14px;
  border-left: 3px solid #0f766e;
  background: #f6faf8;
}

.kg-feedback > div:first-child > span { color: #0f766e; font-size: 9px; font-weight: 700; }
.kg-feedback h3 { margin: 3px 0 0; color: #17211e; font-size: 13px; }
.kg-feedback p { margin: 4px 0 0; color: #5f6f68; font-size: 10px; line-height: 1.65; }
.kg-tags { display: flex; flex-wrap: wrap; gap: 5px; justify-content: flex-end; }
.kg-tags span {
  padding: 4px 7px;
  border: 1px solid rgba(15, 118, 110, 0.24);
  border-radius: 999px;
  color: #0f766e;
  background: rgba(15, 118, 110, 0.055);
  font-size: 9px;
  white-space: nowrap;
}

.kg-feedback > button,
.kg-result footer button {
  display: inline-flex;
  min-height: 40px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 12px;
  border: 1px solid #0f766e;
  border-radius: 6px;
  color: #fff;
  background: #0f766e;
  font: inherit;
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}

.kg-result { overflow: hidden; }
.kg-result > header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 18px;
  border-bottom: 1px solid #dce2de;
  background: #fff8ed;
}
.kg-result.passed > header { background: #eefaf6; }
.kg-result > header > svg { margin-top: 2px; flex: none; color: #b45309; }
.kg-result.passed > header > svg { color: #0f766e; }
.kg-result header span { color: #8a5a15; font-size: 9px; font-weight: 700; }
.kg-result.passed header span { color: #0f766e; }
.kg-result h2 { margin: 4px 0 0; color: #17211e; font-size: 20px; }
.kg-result p { margin: 5px 0 0; color: #5f6f68; font-size: 11px; line-height: 1.7; }
.kg-rule-list { display: grid; gap: 7px; padding: 12px 14px; }
.kg-rule-list article {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  padding: 10px;
  border: 1px solid #dce2de;
  border-radius: 7px;
  background: #fafcfb;
}
.kg-rule-list article > span {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border-radius: 6px;
  color: #0f766e;
  background: rgba(15, 118, 110, 0.08);
  font: 700 10px/1 ui-monospace, 'SFMono-Regular', Consolas, monospace;
}
.kg-rule-list b,
.kg-rule-list small { display: block; }
.kg-rule-list b { color: #1b2924; font-size: 11px; }
.kg-rule-list small { margin-top: 3px; color: #718078; font-size: 9px; line-height: 1.5; }
.kg-rule-list svg { color: #0f766e; }
.kg-result footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 14px;
  border-top: 1px solid #dce2de;
  color: #6f7c75;
  font-size: 9px;
  line-height: 1.6;
}
.kg-result footer > span { display: inline-flex; align-items: center; gap: 6px; color: #0f766e; font-weight: 700; }

@media (max-width: 900px) {
  .kg-head { flex-direction: column; }
  .kg-head-status { min-height: 40px; }
  .kg-workbench { grid-template-columns: 1fr; }
  .kg-action-grid { grid-template-columns: 1fr; }
  .kg-action-grid button { min-height: 116px; }
  .kg-feedback { grid-template-columns: 1fr; align-items: stretch; }
  .kg-tags { justify-content: flex-start; }
  .kg-feedback > button { min-height: 44px; }
}

@media (max-width: 520px) {
  .kg-head,
  .kg-load,
  .kg-actions { padding: 12px; }
  .kg-head h2 { font-size: 19px; }
  .kg-progress { align-items: flex-start; flex-direction: column; }
  .kg-progress dl { width: 100%; justify-content: space-between; }
  .kg-values { height: 126px; gap: 2px; }
  .kg-result footer { align-items: flex-start; flex-direction: column; }
  .kg-result footer button { width: 100%; min-height: 44px; }
}
</style>

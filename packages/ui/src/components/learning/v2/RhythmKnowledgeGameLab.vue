<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Music2,
  RotateCcw,
  ShieldCheck,
  Timer,
} from 'lucide-vue-next';
import {
  RHYTHM_KNOWLEDGE_GAME,
  buildRhythmKnowledgeGameEvidence,
  createRhythmKnowledgeGameSession,
  verifyRhythmKnowledgeGame,
  type RhythmFillOptionId,
  type RhythmKnowledgeChoice,
  type RhythmKnowledgeGameEvidence,
  type RhythmKnowledgeRound,
} from '@yan-zhi/shared/learning/knowledge-game';

const props = defineProps<{
  seed?: number;
}>();

const emit = defineEmits<{
  completed: [evidence: RhythmKnowledgeGameEvidence];
  attempted: [evidence: RhythmKnowledgeGameEvidence];
}>();

const attempt = ref(0);
const session = ref(createRhythmKnowledgeGameSession(props.seed ?? Date.now()));
const roundIndex = ref(0);
const choices = ref<RhythmKnowledgeChoice[]>([]);
const finished = ref(false);
const emitted = ref(false);
const attemptedRecorded = ref(false);

const currentRound = computed(() => session.value.rounds[roundIndex.value]);
const currentChoice = computed(() => choices.value[roundIndex.value]);
const answered = computed(() => Boolean(currentChoice.value));
const totalCost = computed(() => choices.value.reduce((sum, item) => sum + item.cost, 0));
const verification = computed(() => verifyRhythmKnowledgeGame(session.value));
const evidence = computed(() => choices.value.length === session.value.rounds.length
  ? buildRhythmKnowledgeGameEvidence(session.value, choices.value)
  : null);
const occupiedBeats = computed(() =>
  currentRound.value.events.reduce((sum, event) => sum + event.beats, 0),
);

function optionLabel(optionId: RhythmFillOptionId): string {
  return currentRound.value.actions.find((action) => action.id === optionId)?.label || optionId;
}

function bestOption(round: RhythmKnowledgeRound): RhythmFillOptionId {
  return round.actions
    .map((action) => action.id)
    .sort((left, right) => round.costs[left] - round.costs[right])[0];
}

function choose(optionId: RhythmFillOptionId): void {
  if (finished.value || answered.value) return;
  const round = currentRound.value;
  choices.value = [
    ...choices.value,
    {
      roundId: round.id,
      optionId,
      cost: round.costs[optionId],
      tags: round.tags[optionId],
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
  session.value = createRhythmKnowledgeGameSession((props.seed ?? Date.now()) + attempt.value);
  roundIndex.value = 0;
  choices.value = [];
  finished.value = false;
  emitted.value = false;
  attemptedRecorded.value = false;
}

function feedbackFor(round: RhythmKnowledgeRound, choice: RhythmKnowledgeChoice): string {
  const missing = round.missingBeats;
  const selected = round.actions.find((action) => action.id === choice.optionId);
  const sum = occupiedBeats.value + (selected?.beats || 0);
  if (choice.cost === 0) {
    return `已有时值 ${occupiedBeats.value} 拍，加上${selected?.label || ''}后共 ${sum} 拍，正好填满 ${round.meter} 小节。`;
  }
  return `这个小节还缺 ${missing} 拍；${selected?.label || ''}提供 ${selected?.beats || 0} 拍，补后是 ${sum} 拍，误差 ${choice.cost / 4} 拍。`;
}

function tagLabel(tag: string): string {
  const [rule, verdict] = tag.split(':');
  return `${rule} · ${verdict === 'follow' ? '规则成立' : '误区代价'}`;
}
</script>

<template>
  <section class="rkg" data-knowledge-game="rhythm-meter" :data-seed="session.seed">
    <header class="rkg-head">
      <div>
        <span><Music2 :size="15" />知识游戏 · 时值决定小节是否完整</span>
        <h2>{{ RHYTHM_KNOWLEDGE_GAME.title }}</h2>
        <p>{{ RHYTHM_KNOWLEDGE_GAME.goal }}</p>
      </div>
      <div class="rkg-head-status" :class="{ ok: verification.ok }">
        <ShieldCheck :size="16" />
        <span>{{ verification.ok ? 'R1–R3 自动验证通过' : '规则尚需检查' }}</span>
      </div>
    </header>

    <template v-if="!finished">
      <div class="rkg-progress">
        <div>
          <span>第 {{ roundIndex + 1 }} / {{ session.rounds.length }} 小节</span>
          <b>{{ currentRound.title }}</b>
        </div>
        <dl>
          <div><dt>拍号</dt><dd>{{ currentRound.meter }}</dd></div>
          <div><dt>累计误差</dt><dd>{{ totalCost }}</dd></div>
        </dl>
      </div>

      <div class="rkg-workbench">
        <section class="rkg-measure">
          <header>
            <span><Timer :size="14" />当前小节</span>
            <h3>{{ currentRound.prompt }}</h3>
          </header>
          <div class="rkg-measure-track" :aria-label="`${currentRound.meter} 小节时值分布`">
            <span
              v-for="(event, index) in currentRound.events"
              :key="`${currentRound.id}-${index}-${event.label}`"
              :style="{ flexGrow: event.beats }"
            >
              <b>{{ event.label }}</b>
              <small>{{ event.beats }} 拍</small>
            </span>
            <i :style="{ flexGrow: Math.max(currentRound.missingBeats, 0.25) }">
              缺 {{ currentRound.missingBeats }} 拍
            </i>
          </div>
          <dl>
            <div><dt>已有时值</dt><dd>{{ occupiedBeats }} 拍</dd></div>
            <div><dt>小节容量</dt><dd>{{ currentRound.measureBeats }} 拍</dd></div>
            <div><dt>仍缺</dt><dd>{{ currentRound.missingBeats }} 拍</dd></div>
          </dl>
        </section>

        <section class="rkg-actions">
          <header>
            <span>选择补全方式</span>
            <h3>先算时值，再选符号</h3>
          </header>
          <div class="rkg-action-grid">
            <button
              v-for="action in currentRound.actions"
              :key="action.id"
              type="button"
              :data-rhythm-action="action.id"
              :class="{ selected: currentChoice?.optionId === action.id }"
              :disabled="answered"
              @click="choose(action.id)"
            >
              <span>{{ action.label }}</span>
              <b>{{ action.beats }} 拍</b>
              <p>{{ action.summary }}</p>
              <small v-if="answered">{{ currentRound.costs[action.id] }} 误差</small>
              <small v-else>选择后核对</small>
            </button>
          </div>
        </section>
      </div>

      <section v-if="currentChoice" class="rkg-feedback" aria-live="polite">
        <div>
          <span>本轮节拍证据</span>
          <h3>{{ optionLabel(currentChoice.optionId) }} · {{ currentChoice.cost }} 误差</h3>
          <p>{{ feedbackFor(currentRound, currentChoice) }}</p>
        </div>
        <div class="rkg-tags">
          <span v-for="tag in currentChoice.tags" :key="tag">{{ tagLabel(tag) }}</span>
        </div>
        <button type="button" data-rhythm-next @click="advance">
          {{ roundIndex === session.rounds.length - 1 ? '核对总证据' : '修下一小节' }}
          <ArrowRight :size="15" />
        </button>
      </section>
    </template>

    <section v-else class="rkg-result" :class="{ passed: evidence?.passed }" data-knowledge-result>
      <header>
        <CheckCircle2 v-if="evidence?.passed" :size="26" />
        <CircleAlert v-else :size="26" />
        <div>
          <span>{{ evidence?.passed ? '实践证据已成立' : '仍有节拍误差' }}</span>
          <h2>{{ evidence?.passed ? '这三小节时值可以写回本课' : '先按拍号重新核对时值' }}</h2>
          <p>
            总误差 {{ evidence?.totalCost }}，预算 {{ evidence?.budget }}。
            {{ evidence?.passed ? 'R1–R3 的规则动作与反事实差距均通过。' : '请回到小节容量和附点时值，再跑一轮。' }}
          </p>
        </div>
      </header>
      <div class="rkg-rule-list">
        <article v-for="rule in evidence?.automaticVerification.rules || []" :key="rule.ruleId">
          <span>{{ rule.ruleId }}</span>
          <div>
            <b>{{ rule.ok ? '规则已影响决策结果' : '规则差距不足' }}</b>
            <small>
              正确选择 {{ rule.informedCost }} · 误区选择 {{ rule.misconceptionCost }} ·
              差距 {{ Math.round(rule.gapRatio * 100) }}%
            </small>
          </div>
          <CheckCircle2 v-if="rule.ok" :size="16" />
        </article>
      </div>
      <footer>
        <small>{{ RHYTHM_KNOWLEDGE_GAME.boundary }}</small>
        <button type="button" @click="restart">
          <RotateCcw :size="15" />{{ evidence?.passed ? '再练一次' : '再来一轮' }}
        </button>
        <span v-if="evidence?.passed"><ShieldCheck :size="15" />已记录到本课实践证据</span>
      </footer>
    </section>
  </section>
</template>

<style scoped src="./rhythm-knowledge-game.css"></style>

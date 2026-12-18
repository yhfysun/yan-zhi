<script setup lang="ts">
import { computed } from 'vue';
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Repeat2,
  ShieldCheck,
} from 'lucide-vue-next';
import {
  summarizeKnowledgeGameLearning,
  type AnyKnowledgeGameDefinition,
  type KnowledgeGameLearningRecord,
} from '@yan-zhi/shared/learning/knowledge-game';

const props = defineProps<{
  game: AnyKnowledgeGameDefinition;
  record: KnowledgeGameLearningRecord | null;
}>();

const emit = defineEmits<{
  answer: [optionId: string];
}>();

const summary = computed(() => summarizeKnowledgeGameLearning(props.record));
const latestAttempt = computed(() => props.record?.attempts.at(-1) || null);
const latestTransfer = computed(() => props.record?.transferAttempts.at(-1) || null);
const transferUnlocked = computed(() =>
  !!props.record?.attempts.some((attempt) => attempt.evidence.passed),
);
const transferPassed = computed(() => summary.value.transferPassed);

function optionState(optionId: string): 'selected' | 'correct' | 'wrong' | '' {
  if (latestTransfer.value?.selectedOptionId !== optionId) return '';
  return latestTransfer.value.correct ? 'correct' : 'wrong';
}
</script>

<template>
  <section class="kg-learning" data-knowledge-learning>
    <header>
      <div>
        <span><Repeat2 :size="15" />同一学习者证据</span>
        <h3>第 1 / 5 次游玩与游戏外迁移</h3>
        <p>自动验证只证明本次规则通过；重复游玩趋势和迁移题同时成立后，才标记学习效果证据完整。</p>
      </div>
      <strong :class="{ complete: summary.complete }">
        <ShieldCheck v-if="summary.complete" :size="16" />
        <CircleAlert v-else :size="16" />
        {{ summary.complete ? '学习效果证据完整' : '尚未形成学习效果结论' }}
      </strong>
    </header>

    <div class="kg-learning-attempts">
      <ol aria-label="五次游玩进度">
        <li
          v-for="index in 5"
          :key="index"
          :class="{
            done: summary.attemptCount >= index,
            current: summary.attemptCount + 1 === index,
          }"
        >
          <span>{{ index }}</span>
          <small>{{ summary.attemptCount >= index ? '已记录' : index === 1 ? '第 1 次' : index === 5 ? '第 5 次' : '待完成' }}</small>
        </li>
      </ol>
      <dl>
        <div><dt>尝试次数</dt><dd>{{ summary.attemptCount }} / 5</dd></div>
        <div><dt>首次误差</dt><dd>{{ summary.firstAttemptCost ?? '—' }}</dd></div>
        <div><dt>第五次误差</dt><dd>{{ summary.fifthAttemptCost ?? '—' }}</dd></div>
        <div>
          <dt>误差变化</dt>
          <dd>{{ summary.costImprovement === null ? '—' : summary.costImprovement >= 0 ? `-${summary.costImprovement}` : `+${Math.abs(summary.costImprovement)}` }}</dd>
        </div>
      </dl>
    </div>

    <section class="kg-learning-transfer" :class="{ locked: !transferUnlocked }">
      <header>
        <div>
          <span>游戏外迁移题</span>
          <h3>{{ game.transferQuestion.prompt }}</h3>
        </div>
        <small v-if="!transferUnlocked">先通过一次知识游戏后解锁</small>
        <small v-else-if="transferPassed" class="passed">迁移验证通过</small>
      </header>
      <div class="kg-learning-options">
        <button
          v-for="option in game.transferQuestion.options"
          :key="option.id"
          type="button"
          :class="optionState(option.id)"
          :disabled="!transferUnlocked || transferPassed"
          @click="emit('answer', option.id)"
        >
          <span>{{ option.label }}</span>
          <CheckCircle2 v-if="optionState(option.id) === 'correct'" :size="15" />
          <CircleAlert v-else-if="optionState(option.id) === 'wrong'" :size="15" />
          <ArrowRight v-else :size="15" />
        </button>
      </div>
      <p v-if="latestTransfer" :class="{ correct: latestTransfer.correct }" aria-live="polite">
        {{ latestTransfer.correct ? game.transferQuestion.explanation : '这次答案还没有完成迁移。请回到规则证据，再选一次。' }}
      </p>
    </section>

    <footer>
      <p v-if="latestAttempt">
        最近一次：{{ latestAttempt.evidence.passed ? '规则通过' : '规则未通过' }} ·
        误差 {{ latestAttempt.evidence.totalCost }}/{{ latestAttempt.evidence.budget }} ·
        第 {{ latestAttempt.attemptNumber }} 次
      </p>
      <p v-else>还没有游玩记录；完成本轮后才开始累计第 1 至第 5 次证据。</p>
    </footer>
  </section>
</template>

<style scoped src="./knowledge-game-learning-panel.css"></style>

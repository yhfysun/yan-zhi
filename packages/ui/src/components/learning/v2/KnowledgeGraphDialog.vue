<!-- KnowledgeGraphDialog.vue —— 学习总览层知识图谱与自适应诊断（2027-01-02）
     ★ 合规：图谱属于「进入学习前的导航层」，不进沉浸学习台；点知识点只发 start-lesson 事件，
       由总览层进入单步沉浸学习（见 docs/学习模式设计准则.md）。
       未接入真实图谱/题库数据时显示明确空态，禁止用假知识点冒充。 -->
<template>
  <el-dialog v-model="visible" :title="`${subjectName} · 知识图谱`" width="820px" append-to-body>
    <div v-if="!topics.length" class="kg-empty">
      <b>当前科目尚未接入知识点图谱数据</b>
      <p>图谱需要真实的知识点先修关系与配套题库；接入后可从任意知识点发起自适应诊断，溯源到最底层薄弱根因。</p>
      <p class="kg-hint">本入口仅在学习总览层展示，不进入沉浸学习台。</p>
    </div>
    <template v-else>
      <div class="kg-bar">
        <el-input v-model="keyword" size="small" clearable placeholder="搜索知识点" class="kg-search" />
        <button type="button" class="kg-btn" @click="targetId = topics[0].id">选为目标</button>
      </div>
      <div class="kg-body">
        <div class="kg-list">
          <button
            v-for="t in filtered"
            :key="t.id"
            type="button"
            class="kg-topic"
            :class="{ 'is-target': t.id === targetId }"
            @click="targetId = t.id"
          >
            <span class="kg-stage">{{ t.stage }}</span>
            <b>{{ t.name }}</b>
            <span class="kg-prereq">先修 {{ t.prerequisites.length }}</span>
          </button>
        </div>
        <div class="kg-detail">
          <template v-if="target">
            <div class="kg-detail-head">
              <b>{{ target.name }}</b>
              <span class="kg-stage">{{ target.stage }}</span>
            </div>
            <div class="kg-sub">上游先修（向上 2 层）</div>
            <div class="kg-chips">
              <span v-for="id in graph.ancestors" :key="id" class="kg-chip">{{ nameOf(id) }}</span>
              <span v-if="!graph.ancestors.length" class="kg-dim">无</span>
            </div>
            <div class="kg-sub">下游依赖（向下 1 层）</div>
            <div class="kg-chips">
              <span v-for="id in graph.descendants" :key="id" class="kg-chip is-down">{{ nameOf(id) }}</span>
              <span v-if="!graph.descendants.length" class="kg-dim">无</span>
            </div>
            <div v-if="result" class="kg-result">
              <div class="kg-sub">诊断结果</div>
              <div class="kg-stats">
                <span>已答 {{ result.stats.answered }}</span>
                <span>薄弱 {{ result.stats.weak }}</span>
                <span>不稳 {{ result.stats.shaky }}</span>
                <span>掌握 {{ result.stats.mastered }}</span>
              </div>
              <div v-if="result.rootCauses.length" class="kg-root">薄弱根因：{{ result.rootCauses.map(nameOf).join('、') }}</div>
              <div v-if="result.learningPath.length" class="kg-path">学习路径：{{ result.learningPath.map(nameOf).join(' → ') }}</div>
            </div>
            <div class="kg-actions">
              <button v-if="questions.length" type="button" class="kg-btn primary" @click="diagnose">自适应诊断</button>
              <button type="button" class="kg-btn" @click="emit('start-lesson', target.id); visible = false">进入单步学习 →</button>
            </div>
          </template>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  buildLocalPrereqGraph,
  runAdaptiveDiagnosis,
  type DiagnosisQuestion,
  type DiagnosisResult,
  type KnowledgeTopic,
} from '../../../utils/knowledge-diagnosis';

const props = withDefaults(defineProps<{
  subjectName: string;
  topics: KnowledgeTopic[];
  questions?: DiagnosisQuestion[];
  /** 注入答题器；未注入时只做图谱浏览，不显示假诊断结果 */
  answer?: (q: DiagnosisQuestion) => boolean;
}>(), { questions: () => [] });

const emit = defineEmits<{ 'start-lesson': [topicId: string] }>();
const visible = defineModel<boolean>('visible', { default: false });
const keyword = ref('');
const targetId = ref('');
const result = ref<DiagnosisResult | null>(null);

watch(() => props.topics, (list) => {
  if (list.length && !list.some((t) => t.id === targetId.value)) targetId.value = list[0].id;
}, { immediate: true });

const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  return q ? props.topics.filter((t) => t.name.toLowerCase().includes(q) || t.stage.includes(q)) : props.topics;
});
const target = computed(() => props.topics.find((t) => t.id === targetId.value) || null);
const graph = computed(() => buildLocalPrereqGraph(targetId.value, props.topics));
function nameOf(id: string): string { return props.topics.find((t) => t.id === id)?.name || id; }
function diagnose() {
  if (!props.answer || !targetId.value) return;
  result.value = runAdaptiveDiagnosis(targetId.value, props.topics, props.questions || [], props.answer);
}
</script>

<style scoped>
.kg-empty { padding: 26px; text-align: center; color: var(--color-text-secondary); }
.kg-empty b { color: var(--color-text); font-size: 14px; }
.kg-empty p { margin-top: 8px; font-size: 12px; }
.kg-hint { color: var(--color-text-tertiary); font-size: 11px; }
.kg-bar { display: flex; gap: 8px; margin-bottom: 10px; }
.kg-search { flex: 1; }
.kg-body { display: grid; grid-template-columns: 240px 1fr; gap: 10px; min-height: 320px; }
.kg-list { border: 1px solid var(--color-border); border-radius: var(--radius-xs); overflow-y: auto; max-height: 380px; }
.kg-topic { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; width: 100%; padding: 8px 10px; border: 0; border-bottom: 1px solid var(--color-border); background: var(--color-surface); color: var(--color-text); cursor: pointer; font-size: 12px; }
.kg-topic.is-target { background: var(--color-primary-soft); color: var(--color-primary); }
.kg-stage { font-size: 10px; color: var(--color-text-tertiary); }
.kg-prereq { font-size: 10px; color: var(--color-text-tertiary); }
.kg-detail { border: 1px solid var(--color-border); border-radius: var(--radius-xs); padding: 12px; overflow-y: auto; }
.kg-detail-head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.kg-sub { font-size: 11px; font-weight: 650; color: var(--color-text-secondary); margin: 10px 0 6px; }
.kg-chips { display: flex; flex-wrap: wrap; gap: 5px; }
.kg-chip { font-size: 11px; padding: 2px 7px; border-radius: var(--radius-xs); background: var(--color-primary-soft); color: var(--color-primary); }
.kg-chip.is-down { background: var(--color-success-soft); color: var(--color-success); }
.kg-dim { font-size: 11px; color: var(--color-text-tertiary); }
.kg-stats { display: flex; flex-wrap: wrap; gap: 10px; font-size: 11px; color: var(--color-text-secondary); }
.kg-root { margin-top: 6px; font-size: 11px; color: var(--color-danger); }
.kg-path { margin-top: 4px; font-size: 11px; color: var(--color-text-secondary); }
.kg-actions { display: flex; gap: 8px; margin-top: 14px; }
.kg-btn { border: 1px solid var(--color-border); border-radius: var(--radius-xs); background: var(--color-surface); color: var(--color-text); font-size: 12px; padding: 5px 10px; cursor: pointer; }
.kg-btn.primary { background: var(--color-primary); border-color: var(--color-primary); color: var(--color-surface); }
</style>

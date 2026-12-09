<!--
  P2 · 多模型同一提示词对比（方案 §9 P2）。
  经 drama_project op=model_compare：search_models 动态发现候选 → plan 逐模型按契约校验估价 → submit 同组并行提交 → report 轮询横向对齐。
  对比前提写死在契约里：同提示词、同参考矩阵，只换模型。缺价模型标「待补价」，不冒充免费。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  type DramaEngineRecipe,
  type DramaModelComparisonPlan,
  type DramaModelComparisonRow,
} from '@yan-zhi/shared';
import type { DramaLibtvChannel } from './useDramaLibtvChannel';
import {
  compareRowToContract,
  formatCostCny,
  modelCompareRows,
  normalizeDiscoveredModels,
  taskStatusLabel,
  type DramaModelCompareRow,
} from './dramaLibtvUi';

const props = defineProps<{
  libtv: DramaLibtvChannel;
  projectId: string;
  shotId: string;
  recipe?: DramaEngineRecipe;
  durationSec?: number;
  prompt?: string;
  connected: boolean;
}>();

const emit = defineEmits<{
  (event: 'notify', message: string): void;
}>();

const discovered = ref<DramaModelCompareRow[]>([]);
const selectedKeys = ref<string[]>([]);
const loadingModels = ref(false);
const submitting = ref(false);
const planError = ref('');
const plan = ref<DramaModelComparisonPlan | null>(null);
const submitted = ref<Array<{ modelKey: string; taskId: string; resumed: boolean }> | null>(null);
const reportRows = ref<DramaModelComparisonRow[]>([]);
const groupId = ref('');
const progress = ref<{ total: number; pending: number; done: number; failed: number } | null>(null);
let pollTimer: ReturnType<typeof setInterval> | null = null;

const compareRows = computed(() =>
  modelCompareRows(discovered.value, {
    id: props.shotId,
    duration: props.durationSec || 5,
    references: [],
    renderReferences: [],
  } as never, props.recipe),
);

const chosenContracts = computed(() =>
  selectedKeys.value
    .map((key) => discovered.value.find((item) => item.modelKey === key))
    .filter((row): row is DramaModelCompareRow => !!row)
    .map((row) => compareRowToContract(row, props.recipe)),
);

async function loadModels(): Promise<void> {
  if (!props.connected || loadingModels.value) return;
  loadingModels.value = true;
  planError.value = '';
  try {
    const raw = await props.libtv.searchModels();
    discovered.value = normalizeDiscoveredModels(raw);
    if (!discovered.value.length) {
      emit('notify', '未从 LibTV 发现可用模型，可稍后重试或手填配方');
      return;
    }
    // 默认选前 3 个可做对比的模型。
    selectedKeys.value = compareRows.value.filter((row) => !row.blockedReason).slice(0, 3).map((row) => row.modelKey);
    await buildPlan();
  } catch (error) {
    planError.value = error instanceof Error ? error.message : '模型发现失败';
  } finally {
    loadingModels.value = false;
  }
}

async function buildPlan(): Promise<void> {
  if (chosenContracts.value.length < 2) {
    plan.value = null;
    return;
  }
  planError.value = '';
  try {
    const result = await props.libtv.modelCompare<{ groupId: string; plan: DramaModelComparisonPlan }>({
      projectId: props.projectId,
      shotId: props.shotId,
      action: 'plan',
      candidates: chosenContracts.value,
      ...(props.prompt ? { prompt: props.prompt } : {}),
      ...(props.durationSec ? { durationSec: props.durationSec } : {}),
    });
    plan.value = result.plan;
    groupId.value = result.plan.groupId || result.groupId || '';
  } catch (error) {
    planError.value = error instanceof Error ? error.message : '对比计划失败';
  }
}

function toggleModel(key: string): void {
  const next = new Set(selectedKeys.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  selectedKeys.value = [...next];
  void buildPlan();
}

async function startCompare(): Promise<void> {
  if (chosenContracts.value.length < 2) {
    emit('notify', '至少选择 2 个模型才能对比');
    return;
  }
  submitting.value = true;
  try {
    const result = await props.libtv.modelCompare<{
      groupId: string;
      submitted: Array<{ modelKey: string; taskId: string; resumed: boolean }>;
      blocked: Array<{ modelKey: string }>;
    }>({
      projectId: props.projectId,
      shotId: props.shotId,
      action: 'submit',
      candidates: chosenContracts.value,
      ...(props.prompt ? { prompt: props.prompt } : {}),
      ...(props.durationSec ? { durationSec: props.durationSec } : {}),
    });
    groupId.value = result.groupId;
    submitted.value = result.submitted;
    emit('notify', `对比已提交 ${result.submitted.length} 个模型${result.blocked?.length ? `，${result.blocked.length} 个被契约阻断` : ''}`);
    startPolling();
  } catch (error) {
    emit('notify', `对比提交失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    submitting.value = false;
  }
}

async function fetchReport(): Promise<void> {
  if (!groupId.value) return;
  try {
    const result = await props.libtv.modelCompare<{
      rows: DramaModelComparisonRow[];
      progress: { total: number; pending: number; done: number; failed: number };
    }>({
      projectId: props.projectId,
      shotId: props.shotId,
      action: 'report',
      groupId: groupId.value,
    });
    reportRows.value = result.rows || [];
    progress.value = result.progress || null;
  } catch {
    // 轮询读取失败不阻断，下一拍再试。
  }
}

function startPolling(): void {
  if (pollTimer) clearInterval(pollTimer);
  void fetchReport();
  pollTimer = setInterval(() => void fetchReport(), 6000);
}

watch(() => props.connected, (ok) => {
  if (ok && !discovered.value.length) void loadModels();
}, { immediate: true });

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer);
});
</script>

<template>
  <section class="dmc" aria-label="多模型对比">
    <div class="dmc-head">
      <div>
        <span>多模型对比</span>
        <strong>同一提示词跑多个模型</strong>
      </div>
      <button type="button" class="dmc-btn" :disabled="loadingModels || !connected" @click="loadModels">
        {{ loadingModels ? '发现中…' : discovered.length ? '重新发现' : '读取模型' }}
      </button>
    </div>

    <p v-if="!connected" class="dmc-hint">LibTV 未连接，无法动态发现模型。</p>
    <p v-else-if="discovered.length" class="dmc-chips">
      <button
        v-for="row in compareRows"
        :key="row.modelKey"
        type="button"
        class="dmc-chip"
        :class="{ 'is-on': selectedKeys.includes(row.modelKey), 'is-blocked': !!row.blockedReason }"
        @click="toggleModel(row.modelKey)"
      >
        {{ row.modelKey }}
        <small v-if="row.blockedReason">{{ row.blockedReason }}</small>
        <small v-else>{{ formatCostCny(row.estimatedCostCny) }}</small>
      </button>
    </p>

    <p v-if="planError" class="dmc-error" role="alert">{{ planError }}</p>

    <div v-if="plan" class="dmc-plan">
      <div class="dmc-plan-summary">
        可提交 {{ plan.submittableCount }}/{{ plan.candidates.length }} · 预估合计 {{ formatCostCny(plan.estimatedTotalCostCny) }}
      </div>
      <ul class="dmc-plan-list">
        <li v-for="cand in plan.candidates" :key="cand.modelKey" :class="{ 'is-blocked': !cand.ok }">
          <strong>{{ cand.modelKey }}</strong>
          <span>{{ cand.durationSec }}s · 参考 {{ cand.referenceCount }}</span>
          <span>{{ formatCostCny(cand.estimatedCostCny) }}</span>
          <span v-if="!cand.ok" class="dmc-issues">
            {{ cand.issues.map((issue) => issue.message).join('；') }}
          </span>
          <small v-if="cand.note">{{ cand.note }}</small>
        </li>
      </ul>
      <p v-for="(note, i) in plan.notes" :key="i" class="dmc-note">{{ note }}</p>
      <button
        type="button"
        class="dmc-btn is-primary"
        :disabled="submitting || plan.submittableCount < 2"
        @click="startCompare"
      >
        {{ submitting ? '提交中…' : '发起对比生成' }}
      </button>
    </div>

    <div v-if="submitted" class="dmc-result">
      <div v-if="progress" class="dmc-progress">
        完成 {{ progress.done }} / 失败 {{ progress.failed }} / 进行 {{ progress.pending }}
      </div>
      <table class="dmc-table">
        <thead>
          <tr><th>模型</th><th>状态</th><th>已等待</th><th>预估</th><th>实际</th><th>产物</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in reportRows" :key="row.modelKey">
            <td>{{ row.modelKey }}</td>
            <td :class="`is-${row.latestStatus}`">{{ taskStatusLabel(row.latestStatus) }}</td>
            <td>{{ row.waitedSec }}s</td>
            <td>{{ formatCostCny(row.estimatedCostCny) }}</td>
            <td>{{ formatCostCny(row.actualCostCny) }}</td>
            <td>{{ row.hasOutput ? '✓' : '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.dmc { display: flex; flex-direction: column; gap: 8px; }
.dmc-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dmc-head span { display: block; font-size: 9px; color: var(--el-text-color-secondary); }
.dmc-head strong { font-size: 11px; }
.dmc-btn { padding: 4px 10px; font-size: 10px; border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); cursor: pointer; }
.dmc-btn:disabled { opacity: .5; cursor: not-allowed; }
.dmc-btn.is-primary { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.dmc-hint, .dmc-note, .dmc-progress { margin: 0; font-size: 9px; color: var(--el-text-color-secondary); }
.dmc-error { margin: 0; font-size: 9px; color: var(--el-color-danger); }
.dmc-chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 0; }
.dmc-chip { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: 3px 8px; font-size: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: 999px; background: transparent; color: var(--el-text-color-regular); cursor: pointer; }
.dmc-chip.is-on { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.dmc-chip.is-blocked small { color: var(--el-color-warning); }
.dmc-chip small { font-size: 8px; color: var(--el-text-color-placeholder); }
.dmc-plan-summary { font-size: 10px; font-weight: 600; }
.dmc-plan-list { margin: 4px 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 3px; }
.dmc-plan-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; font-size: 9px; }
.dmc-plan-list li.is-blocked { color: var(--el-text-color-placeholder); }
.dmc-issues { color: var(--el-color-danger); }
.dmc-table { width: 100%; border-collapse: collapse; font-size: 9px; }
.dmc-table th, .dmc-table td { text-align: left; padding: 2px 4px; border-bottom: 1px solid var(--el-border-color-lighter); }
.dmc-table td.is-failed { color: var(--el-color-danger); }
.dmc-table td.is-review { color: var(--el-color-warning); }
</style>

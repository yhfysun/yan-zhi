<!--
  P2 · 时间戳编辑 / 局部重生成 / 配音 / 字幕变体（方案 §9 P2）。
  经 drama_project op=shot_edit：plan 校验时间窗 → submit。
  只有「局部重生成」产生外部付费任务；时间戳/配音/字幕是本地后期，提交后给剪辑台/TTS 的回写指引，不谎报扣费。
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  DRAMA_SHOT_EDIT_LABEL,
  type DramaEngineRecipe,
  type DramaShot,
  type DramaShotEditKind,
  type DramaShotEditPlan,
} from '@yan-zhi/shared';
import type { DramaLibtvChannel } from './useDramaLibtvChannel';
import { formatCostCny } from './dramaLibtvUi';

const props = defineProps<{
  libtv: DramaLibtvChannel;
  projectId: string;
  shot: DramaShot;
  recipe?: DramaEngineRecipe;
  connected: boolean;
}>();

const emit = defineEmits<{
  (event: 'notify', message: string): void;
}>();

const KINDS: DramaShotEditKind[] = ['timestamp-cut', 'partial-regenerate', 'dubbing', 'subtitle'];
const kind = ref<DramaShotEditKind>('timestamp-cut');
const startSec = ref(0);
const endSec = ref(Math.min(3, props.shot.duration || 3));
const instruction = ref('');
const sourceTaskId = ref('');
const planning = ref(false);
const submitting = ref(false);
const error = ref('');
const plan = ref<DramaShotEditPlan | null>(null);
const resultHint = ref('');

const sourceTasks = computed(() => props.shot.externalTasks || []);
const isExternal = computed(() => kind.value === 'partial-regenerate');

function reset(): void {
  plan.value = null;
  error.value = '';
  resultHint.value = '';
}

const contractArg = computed(() => props.recipe?.modelKey
  ? { contract: {
      modelKey: props.recipe.modelKey,
      ...(props.recipe.maxDurationSec ? { maxDurationSec: props.recipe.maxDurationSec } : {}),
      ...(props.recipe.nativeAudio !== undefined ? { nativeAudio: props.recipe.nativeAudio } : {}),
      ...(props.recipe.pricing ? { pricing: props.recipe.pricing } : {}),
    } }
  : {});

async function buildPlan(): Promise<void> {
  reset();
  planning.value = true;
  try {
    const result = await props.libtv.shotEdit<{ plan: DramaShotEditPlan }>({
      projectId: props.projectId,
      shotId: props.shot.id,
      action: 'plan',
      editKind: kind.value,
      startSec: startSec.value,
      endSec: endSec.value,
      ...(instruction.value.trim() ? { instruction: instruction.value.trim() } : {}),
      ...(sourceTaskId.value ? { sourceTaskId: sourceTaskId.value } : {}),
      ...contractArg.value,
    });
    plan.value = result.plan;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '编辑计划失败';
  } finally {
    planning.value = false;
  }
}

async function submit(): Promise<void> {
  submitting.value = true;
  error.value = '';
  try {
    const result = await props.libtv.shotEdit<{ localOnly?: boolean; hint?: string; resumed?: boolean }>({
      projectId: props.projectId,
      shotId: props.shot.id,
      action: 'submit',
      editKind: kind.value,
      startSec: startSec.value,
      endSec: endSec.value,
      ...(instruction.value.trim() ? { instruction: instruction.value.trim() } : {}),
      ...(sourceTaskId.value ? { sourceTaskId: sourceTaskId.value } : {}),
      ...contractArg.value,
    });
    resultHint.value = result.hint || (result.localOnly ? '本地后期动作已排队。' : '局部重生成任务已按窗口提交。');
    emit('notify', result.localOnly ? `${DRAMA_SHOT_EDIT_LABEL[kind.value]}：本地处理，不扣费` : '局部重生成已提交');
  } catch (err) {
    // 阻断类错误（窗口越界等）以 message 呈现。
    error.value = err instanceof Error ? err.message : '编辑提交失败';
  } finally {
    submitting.value = false;
  }
}

watch(kind, () => { if (plan.value) void buildPlan(); });
</script>

<template>
  <section class="dse" aria-label="时间窗编辑">
    <div class="dse-head">
      <div><span>时间窗编辑</span><strong>局部重做而非整镜重拍</strong></div>
    </div>
    <div class="dse-kinds">
      <button
        v-for="k in KINDS"
        :key="k"
        type="button"
        class="dse-kind"
        :class="{ 'is-on': kind === k }"
        @click="kind = k"
      >{{ DRAMA_SHOT_EDIT_LABEL[k] }}</button>
    </div>

    <div class="dse-row">
      <label><span>起（秒）</span><input v-model.number="startSec" type="number" min="0" :max="shot.duration" /></label>
      <label><span>止（秒）</span><input v-model.number="endSec" type="number" min="0" :max="shot.duration" /></label>
    </div>
    <label v-if="sourceTasks.length" class="dse-field">
      <span>来源任务（局部重生成前后段）</span>
      <select v-model="sourceTaskId">
        <option value="">自动取最近产物</option>
        <option v-for="task in sourceTasks" :key="task.id" :value="task.id">{{ task.modelKey || task.id }} · {{ task.status }}</option>
      </select>
    </label>
    <label class="dse-field">
      <span>{{ isExternal ? '重生成指令' : '后期说明' }}</span>
      <input v-model="instruction" :placeholder="isExternal ? '仅描述该窗口内要改成什么' : '可选'" />
    </label>

    <button type="button" class="dse-btn" :disabled="planning" @click="buildPlan">{{ planning ? '校验中…' : '校验时间窗' }}</button>

    <div v-if="plan" class="dse-plan">
      <p class="dse-window">窗口 {{ plan.window.startSec }}–{{ plan.window.endSec }}s（{{ plan.window.lengthSec }}s）· {{ plan.requiresExternalGeneration ? `付费 · 预估 ${formatCostCny(plan.estimatedCostCny)}` : '本地后期 · 不扣费' }}</p>
      <ul v-if="plan.issues.length" class="dse-issues">
        <li v-for="(issue, i) in plan.issues" :key="i">{{ issue.message }}</li>
      </ul>
      <p v-for="(note, i) in plan.notes" :key="`n${i}`" class="dse-note">{{ note }}</p>
      <button
        type="button"
        class="dse-btn is-primary"
        :disabled="submitting || (!!plan.issues.length && plan.requiresExternalGeneration)"
        @click="submit"
      >{{ submitting ? '提交中…' : plan.requiresExternalGeneration ? '提交局部重生成' : '加入本地后期' }}</button>
    </div>

    <p v-if="error" class="dse-error" role="alert">{{ error }}</p>
    <p v-if="resultHint" class="dse-hint">{{ resultHint }}</p>
  </section>
</template>

<style scoped>
.dse { display: flex; flex-direction: column; gap: 6px; }
.dse-head span { display: block; font-size: 9px; color: var(--el-text-color-secondary); }
.dse-head strong { font-size: 11px; }
.dse-kinds { display: flex; flex-wrap: wrap; gap: 4px; }
.dse-kind { padding: 3px 8px; font-size: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: 999px; background: transparent; color: var(--el-text-color-regular); cursor: pointer; }
.dse-kind.is-on { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.dse-row { display: flex; gap: 8px; }
.dse-row label { flex: 1; display: flex; flex-direction: column; gap: 2px; font-size: 9px; color: var(--el-text-color-secondary); }
.dse-field { display: flex; flex-direction: column; gap: 2px; font-size: 9px; color: var(--el-text-color-secondary); }
.dse-row input, .dse-field input, .dse-field select { font-size: 10px; padding: 3px 6px; border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); }
.dse-btn { align-self: flex-start; padding: 4px 10px; font-size: 10px; border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); cursor: pointer; }
.dse-btn:disabled { opacity: .5; cursor: not-allowed; }
.dse-btn.is-primary { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.dse-window { margin: 0; font-size: 10px; }
.dse-issues { margin: 4px 0; padding-left: 16px; font-size: 9px; color: var(--el-color-danger); }
.dse-note, .dse-hint { margin: 0; font-size: 9px; color: var(--el-text-color-secondary); }
.dse-error { margin: 0; font-size: 9px; color: var(--el-color-danger); }
</style>

<!--
  P2 · 多语言矩阵 与 广告 A/B 变体（方案 §9 P2）。
  经 drama_project op=variant_matrix：plan 预览（不支持的语言/轴带原因列出，不静默丢弃）→ submit 并行提交 → adopt 采纳为主产物。
  语言只在模型原生音频且契约支持时可提交；A/B 共用参考矩阵，只动一个指令轴。
-->
<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  type DramaAbTestPlan,
  type DramaEngineRecipe,
  type DramaLanguageVariantMatrix,
} from '@yan-zhi/shared';
import type { DramaLibtvChannel } from './useDramaLibtvChannel';
import { formatCostCny, languageVariantLabel, parseAbAxes, taskStatusLabel } from './dramaLibtvUi';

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

type Mode = 'language' | 'ab';
const mode = ref<Mode>('language');
const supported = computed(() => props.recipe?.supportedLanguages || []);
const chosenLanguages = ref<string[]>([]);
const baseLanguage = ref('');
const axesText = ref('');
const planning = ref(false);
const submitting = ref(false);
const error = ref('');
const languageMatrix = ref<DramaLanguageVariantMatrix | null>(null);
const abPlan = ref<DramaAbTestPlan | null>(null);
const submitted = ref<Array<{ label: string; language?: string; taskId: string; status: string; resumed: boolean }> | null>(null);
const skipped = ref<Array<{ label: string; reason: string }>>([]);

const axes = computed(() => parseAbAxes(axesText.value));

function toggleLanguage(language: string): void {
  const next = new Set(chosenLanguages.value);
  if (next.has(language)) {
    next.delete(language);
    if (baseLanguage.value === language) baseLanguage.value = '';
  } else {
    next.add(language);
    if (!baseLanguage.value) baseLanguage.value = language;
  }
  chosenLanguages.value = [...next];
}

async function buildPlan(): Promise<void> {
  error.value = '';
  submitted.value = null;
  skipped.value = [];
  if (mode.value === 'language' && !chosenLanguages.value.length) {
    languageMatrix.value = null;
    return;
  }
  if (mode.value === 'ab' && !axes.value.length) {
    abPlan.value = null;
    return;
  }
  planning.value = true;
  try {
    const result = await props.libtv.variantMatrix<{
      languageMatrix?: DramaLanguageVariantMatrix;
      abPlan?: DramaAbTestPlan;
    }>({
      projectId: props.projectId,
      shotId: props.shotId,
      action: 'plan',
      variantMode: mode.value,
      ...(mode.value === 'language'
        ? { languages: chosenLanguages.value, ...(baseLanguage.value ? { baseLanguage: baseLanguage.value } : {}) }
        : { axes: axes.value }),
      ...(props.prompt ? { prompt: props.prompt } : {}),
      ...(props.durationSec ? { durationSec: props.durationSec } : {}),
    });
    languageMatrix.value = result.languageMatrix || null;
    abPlan.value = result.abPlan || null;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '变体计划失败';
  } finally {
    planning.value = false;
  }
}

function switchMode(next: Mode): void {
  mode.value = next;
  languageMatrix.value = null;
  abPlan.value = null;
  submitted.value = null;
  error.value = '';
}

async function startSubmit(): Promise<void> {
  submitting.value = true;
  error.value = '';
  try {
    const result = await props.libtv.variantMatrix<{
      submitted: Array<{ label: string; language?: string; taskId: string; status: string; resumed: boolean }>;
      skipped: Array<{ label: string; reason: string }>;
    }>({
      projectId: props.projectId,
      shotId: props.shotId,
      action: 'submit',
      variantMode: mode.value,
      ...(mode.value === 'language'
        ? { languages: chosenLanguages.value, ...(baseLanguage.value ? { baseLanguage: baseLanguage.value } : {}) }
        : { axes: axes.value }),
      ...(props.prompt ? { prompt: props.prompt } : {}),
      ...(props.durationSec ? { durationSec: props.durationSec } : {}),
    });
    submitted.value = result.submitted || [];
    skipped.value = result.skipped || [];
    emit('notify', `已提交 ${result.submitted?.length || 0} 个变体${result.skipped?.length ? `，${result.skipped.length} 个不支持被跳过` : ''}`);
  } catch (err) {
    error.value = err instanceof Error ? err.message : '变体提交失败';
  } finally {
    submitting.value = false;
  }
}

async function adopt(taskId: string): Promise<void> {
  try {
    await props.libtv.variantMatrix({
      projectId: props.projectId,
      shotId: props.shotId,
      action: 'adopt',
      taskId,
    });
    emit('notify', '已采纳该变体为镜头主产物');
  } catch (err) {
    emit('notify', `采纳失败：${err instanceof Error ? err.message : String(err)}`);
  }
}
</script>

<template>
  <section class="dvm" aria-label="变体矩阵">
    <div class="dvm-tabs">
      <button type="button" :class="{ 'is-on': mode === 'language' }" @click="switchMode('language')">多语言矩阵</button>
      <button type="button" :class="{ 'is-on': mode === 'ab' }" @click="switchMode('ab')">广告 A/B</button>
    </div>

    <p v-if="!connected" class="dvm-hint">LibTV 未连接，无法发起变体生成。</p>

    <template v-else-if="mode === 'language'">
      <p v-if="!supported.length" class="dvm-hint">当前引擎配方未声明多语言支持，改用 A/B 变体。</p>
      <div v-else class="dvm-lang">
        <button
          v-for="lang in supported"
          :key="lang"
          type="button"
          class="dvm-chip"
          :class="{ 'is-on': chosenLanguages.includes(lang) }"
          @click="toggleLanguage(lang)"
        >{{ languageVariantLabel(lang) }}</button>
      </div>
      <button v-if="supported.length" type="button" class="dvm-btn" :disabled="planning || !chosenLanguages.length" @click="buildPlan">
        {{ planning ? '计算中…' : '预览矩阵' }}
      </button>
      <div v-if="languageMatrix" class="dvm-plan">
        <div class="dvm-plan-summary">可提交 {{ languageMatrix.submittableCount }}/{{ languageMatrix.items.length }} · 合计 {{ formatCostCny(languageMatrix.estimatedTotalCostCny) }}</div>
        <ul class="dvm-list">
          <li v-for="item in languageMatrix.items" :key="item.language" :class="{ 'is-unsupported': !item.supported }">
            <strong>{{ languageVariantLabel(item.language) }}</strong>
            <span v-if="item.isBase" class="dvm-base">基准</span>
            <span>{{ formatCostCny(item.estimatedCostCny) }}</span>
            <small v-if="!item.supported">{{ item.reason }}</small>
          </li>
        </ul>
        <button type="button" class="dvm-btn is-primary" :disabled="submitting || !languageMatrix.submittableCount" @click="startSubmit">
          {{ submitting ? '提交中…' : '批量生成语言版本' }}
        </button>
      </div>
    </template>

    <template v-else>
      <label class="dvm-field">
        <span>指令轴（每行「标签：差异」，公共部分留在主提示词）</span>
        <textarea v-model="axesText" rows="3" placeholder="钩子前置：开头 2 秒直接给冲突反转&#10;产品特写：中段插入产品材质微距" />
      </label>
      <button type="button" class="dvm-btn" :disabled="planning || !axes.length" @click="buildPlan">{{ planning ? '计算中…' : '预览变体' }}</button>
      <div v-if="abPlan" class="dvm-plan">
        <div class="dvm-plan-summary">固定变量：{{ abPlan.controlledVariables.join(' / ') }}</div>
        <ul class="dvm-list">
          <li v-for="variant in abPlan.variants" :key="variant.variantKey">
            <strong>{{ variant.label }}</strong>
            <span>{{ formatCostCny(variant.estimatedCostCny) }}</span>
          </li>
        </ul>
        <p v-for="(note, i) in abPlan.notes" :key="i" class="dvm-note">{{ note }}</p>
        <button type="button" class="dvm-btn is-primary" :disabled="submitting || !abPlan.variants.length" @click="startSubmit">
          {{ submitting ? '提交中…' : '并行生成 A/B' }}
        </button>
      </div>
    </template>

    <p v-if="error" class="dvm-error" role="alert">{{ error }}</p>

    <div v-if="submitted" class="dvm-result">
      <ul class="dvm-submitted">
        <li v-for="item in submitted" :key="item.taskId">
          <strong>{{ item.language ? languageVariantLabel(item.language) : item.label }}</strong>
          <span :class="`is-${item.status}`">{{ taskStatusLabel(item.status as never) }}</span>
          <span v-if="item.resumed">按原键恢复</span>
          <button type="button" class="dvm-mini" @click="adopt(item.taskId)">采纳为主产物</button>
        </li>
      </ul>
      <p v-if="skipped.length" class="dvm-skip">跳过：{{ skipped.map((s) => `${s.label}（${s.reason}）`).join('；') }}</p>
    </div>
  </section>
</template>

<style scoped>
.dvm { display: flex; flex-direction: column; gap: 8px; }
.dvm-tabs { display: flex; gap: 4px; }
.dvm-tabs button { padding: 3px 10px; font-size: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: 6px 6px 0 0; background: transparent; color: var(--el-text-color-secondary); cursor: pointer; }
.dvm-tabs button.is-on { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.dvm-hint, .dvm-note, .dvm-skip { margin: 0; font-size: 9px; color: var(--el-text-color-secondary); }
.dvm-error { margin: 0; font-size: 9px; color: var(--el-color-danger); }
.dvm-lang { display: flex; flex-wrap: wrap; gap: 4px; }
.dvm-chip { padding: 3px 8px; font-size: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: 999px; background: transparent; color: var(--el-text-color-regular); cursor: pointer; }
.dvm-chip.is-on { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.dvm-btn { align-self: flex-start; padding: 4px 10px; font-size: 10px; border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); cursor: pointer; }
.dvm-btn:disabled { opacity: .5; cursor: not-allowed; }
.dvm-btn.is-primary { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.dvm-field { display: flex; flex-direction: column; gap: 3px; font-size: 9px; color: var(--el-text-color-secondary); }
.dvm-field textarea { font-size: 10px; padding: 4px 6px; border: 1px solid var(--el-border-color); border-radius: 6px; background: var(--el-fill-color-blank); color: var(--el-text-color-regular); resize: vertical; }
.dvm-plan-summary { font-size: 10px; font-weight: 600; }
.dvm-list { margin: 4px 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 3px; }
.dvm-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; font-size: 9px; }
.dvm-list li.is-unsupported { color: var(--el-text-color-placeholder); }
.dvm-base { padding: 0 4px; font-size: 8px; border: 1px solid var(--el-color-primary); border-radius: 4px; color: var(--el-color-primary); }
.dvm-submitted { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 3px; }
.dvm-submitted li { display: flex; align-items: center; gap: 6px; font-size: 9px; }
.dvm-submitted .is-failed { color: var(--el-color-danger); }
.dvm-mini { margin-left: auto; padding: 1px 8px; font-size: 9px; border: 1px solid var(--el-border-color); border-radius: 5px; background: transparent; color: var(--el-text-color-regular); cursor: pointer; }
</style>

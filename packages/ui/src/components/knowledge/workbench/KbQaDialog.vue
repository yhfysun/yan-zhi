<template>
  <el-dialog
    :model-value="modelValue"
    title="知识库提问"
    width="760px"
    append-to="body"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="kb-qa">
      <p class="kb-qa-context">
        当前知识库：<b>{{ baseName || '未选择' }}</b>
        <span>答案只使用库内资料，引用由系统回查原文。</span>
      </p>

      <div class="kb-qa-model-row">
        <span>问答模型</span>
        <el-select
          v-model="selectedModelKey"
          filterable
          :loading="modelLoading"
          placeholder="选择用于知识库问答的模型"
          style="flex: 1"
        >
          <el-option
            v-for="model in modelOptions"
            :key="model.value"
            :label="model.label"
            :value="model.value"
          />
        </el-select>
      </div>
      <el-alert v-if="modelError" :title="modelError" type="warning" :closable="false" show-icon />

      <el-input
        v-model="question"
        type="textarea"
        :rows="3"
        resize="vertical"
        placeholder="输入要基于当前知识库回答的问题…"
        @keydown.ctrl.enter.prevent="ask"
      />
      <div class="kb-qa-actions">
        <span>Ctrl + Enter 发送</span>
        <el-button type="primary" :loading="loading" :disabled="!canAsk" @click="ask">提问</el-button>
      </div>

      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />

      <div v-if="result" class="kb-qa-result">
        <section class="kb-qa-answer">
          <span class="section-label">回答</span>
          <p>{{ result.answer.answer }}</p>
        </section>

        <div v-if="result.answer.facts.length" class="kb-qa-section">
          <span class="section-label">有引用支撑的事实</span>
          <ul>
            <li v-for="(item, index) in result.answer.facts" :key="`fact-${index}`">{{ item }}</li>
          </ul>
        </div>

        <div v-if="result.answer.inferences.length" class="kb-qa-section">
          <span class="section-label">推断</span>
          <ul>
            <li v-for="(item, index) in result.answer.inferences" :key="`inference-${index}`">{{ item }}</li>
          </ul>
        </div>

        <div v-if="result.answer.conflicts.length" class="kb-qa-section">
          <span class="section-label">冲突</span>
          <ul>
            <li v-for="(item, index) in result.answer.conflicts" :key="`conflict-${index}`">{{ item }}</li>
          </ul>
        </div>

        <div v-if="result.answer.gaps.length" class="kb-qa-section">
          <span class="section-label">知识缺口</span>
          <ul>
            <li v-for="(item, index) in result.answer.gaps" :key="`gap-${index}`">{{ item }}</li>
          </ul>
        </div>

        <section class="kb-qa-citations">
          <span class="section-label">引用（已回查原文）</span>
          <div v-if="result.citations.length" class="kb-qa-citation-list">
            <div v-for="citation in result.citations" :key="citation.claimId" class="kb-qa-citation">
              <p>“{{ citation.quote }}”</p>
              <div class="kb-qa-citation-meta">
                <span>v{{ citation.sourceVersion }} · {{ citation.quoteHash }}</span>
                <a
                  v-if="citation.sourceUrl"
                  class="kb-qa-cite-link"
                  :title="citation.sourceUrl"
                  @click.prevent="openCiteUrl(citation.sourceUrl)"
                >↗ 原文</a>
              </div>
            </div>
          </div>
          <p v-else class="kb-qa-empty">本次答案没有通过原文回查的引用。</p>
        </section>

        <section v-if="result.invalidCitations.length" class="kb-qa-invalid">
          <span class="section-label">未通过原文校验的引用</span>
          <div v-for="citation in result.invalidCitations" :key="`invalid-${citation.claimId}`" class="kb-qa-citation">
            <p>“{{ citation.quote }}”</p>
            <div class="kb-qa-citation-meta">
              <span>{{ citation.reason || '无法回查原文' }}</span>
              <a
                v-if="citation.sourceUrl"
                class="kb-qa-cite-link"
                :title="citation.sourceUrl"
                @click.prevent="openCiteUrl(citation.sourceUrl)"
              >↗ 原文</a>
            </div>
          </div>
        </section>
      </div>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../../api/client';

type QaCitation = {
  claimId: string;
  sourceDocId: string;
  sourceVersion: number;
  quote: string;
  sourceUrl?: string | null;
  quoteHash?: string;
  reason?: string;
};

type QaStructuredAnswer = {
  answer: string;
  facts: string[];
  inferences: string[];
  conflicts: string[];
  gaps: string[];
};

type QaResult = {
  answer: QaStructuredAnswer;
  citations: QaCitation[];
  invalidCitations: QaCitation[];
  saveHint?: string;
};

type ModelChoice = {
  value: string;
  label: string;
  platformId: string;
  modelId: string;
  isDefault: boolean;
};

const props = defineProps<{
  modelValue: boolean;
  baseId: string;
  baseName: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

const question = ref('');
const modelOptions = ref<ModelChoice[]>([]);
const selectedModelKey = ref('');
const modelLoading = ref(false);
const modelError = ref('');
const loading = ref(false);
const error = ref('');
const result = ref<QaResult | null>(null);
const selectedModel = computed(() => (
  modelOptions.value.find((model) => model.value === selectedModelKey.value) || null
));
const canAsk = computed(() => (
  !!props.baseId && !!selectedModel.value && !!question.value.trim() && !loading.value
));

watch(() => props.modelValue, (open) => {
  if (open) {
    error.value = '';
    result.value = null;
    if (!modelOptions.value.length) void loadModels();
    else if (!selectedModel.value) pickDefaultModel();
  }
}, { immediate: true });

function pickDefaultModel(): void {
  if (!modelOptions.value.length) return;
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('yz.kb.qa.model') || '' : '';
  const preferred = modelOptions.value.find((model) => model.value === saved)
    || modelOptions.value.find((model) => model.isDefault)
    || modelOptions.value[0];
  selectedModelKey.value = preferred?.value || '';
}

async function loadModels(): Promise<void> {
  if (modelLoading.value) return;
  modelLoading.value = true;
  modelError.value = '';
  try {
    const platformsRes = await api.get<any[]>('/platforms');
    if (!('data' in platformsRes)) throw new Error(platformsRes.error || '模型平台列表加载失败');
    const platforms = (platformsRes.data || []).filter((platform: any) => (
      Number(platform.llm_enabled ?? 1) !== 0
    ));
    const groups = await Promise.all(platforms.map(async (platform: any) => {
      const modelsRes = await api.get<any[]>(`/platforms/${encodeURIComponent(platform.id)}/models`);
      if (!('data' in modelsRes)) return [];
      return (modelsRes.data || [])
        .filter((model: any) => (
          Number(model.enabled ?? 0) === 1
          && Number(model.visible ?? 1) !== 0
          && ['llm', 'chat'].includes(String(model.type || 'llm'))
        ))
        .map((model: any): ModelChoice => ({
          value: `${platform.id}::${model.id}`,
          label: `${platform.name || platform.id} · ${model.alias || model.model_id || model.id}`,
          platformId: String(platform.id),
          modelId: String(model.id),
          isDefault: Number(model.is_default || 0) === 1,
        }));
    }));
    modelOptions.value = groups.flat();
    if (!modelOptions.value.length) modelError.value = '还没有可用的对话模型，请先到模型平台配置。';
    else pickDefaultModel();
  } catch (err) {
    modelOptions.value = [];
    modelError.value = err instanceof Error ? err.message : '问答模型列表加载失败';
  } finally {
    modelLoading.value = false;
  }
}

async function ask(): Promise<void> {
  if (!canAsk.value) return;
  const model = selectedModel.value;
  if (!model) return;
  loading.value = true;
  error.value = '';
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem('yz.kb.qa.model', model.value);
    const response = await api.post<QaResult>('/kb-workbench/qa', {
      baseId: props.baseId,
      question: question.value.trim(),
      platformId: model.platformId,
      modelId: model.modelId,
    });
    if (!('data' in response)) throw new Error(response.error || '提问失败');
    if (!response.data) throw new Error('问答返回为空');
    result.value = response.data;
  } catch (err) {
    result.value = null;
    error.value = err instanceof Error ? err.message : '提问失败';
  } finally {
    loading.value = false;
  }
}

function openCiteUrl(url?: string | null): void {
  if (!url) return;
  const host = window as any;
  if (host.electronAPI?.shell?.openExternal) {
    host.electronAPI.shell.openExternal(url);
    return;
  }
  if (host.open) {
    host.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  ElMessage.warning('无法自动打开，请手动访问：' + url);
}
</script>

<style scoped>
.kb-qa { display: flex; flex-direction: column; gap: 10px; }
.kb-qa-context { margin: 0; font-size: 12.5px; color: var(--el-text-color-regular); }
.kb-qa-context b { color: var(--el-text-color-primary); }
.kb-qa-context span { margin-left: 8px; color: var(--el-text-color-secondary); }
.kb-qa-model-row { display: flex; align-items: center; gap: 10px; }
.kb-qa-model-row > span { flex: 0 0 auto; font-size: 12.5px; color: var(--el-text-color-regular); }
.kb-qa-actions { display: flex; align-items: center; justify-content: space-between; min-height: 32px; }
.kb-qa-actions > span { font-size: 11px; color: var(--el-text-color-secondary); }
.kb-qa-result {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: 50vh;
  overflow-y: auto;
  padding-right: 4px;
}
.kb-qa-answer,
.kb-qa-section,
.kb-qa-citations,
.kb-qa-invalid {
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-fill-color-lighter);
}
.kb-qa-answer p { margin: 8px 0 0; white-space: pre-wrap; line-height: 1.7; }
.kb-qa-section ul { margin: 8px 0 0; padding-left: 18px; font-size: 12.5px; line-height: 1.65; }
.kb-qa-citation-list { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
.kb-qa-citation { padding: 8px 10px; border-radius: 6px; background: var(--el-bg-color); }
.kb-qa-citation p { margin: 0; font-size: 12.5px; line-height: 1.6; white-space: pre-wrap; }
.kb-qa-citation-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 4px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
}
.kb-qa-cite-link { color: var(--el-color-primary); cursor: pointer; text-decoration: none; white-space: nowrap; }
.kb-qa-cite-link:hover { text-decoration: underline; }
.kb-qa-empty { margin: 8px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
.kb-qa-invalid { border-color: var(--el-color-danger-light-5); }
.kb-qa-invalid .kb-qa-citation { margin-top: 8px; }
</style>

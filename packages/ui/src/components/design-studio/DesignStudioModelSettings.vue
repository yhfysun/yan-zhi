<template>
  <div class="ds-model-config">
    <label v-for="field in fields" :key="field.key" class="ds-model-field">
      <span class="ds-model-label">{{ field.label }}</span>
      <el-select
        v-model="form[field.key]"
        filterable
        clearable
        size="small"
        :placeholder="field.placeholder"
        class="ds-model-select"
      >
        <el-option-group v-for="group in groups[field.slot]" :key="group.platformId" :label="group.platformName">
          <el-option
            v-for="model in group.models"
            :key="model.id"
            :label="poolOptionLabel(model, modelPoolStore.healthByModelId[model.id]?.state)"
            :value="model.id"
          />
        </el-option-group>
      </el-select>
      <small>{{ field.hint }}</small>
    </label>
    <div class="ds-model-actions">
      <span>留空即按默认策略自动选择；这里的配置会同时作用于简单模式与专业模式。</span>
      <el-button size="small" type="primary" :loading="saving" @click="save">保存设计模型</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api/client';
import { useModelPoolStore, usePlatformStore } from '../../stores';
import {
  groupModelsForSlot,
  poolModelsOf,
  poolOptionLabel,
} from '../../utils/model-pools';
import type { ModelPoolSlot } from '@yan-zhi/shared';

type ConfigKey =
  | 'textToImageModelId'
  | 'imageToImageModelId'
  | 'analysisModelId'
  | 'visionModelId'
  | 'textToVideoModelId'
  | 'imageToVideoModelId';

const modelPoolStore = useModelPoolStore();
const platformStore = usePlatformStore();
const saving = ref(false);
const form = reactive<Record<ConfigKey, string>>({
  textToImageModelId: '',
  imageToImageModelId: '',
  analysisModelId: '',
  visionModelId: '',
  textToVideoModelId: '',
  imageToVideoModelId: '',
});

const fields: Array<{
  key: ConfigKey;
  slot: ModelPoolSlot;
  label: string;
  placeholder: string;
  hint: string;
}> = [
  {
    key: 'textToImageModelId',
    slot: 'image',
    label: '文生图模型',
    placeholder: '自动：天材 nano-banana',
    hint: '纯文字提示词生成图片；默认天材 nano-banana。',
  },
  {
    key: 'imageToImageModelId',
    slot: 'image',
    label: '图生图模型',
    placeholder: '自动：天材 nano-banana',
    hint: '线稿 / 参考图生成效果图；默认天材 nano-banana，需支持参考图。',
  },
  {
    key: 'analysisModelId',
    slot: 'llm',
    label: '分析模型',
    placeholder: '自动：天材 GPT / 免费问答模型',
    hint: '风水与布局分析问答；可选天材 GPT、免费模型或讯飞等对话模型。',
  },
  {
    key: 'visionModelId',
    slot: 'vision',
    label: '识图模型',
    placeholder: '自动：可用视觉模型',
    hint: '上传图转线稿的图片理解；可选其他带 vision 能力的模型。讯飞 /v2 文本兼容型号不会读图，需真正多模态端点。',
  },
  {
    key: 'textToVideoModelId',
    slot: 'video',
    label: '文生视频模型',
    placeholder: '自动：可用视频模型',
    hint: '纯文字提示词生成视频。',
  },
  {
    key: 'imageToVideoModelId',
    slot: 'video',
    label: '图生视频模型',
    placeholder: '自动：可用图生视频模型',
    hint: '以首帧 / 参考图生成视频；模型需支持图生视频。',
  },
];

const groups = computed<Record<ModelPoolSlot, ReturnType<typeof groupModelsForSlot>>>(() => {
  const src = poolModelsOf(modelPoolStore, platformStore.models);
  return {
    llm: groupModelsForSlot(src, platformStore.platforms, 'llm'),
    vision: groupModelsForSlot(src, platformStore.platforms, 'vision'),
    image: groupModelsForSlot(src, platformStore.platforms, 'image'),
    video: groupModelsForSlot(src, platformStore.platforms, 'video'),
  };
});

async function loadConfig(): Promise<void> {
  try {
    const res = await api.get<{ config?: Record<string, unknown> }>('/design/model-config');
    const raw = (res as { data?: { config?: Record<string, unknown> } })?.data?.config;
    if (!raw) return;
    form.textToImageModelId = typeof raw.textToImageModelId === 'string' ? raw.textToImageModelId : '';
    form.imageToImageModelId = typeof raw.imageToImageModelId === 'string' ? raw.imageToImageModelId : '';
    form.analysisModelId = typeof raw.analysisModelId === 'string' ? raw.analysisModelId : '';
    form.visionModelId = typeof raw.visionModelId === 'string' ? raw.visionModelId : '';
    form.textToVideoModelId = typeof raw.textToVideoModelId === 'string' ? raw.textToVideoModelId : '';
    form.imageToVideoModelId = typeof raw.imageToVideoModelId === 'string' ? raw.imageToVideoModelId : '';
  } catch {
    // 配置接口暂不可用时保持空值（自动策略），不阻塞设置页其它块。
  }
}

async function save(): Promise<void> {
  saving.value = true;
  try {
    const res = await api.put<{ config?: Record<string, unknown> }>('/design/model-config', {
      textToImageModelId: form.textToImageModelId || '',
      imageToImageModelId: form.imageToImageModelId || '',
      analysisModelId: form.analysisModelId || '',
      visionModelId: form.visionModelId || '',
      textToVideoModelId: form.textToVideoModelId || '',
      imageToVideoModelId: form.imageToVideoModelId || '',
    });
    if (res && typeof res === 'object' && 'error' in res) {
      ElMessage.error(String((res as { error?: string }).error || '保存设计模型配置失败'));
      return;
    }
    ElMessage.success('智造设计模型配置已保存');
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存设计模型配置失败');
  } finally {
    saving.value = false;
  }
}

onMounted(async () => {
  await Promise.all([
    modelPoolStore.ensureModels().catch(() => {}),
    platformStore.platformsLoaded
      ? Promise.resolve()
      : platformStore.loadPlatforms().catch(() => {}),
  ]);
  await loadConfig();
});
</script>

<style scoped>
.ds-model-config {
  width: 100%;
  max-width: 760px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.ds-model-field {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  align-items: center;
  column-gap: 8px;
  row-gap: 2px;
}
.ds-model-label {
  color: var(--color-text-secondary);
  font-size: 12px;
}
.ds-model-select {
  width: 100%;
  max-width: 360px;
}
.ds-model-field small {
  grid-column: 2;
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.45;
}
.ds-model-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 2px;
}
.ds-model-actions span {
  color: var(--color-text-tertiary);
  font-size: 10px;
  line-height: 1.5;
}
</style>

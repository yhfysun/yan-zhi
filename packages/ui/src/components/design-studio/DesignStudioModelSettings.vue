<template>
  <div class="ds-model-config">
    <label v-for="field in fields" :key="field.key" class="ds-model-field">
      <span class="ds-model-label">
        {{ field.label }}
        <el-tooltip :content="field.hint" placement="top" :show-after="100">
          <el-icon class="ds-model-tip-icon"><InfoFilled /></el-icon>
        </el-tooltip>
      </span>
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
    </label>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { InfoFilled } from '@element-plus/icons-vue';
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
    placeholder: '自动：优先级最高的可用模型',
    hint: '纯文字提示词生成图片；留空时优先使用模型平台里优先级最高的可用模型。',
  },
  {
    key: 'imageToImageModelId',
    slot: 'image',
    label: '图生图模型',
    placeholder: '自动：优先级最高的可用模型',
    hint: '线稿 / 参考图生成效果图；留空时优先使用优先级最高且支持参考图的可用模型。',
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
    }
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存设计模型配置失败');
  } finally {
    saving.value = false;
  }
}

// 修改即实时保存（防抖 300ms，跳过初始加载）
const ready = ref(false);
let saveTimer: ReturnType<typeof setTimeout> | null = null;
watch(form, () => {
  if (!ready.value) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { void save(); }, 300);
}, { deep: true });

onMounted(async () => {
  await Promise.all([
    modelPoolStore.ensureModels().catch(() => {}),
    platformStore.platformsLoaded
      ? Promise.resolve()
      : platformStore.loadPlatforms().catch(() => {}),
  ]);
  await loadConfig();
  ready.value = true;
});
</script>

<style scoped>
.ds-model-config {
  width: 100%;
  max-width: 100%;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 6px 16px;
  align-items: start;
}
.ds-model-field {
  display: grid;
  grid-template-columns: 104px minmax(0, 1fr);
  align-items: center;
  column-gap: 8px;
}
.ds-model-label {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  white-space: nowrap;
  color: var(--color-text-secondary);
  font-size: 12px;
}
.ds-model-tip-icon {
  flex: none;
  font-size: 13px;
  color: var(--el-text-color-placeholder);
  cursor: help;
}
.ds-model-label .ds-model-tip-icon:hover { color: var(--el-color-primary); }
.ds-model-select {
  width: 100%;
}
@media (max-width: 760px) {
  .ds-model-config { grid-template-columns: 1fr; }
}
</style>

<template>
  <el-popover v-model:visible="open" trigger="click" placement="bottom-start" :width="360" popper-class="web-connector-picker-popper">
    <template #reference>
      <button type="button" class="web-connector-trigger" :class="{ 'is-empty': !selectedConnector }" @click.stop>
        <el-icon :size="13"><Connection /></el-icon>
        <span>{{ selectedConnector?.name || '选择网页连接器' }}</span>
        <template v-if="selectedModel">
          <span class="web-connector-sep">/</span>
          <span class="web-connector-model">{{ selectedModel.alias || selectedModel.model_id }}</span>
        </template>
        <el-icon class="web-connector-caret" :size="11"><ArrowDown /></el-icon>
      </button>
    </template>

    <div class="wcp">
      <div class="wcp-head">网页 AI 连接器</div>
      <div class="wcp-field">
        <span class="wcp-label">平台</span>
        <el-select v-model="connectorId" size="small" placeholder="选择连接器" style="width: 100%" @change="onConnectorChange">
          <el-option v-for="item in connectors" :key="item.id" :label="item.name" :value="item.id" />
        </el-select>
      </div>
      <div class="wcp-field">
        <span class="wcp-label">模型</span>
        <el-select v-model="modelId" size="small" placeholder="选择模型" style="width: 100%" :loading="loadingModels" @change="emitSelection">
          <el-option
            v-for="item in models"
            :key="item.id"
            :label="modelOptionLabel(item)"
            :value="item.model_id"
          />
        </el-select>
      </div>
      <div v-if="quotaText" class="wcp-quota">{{ quotaText }}</div>
      <div v-if="error" class="wcp-error">{{ error }}</div>
      <div v-if="!loading && connectors.length === 0" class="wcp-empty">
        还没有网页连接器，请先到模型平台添加账号与页面模板。
      </div>
      <div class="wcp-note">所选模型直接作为本任务主模型。对话模型直接回答，生图模型执行一次生成；不会自动循环调用。</div>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ArrowDown, Connection } from '@element-plus/icons-vue';
import type { WebConnectorSelection } from '@yan-zhi/shared';
import { api } from '../../api/client';

interface ConnectorRow {
  id: string;
  name: string;
  quotaUsage?: {
    dailyUsed: number;
    dailyLimit: number;
    hourlyUsed: number;
    hourlyLimit: number;
  };
}

interface ConnectorModelRow {
  id: string;
  model_id: string;
  alias?: string | null;
  type?: string;
  capabilities_json?: string;
}

const emit = defineEmits<{
  change: [value: WebConnectorSelection | null];
}>();

const STORAGE_KEY = 'yz:webConnectorSelection';
const open = ref(false);
const loading = ref(false);
const loadingModels = ref(false);
const error = ref('');
const connectors = ref<ConnectorRow[]>([]);
const models = ref<ConnectorModelRow[]>([]);
const connectorId = ref('');
const modelId = ref('');

const selectedConnector = computed(() => connectors.value.find((item) => item.id === connectorId.value) || null);
const selectedModel = computed(() => models.value.find((item) => item.model_id === modelId.value) || null);
const quotaText = computed(() => {
  const item = connectors.value.find((row) => row.id === connectorId.value) as any;
  const usage = item?.quotaUsage;
  return usage
    ? `今日 ${usage.dailyUsed}/${usage.dailyLimit}，本小时 ${usage.hourlyUsed}/${usage.hourlyLimit}`
    : '';
});

function modelOptionLabel(item: ConnectorModelRow): string {
  const name = item.alias || item.model_id;
  return item.type === 'image' ? `${name}（图片）` : name;
}

function emitSelection(): void {
  if (!selectedConnector.value || !selectedModel.value) {
    emit('change', null);
    return;
  }
  const value: WebConnectorSelection = {
    connectorId: connectorId.value,
    connectorName: selectedConnector.value.name,
    modelRowId: selectedModel.value.id,
    modelId: selectedModel.value.model_id,
    modelName: selectedModel.value.alias || selectedModel.value.model_id,
    modelType: selectedModel.value.type || 'llm',
  };
  emit('change', value);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch { /* ignore */ }
}

async function loadModels(id: string): Promise<void> {
  loadingModels.value = true;
  error.value = '';
  try {
    const [modelResponse, configResponse] = await Promise.all([
      api.get<ConnectorModelRow[]>(`/platforms/${encodeURIComponent(id)}/models`),
      api.get<any>(`/platforms/${encodeURIComponent(id)}/web-session`),
    ]);
    if ('error' in modelResponse) throw new Error(modelResponse.error);
    models.value = (modelResponse.data || []).filter((item) => item.type === 'llm' || item.type === 'image');
    if (!('error' in configResponse)) {
      const index = connectors.value.findIndex((item) => item.id === id);
      if (index >= 0) {
        connectors.value[index] = {
          ...connectors.value[index],
          quotaUsage: (configResponse.data as any)?.quotaUsage || undefined,
        };
      }
    }
    if (!models.value.some((item) => item.model_id === modelId.value)) {
      const preferred = models.value.find((item) => item.type === 'llm') || models.value[0];
      modelId.value = preferred?.model_id || '';
    }
    emitSelection();
  } catch (e: any) {
    models.value = [];
    modelId.value = '';
    error.value = e?.message || '读取连接器模型失败';
    emitSelection();
  } finally {
    loadingModels.value = false;
  }
}

async function onConnectorChange(id: string): Promise<void> {
  connectorId.value = id;
  modelId.value = '';
  await loadModels(id);
}

onMounted(async () => {
  loading.value = true;
  try {
    const response = await api.get<any[]>('/platforms');
    if ('error' in response) throw new Error(response.error);
    connectors.value = (response.data || [])
      .filter((item) => item.protocol === 'web-session' && item.llm_enabled !== false)
      .map((item) => ({ id: item.id, name: item.name, quotaUsage: item.quotaUsage }));
    let saved: WebConnectorSelection | null = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch { saved = null; }
    connectorId.value = connectors.value.some((item) => item.id === saved?.connectorId)
      ? String(saved?.connectorId)
      : (connectors.value[0]?.id || '');
    modelId.value = saved?.modelId || '';
    if (connectorId.value) await loadModels(connectorId.value);
    else emit('change', null);
  } catch (e: any) {
    error.value = e?.message || '读取网页连接器失败';
  } finally {
    loading.value = false;
  }
});
</script>

<style scoped>
.web-connector-trigger {
  display: inline-flex;
  min-width: 0;
  max-width: 290px;
  height: 26px;
  align-items: center;
  gap: 5px;
  padding: 0 9px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, var(--color-border));
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary) 6%, transparent);
  color: var(--color-text-secondary);
  font-size: 12px;
  cursor: pointer;
}
.web-connector-trigger.is-empty { border-style: dashed; }
.web-connector-trigger > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.web-connector-sep { opacity: .45; }
.web-connector-model { color: var(--color-primary); }
.web-connector-caret { flex: none; }
.wcp { display: flex; flex-direction: column; gap: 10px; }
.wcp-head { font-size: 13px; font-weight: 600; color: var(--color-text); }
.wcp-field { display: grid; grid-template-columns: 44px minmax(0, 1fr); align-items: center; gap: 8px; }
.wcp-label { font-size: 12px; color: var(--color-text-secondary); }
.wcp-quota, .wcp-note { font-size: 11px; color: var(--color-text-tertiary); }
.wcp-error { font-size: 11px; color: var(--el-color-danger); }
.wcp-empty { padding: 8px 0; font-size: 12px; color: var(--color-text-secondary); }
@media (max-width: 600px) {
  .web-connector-trigger { max-width: 170px; }
}
</style>

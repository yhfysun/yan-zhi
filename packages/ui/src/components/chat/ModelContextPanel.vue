<template>
  <div class="ctx-panel">
    <div class="ctx-panel-head">
      <span class="ctx-panel-name">{{ name }}</span>
      <span class="ctx-panel-cur">{{ formatContextWindow(contextWindow) }}</span>
    </div>
    <div class="ctx-panel-label">上下文窗口</div>
    <div class="ctx-panel-presets">
      <button
        v-for="p in CONTEXT_WINDOW_PRESETS"
        :key="p.tokens"
        type="button"
        class="ctx-preset"
        :class="{ 'is-active': p.tokens === contextWindow }"
        @click="pick(p.tokens)"
      >{{ p.label }}</button>
    </div>
    <div class="ctx-panel-custom" @mousedown.stop>
      <el-input
        v-model="customK"
        size="small"
        placeholder="自定义"
        @keyup.enter="applyCustom"
        @blur="applyCustom"
      />
      <span class="ctx-panel-unit">K</span>
    </div>
    <!-- 动态实测窗口（2026-12-13）：显示系统按任务实测出的真实可用 token。
         标称 1M 但端点只吃得下 60K 时，这里直接给出实测值，不再让用户盲选。 -->
    <div v-if="runtime && runtime.source !== 'policy'" class="ctx-runtime" :class="`is-${runtime.source}`">
      <div class="ctx-runtime-head">
        <span class="ctx-runtime-label">实测可用</span>
        <span class="ctx-runtime-value">{{ formatTokens(runtime.finalBudget) }}</span>
        <span class="ctx-runtime-src">{{ sourceLabel }}</span>
      </div>
      <div class="ctx-runtime-detail">
        标称 {{ formatTokens(runtime.declaredWindow) }} · 策略 {{ formatTokens(runtime.policyBudget) }}
        <template v-if="runtime.overflowAt">· {{ runtime.overflowHits }} 次超限 @ {{ formatTokens(runtime.overflowAt) }}</template>
        <template v-if="runtime.maxSuccessTokens">· 成功 {{ formatTokens(runtime.maxSuccessTokens) }}</template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 模型上下文窗口快捷设置面板。
 *
 * 由调用方负责浮层定位与显隐（当前由输入区模型下拉 hover 时挂在 Teleport 浮层里），
 * 本组件只渲染内容并向上抛 `change`，不直接落库 —— 保存统一走 platformStore.updateModel，
 * 与「配置模型平台」里的上下文窗口是同一个值（改一处两处同步）。
 */
import { ref, watch, computed, onMounted } from 'vue';
import { CONTEXT_WINDOW_PRESETS, formatContextWindow, toContextWindowK } from '../../utils/context-window';
import { api } from '../../api/client';

const props = defineProps<{
  /** 模型展示名 */
  name: string;
  /** 当前上下文窗口（token）；★ D7：`null` = 未声明（透传给 formatContextWindow 显示"未声明"） */
  contextWindow: number | null;
  /** 模型 db id（传了才拉实测窗口；不传则不显示） */
  modelId?: string;
}>();

const emit = defineEmits<{
  (e: 'change', tokens: number): void;
}>();

interface RuntimeWindowInfo {
  declaredWindow: number | null;
  policyBudget: number;
  runtimeBudget: number | null;
  finalBudget: number;
  source: string;
  overflowAt: number | null;
  maxSuccessTokens: number | null;
  overflowHits: number;
  successHits: number;
}
const runtime = ref<RuntimeWindowInfo | null>(null);

async function loadRuntime(): Promise<void> {
  if (!props.modelId) { runtime.value = null; return; }
  try {
    const r = await api.get<RuntimeWindowInfo>(`/platforms/models/${encodeURIComponent(props.modelId)}/runtime-window`);
    if (r && 'data' in r && r.data) runtime.value = r.data;
  } catch { runtime.value = null; }
}
onMounted(() => { void loadRuntime(); });
watch(() => props.modelId, () => { void loadRuntime(); });

const sourceLabel = computed(() => {
  const s = runtime.value?.source;
  if (s === 'runtime-overflow') return '按超限实测收紧';
  if (s === 'runtime-probe') return '探针实测';
  if (s === 'runtime-success') return '按成功用量实测';
  return '';
});
function formatTokens(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (v >= 1048576) return `${(v / 1048576).toFixed(v % 1048576 === 0 ? 0 : 1)}M`;
  if (v >= 1024) return `${Math.round(v / 1024)}K`;
  return String(Math.round(v));
}

const customK = ref(String(toContextWindowK(props.contextWindow)));
watch(
  () => props.contextWindow,
  (v) => { customK.value = String(toContextWindowK(v)); },
);

function pick(tokens: number) {
  if (tokens === props.contextWindow) return;
  emit('change', tokens);
}

function applyCustom() {
  const k = Number(String(customK.value).replace(/[^\d]/g, ''));
  if (!k || k < 1) {
    customK.value = String(toContextWindowK(props.contextWindow));
    return;
  }
  const tokens = k * 1024;
  if (tokens === props.contextWindow) {
    customK.value = String(toContextWindowK(props.contextWindow));
    return;
  }
  emit('change', tokens);
}
</script>

<style scoped>
.ctx-panel {
  width: 244px;
  padding: 10px 12px 12px;
  border-radius: var(--radius-md, 12px);
  border: 1px solid var(--glass-border);
  background: var(--el-bg-color-overlay, #fff);
  box-shadow: var(--shadow-lg);
}

.ctx-panel-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.ctx-panel-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text);
}
.ctx-panel-cur {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-primary);
}

.ctx-panel-label {
  margin: 8px 0 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--color-text-secondary);
}

.ctx-panel-presets {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}
.ctx-preset {
  height: 26px;
  padding: 0;
  border-radius: 7px;
  border: 1px solid var(--glass-border);
  background: transparent;
  color: var(--color-text);
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.ctx-preset:hover {
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  border-color: color-mix(in srgb, var(--color-primary) 40%, transparent);
}
.ctx-preset.is-active {
  background: color-mix(in srgb, var(--color-primary) 14%, transparent);
  border-color: var(--color-primary);
  color: var(--color-primary);
  font-weight: 600;
}

.ctx-panel-custom {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}
.ctx-panel-custom :deep(.el-input) { flex: 1; }
.ctx-panel-unit {
  flex-shrink: 0;
  font-size: 11.5px;
  color: var(--color-text-secondary);
}

/* 动态实测窗口：用强调色显示"真实能吃多少"，与盲选的标称值区分 */
.ctx-runtime {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--el-color-warning-light-5, #f0d8a8);
  background: var(--el-color-warning-light-9, #fdf6ec);
}
.ctx-runtime-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.ctx-runtime-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text);
}
.ctx-runtime-value {
  font-size: 13px;
  font-weight: 600;
  color: var(--el-color-warning, #e6a23c);
}
.ctx-runtime-src {
  margin-left: auto;
  font-size: 11px;
  color: var(--color-text-secondary);
}
.ctx-runtime-detail {
  margin-top: 4px;
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--color-text-secondary);
}
</style>

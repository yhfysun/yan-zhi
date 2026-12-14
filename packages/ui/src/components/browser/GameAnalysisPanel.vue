<!--
  网页游戏分析面板（2026-12-13）：「分析这个游戏」+「阵容搭配」。
  只读分析，不操作页面 —— 产物是给用户看的卡片 + 可审阅的 per-game 配方骨架。
-->
<template>
  <div class="ga-panel">
    <div class="ga-head">
      <strong>游戏分析</strong>
      <span class="ga-host">{{ host || '当前页面' }}</span>
      <span class="ga-spacer"></span>
      <button class="ga-btn" :disabled="busy" @click="close">收起</button>
    </div>

    <div class="ga-actions">
      <button class="ga-btn ga-btn--primary" :disabled="busy || !canAnalyze" @click="analyze">分析这个游戏</button>
      <button class="ga-btn" :disabled="busy || !canAnalyze" @click="roster">阵容搭配</button>
      <span v-if="!canAnalyze" class="ga-hint">先在设置里选好平台与模型</span>
    </div>

    <div v-if="error" class="ga-error">{{ error }}</div>

    <!-- 分析结果 -->
    <div v-if="analysis" class="ga-card">
      <div class="ga-card-title">游戏画像 <span class="ga-tag">{{ genreLabel }}</span><span v-if="cached" class="ga-cached">缓存</span></div>
      <div class="ga-row"><span class="ga-key">核心循环</span><span class="ga-val">{{ analysis.coreLoop }}</span></div>
      <div v-if="analysis.progress" class="ga-row"><span class="ga-key">当前进度</span><span class="ga-val">{{ analysis.progress }}</span></div>
      <div v-if="analysis.resources.length" class="ga-row">
        <span class="ga-key">资源</span>
        <span class="ga-val">{{ analysis.resources.map((r) => r.name + (r.source ? `（${r.source}）` : '')).join(' · ') }}</span>
      </div>
      <div v-if="analysis.interactables.length" class="ga-row">
        <span class="ga-key">可操作</span>
        <span class="ga-val">{{ analysis.interactables.map((i) => i.label).join(' · ') }}</span>
      </div>
      <div v-if="recipe" class="ga-recipe">
        <div class="ga-recipe-title">挂机配方骨架（{{ recipe.steps.length }} 步，需审阅后使用）</div>
        <div class="ga-recipe-steps">{{ recipeStepsText }}</div>
      </div>
    </div>

    <!-- 阵容结果 -->
    <div v-if="advice" class="ga-card">
      <div class="ga-card-title">阵容建议 <span v-if="advice.phase" class="ga-tag">{{ advice.phase }}</span></div>
      <div v-if="advice.recommended.length" class="ga-row"><span class="ga-key">推荐阵容</span><span class="ga-val ga-strong">{{ advice.recommended.join(' + ') }}</span></div>
      <div class="ga-roster">
        <span v-for="e in advice.entries" :key="e.name" class="ga-hero">
          {{ e.name }}<small v-if="e.role">{{ e.role }}</small><small v-if="e.tier">{{ e.tier }}</small>
        </span>
      </div>
      <div v-if="advice.basis" class="ga-row"><span class="ga-key">依据</span><span class="ga-val">{{ advice.basis }}</span></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../../api/client';
import { collectPageContext } from '../../utils/pageContext';
import { useSettingsStore } from '../../stores/settings';
import { usePlatformStore } from '../../stores/platform';
import {
  buildIdleRecipe, validateRecipe,
  type PageGameAnalysis, type RosterAdvice, type PageGameRecipe,
} from '@yan-zhi/shared';

const props = defineProps<{
  tabId: string;
  url: string;
  title?: string;
  scope: string;
}>();
const emit = defineEmits<{ (e: 'close'): void }>();

const settings = useSettingsStore();
const platforms = usePlatformStore();

const busy = ref(false);
const error = ref('');
const analysis = ref<PageGameAnalysis | null>(null);
const advice = ref<RosterAdvice | null>(null);
const recipe = ref<PageGameRecipe | null>(null);
const cached = ref(false);

const host = computed(() => {
  try { return new URL(props.url).hostname; } catch { return ''; }
});
const canAnalyze = computed(() => !!(settings.settings as any).defaultPlatformId && !!(settings.settings as any).defaultModelId);
const genreLabel = computed(() => ({
  idle: '放置挂机', 'tower-defense': '塔防', card: '卡牌', 'turn-based': '回合制',
  action: '动作', simulation: '模拟', unknown: '未识别',
} as Record<string, string>)[analysis.value?.genre || 'unknown'] || '未识别');
const recipeStepsText = computed(() =>
  (recipe.value?.steps || []).map((s: any) => (s.texts ? s.texts.join('/') : s.kind)).join(' → '),
);

function close() { emit('close'); }

/** 解析选中的平台/模型（与页面对话同口径：面板覆盖优先，否则全局默认）。 */
function resolveModel(): { platformId: string; modelId: string } | null {
  const pid = String((settings.settings as any).defaultPlatformId || '');
  const mid = String((settings.settings as any).defaultModelId || '');
  if (!pid || !mid) return null;
  return { platformId: pid, modelId: mid };
}

async function getPageText(): Promise<string> {
  try {
    const ctx = await collectPageContext(props.tabId, { url: props.url, title: props.title });
    return ctx.visibleText || '';
  } catch { return ''; }
}

async function analyze(): Promise<void> {
  const model = resolveModel();
  if (!model) { ElMessage.warning('请先在设置里选择默认平台与模型'); return; }
  busy.value = true; error.value = '';
  try {
    const pageText = await getPageText();
    const r: any = await api.post('/page-game/analyze', {
      ...model, url: props.url, host: host.value, pageText,
      workspaceDir: (settings.settings as any).workspaceDir || undefined,
    });
    if (!r?.data?.ok) { error.value = r?.data?.error || '分析失败'; return; }
    analysis.value = r.data.analysis;
    cached.value = !!r.data.cached;
    // 基于分析生成配方的审阅骨架（不自动执行）
    const candidate = buildIdleRecipe(analysis.value!);
    recipe.value = validateRecipe(candidate).ok ? candidate : null;
  } catch (e: any) {
    error.value = String(e?.message || e);
  } finally { busy.value = false; }
}

async function roster(): Promise<void> {
  const model = resolveModel();
  if (!model) { ElMessage.warning('请先在设置里选择默认平台与模型'); return; }
  let input = '';
  try {
    const r = await ElMessageBox.prompt(
      '输入这个游戏里已有的英雄/角色（逗号分隔）。留空则只基于页面可见信息给通用思路。',
      '阵容分析',
      { confirmButtonText: '分析', cancelButtonText: '取消', inputPlaceholder: '例如：英雄A, 英雄B, 英雄C' },
    );
    input = String((r as any)?.value || '');
  } catch { return; }
  busy.value = true; error.value = '';
  try {
    const pageText = await getPageText();
    const r: any = await api.post('/page-game/roster', {
      ...model, url: props.url, host: host.value, pageText, rosterText: input,
      workspaceDir: (settings.settings as any).workspaceDir || undefined,
    });
    if (!r?.data?.ok) { error.value = r?.data?.error || '阵容分析失败'; return; }
    advice.value = r.data.advice;
  } catch (e: any) {
    error.value = String(e?.message || e);
  } finally { busy.value = false; }
}
</script>

<style scoped>
.ga-panel { border-top: 1px solid var(--el-border-color-lighter, #ebeef5); padding: 8px 10px; font-size: 12px; max-height: 260px; overflow-y: auto; background: var(--el-bg-color, #fff); }
.ga-head { display: flex; align-items: center; gap: 8px; }
.ga-host { color: var(--el-text-color-secondary, #909399); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ga-spacer { flex: 1; }
.ga-actions { display: flex; gap: 6px; align-items: center; margin-top: 6px; flex-wrap: wrap; }
.ga-btn { border: 1px solid var(--el-border-color, #dcdfe6); background: var(--el-bg-color, #fff); color: var(--el-text-color-regular, #606266); border-radius: 6px; padding: 3px 9px; font-size: 11.5px; cursor: pointer; }
.ga-btn--primary { border-color: var(--el-color-primary, #409eff); color: var(--el-color-primary, #409eff); }
.ga-btn:disabled { opacity: .5; cursor: default; }
.ga-hint { color: var(--el-text-color-placeholder, #a8abb2); font-size: 11px; }
.ga-error { margin-top: 6px; color: var(--el-color-danger, #f56c6c); }
.ga-card { margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: var(--el-fill-color-light, #f5f7fa); }
.ga-card-title { font-weight: 600; margin-bottom: 6px; }
.ga-tag { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 8px; background: var(--el-color-primary-light-9, #ecf5ff); color: var(--el-color-primary, #409eff); font-size: 11px; font-weight: 400; }
.ga-cached { margin-left: 6px; font-size: 10px; color: var(--el-text-color-placeholder, #a8abb2); font-weight: 400; }
.ga-row { display: flex; gap: 8px; margin-top: 4px; line-height: 1.5; }
.ga-key { flex: 0 0 60px; color: var(--el-text-color-secondary, #909399); }
.ga-val { flex: 1; color: var(--el-text-color-primary, #303133); word-break: break-word; }
.ga-strong { font-weight: 600; color: var(--el-color-primary, #409eff); }
.ga-recipe { margin-top: 8px; padding-top: 6px; border-top: 1px dashed var(--el-border-color, #dcdfe6); }
.ga-recipe-title { color: var(--el-text-color-secondary, #909399); }
.ga-recipe-steps { margin-top: 3px; line-height: 1.5; word-break: break-word; }
.ga-roster { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.ga-hero { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 10px; background: var(--el-fill-color, #f0f2f5); }
.ga-hero small { color: var(--el-text-color-secondary, #909399); font-size: 10px; }
</style>

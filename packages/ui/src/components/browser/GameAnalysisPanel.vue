<!--
  网页游戏分析面板：「看懂这个游戏」的辅助层。
  只读页面可见信息，不修改页面、不自动执行步骤；分析完成后可一键把页面交给 AI 代玩。
-->
<template>
  <section class="ga-panel" aria-label="游戏分析">
    <header class="ga-head">
      <span class="ga-head-icon" aria-hidden="true">
        <Bot :size="16" />
      </span>
      <div class="ga-heading">
        <strong>游戏分析</strong>
        <span class="ga-host" :title="url">{{ host || title || '当前页面' }}</span>
      </div>
      <button class="ga-close" type="button" aria-label="收起分析" title="收起分析" @click="close">
        <X :size="15" />
      </button>
    </header>

    <div class="ga-body">
      <div v-if="!analysis && !advice && !error && !busy" class="ga-intro">
        <div class="ga-intro-title">先让 AI 看懂这个游戏</div>
        <p>读取当前页面可见信息，整理游戏类型、核心循环和可操作入口，不会改动页面。</p>
      </div>

      <div class="ga-actions">
        <button
          class="ga-btn ga-btn--primary"
          type="button"
          :disabled="busy || !canAnalyze"
          @click="analyze"
        >
          <LoaderCircle v-if="busy" class="ga-spin" :size="14" />
          <ScanSearch v-else :size="14" />
          {{ busy ? '分析中…' : analysis ? '重新分析' : '分析这个游戏' }}
        </button>
        <button class="ga-btn" type="button" :disabled="busy || !canAnalyze" @click="roster">
          <UsersRound :size="14" />
          阵容搭配
        </button>
        <button
          v-if="analysis && canAnalyze"
          class="ga-btn ga-btn--agent"
          type="button"
          :disabled="busy"
          @click="$emit('handoff')"
        >
          <Sparkles :size="14" />
          让 AI 按分析代玩
        </button>
      </div>

      <div v-if="!canAnalyze" class="ga-hint">
        <CircleAlert :size="13" />
        <span>先在设置里选择默认平台与模型</span>
      </div>

      <div v-if="error" class="ga-error" role="alert">
        <CircleAlert :size="14" />
        <span>{{ error }}</span>
      </div>

      <section v-if="analysis" class="ga-section">
        <div class="ga-section-head">
          <div class="ga-section-title">
            <Gamepad2 :size="15" />
            游戏画像
          </div>
          <span class="ga-tag">{{ genreLabel }}</span>
          <span v-if="cached" class="ga-cached">已有分析</span>
        </div>

        <dl class="ga-facts">
          <div class="ga-fact">
            <dt>核心循环</dt>
            <dd>{{ analysis.coreLoop }}</dd>
          </div>
          <div v-if="analysis.progress" class="ga-fact">
            <dt>当前进度</dt>
            <dd>{{ analysis.progress }}</dd>
          </div>
          <div v-if="analysis.resources.length" class="ga-fact">
            <dt>资源</dt>
            <dd>{{ analysis.resources.map((r) => r.name + (r.source ? `（${r.source}）` : '')).join(' · ') }}</dd>
          </div>
          <div v-if="analysis.interactables.length" class="ga-fact">
            <dt>可操作</dt>
            <dd>{{ analysis.interactables.map((i) => i.label).join(' · ') }}</dd>
          </div>
        </dl>

        <div v-if="recipe" class="ga-recipe">
          <div class="ga-recipe-head">
            <ListChecks :size="14" />
            <span>挂机骨架</span>
            <small>{{ recipe.steps.length }} 步</small>
          </div>
          <div class="ga-recipe-steps">{{ recipeStepsText }}</div>
          <p>仅作为思路骨架，使用前需要审阅，不会自动执行。</p>
        </div>
      </section>

      <section v-if="advice" class="ga-section">
        <div class="ga-section-head">
          <div class="ga-section-title">
            <UsersRound :size="15" />
            阵容建议
          </div>
          <span v-if="advice.phase" class="ga-tag">{{ advice.phase }}</span>
        </div>
        <div v-if="advice.recommended.length" class="ga-fact">
          <span class="ga-fact-label">推荐阵容</span>
          <strong class="ga-recommended">{{ advice.recommended.join(' + ') }}</strong>
        </div>
        <div class="ga-roster">
          <span v-for="e in advice.entries" :key="e.name" class="ga-hero">
            {{ e.name }}
            <small v-if="e.role">{{ e.role }}</small>
            <small v-if="e.tier">{{ e.tier }}</small>
          </span>
        </div>
        <div v-if="advice.basis" class="ga-fact">
          <span class="ga-fact-label">依据</span>
          <span>{{ advice.basis }}</span>
        </div>
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  Bot, CircleAlert, Gamepad2, ListChecks, LoaderCircle, ScanSearch,
  Sparkles, UsersRound, X,
} from 'lucide-vue-next';
import { api } from '../../api/client';
import { collectPageContext } from '../../utils/pageContext';
import { useSettingsStore } from '../../stores/settings';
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
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'handoff'): void;
}>();

const settings = useSettingsStore();

const busy = ref(false);
const error = ref('');
const analysis = ref<PageGameAnalysis | null>(null);
const advice = ref<RosterAdvice | null>(null);
const recipe = ref<PageGameRecipe | null>(null);
const cached = ref(false);

const host = computed(() => {
  try { return new URL(props.url).hostname; } catch { return ''; }
});
const canAnalyze = computed(() =>
  !!(settings.settings as any).defaultPlatformId && !!(settings.settings as any).defaultModelId,
);
const genreLabel = computed(() => ({
  idle: '放置挂机',
  'tower-defense': '塔防',
  card: '卡牌',
  'turn-based': '回合制',
  action: '动作',
  simulation: '模拟',
  unknown: '未识别',
} as Record<string, string>)[analysis.value?.genre || 'unknown'] || '未识别');
const recipeStepsText = computed(() =>
  (recipe.value?.steps || []).map((s: any) => (s.texts ? s.texts.join('/') : s.kind)).join(' → '),
);

function close(): void { emit('close'); }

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
  busy.value = true;
  error.value = '';
  try {
    const pageText = await getPageText();
    const r: any = await api.post('/page-game/analyze', {
      ...model,
      url: props.url,
      host: host.value,
      pageText,
      workspaceDir: (settings.settings as any).workspaceDir || undefined,
    });
    if (!r?.data?.ok) {
      error.value = r?.data?.error || '分析失败';
      return;
    }
    analysis.value = r.data.analysis;
    cached.value = !!r.data.cached;
    const candidate = buildIdleRecipe(analysis.value!);
    recipe.value = validateRecipe(candidate).ok ? candidate : null;
  } catch (e: any) {
    error.value = String(e?.message || e);
  } finally {
    busy.value = false;
  }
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
  busy.value = true;
  error.value = '';
  try {
    const pageText = await getPageText();
    const r: any = await api.post('/page-game/roster', {
      ...model,
      url: props.url,
      host: host.value,
      pageText,
      rosterText: input,
      workspaceDir: (settings.settings as any).workspaceDir || undefined,
    });
    if (!r?.data?.ok) {
      error.value = r?.data?.error || '阵容分析失败';
      return;
    }
    advice.value = r.data.advice;
  } catch (e: any) {
    error.value = String(e?.message || e);
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.ga-panel {
  max-height: min(480px, calc(100vh - 100px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--color-text, #1a1d24) 12%, transparent);
  border-radius: 12px;
  background: var(--skin-surface-raised, var(--color-surface, #fff));
  box-shadow: var(--shadow-3, 0 16px 48px rgba(0, 0, 0, 0.16));
  color: var(--color-text, #1a1d24);
  font-size: 12.5px;
}
.ga-head {
  flex: none;
  padding: 11px 12px;
  display: flex;
  align-items: center;
  gap: 9px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-text, #1a1d24) 8%, transparent);
}
.ga-head-icon {
  flex: none;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 11%, transparent);
  color: var(--color-primary);
}
.ga-heading {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.ga-heading strong {
  color: var(--color-text, #1a1d24);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.35;
}
.ga-host {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text-secondary, #5a6272);
  font-size: 11px;
}
.ga-close {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary, #5a6272);
  cursor: pointer;
}
.ga-close:hover {
  background: color-mix(in srgb, var(--color-text, #1a1d24) 6%, transparent);
  color: var(--color-text, #1a1d24);
}
.ga-body {
  min-height: 0;
  padding: 12px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  scrollbar-width: thin;
}
.ga-intro {
  padding: 10px 11px;
  border: 1px solid color-mix(in srgb, var(--color-text, #1a1d24) 7%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-text, #1a1d24) 3%, transparent);
}
.ga-intro-title {
  color: var(--color-text, #1a1d24);
  font-size: 12.5px;
  font-weight: 650;
}
.ga-intro p {
  margin: 3px 0 0;
  color: var(--color-text-secondary, #5a6272);
  font-size: 11.5px;
  line-height: 1.55;
}
.ga-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.ga-btn {
  height: 32px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid color-mix(in srgb, var(--color-text, #1a1d24) 11%, transparent);
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary, #5a6272);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.ga-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-text, #1a1d24) 6%, transparent);
  color: var(--color-text, #1a1d24);
}
.ga-btn--primary {
  border-color: color-mix(in srgb, var(--color-primary) 30%, transparent);
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
  font-weight: 650;
}
.ga-btn--primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-primary) 16%, transparent);
  color: var(--color-primary);
}
.ga-btn--agent {
  border-color: color-mix(in srgb, var(--color-success) 30%, transparent);
  background: color-mix(in srgb, var(--color-success) 9%, transparent);
  color: var(--color-success);
  font-weight: 650;
}
.ga-btn--agent:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-success) 15%, transparent);
  color: var(--color-success);
}
.ga-btn:disabled { opacity: 0.48; cursor: not-allowed; }
.ga-spin { animation: ga-spin 0.9s linear infinite; }
@keyframes ga-spin { to { transform: rotate(360deg); } }
.ga-hint,
.ga-error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 11.5px;
  line-height: 1.5;
}
.ga-hint { color: var(--color-text-secondary, #5a6272); }
.ga-error {
  padding: 8px 9px;
  border: 1px solid color-mix(in srgb, var(--color-danger) 24%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-danger) 7%, transparent);
  color: var(--color-danger);
}
.ga-section {
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--color-text, #1a1d24) 8%, transparent);
}
.ga-section-head {
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.ga-section-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-text, #1a1d24);
  font-size: 12.5px;
  font-weight: 650;
}
.ga-tag,
.ga-cached {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  line-height: 1.55;
}
.ga-tag {
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
}
.ga-cached {
  background: color-mix(in srgb, var(--color-text, #1a1d24) 6%, transparent);
  color: var(--color-text-secondary, #5a6272);
}
.ga-facts {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.ga-fact {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  line-height: 1.55;
}
.ga-fact dt,
.ga-fact-label {
  flex: 0 0 54px;
  color: var(--color-text-secondary, #5a6272);
  font-size: 11px;
}
.ga-fact dd {
  min-width: 0;
  margin: 0;
  color: var(--color-text, #1a1d24);
  word-break: break-word;
}
.ga-recommended {
  color: var(--color-primary);
  font-weight: 650;
}
.ga-recipe {
  margin-top: 10px;
  padding: 9px 10px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-text, #1a1d24) 4%, transparent);
}
.ga-recipe-head {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--color-text, #1a1d24);
  font-size: 11.5px;
  font-weight: 650;
}
.ga-recipe-head small {
  margin-left: auto;
  color: var(--color-text-secondary, #5a6272);
  font-size: 10px;
  font-weight: 500;
}
.ga-recipe-steps {
  margin-top: 5px;
  color: var(--color-text, #1a1d24);
  font-size: 11.5px;
  line-height: 1.55;
  word-break: break-word;
}
.ga-recipe p {
  margin: 5px 0 0;
  color: var(--color-text-tertiary, #8b93a3);
  font-size: 10.5px;
  line-height: 1.45;
}
.ga-roster {
  margin: 8px 0;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.ga-hero {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid color-mix(in srgb, var(--color-text, #1a1d24) 8%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-text, #1a1d24) 3%, transparent);
  color: var(--color-text, #1a1d24);
  font-size: 11.5px;
}
.ga-hero small {
  color: var(--color-text-secondary, #5a6272);
  font-size: 10px;
}
.ga-btn:focus-visible,
.ga-close:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--color-primary) 58%, transparent);
  outline-offset: 2px;
}
</style>

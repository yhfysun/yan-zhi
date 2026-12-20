<template>
  <section class="drc" aria-label="媒体制作运行画布">
    <header class="drc-context">
      <div class="drc-context-main">
        <button type="button" class="drc-back" @click="emit('open-library')">
          <ArrowLeft :size="13" />
          作品库
        </button>
        <i>/</i>
        <strong>{{ context?.projectTitle || '多媒体工作室' }}</strong>
        <span v-if="context">{{ context.episodeTitle }}</span>
        <span v-if="context" class="drc-context-shot">{{ context.shotTitle }}</span>
      </div>
      <span class="drc-run-state" :class="{ 'is-running': productionRunning }">
        <i></i>
        {{ productionRunning ? '后台任务运行中' : `${context?.pendingShotCount || 0} 镜待确认` }}
      </span>
    </header>

    <div class="drc-grid">
      <aside class="drc-plan" aria-label="制作计划">
        <header class="drc-plan-head">
          <strong>制作计划</strong>
          <span>{{ context ? `完成 ${Math.round(context.progress * 100)}%` : '等待作品上下文' }}</span>
        </header>
        <div class="drc-plan-list">
          <button
            v-for="step in plan"
            :key="step.id"
            type="button"
            class="drc-plan-step"
            :class="[`is-${step.status}`, { 'is-focused': activeStep?.id === step.id }]"
            @click="focusedStepId = step.id"
          >
            <span class="drc-step-icon">
              <Check v-if="step.status === 'done'" :size="13" />
              <LoaderCircle v-else-if="step.status === 'active'" :size="13" />
              <span v-else></span>
            </span>
            <span>
              <strong>{{ step.label }}</strong>
              <small>{{ step.detail }}</small>
            </span>
          </button>
        </div>
        <div class="drc-plan-foot">
          <strong>工作形态进行中</strong>
          <span>批量执行前会停下来等待批准。</span>
        </div>
      </aside>

      <main class="drc-run">
        <header class="drc-run-head">
          <div>
            <span>MEDIA RUN</span>
            <h1>{{ activeStep?.label || '制作运行' }}</h1>
            <p>{{ activeStep?.detail || '选择一部作品后，AI 导演与媒体团队会在这里推进下一步。' }}</p>
          </div>
          <div class="drc-run-meta">
            <span><Clock :size="13" />{{ productionRunning ? '执行中' : '等待批准' }}</span>
            <span><CircleDollarSign :size="13" />{{ context?.proposalLocked ? '预算已锁定' : '预算未锁定' }}</span>
          </div>
        </header>

        <section class="drc-brief" aria-label="当前制作任务">
          <div class="drc-brief-copy">
            <span>当前任务</span>
            <strong>{{ context ? `${context.projectTitle} · ${context.episodeTitle}` : '尚未选择作品' }}</strong>
            <p>{{ context
              ? `当前镜头 ${context.shotTitle}，${context.pendingShotCount} 个镜头尚未通过。建议先完成当前阶段审阅，再批量执行。`
              : '从审查形态的作品库选择作品，切回工作形态后即可继续。' }}</p>
          </div>
          <div class="drc-brief-actions">
            <button type="button" class="drc-secondary" :disabled="!context" @click="emit('takeover')">
              <MousePointerClick :size="14" />
              接管当前镜头
            </button>
            <button
              type="button"
              class="drc-primary"
              :disabled="!context || !context.proposalLocked || dispatching"
              @click="emit('approve')"
            >
              <LoaderCircle v-if="dispatching" :size="14" class="drc-spin" />
              <Check v-else :size="14" />
              {{ dispatching ? '正在派发' : '批准并生成当前镜头' }}
            </button>
          </div>
        </section>

        <div class="drc-chat">
          <ChatMessageList>
            <template #welcome>
              <div class="drc-chat-empty">
                <Sparkles :size="22" />
                <strong>{{ context ? 'AI 导演会先把镜头动作变成可审提案' : '选择作品后开始制作运行' }}</strong>
                <span>{{ context
                  ? '计划、预算和影响镜头会先显示在这里；批准后才进入批量执行。'
                  : '审查形态会保持挂载，切换形态不会丢失当前项目。' }}</span>
              </div>
            </template>
          </ChatMessageList>
          <ChatInputArea hide-agent-bar compact />
        </div>
      </main>

      <aside class="drc-work" aria-label="当前工作面">
        <header class="drc-work-head">
          <div>
            <strong>当前工作面</strong>
            <span>随导演步骤实时更新</span>
          </div>
          <Maximize2 :size="14" />
        </header>

        <template v-if="context">
          <div class="drc-preview">
            <img v-if="currentShot?.stillUrl" :src="mediaSrc(currentShot.stillUrl)" :alt="`${context.shotTitle} 演播帧`" />
            <div class="drc-preview-label">{{ context.shotId }} · {{ context.shotTitle }}</div>
            <span class="drc-preview-status"><i></i>{{ statusLabel(context.shotStatus) }}</span>
          </div>

          <div class="drc-work-chips">
            <span><Lock :size="11" />角色一致</span>
            <span><Link :size="11" />场景绑定</span>
            <span>{{ context.shotDuration.toFixed(1) }} 秒</span>
          </div>

          <dl class="drc-work-fields">
            <div><dt>剧集</dt><dd>{{ context.episodeTitle }}</dd></div>
            <div><dt>角色</dt><dd>{{ context.characterNames.join('、') || '未登记' }}</dd></div>
            <div><dt>镜头状态</dt><dd>{{ statusLabel(context.shotStatus) }}</dd></div>
            <div><dt>制作配方</dt><dd>{{ context.proposalLocked ? '已锁定' : '未锁定' }}</dd></div>
            <label class="drc-work-select">
              <span>当前镜头</span>
              <select :value="context.shotId" aria-label="选择当前镜头" @change="onShotChange">
                <option v-for="shot in context.shots" :key="shot.id" :value="shot.id">
                  {{ shot.id }} · {{ shot.title }}
                </option>
              </select>
            </label>
          </dl>
        </template>
        <div v-else class="drc-work-empty">
          <MousePointerClick :size="22" />
          <strong>还没有当前镜头</strong>
          <span>先切到审查形态，从作品库打开一部短剧。</span>
          <button type="button" @click="emit('takeover')">进入审查形态</button>
        </div>
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ArrowLeft,
  Check,
  CircleDollarSign,
  Clock,
  Link,
  LoaderCircle,
  Lock,
  Maximize2,
  MousePointerClick,
  Sparkles,
} from 'lucide-vue-next';
import type { DramaShotStatus } from '@yan-zhi/shared';
import ChatMessageList from '../chat/ChatMessageList.vue';
import ChatInputArea from '../chat/ChatInputArea.vue';
import { API_BASE, withMediaAuthQuery } from '../../api/client';
import {
  buildDirectorPlan,
  type DirectorPlanStep,
  type DirectorWorkbenchContext,
} from './directorMode';

const props = defineProps<{
  context: DirectorWorkbenchContext | null;
  dispatching?: boolean;
}>();
const emit = defineEmits<{
  (event: 'takeover'): void;
  (event: 'approve'): void;
  (event: 'select-shot', shotId: string): void;
  (event: 'open-library'): void;
}>();

const focusedStepId = ref('');
const plan = computed<DirectorPlanStep[]>(() => props.context
  ? buildDirectorPlan(props.context)
  : [
    { id: 'script', label: '理解剧本', detail: '等待作品上下文', status: 'active' },
    { id: 'assets', label: '锁定资产', detail: '角色与场景', status: 'pending' },
    { id: 'shots', label: '拆分镜头', detail: '等待镜头拆分', status: 'pending' },
    { id: 'previs', label: '3D 预演', detail: '首帧与运镜预演', status: 'pending' },
    { id: 'generate', label: '逐镜生成', detail: '分批执行', status: 'pending' },
    { id: 'review', label: '审片与交付', detail: '连续性与声音', status: 'pending' },
  ]);
const activeStep = computed(() => {
  if (focusedStepId.value) return plan.value.find((step) => step.id === focusedStepId.value) || plan.value[0];
  return plan.value.find((step) => step.status === 'active') || plan.value[0];
});
const currentShot = computed(() => props.context?.shots.find((shot) => shot.id === props.context?.shotId));
const productionRunning = computed(() => ['queued', 'dispatching', 'running', 'paused'].includes(props.context?.productionStatus || ''));

watch(() => props.context?.shotId, () => {
  focusedStepId.value = '';
});

function mediaSrc(url: string): string {
  return withMediaAuthQuery(url.startsWith('http') ? url : `${API_BASE}${url}`);
}

function statusLabel(status: DramaShotStatus): string {
  return {
    draft: '草稿',
    ready: '可生产',
    queued: '排队中',
    generating: '生成中',
    review: '待审片',
    approved: '已通过',
    failed: '失败',
  }[status] || status;
}

function onShotChange(event: Event): void {
  const shotId = (event.target as HTMLSelectElement).value;
  if (shotId) emit('select-shot', shotId);
}
</script>

<style scoped>
.drc {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-canvas);
  color: var(--color-text);
}

.drc-context {
  flex: 0 0 auto;
  min-height: 40px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 0 var(--space-3);
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}

.drc-context-main {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  overflow: hidden;
  font-size: var(--font-size-sm);
  white-space: nowrap;
}

.drc-back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  cursor: pointer;
}

.drc-back:hover,
.drc-back:focus-visible {
  color: var(--color-primary);
  outline: none;
}

.drc-context-main span,
.drc-context-main i {
  color: var(--color-text-tertiary);
  font-style: normal;
}

.drc-context-main strong,
.drc-context-main span,
.drc-context-main i {
  overflow: hidden;
  text-overflow: ellipsis;
}

.drc-context-shot {
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-text-secondary) !important;
}

.drc-run-state {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-warning);
  font-size: var(--font-size-xs);
}

.drc-run-state i,
.drc-preview-status i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.drc-run-state.is-running {
  color: var(--color-primary);
}

.drc-grid {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: 190px minmax(0, 1fr) 292px;
}

.drc-plan {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-right: 1px solid var(--color-border);
  background: var(--chat-sidebar-bg);
}

.drc-plan-head {
  flex: 0 0 auto;
  padding: var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.drc-plan-head strong,
.drc-plan-head span {
  display: block;
}

.drc-plan-head strong {
  font-size: var(--font-size-sm);
}

.drc-plan-head span {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.drc-plan-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-2);
}

.drc-plan-step {
  width: 100%;
  min-height: 42px;
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr);
  gap: var(--space-2);
  align-items: start;
  padding: var(--space-2) 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  text-align: left;
  cursor: pointer;
}

.drc-plan-step:hover,
.drc-plan-step.is-focused {
  border-color: var(--color-border);
  background: var(--color-surface);
}

.drc-plan-step.is-active {
  color: var(--color-text);
}

.drc-plan-step.is-done {
  color: var(--color-text-secondary);
}

.drc-step-icon {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 5px;
  background: var(--el-fill-color, var(--color-bg));
}

.drc-plan-step.is-done .drc-step-icon {
  background: var(--color-success-soft);
  color: var(--color-success);
}

.drc-plan-step.is-active .drc-step-icon {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.drc-step-icon > span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-text-tertiary);
  opacity: .55;
}

.drc-plan-step strong,
.drc-plan-step small {
  display: block;
}

.drc-plan-step strong {
  color: inherit;
  font-size: var(--font-size-sm);
  font-weight: 550;
}

.drc-plan-step small {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  line-height: 1.35;
}

.drc-plan-foot {
  flex: 0 0 auto;
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--color-border);
}

.drc-plan-foot strong,
.drc-plan-foot span {
  display: block;
}

.drc-plan-foot strong {
  font-size: var(--font-size-xs);
}

.drc-plan-foot span {
  margin-top: 3px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  line-height: 1.4;
}

.drc-run {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-canvas);
}

.drc-run-head {
  flex: 0 0 auto;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.drc-run-head > div:first-child > span {
  color: var(--color-primary);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: .08em;
}

.drc-run-head h1 {
  margin: 2px 0 0;
  font-size: var(--font-size-lg);
  font-weight: 650;
}

.drc-run-head p {
  margin: 3px 0 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
}

.drc-run-meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 5px;
}

.drc-run-meta span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.drc-brief {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin: var(--space-3) var(--space-3) 0;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.drc-brief-copy {
  min-width: 0;
}

.drc-brief-copy > span {
  color: var(--color-primary);
  font-size: var(--font-size-xs);
}

.drc-brief-copy strong {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.drc-brief-copy p {
  margin: 3px 0 0;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.drc-brief-actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 6px;
}

.drc-primary,
.drc-secondary {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 var(--space-3);
  border-radius: var(--radius-sm);
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.drc-primary {
  border: 1px solid var(--color-primary);
  background: var(--color-primary);
  color: var(--el-color-white);
}

.drc-secondary {
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
}

.drc-primary:disabled,
.drc-secondary:disabled {
  cursor: default;
  opacity: .45;
}

.drc-spin {
  animation: drc-spin .8s linear infinite;
}

@keyframes drc-spin {
  to { transform: rotate(360deg); }
}

.drc-chat {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  margin-top: var(--space-2);
}

.drc-chat :deep(.messages) {
  flex: 1 1 0;
  min-height: 0;
  padding: 12px 16px 8px;
}

.drc-chat :deep([data-yz-id="chat-input-area"]) {
  flex: 0 0 auto;
  padding: 4px 12px 8px;
}

.drc-chat-empty {
  display: grid;
  justify-items: center;
  gap: var(--space-2);
  margin: auto;
  padding: var(--space-6) var(--space-4);
  color: var(--color-primary);
  text-align: center;
}

.drc-chat-empty strong {
  color: var(--color-text);
  font-size: var(--font-size-md);
}

.drc-chat-empty span {
  max-width: 420px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.55;
}

.drc-work {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-left: 1px solid var(--color-border);
  background: var(--color-surface);
}

.drc-work-head {
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 0 var(--space-3);
  border-bottom: 1px solid var(--color-border);
}

.drc-work-head strong,
.drc-work-head span {
  display: block;
}

.drc-work-head strong {
  font-size: var(--font-size-sm);
}

.drc-work-head span {
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.drc-preview {
  position: relative;
  min-height: 154px;
  margin: var(--space-3);
  overflow: hidden;
  border-radius: var(--radius-md);
  background:
    radial-gradient(circle at 69% 30%, color-mix(in srgb, var(--color-warning) 32%, var(--color-surface)) 0 9%, transparent 10%),
    linear-gradient(
      180deg,
      color-mix(in srgb, var(--color-primary) 22%, var(--color-bg)) 0 54%,
      color-mix(in srgb, var(--color-text-secondary) 62%, var(--color-bg)) 55% 66%,
      color-mix(in srgb, var(--color-text) 72%, var(--color-bg)) 67%
    );
}

.drc-preview img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.drc-preview-label,
.drc-preview-status {
  position: absolute;
  z-index: 1;
  padding: 3px 6px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--color-bg) 72%, transparent);
  color: var(--el-color-white);
  font-size: var(--font-size-xs);
}

.drc-preview-label {
  top: 8px;
  left: 8px;
}

.drc-preview-status {
  right: 8px;
  bottom: 8px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.drc-preview-status i {
  color: var(--color-success);
}

.drc-work-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 0 var(--space-3);
}

.drc-work-chips span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.drc-work-fields {
  display: grid;
  gap: 0;
  margin: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.drc-work-fields div {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  gap: 8px;
  padding: 7px 8px;
  border-bottom: 1px solid var(--color-border);
  font-size: var(--font-size-xs);
}

.drc-work-fields div:last-child {
  border-bottom: 0;
}

.drc-work-fields dt {
  color: var(--color-text-secondary);
}

.drc-work-fields dd {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.drc-work-select {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  font-size: var(--font-size-xs);
}

.drc-work-select > span {
  color: var(--color-text-secondary);
}

.drc-work-select select {
  min-width: 0;
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  outline: none;
}

.drc-work-empty {
  display: grid;
  justify-items: center;
  gap: var(--space-2);
  padding: var(--space-8) var(--space-4);
  color: var(--color-text-secondary);
  text-align: center;
}

.drc-work-empty strong {
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.drc-work-empty span {
  font-size: var(--font-size-xs);
  line-height: 1.45;
}

.drc-work-empty button {
  min-height: 30px;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text);
  cursor: pointer;
}

@media (max-width: 1120px) {
  .drc-grid {
    grid-template-columns: 174px minmax(0, 1fr) 260px;
  }
}

@media (max-width: 940px) {
  .drc-grid {
    grid-template-columns: 170px minmax(0, 1fr);
  }

  .drc-work {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: 240px minmax(0, 1fr);
    max-height: 260px;
    border-top: 1px solid var(--color-border);
    border-left: 0;
  }

  .drc-work-head {
    grid-column: 1 / -1;
  }

  .drc-preview {
    grid-row: span 3;
  }

}

@media (max-width: 720px) {
  .drc-context {
    align-items: flex-start;
    flex-direction: column;
    padding: 7px var(--space-3);
  }

  .drc-context-main {
    width: 100%;
  }

  .drc-grid {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }

  .drc-plan {
    border-right: 0;
    border-bottom: 1px solid var(--color-border);
  }

  .drc-plan-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    overflow: visible;
  }

  .drc-plan-foot {
    display: none;
  }

  .drc-run {
    min-height: 480px;
  }

  .drc-run-head,
  .drc-brief {
    align-items: stretch;
    flex-direction: column;
  }

  .drc-brief-actions {
    flex-wrap: wrap;
  }

  .drc-work {
    display: block;
    max-height: none;
  }
}
</style>

<template>
  <section class="cu-card" :data-status="group.status" aria-live="polite">
    <header class="cu-head">
      <div class="cu-title-wrap">
        <span class="cu-icon" aria-hidden="true"><el-icon><Monitor /></el-icon></span>
        <div class="cu-title-text">
          <div class="cu-title-row">
            <h3>电脑操作</h3>
            <span class="cu-status" :class="`is-${group.status}`">{{ group.statusLabel }}</span>
          </div>
          <p v-if="group.appName || group.windowTitle" class="cu-target">
            <span class="cu-app">{{ group.appName || '当前应用' }}</span>
            <span v-if="group.windowTitle" class="cu-window" :title="group.windowTitle">{{ group.windowTitle }}</span>
          </p>
        </div>
      </div>
      <span v-if="group.actionCount" class="cu-action-count">动作 {{ group.actionCount }}</span>
    </header>

    <div v-if="group.aiPaused" class="cu-paused" role="status">
      <el-icon><VideoPause /></el-icon>
      <div>
        <strong>AI 已暂停，等待你交还控制</strong>
        <span>接管期间键盘与鼠标输入不会由 AI 注入。</span>
      </div>
    </div>

    <div v-else-if="group.approvalRequired" class="cu-notice is-app">
      <el-icon><Lock /></el-icon>
      <div>
        <strong>等待应用授权</strong>
        <span>请在下方确认卡明确允许控制「{{ group.appName || '目标应用' }}」，授权前不会执行输入。</span>
      </div>
    </div>

    <div v-else-if="group.needsConfirmation" class="cu-notice is-risk">
      <el-icon><WarningFilled /></el-icon>
      <div>
        <strong>等待高危动作确认</strong>
        <span>外部发送、删除、支付、安全设置或风险未知的动作必须逐次确认。</span>
      </div>
    </div>

    <div v-if="group.currentAction" class="cu-current">
      <div class="cu-current-top">
        <span class="cu-action-index">动作 {{ group.currentAction.index }}</span>
        <span class="cu-action-name">{{ group.currentAction.detail }}</span>
        <span v-if="group.currentAction.highRisk" class="cu-risk-tag">高危</span>
      </div>
      <div class="cu-current-meta">
        <span>效果：{{ effectLabel(group.currentAction.effect) }}</span>
        <span>状态：{{ actionStatusLabel(group.currentAction.status) }}</span>
        <span v-if="group.currentAction.delivery">
          投递：{{ group.currentAction.delivery === 'foreground' || group.currentAction.escalated ? '前台降级' : '后台执行' }}
        </span>
      </div>
    </div>

    <div v-if="group.screenshotUrl" class="cu-shot-wrap">
      <img class="cu-shot" :src="absoluteMediaSrc(group.screenshotUrl)" alt="当前目标窗口截图" />
      <span class="cu-shot-note">当前观察截图</span>
    </div>

    <div v-if="group.verification" class="cu-section">
      <div class="cu-section-title">
        <span>验收结果</span>
        <span class="cu-verify" :class="`is-${group.verification.status}`">{{ group.verification.label }}</span>
      </div>
      <p class="cu-verify-message">{{ group.verification.message || verifyFallback(group.verification.status) }}</p>
      <ul v-if="group.verification.predicates.length" class="cu-predicates">
        <li v-for="predicate in group.verification.predicates" :key="predicate.index">
          <span class="cu-predicate-index">#{{ predicate.index + 1 }}</span>
          <span>{{ verifyLabel(predicate.status) }}</span>
          <code v-if="predicate.unknownReason">{{ predicate.unknownReason }}</code>
        </li>
      </ul>
    </div>

    <div v-if="group.recording" class="cu-section">
      <div class="cu-section-title">
        <span>证据文件</span>
        <span>{{ group.recording.actionCount }} 个动作</span>
      </div>
      <div class="cu-files">
        <span v-if="group.recording.actionsFile" :title="group.recording.actionsFile">
          动作记录 · {{ fileName(group.recording.actionsFile) }}
        </span>
        <span v-if="group.recording.videoFile" :title="group.recording.videoFile">
          视频证据 · {{ fileName(group.recording.videoFile) }}
        </span>
        <span v-if="!group.recording.actionsFile && group.recording.dir" :title="group.recording.dir">
          保存目录 · {{ fileName(group.recording.dir) }}
        </span>
      </div>
      <p v-if="group.recording.warning" class="cu-warning">{{ group.recording.warning }}</p>
    </div>

    <div v-if="group.draft" class="cu-section cu-draft">
      <div>
        <strong>{{ group.draft.name }}</strong>
        <span>{{ group.draft.steps }} 个动作 · 高风险 {{ group.draft.risky }} 个 · 仅草稿</span>
      </div>
      <button type="button" class="cu-btn primary" @click="emit('open-draft', group)">
        <el-icon><Right /></el-icon>
        打开自动化草稿
      </button>
    </div>

    <details v-if="group.events.length" class="cu-events">
      <summary>证据时间线 · {{ group.events.length }} 项</summary>
      <ol>
        <li v-for="event in group.events" :key="event.id" :data-kind="event.kind">
          <span class="cu-event-dot" aria-hidden="true"></span>
          <div>
            <strong>{{ event.label }}</strong>
            <p v-if="event.detail">{{ event.detail }}</p>
          </div>
          <time v-if="event.at">{{ formatTime(event.at) }}</time>
        </li>
      </ol>
    </details>

    <p v-if="group.error && !group.approvalRequired && !group.needsConfirmation" class="cu-error">{{ group.error }}</p>

    <footer class="cu-actions">
      <div class="cu-actions-main">
        <button
          v-if="group.sessionId && group.aiPaused"
          type="button"
          class="cu-btn primary"
          @click="emit('return', group.sessionId)"
        >
          <el-icon><SwitchButton /></el-icon>
          交还控制
        </button>
        <button
          v-else-if="canTakeOver"
          type="button"
          class="cu-btn"
          @click="emit('take', group.sessionId)"
        >
          <el-icon><Pointer /></el-icon>
          我来操作
        </button>
        <button
          v-if="canStop"
          type="button"
          class="cu-btn danger"
          @click="emit('stop', group.sessionId)"
        >
          <el-icon><VideoPause /></el-icon>
          停止
        </button>
        <button
          v-if="group.sessionId && canSaveDraft && !group.draft"
          type="button"
          class="cu-btn"
          :disabled="savingDraft"
          @click="emit('save-draft', group.sessionId)"
        >
          <el-icon><DocumentAdd /></el-icon>
          {{ savingDraft ? '保存中…' : '保存为自动化草稿' }}
        </button>
      </div>
      <span class="cu-emergency">
        <el-icon><WarningFilled /></el-icon>
        全局急停 Ctrl+Alt+Esc
      </span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import {
  DocumentAdd,
  Lock,
  Monitor,
  Pointer,
  Right,
  SwitchButton,
  VideoPause,
  WarningFilled,
} from '@element-plus/icons-vue';
import { absoluteMediaSrc } from '../../composables/useMediaPreview';
import type {
  ComputerUseActionStatus,
  ComputerUseGroup,
  ComputerUseVerifyStatus,
} from './computer-use-ui';

const props = defineProps<{
  group: ComputerUseGroup;
  savingDraft?: boolean;
}>();

const emit = defineEmits<{
  take: [sessionId: string];
  return: [sessionId: string];
  stop: [sessionId: string];
  'save-draft': [sessionId: string];
  'open-draft': [group: ComputerUseGroup];
}>();

const canTakeOver = computed(() => !!props.group.sessionId
  && !props.group.aiPaused
  && !['waiting-app', 'ended', 'blocked'].includes(props.group.status));
const canStop = computed(() => !!props.group.sessionId && !['ended', 'blocked'].includes(props.group.status));
const canSaveDraft = computed(() => props.group.actionCount > 0 && !['waiting-app'].includes(props.group.status));

function fileName(path: string): string {
  return String(path || '').split(/[\\/]/).filter(Boolean).pop() || path;
}

function effectLabel(effect: string): string {
  return ({
    read: '读取',
    local_write: '本地写入',
    external_send: '外部发送',
    destructive: '删除或破坏',
    financial: '财务操作',
    security_or_auth: '安全或登录',
    unknown: '未知风险',
  } as Record<string, string>)[effect] || effect || '未声明';
}

function actionStatusLabel(status: ComputerUseActionStatus): string {
  return ({
    running: '执行中',
    ok: '已完成',
    failed: '失败',
    unknown: '结果不明',
    'waiting-confirmation': '等待确认',
  } as Record<string, string>)[status] || status;
}

function verifyLabel(status: ComputerUseVerifyStatus): string {
  return status === 'satisfied' ? '已满足' : status === 'unsatisfied' ? '未满足' : '无法判定';
}

function verifyFallback(status: ComputerUseVerifyStatus): string {
  if (status === 'satisfied') return '全部验收条件已满足。';
  if (status === 'unsatisfied') return '仍有条件未满足，任务尚未完成。';
  return '无法判定完成，必须补充证据或转人工，不能当作成功。';
}

function formatTime(value: number): string {
  try {
    return new Date(value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}
</script>

<style scoped>
.cu-card {
  min-width: 0;
  margin: 10px 0;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--color-primary) 20%, var(--color-border));
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-bg) 96%, var(--color-primary));
  color: var(--color-text);
}

.cu-head,
.cu-title-wrap,
.cu-title-row,
.cu-current-top,
.cu-current-meta,
.cu-actions,
.cu-actions-main,
.cu-section-title,
.cu-draft {
  display: flex;
  align-items: center;
}

.cu-head {
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--color-border);
}

.cu-title-wrap { min-width: 0; gap: 10px; }
.cu-title-text { min-width: 0; }
.cu-title-row { gap: 8px; flex-wrap: wrap; }
.cu-title-row h3 { margin: 0; font-size: 13px; line-height: 1.3; letter-spacing: 0; }
.cu-icon {
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
  display: grid;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, var(--color-border));
  border-radius: 7px;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
}

.cu-target,
.cu-current-meta,
.cu-verify-message,
.cu-warning,
.cu-error {
  margin: 4px 0 0;
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 1.45;
}

.cu-target { display: flex; gap: 7px; min-width: 0; }
.cu-app { flex: 0 0 auto; color: var(--color-text); font-weight: 600; }
.cu-window { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cu-status,
.cu-risk-tag,
.cu-action-count,
.cu-action-index,
.cu-verify {
  flex: 0 0 auto;
  border-radius: 999px;
  padding: 2px 7px;
  font-size: 10px;
  line-height: 1.5;
  background: var(--color-fill-2, color-mix(in srgb, var(--color-text) 7%, transparent));
  color: var(--color-text-secondary);
}

.cu-status.is-paused,
.cu-status.is-waiting-action,
.cu-status.is-waiting-app { color: #9a5b00; background: color-mix(in srgb, #d97706 12%, transparent); }
.cu-status.is-foreground { color: #175cd3; background: color-mix(in srgb, #2563eb 10%, transparent); }
.cu-status.is-failed,
.cu-status.is-blocked { color: #b42318; background: color-mix(in srgb, #dc2626 10%, transparent); }
.cu-status.is-running { color: #067647; background: color-mix(in srgb, #16a34a 10%, transparent); }
.cu-risk-tag { color: #b42318; background: color-mix(in srgb, #dc2626 10%, transparent); }

.cu-paused,
.cu-notice {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--color-border);
  font-size: 12px;
}
.cu-paused { color: #175cd3; background: color-mix(in srgb, #2563eb 7%, transparent); }
.cu-notice.is-app { color: #9a5b00; background: color-mix(in srgb, #d97706 8%, transparent); }
.cu-notice.is-risk { color: #b42318; background: color-mix(in srgb, #dc2626 7%, transparent); }
.cu-paused div,
.cu-notice div { display: grid; gap: 3px; min-width: 0; }
.cu-paused strong,
.cu-notice strong { font-size: 12px; }
.cu-paused span,
.cu-notice span { color: var(--color-text-secondary); line-height: 1.45; }

.cu-current { padding: 10px 14px; border-bottom: 1px solid var(--color-border); }
.cu-current-top { gap: 8px; min-width: 0; flex-wrap: wrap; }
.cu-action-name { min-width: 0; font-size: 12px; font-weight: 600; overflow-wrap: anywhere; }
.cu-current-meta { gap: 12px; flex-wrap: wrap; }
.cu-shot-wrap { position: relative; margin: 0; padding: 10px 14px; border-bottom: 1px solid var(--color-border); }
.cu-shot {
  display: block;
  width: 100%;
  max-height: 280px;
  object-fit: contain;
  object-position: top center;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: #111;
}
.cu-shot-note { display: block; margin-top: 5px; color: var(--color-text-secondary); font-size: 10px; }

.cu-section { padding: 10px 14px; border-bottom: 1px solid var(--color-border); }
.cu-section-title { justify-content: space-between; gap: 10px; font-size: 11px; font-weight: 650; }
.cu-verify.is-satisfied { color: #067647; background: color-mix(in srgb, #16a34a 10%, transparent); }
.cu-verify.is-unsatisfied { color: #b42318; background: color-mix(in srgb, #dc2626 10%, transparent); }
.cu-verify.is-unknown { color: #9a5b00; background: color-mix(in srgb, #d97706 10%, transparent); }
.cu-predicates { display: grid; gap: 4px; margin: 8px 0 0; padding: 0; list-style: none; }
.cu-predicates li { display: flex; align-items: center; gap: 7px; min-width: 0; font-size: 11px; }
.cu-predicates code { min-width: 0; overflow-wrap: anywhere; color: var(--color-text-secondary); }
.cu-predicate-index { color: var(--color-text-secondary); }
.cu-files { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 7px; }
.cu-files span {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border: 1px solid var(--color-border);
  border-radius: 5px;
  padding: 3px 6px;
  color: var(--color-text-secondary);
  font-size: 10px;
}
.cu-warning { color: #9a5b00; }
.cu-draft { justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.cu-draft > div { display: grid; gap: 3px; min-width: 0; }
.cu-draft strong { font-size: 12px; }
.cu-draft span { color: var(--color-text-secondary); font-size: 11px; }
.cu-events { padding: 9px 14px; border-bottom: 1px solid var(--color-border); }
.cu-events summary { cursor: pointer; color: var(--color-text-secondary); font-size: 11px; }
.cu-events ol { display: grid; gap: 8px; margin: 10px 0 0; padding: 0; list-style: none; }
.cu-events li { display: grid; grid-template-columns: 8px minmax(0, 1fr) auto; gap: 8px; align-items: start; }
.cu-event-dot { width: 6px; height: 6px; margin-top: 5px; border-radius: 50%; background: var(--color-primary); }
.cu-events strong { font-size: 11px; font-weight: 600; }
.cu-events p { margin: 2px 0 0; color: var(--color-text-secondary); font-size: 10px; overflow-wrap: anywhere; }
.cu-events time { color: var(--color-text-secondary); font-size: 10px; }
.cu-error { padding: 8px 14px; color: #b42318; }
.cu-actions { justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 10px 14px; }
.cu-actions-main { gap: 7px; flex-wrap: wrap; min-width: 0; }
.cu-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  padding: 4px 9px;
  color: var(--color-text);
  background: var(--color-bg);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.cu-btn:hover { border-color: color-mix(in srgb, var(--color-primary) 45%, var(--color-border)); }
.cu-btn:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.cu-btn.primary {
  color: #fff;
  border-color: var(--color-primary, #2563eb);
  background: var(--color-primary, #2563eb);
}
.cu-btn.danger { color: #b42318; border-color: color-mix(in srgb, #dc2626 35%, var(--color-border)); }
.cu-btn:disabled { cursor: not-allowed; opacity: .55; }
.cu-emergency { display: inline-flex; align-items: center; gap: 4px; color: var(--color-text-secondary); font-size: 10px; }

@media (max-width: 640px) {
  .cu-head { align-items: flex-start; padding: 10px 11px; }
  .cu-action-count { display: none; }
  .cu-current,
  .cu-section,
  .cu-actions,
  .cu-shot-wrap,
  .cu-paused,
  .cu-notice,
  .cu-events { padding-left: 11px; padding-right: 11px; }
  .cu-actions-main { width: 100%; }
  .cu-btn { flex: 1 1 auto; justify-content: center; }
  .cu-emergency { width: 100%; }
  .cu-shot { max-height: 190px; }
  .cu-events li { grid-template-columns: 8px minmax(0, 1fr); }
  .cu-events time { grid-column: 2; }
}
</style>

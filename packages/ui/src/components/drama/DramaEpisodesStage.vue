<template>
  <section class="des">
    <div class="des-summary">
      <div><span>总镜头</span><strong>{{ summary.total }}</strong></div>
      <div><span>已通过</span><strong>{{ summary.approved }}</strong></div>
      <div><span>生成中 / 待审</span><strong>{{ summary.active }}</strong></div>
      <div><span>已记录产物</span><strong>{{ summary.outputs }}</strong></div>
      <div :class="{ danger: summary.failed > 0 }"><span>失败</span><strong>{{ summary.failed }}</strong></div>
    </div>

    <section v-if="handoff" class="des-handoff" aria-label="最近一次 AI 导演任务">
      <span class="des-handoff-icon"><Clapperboard :size="16" /></span>
      <div class="des-handoff-copy">
        <span>最近一次导演任务</span>
        <strong>
          {{ handoff.episodeTitle }} · {{ tierLabel(handoff.tier) }}
          · 预算 ¥{{ handoff.estimatedCost.toFixed(2) }}
          <template v-if="jobCost > 0"> · 已用 ¥{{ jobCost.toFixed(2) }}</template>
        </strong>
        <small>
          {{ handoffStatusLabel }}
          <template v-if="handoff.modelLabel"> · {{ handoff.modelLabel }}</template>
          · {{ formatTime(handoff.updatedAt) }}
        </small>
      </div>
      <div v-if="productionJob" class="des-handoff-progress" aria-label="制片任务进度">
        <span><i :style="{ width: `${jobProgress}%` }"></i></span>
        <small>{{ jobStatsLabel }}</small>
      </div>
      <div class="des-handoff-actions">
        <button
          v-if="productionJob?.controlCapabilities?.pause && !productionJobTerminal"
          type="button"
          class="des-handoff-control"
          @click="emit('control-production', 'pause')"
        >
          <Pause :size="12" />暂停
        </button>
        <button
          v-if="productionJob?.controlCapabilities?.resume && !productionJobTerminal"
          type="button"
          class="des-handoff-control"
          @click="emit('control-production', 'resume')"
        >
          <Play :size="12" />继续
        </button>
        <button
          v-if="productionJob?.controlCapabilities?.cancel && !productionJobTerminal"
          type="button"
          class="des-handoff-control is-danger"
          @click="emit('control-production', 'cancel')"
        >
          <Square :size="12" />终止
        </button>
        <button
          v-if="handoff.conversationId"
          type="button"
          class="des-handoff-open"
          @click="emit('open-production', handoff.conversationId)"
        >
          打开导演会话
          <ArrowUpRight :size="13" />
        </button>
        <span v-else class="des-handoff-muted">{{ handoff.status === 'dispatching' ? '正在建立会话' : '未关联会话' }}</span>
      </div>
      <p v-if="productionJob?.error || handoff.error" class="des-handoff-error">
        {{ productionJob?.error || handoff.error }}
      </p>
    </section>

    <div class="des-layout">
      <main class="des-episodes">
        <button
          v-for="episode in project.episodes"
          :key="episode.id"
          type="button"
          class="des-episode"
          :class="{ active: episode.id === project.selectedEpisodeId }"
          @click="emit('select-episode', episode.id)"
        >
          <div class="des-episode-top">
            <div>
              <span>第 {{ episode.no }} 集</span>
              <h3>{{ episode.title }}</h3>
            </div>
            <span class="des-state" :class="`is-${episode.status}`">{{ DRAMA_EPISODE_STATUS_LABEL[episode.status] }}</span>
          </div>
          <p>{{ episode.synopsis || '尚未填写本集梗概。' }}</p>
          <div class="des-progress">
            <span><i :style="{ width: `${episodeProgress(episode) * 100}%` }"></i></span>
            <b>{{ Math.round(episodeProgress(episode) * 100) }}%</b>
          </div>
          <div class="des-stats">
            <span>{{ episode.shots.length }} 镜</span>
            <span>{{ approvedCount(episode) }} 镜通过</span>
            <span v-if="episode.clipProjectId" class="is-linked">已关联剪辑工程</span>
            <span>{{ episode.hook || '未填写结尾钩子' }}</span>
          </div>
        </button>
      </main>

      <aside v-if="selectedEpisode" class="des-production">
        <div class="des-production-head">
          <div>
            <span>当前生产</span>
            <h3>第 {{ selectedEpisode.no }} 集 · {{ selectedEpisode.title }}</h3>
          </div>
          <div class="des-production-actions">
            <button
              type="button"
              class="des-secondary"
              :disabled="selectedEpisode.status === 'generating'"
              @click="emit('generate-episode', selectedEpisode.id)"
            >
              {{ selectedEpisode.status === 'generating' ? '预演中…' : '流程预演' }}
            </button>
            <button
              v-if="selectedEpisode.clipProjectId"
              type="button"
              class="des-secondary"
              :disabled="importableCount(selectedEpisode) === 0"
              :title="importableCount(selectedEpisode) === 0
                ? '本集还没有可导入的产物或演播帧'
                : '把本集已生成的镜头产物与演播帧登记到关联剪辑工程的素材库'"
              @click="emit('import-to-clip', selectedEpisode.id)"
            >
              加入剪辑素材库
            </button>
            <button
              type="button"
              class="des-primary"
              :disabled="!project.proposalLocked"
              :title="project.proposalLocked ? '创建 AI 短剧导演任务并真实生成' : '先锁定制作配方'"
              @click="emit('start-production')"
            >
              交给 AI 导演
            </button>
          </div>
        </div>

        <div v-if="selectedEpisode.shots.length" class="des-shots">
          <div v-for="shot in selectedEpisode.shots" :key="shot.id" class="des-shot-row">
            <span class="des-shot-no">SC-{{ String(shot.no).padStart(3, '0') }}</span>
            <span class="des-shot-name">
              {{ shot.title }}
              <em v-if="shot.outputs?.length">已记录 {{ shot.outputs.length }} 个产物</em>
            </span>
            <DramaShotProductionBadge :state="shotProductionState(shot)" />
            <span class="des-shot-status" :class="`is-${shot.status}`">{{ DRAMA_SHOT_STATUS_LABEL[shot.status] }}</span>
            <span class="des-shot-actions">
              <button type="button" @click="emit('open-shot', { episodeId: selectedEpisode.id, shotId: shot.id })">查看</button>
              <button v-if="shot.status === 'review'" type="button" @click="emit('approve-shot', shot.id)">通过</button>
              <button v-if="shot.status === 'failed'" type="button" @click="emit('retry-shot', shot.id)">重试</button>
            </span>
          </div>
        </div>
        <div v-else class="des-empty">
          <strong>还没有镜头</strong>
          <span>先在剧本阶段拆分本集分镜，再开始生成。</span>
        </div>

        <div class="des-gate">
          <strong>制作闸门</strong>
          <p>“流程预演”只推进本地状态；“交给 AI 导演”会创建可暂停、继续、终止并可恢复跟踪的持久制片任务。</p>
        </div>

        <!-- 方案 §5 外部任务成本报表：消费 cost_report，费用以实际账单为准 -->
        <div class="des-cost" aria-label="外部渲染成本报表">
          <div class="des-cost-head">
            <strong>外部渲染成本</strong>
            <button type="button" :disabled="costLoading" @click="emit('request-cost-report')">
              {{ costLoading ? '读取中…' : costReport ? '刷新' : '读取成本报表' }}
            </button>
          </div>
          <dl v-if="costReport" class="des-cost-facts">
            <div><dt>任务</dt><dd>{{ costReport.taskCount }}</dd></div>
            <div><dt>完成</dt><dd>{{ costReport.completedCount }}</dd></div>
            <div><dt>失败</dt><dd>{{ costReport.failedCount }}</dd></div>
            <div><dt>预估</dt><dd>¥{{ costReport.estimatedCostCny.toFixed(2) }}</dd></div>
            <div><dt>实际</dt><dd>¥{{ costReport.actualCostCny.toFixed(2) }}</dd></div>
            <div><dt>完成时长</dt><dd>{{ costReport.totalDurationSec }} 秒</dd></div>
          </dl>
          <ul v-if="costReport?.notes.length" class="des-cost-notes">
            <li v-for="note in costReport.notes" :key="note">{{ note }}</li>
          </ul>
          <p v-else-if="!costReport && !costLoading" class="des-cost-empty">
            还没有外部渲染任务记录。
          </p>
          <div v-if="batchItems?.length" class="des-batch">
            <div class="des-batch-head">
              <strong>批量任务计划</strong>
              <button
                type="button"
                :disabled="retrying || !batchItems.some((item) => item.action === 'retry')"
                :title="batchItems.some((item) => item.action === 'retry') ? '按原幂等键重试失败镜头，不重复付费' : '没有可重试的失败任务'"
                @click="emit('retry-failed')"
              >
                {{ retrying ? '重试中…' : `重试失败镜头（${batchItems.filter((item) => item.action === 'retry').length}）` }}
              </button>
            </div>
            <ul>
              <li v-for="item in batchItems" :key="item.shotId" :class="`is-${item.action}`">
                <span class="des-batch-action">{{ batchActionLabel(item.action) }}</span>
                <span class="des-batch-shot">{{ shotLabel(item.shotId) }}</span>
                <span class="des-batch-reason">{{ item.reason }}</span>
              </li>
            </ul>
          </div>
        </div>
        <!-- P2 · 批量任务队列 + 部分失败重试（走 batch_queue op） -->
        <DramaBatchQueuePanel
          v-if="libtv && libtvConnected"
          :libtv="libtv"
          :project-id="project.id"
          :episode-id="selectedEpisode.id"
          :connected="true"
          @notify="emit('notify', $event)"
        />
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ArrowUpRight, Clapperboard, Pause, Play, Square } from 'lucide-vue-next';
import {
  DRAMA_EPISODE_STATUS_LABEL,
  DRAMA_SHOT_STATUS_LABEL,
  episodeProgress,
  findDramaEpisode,
  type DramaEpisode,
  type DramaExternalBatchPlanItem,
  type DramaExternalCostReport,
  type DramaProject,
  type DramaProposalTier,
} from '@yan-zhi/shared';
import DramaShotProductionBadge from './DramaShotProductionBadge.vue';
import DramaBatchQueuePanel from './DramaBatchQueuePanel.vue';
import { shotProductionState } from './dramaLibtvUi';
import type { DramaLibtvChannel } from './useDramaLibtvChannel';

export interface DramaProductionJobView {
  jobId: string;
  status: string;
  progress?: number | null;
  error?: string | null;
  result?: {
    costCny?: number;
    completedShots?: number;
    totalShots?: number;
    outputCount?: number;
    finalFile?: string;
  } | null;
  controlCapabilities?: { pause?: boolean; resume?: boolean; cancel?: boolean } | null;
}

const props = defineProps<{
  project: DramaProject;
  productionJob?: DramaProductionJobView | null;
  /** 外部渲染成本报表（由外壳通过 cost_report 通道拉取后传入）。 */
  costReport?: DramaExternalCostReport | null;
  batchItems?: DramaExternalBatchPlanItem[];
  costLoading?: boolean;
  /** P2：失败镜头一键重试进行中（由外壳控制）。 */
  retrying?: boolean;
  /** P2：LibTV 通道（提供时展示批量任务队列面板）。 */
  libtv?: DramaLibtvChannel;
  libtvConnected?: boolean;
}>();

const emit = defineEmits<{
  (event: 'select-episode', episodeId: string): void;
  (event: 'generate-episode', episodeId: string): void;
  (event: 'start-production'): void;
  (event: 'approve-shot', shotId: string): void;
  (event: 'retry-shot', shotId: string): void;
  (event: 'open-shot', payload: { episodeId: string; shotId: string }): void;
  (event: 'open-production', conversationId: string): void;
  (event: 'control-production', operation: 'pause' | 'resume' | 'cancel'): void;
  (event: 'import-to-clip', episodeId: string): void;
  (event: 'request-cost-report'): void;
  (event: 'retry-failed'): void;
  (event: 'notify', message: string): void;
}>();

/** 本集可导入剪辑素材库的产物数（镜头产物 + 演播帧 + 整集产物）。 */
function importableCount(episode: DramaEpisode): number {
  let count = episode.outputs?.length ?? 0;
  for (const shot of episode.shots) {
    count += shot.outputs?.length ?? 0;
    count += shot.renderReferences?.length ?? 0;
  }
  return count;
}

const selectedEpisode = computed(() => findDramaEpisode(props.project, props.project.selectedEpisodeId));

function batchActionLabel(action: DramaExternalBatchPlanItem['action']): string {
  return { submit: '提交', resume: '恢复', retry: '重试', skip: '跳过' }[action] || action;
}

function shotLabel(shotId: string): string {
  const shot = selectedEpisode.value?.shots.find((item) => item.id === shotId);
  return shot ? `SC-${String(shot.no).padStart(3, '0')} ${shot.title}` : shotId;
}
const handoff = computed(() => {
  const current = props.project.productionHandoff;
  if (!current) return null;
  const episode = findDramaEpisode(props.project, current.episodeId);
  return {
    ...current,
    episodeTitle: episode ? `第 ${episode.no} 集 · ${episode.title}` : '未命名剧集',
  };
});
const handoffStatusLabel = computed(() => {
  const jobStatus = props.productionJob?.status;
  if (jobStatus === 'queued') return '排队中';
  if (jobStatus === 'starting') return '启动中';
  if (jobStatus === 'running') return '导演正在生产';
  if (jobStatus === 'paused') return '已暂停';
  if (jobStatus === 'completed') return '成片已完成';
  if (jobStatus === 'cancelled') return '已终止';
  if (jobStatus === 'failed' || jobStatus === 'stalled') return '任务失败';
  const status = handoff.value?.status;
  if (status === 'dispatching') return '建立任务中';
  if (status === 'dispatched') return '已派发';
  if (status === 'producing') return '正在回写产物';
  if (status === 'paused') return '已暂停';
  if (status === 'completed') return '成片已回写';
  if (status === 'cancelled') return '已终止';
  if (status === 'failed') return '派发失败';
  return '未知状态';
});
const jobCost = computed(() => Math.max(0, Number(props.productionJob?.result?.costCny || handoff.value?.costCny) || 0));
const jobProgress = computed(() => {
  const raw = Number(props.productionJob?.progress);
  if (Number.isFinite(raw)) return Math.max(0, Math.min(100, raw));
  const completed = Number(props.productionJob?.result?.completedShots || handoff.value?.completedShots) || 0;
  const total = Number(props.productionJob?.result?.totalShots || handoff.value?.totalShots) || 0;
  return total > 0 ? Math.max(0, Math.min(100, (completed / total) * 100)) : 0;
});
const jobStatsLabel = computed(() => {
  const completed = props.productionJob
    ? Number(props.productionJob.result?.completedShots) || 0
    : Number(handoff.value?.completedShots) || 0;
  const total = Number(props.productionJob?.result?.totalShots || handoff.value?.totalShots) || 0;
  const outputs = Number(props.productionJob?.result?.outputCount) || 0;
  return `${completed}/${total} 镜 · ${outputs} 个产物 · ${Math.round(jobProgress.value)}%`;
});
const productionJobTerminal = computed(() => ['completed', 'failed', 'cancelled', 'stalled'].includes(String(props.productionJob?.status || '')));
const summary = computed(() => {
  const shots = props.project.episodes.flatMap((episode) => episode.shots);
  return {
    total: shots.length,
    approved: shots.filter((shot) => shot.status === 'approved').length,
    active: shots.filter((shot) => ['queued', 'generating', 'review'].includes(shot.status)).length,
    failed: shots.filter((shot) => shot.status === 'failed').length,
    outputs: shots.reduce((sum, shot) => sum + (shot.outputs?.length || 0), 0),
  };
});

function approvedCount(episode: DramaEpisode): number {
  return episode.shots.filter((shot) => shot.status === 'approved').length;
}

function tierLabel(tier: DramaProposalTier): string {
  return tier === 'fast' ? '快速' : tier === 'quality' ? '精品' : '均衡';
}

function formatTime(ts: number): string {
  if (!ts) return '';
  const date = new Date(ts);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
</script>

<style scoped>
.des {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 16px 20px 28px;
  border-top: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
}

.des-summary {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-fill-color-lighter);
}

.des-summary > div {
  padding: 10px 12px;
}

.des-summary > div + div {
  border-left: 1px solid var(--el-border-color-lighter);
}

.des-summary span,
.des-summary strong {
  display: block;
}

.des-summary span {
  color: var(--el-text-color-secondary);
  font-size: 9px;
}

.des-summary strong {
  margin-top: 3px;
  font-size: 20px;
  font-variant-numeric: tabular-nums;
  font-weight: 650;
}

.des-summary .danger strong {
  color: var(--el-color-danger);
}

.des-handoff {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) minmax(180px, 320px) auto;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
  padding: 9px 11px;
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 28%, var(--el-border-color-lighter));
  border-radius: 6px;
  background: color-mix(in srgb, var(--el-color-primary) 4%, var(--el-bg-color));
}

.des-handoff-icon {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border-radius: 4px;
  background: color-mix(in srgb, var(--el-color-primary) 12%, transparent);
  color: var(--el-color-primary);
}

.des-handoff-copy {
  min-width: 0;
}

.des-handoff-copy span,
.des-handoff-copy strong,
.des-handoff-copy small {
  display: block;
}

.des-handoff-copy span {
  color: var(--el-color-primary);
  font-size: 8px;
  font-weight: 700;
}

.des-handoff-copy strong {
  margin-top: 1px;
  overflow: hidden;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.des-handoff-copy small {
  margin-top: 2px;
  color: var(--el-text-color-secondary);
  font-size: 9px;
}

.des-handoff-open {
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  gap: 4px;
  padding: 0 9px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  background: var(--el-bg-color);
  color: var(--el-text-color-regular);
  font-size: 10px;
  cursor: pointer;
}

.des-handoff-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
}

.des-handoff-control {
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  background: var(--el-bg-color);
  color: var(--el-text-color-regular);
  font-size: 9px;
  cursor: pointer;
}

.des-handoff-control:hover {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
}

.des-handoff-control.is-danger:hover {
  border-color: var(--el-color-danger);
  color: var(--el-color-danger);
}

.des-handoff-progress {
  min-width: 0;
}

.des-handoff-progress > span {
  display: block;
  height: 5px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--el-fill-color-dark);
}

.des-handoff-progress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--el-color-primary);
  transition: width 0.25s ease;
}

.des-handoff-progress small {
  display: block;
  margin-top: 4px;
  color: var(--el-text-color-secondary);
  font-size: 8px;
}

.des-handoff-error {
  grid-column: 2 / -1;
  margin: -3px 0 0;
  color: var(--el-color-danger);
  font-size: 9px;
  line-height: 1.45;
}

.des-handoff-open:hover {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
}

.des-handoff-muted {
  color: var(--el-text-color-placeholder);
  font-size: 9px;
}

.des-layout {
  display: grid;
  grid-template-columns: minmax(320px, 1fr) minmax(360px, 1.15fr);
  gap: 14px;
  margin-top: 14px;
}

.des-episodes {
  display: grid;
  gap: 8px;
  align-content: start;
}

.des-episode {
  width: 100%;
  padding: 12px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-fill-color-lighter);
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.des-episode.active {
  border-color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 6%, var(--el-bg-color));
}

.des-episode-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.des-episode-top span {
  color: var(--el-color-primary);
  font-size: 9px;
  font-weight: 700;
}

.des-episode h3 {
  margin: 2px 0 0;
  font-size: 14px;
  font-weight: 600;
}

.des-state {
  flex-shrink: 0;
  padding: 2px 6px;
  border-radius: 3px;
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
  font-size: 9px;
}

.des-state.is-ready,
.des-state.is-review {
  color: var(--el-color-success);
}

.des-state.is-generating {
  color: var(--el-color-primary);
}

.des-episode p {
  margin: 8px 0;
  color: var(--el-text-color-secondary);
  font-size: 10px;
  line-height: 1.5;
}

.des-progress {
  display: flex;
  align-items: center;
  gap: 8px;
}

.des-progress > span {
  flex: 1;
  height: 4px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--el-fill-color-dark);
}

.des-progress i {
  display: block;
  height: 100%;
  background: var(--el-color-primary);
}

.des-progress b {
  color: var(--el-text-color-secondary);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
}

.des-stats {
  display: flex;
  gap: 8px;
  margin-top: 8px;
  color: var(--el-text-color-placeholder);
  font-size: 9px;
}

.des-stats span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.des-stats span.is-linked {
  color: var(--el-color-success);
}

.des-production {
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-fill-color-lighter);
}

.des-production-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
}

.des-production-head span {
  color: var(--el-text-color-secondary);
  font-size: 9px;
}

.des-production-head h3 {
  margin: 2px 0 0;
  font-size: 15px;
  font-weight: 600;
}

.des-primary {
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--el-color-primary);
  border-radius: 4px;
  background: var(--el-color-primary);
  color: var(--viz-on-solid);
  font-size: 10px;
  cursor: pointer;
}

.des-secondary {
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  background: var(--el-bg-color);
  color: var(--el-text-color-regular);
  font-size: 10px;
  cursor: pointer;
}

.des-production-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.des-primary:disabled {
  cursor: wait;
  opacity: 0.6;
}

.des-secondary:disabled {
  cursor: wait;
  opacity: 0.6;
}

.des-shots {
  margin-top: 12px;
  border-top: 1px solid var(--el-border-color-lighter);
}

.des-shot-row {
  display: grid;
  grid-template-columns: 54px minmax(0, 1fr) auto 58px auto;
  align-items: center;
  gap: 8px;
  min-height: 42px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.des-shot-no {
  color: var(--el-text-color-placeholder);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
}

.des-shot-name {
  overflow: hidden;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.des-shot-name em {
  margin-left: 5px;
  color: var(--el-color-success);
  font-size: 8px;
  font-style: normal;
}

.des-shot-status {
  color: var(--el-text-color-secondary);
  font-size: 9px;
}

.des-shot-status.is-approved {
  color: var(--el-color-success);
}

.des-shot-status.is-generating,
.des-shot-status.is-queued {
  color: var(--el-color-primary);
}

.des-shot-status.is-failed {
  color: var(--el-color-danger);
}

/* 外部渲染成本报表（方案 §5）：消费 cost_report，只读展示 */
.des-cost {
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
}

.des-cost-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.des-cost-head strong {
  font-size: 11px;
}

.des-cost-head button {
  min-height: 24px;
  padding: 0 8px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-regular);
  font: inherit;
  font-size: 9px;
  cursor: pointer;
}

.des-cost-head button:disabled {
  cursor: wait;
  opacity: 0.6;
}

.des-cost-facts {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 6px;
  margin: 10px 0 0;
}

.des-cost-facts div {
  padding: 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
}

.des-cost-facts dt {
  color: var(--el-text-color-placeholder);
  font-size: 8px;
}

.des-cost-facts dd {
  margin: 2px 0 0;
  color: var(--el-text-color-primary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.des-cost-notes {
  margin: 8px 0 0;
  padding-left: 16px;
  color: var(--el-text-color-secondary);
  font-size: 9px;
  line-height: 1.6;
}

.des-cost-empty {
  margin: 8px 0 0;
  color: var(--el-text-color-placeholder);
  font-size: 9px;
}

/* 批量任务计划（方案 §5 / P2）：消费 batch_plan，动作 + 原因只读展示 */
.des-batch {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px dashed var(--el-border-color-lighter);
}

.des-batch > strong {
  font-size: 11px;
}

.des-batch-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.des-batch-head button {
  min-height: 24px;
  padding: 0 8px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  background: var(--el-fill-color-blank);
  color: var(--el-text-color-regular);
  font: inherit;
  font-size: 9px;
  cursor: pointer;
}

.des-batch-head button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.des-batch ul {
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}

.des-batch li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  padding: 3px 0;
  font-size: 9px;
}

.des-batch li.is-skip {
  color: var(--el-text-color-placeholder);
}

.des-batch li.is-retry {
  color: var(--el-color-warning);
}

.des-batch-action {
  padding: 1px 6px;
  border: 1px solid var(--el-border-color);
  border-radius: 999px;
  color: var(--el-text-color-regular);
}

.des-batch-shot {
  color: var(--el-text-color-secondary);
  font-variant-numeric: tabular-nums;
}

.des-batch-reason {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--el-text-color-placeholder);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.des-shot-actions {
  display: flex;
  justify-content: flex-end;
  gap: 3px;
}

.des-shot-actions button {
  min-height: 26px;
  padding: 0 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 3px;
  background: var(--el-bg-color);
  color: var(--el-text-color-secondary);
  font-size: 9px;
  cursor: pointer;
}

.des-gate {
  margin-top: 14px;
  padding: 10px;
  border-left: 3px solid var(--el-color-warning);
  background: color-mix(in srgb, var(--el-color-warning) 7%, var(--el-bg-color));
}

.des-gate strong {
  font-size: 10px;
}

.des-gate p {
  margin: 3px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 9px;
  line-height: 1.5;
}

.des-empty {
  padding: 42px 16px;
  text-align: center;
}

.des-empty strong,
.des-empty span {
  display: block;
}

.des-empty strong {
  font-size: 12px;
}

.des-empty span {
  margin-top: 4px;
  color: var(--el-text-color-secondary);
  font-size: 10px;
}

@media (max-width: 980px) {
  .des-layout {
    grid-template-columns: 1fr;
  }

  .des-handoff {
    grid-template-columns: 30px minmax(0, 1fr) auto;
  }

  .des-handoff-progress {
    grid-column: 2 / -1;
  }
}

@media (max-width: 640px) {
  .des-summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .des-summary > div:nth-child(3) {
    border-top: 1px solid var(--el-border-color-lighter);
    border-left: 0;
  }

  .des-summary > div:nth-child(4),
  .des-summary > div:nth-child(5) {
    border-top: 1px solid var(--el-border-color-lighter);
  }

  .des-summary > div:nth-child(5) {
    border-left: 0;
  }

  .des-production-head {
    flex-direction: column;
  }

  .des-handoff {
    grid-template-columns: 30px minmax(0, 1fr);
  }

  .des-handoff-actions,
  .des-handoff-progress,
  .des-handoff-muted {
    grid-column: 1 / -1;
    justify-self: stretch;
  }

  .des-handoff-actions {
    flex-wrap: wrap;
    justify-content: flex-start;
  }

  .des-handoff-open {
    justify-content: center;
  }

  .des-shot-row {
    grid-template-columns: 54px minmax(0, 1fr) auto auto;
  }

  .des-shot-status {
    display: none;
  }
}
</style>

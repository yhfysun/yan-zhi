<template>
  <section class="des">
    <div class="des-summary">
      <div><span>总镜头</span><strong>{{ summary.total }}</strong></div>
      <div><span>已通过</span><strong>{{ summary.approved }}</strong></div>
      <div><span>生成中 / 待审</span><strong>{{ summary.active }}</strong></div>
      <div><span>已记录产物</span><strong>{{ summary.outputs }}</strong></div>
      <div :class="{ danger: summary.failed > 0 }"><span>失败</span><strong>{{ summary.failed }}</strong></div>
    </div>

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
          <p>只有已锁定提案且存在代表镜头时，才允许进入真实批量生产。当前按钮只演示状态流转。</p>
        </div>
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import {
  DRAMA_EPISODE_STATUS_LABEL,
  DRAMA_SHOT_STATUS_LABEL,
  episodeProgress,
  findDramaEpisode,
  type DramaEpisode,
  type DramaProject,
} from '@yan-zhi/shared';

const props = defineProps<{ project: DramaProject }>();

const emit = defineEmits<{
  (event: 'select-episode', episodeId: string): void;
  (event: 'generate-episode', episodeId: string): void;
  (event: 'start-production'): void;
  (event: 'approve-shot', shotId: string): void;
  (event: 'retry-shot', shotId: string): void;
  (event: 'open-shot', payload: { episodeId: string; shotId: string }): void;
}>();

const selectedEpisode = computed(() => findDramaEpisode(props.project, props.project.selectedEpisodeId));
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
  color: #FFF;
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
  grid-template-columns: 54px minmax(0, 1fr) 58px auto;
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

  .des-shot-row {
    grid-template-columns: 54px minmax(0, 1fr) auto;
  }

  .des-shot-status {
    display: none;
  }
}
</style>

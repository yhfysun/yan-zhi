<template>
  <section class="dpp">
    <header class="dpp-head">
      <div>
        <span>本集最低调用生产计划</span>
        <h4>{{ episode.title }} · {{ plan.targetDurationSec }} 秒</h4>
      </div>
      <button type="button" @click="copyPack">{{ copied ? '已复制生产包' : '复制整集生产包' }}</button>
    </header>

    <div class="dpp-grid">
      <div class="dpp-metrics">
        <div><span>目标时长</span><strong>{{ plan.targetDurationSec }}s</strong></div>
        <div><span>建议 / 当前镜数</span><strong>{{ plan.recommendedShotCount }} / {{ plan.actualShotCount }}</strong></div>
        <div><span>图片调用</span><strong>{{ plan.imageCalls }}</strong></div>
        <div><span>视频调用</span><strong>{{ plan.videoCalls }}</strong></div>
        <div><span>台词调用</span><strong>{{ plan.ttsCalls }}</strong></div>
        <div class="accent"><span>总模型调用</span><strong>{{ plan.totalModelCalls }}</strong></div>
      </div>

      <div class="dpp-audit">
        <div class="dpp-score">
          <span>分镜质量</span>
          <strong :class="scoreClass">{{ audit.score }}</strong>
          <small>/ 100</small>
        </div>
        <p v-if="!audit.issues.length">分镜密度、时长、景别和站位没有发现明显阻塞。</p>
        <ul v-else>
          <li v-for="issue in audit.issues.slice(0, 4)" :key="issue.id" :class="`is-${issue.severity}`">
            {{ issue.message }}
          </li>
        </ul>
      </div>
    </div>

    <div class="dpp-strategy">
      <div class="dpp-strategy-copy">
        <span>调用策略</span>
        <strong>{{ plan.stillMotionShots }} 个静态镜头 + {{ plan.videoCalls }} 个真实运动镜头</strong>
        <p>
          同场景每 4 个静态镜头合成一张 2×2 关键帧，再本地裁切做推拉摇移。
          当前计划比“每镜先图后视频”少约 {{ plan.reuseOrSheetSavings }} 次图片调用。
        </p>
      </div>
      <div class="dpp-mode-list">
        <span><b>{{ plan.stillMotionShots }}</b> 静态图运镜</span>
        <span><b>{{ plan.imageToVideoShots }}</b> 关键帧转视频</span>
        <span><b>{{ plan.textToVideoShots }}</b> 直接文生视频</span>
      </div>
    </div>

    <div class="dpp-quality-floor">
      <div class="dpp-quality-head">
        <span>质量底线</span>
        <strong>{{ plan.qualityGuard.protectedShotIds.length }} 个关键镜头受保护 · 最终短边 ≥ 1080px</strong>
      </div>
      <p>成本不足时只缩小试片集数或批量范围，不允许降低关键镜头、人物近景和最终成片分辨率。</p>
      <ul>
        <li v-for="(rule, index) in plan.qualityGuard.rules" :key="index">{{ rule }}</li>
      </ul>
    </div>

    <div class="dpp-duration">
      <div>
        <span>为什么不用“2 倍速生成再慢放”</span>
        <p>{{ plan.durationStrategy.explanation }}</p>
      </div>
      <div>
        <span>清晰度后处理</span>
        <p>{{ plan.postProcess.sourceGuidance }} {{ plan.postProcess.recoveryLimit }}</p>
      </div>
    </div>

    <div class="dpp-steps">
      <span v-for="step in plan.postProcess.steps" :key="step.id">
        <b>{{ step.label }}</b>
        {{ step.detail }}
      </span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  auditDramaEpisode,
  buildDramaEpisodePromptPack,
  buildDramaEpisodeProductionPlan,
  findDramaEpisode,
  type DramaEpisode,
  type DramaProject,
  type DramaProposalTier,
} from '@yan-zhi/shared';

const props = defineProps<{
  project: DramaProject;
  tier: DramaProposalTier;
}>();

const copied = ref(false);
const episode = computed<DramaEpisode>(() => {
  return findDramaEpisode(props.project, props.project.selectedEpisodeId) || props.project.episodes[0];
});
const plan = computed(() => buildDramaEpisodeProductionPlan(props.project, episode.value, props.tier));
const audit = computed(() => auditDramaEpisode(props.project, episode.value));
const scoreClass = computed(() => audit.value.score >= 85 ? 'good' : audit.value.score >= 65 ? 'warn' : 'bad');

async function copyPack(): Promise<void> {
  try {
    await navigator.clipboard.writeText(buildDramaEpisodePromptPack(props.project, episode.value, props.tier));
    copied.value = true;
    window.setTimeout(() => { copied.value = false; }, 1800);
  } catch {
    copied.value = false;
  }
}
</script>

<style scoped>
.dpp {
  margin-top: 16px;
  padding: 14px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-fill-color-lighter);
}

.dpp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.dpp-head span {
  color: var(--el-color-primary);
  font-size: 9px;
  font-weight: 700;
}

.dpp-head h4 {
  margin: 2px 0 0;
  font-size: 14px;
  font-weight: 600;
}

.dpp-head button {
  min-height: 30px;
  padding: 0 9px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  background: var(--el-bg-color);
  color: var(--el-text-color-regular);
  font-size: 10px;
  cursor: pointer;
}

.dpp-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(260px, 0.75fr);
  gap: 12px;
  margin-top: 12px;
}

.dpp-metrics {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 5px;
  background: var(--el-bg-color);
}

.dpp-metrics > div {
  padding: 8px;
}

.dpp-metrics > div + div {
  border-left: 1px solid var(--el-border-color-lighter);
}

.dpp-metrics span,
.dpp-metrics strong {
  display: block;
}

.dpp-metrics span {
  color: var(--el-text-color-placeholder);
  font-size: 8px;
  white-space: nowrap;
}

.dpp-metrics strong {
  margin-top: 3px;
  font-size: 15px;
  font-variant-numeric: tabular-nums;
  font-weight: 650;
}

.dpp-metrics .accent strong {
  color: var(--el-color-primary);
}

.dpp-audit {
  padding: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 5px;
  background: var(--el-bg-color);
}

.dpp-score {
  display: flex;
  align-items: baseline;
  gap: 4px;
}

.dpp-score span {
  margin-right: auto;
  color: var(--el-text-color-secondary);
  font-size: 9px;
}

.dpp-score strong {
  font-size: 22px;
  font-variant-numeric: tabular-nums;
}

.dpp-score strong.good {
  color: var(--el-color-success);
}

.dpp-score strong.warn {
  color: var(--el-color-warning);
}

.dpp-score strong.bad {
  color: var(--el-color-danger);
}

.dpp-score small {
  color: var(--el-text-color-placeholder);
  font-size: 8px;
}

.dpp-audit p,
.dpp-audit ul {
  margin: 7px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 9px;
  line-height: 1.5;
}

.dpp-audit ul {
  padding-left: 16px;
}

.dpp-audit li.is-warning {
  color: var(--el-color-warning);
}

.dpp-audit li.is-error {
  color: var(--el-color-danger);
}

.dpp-strategy {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 14px;
  align-items: center;
  margin-top: 10px;
  padding: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 5px;
  background: var(--el-bg-color);
}

.dpp-strategy-copy span,
.dpp-strategy-copy strong {
  display: block;
}

.dpp-strategy-copy span {
  color: var(--el-text-color-secondary);
  font-size: 8px;
}

.dpp-strategy-copy strong {
  margin-top: 2px;
  font-size: 11px;
}

.dpp-strategy-copy p,
.dpp-duration p {
  margin: 3px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 9px;
  line-height: 1.55;
}

.dpp-mode-list {
  display: flex;
  gap: 5px;
}

.dpp-mode-list span {
  min-width: 86px;
  padding: 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  color: var(--el-text-color-secondary);
  font-size: 8px;
  text-align: center;
}

.dpp-mode-list b {
  display: block;
  margin-bottom: 2px;
  color: var(--el-text-color-primary);
  font-size: 14px;
}

.dpp-duration {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-top: 10px;
}

.dpp-quality-floor {
  margin-top: 10px;
  padding: 10px;
  border: 1px solid color-mix(in srgb, var(--el-color-success) 38%, var(--el-border-color-lighter));
  border-radius: 5px;
  background: color-mix(in srgb, var(--el-color-success) 5%, var(--el-bg-color));
}

.dpp-quality-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.dpp-quality-head span {
  color: var(--el-color-success);
  font-size: 9px;
  font-weight: 700;
}

.dpp-quality-head strong {
  color: var(--el-text-color-primary);
  font-size: 10px;
  font-weight: 600;
}

.dpp-quality-floor p,
.dpp-quality-floor ul {
  margin: 6px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 9px;
  line-height: 1.55;
}

.dpp-quality-floor ul {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px 18px;
  padding-left: 16px;
}

.dpp-duration > div {
  padding: 9px;
  border-left: 3px solid var(--el-color-warning);
  background: color-mix(in srgb, var(--el-color-warning) 6%, var(--el-bg-color));
}

.dpp-duration > div:last-child {
  border-left-color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 5%, var(--el-bg-color));
}

.dpp-duration span {
  font-size: 9px;
  font-weight: 650;
}

.dpp-steps {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 5px;
  margin-top: 8px;
}

.dpp-steps span {
  padding: 7px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  color: var(--el-text-color-secondary);
  font-size: 8px;
  line-height: 1.45;
}

.dpp-steps b {
  display: block;
  margin-bottom: 2px;
  color: var(--el-text-color-primary);
  font-size: 9px;
}

@media (max-width: 1050px) {
  .dpp-grid {
    grid-template-columns: 1fr;
  }

  .dpp-metrics {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .dpp-metrics > div:nth-child(4) {
    border-top: 1px solid var(--el-border-color-lighter);
    border-left: 0;
  }

  .dpp-metrics > div:nth-child(5),
  .dpp-metrics > div:nth-child(6) {
    border-top: 1px solid var(--el-border-color-lighter);
  }

  .dpp-strategy {
    grid-template-columns: 1fr;
  }

  .dpp-quality-floor ul {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 680px) {
  .dpp-head,
  .dpp-duration {
    grid-template-columns: 1fr;
  }

  .dpp-head {
    flex-direction: column;
  }

  .dpp-duration {
    display: grid;
  }

  .dpp-mode-list,
  .dpp-steps {
    display: flex;
    overflow-x: auto;
  }

  .dpp-mode-list span {
    flex: 0 0 96px;
  }

  .dpp-steps span {
    flex: 0 0 140px;
  }
}
</style>

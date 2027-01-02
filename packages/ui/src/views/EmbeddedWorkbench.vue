<script setup lang="ts">
/**
 * 嵌入式开发模式工作台（桌面端，/embedded）。
 *
 * P0 定位：无硬件即可完成课程实验闭环。总览层只放进入工作前需要的信息
 * （板卡模板、工具链检测占位、实验列表、最近证据），不一屏铺满课程地图/术语表/文件树。
 * 选中实验 → 右侧串口面板（EmbeddedSerialPanel）跑应用内 SerialSession，判分后写回证据。
 *
 * 从课程跳转：consumeEmbeddedExperimentLaunch 或 ?experiment=&lesson=&return= 自动打开对应实验；
 * 记录证据后可「返回课程」，课程侧用证据判定该课完成。真实工具链探测/编译/烧录属 P1。
 */
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import {
  EMBEDDED_EXPERIMENTS,
  EMBEDDED_BOARD_PROFILES,
  embeddedExperimentOf,
  embeddedBoardProfileOf,
  isEmbeddedExperimentId,
  type EmbeddedLessonEvidence,
} from '@yan-zhi/shared';
import {
  consumeEmbeddedExperimentLaunch,
  recordEmbeddedEvidence,
  embeddedEvidenceList,
} from '../stores/embedded';
import EmbeddedSerialPanel from '../components/embedded/EmbeddedSerialPanel.vue';
import EmbeddedHardwarePanel from '../components/embedded/EmbeddedHardwarePanel.vue';
import SplitPane from '../components/common/SplitPane.vue';
import EmptyState from '../components/common/EmptyState.vue';

const router = useRouter();
const activeTab = ref<'sim' | 'hw'>('sim');

const activeExperimentId = ref<string>(EMBEDDED_EXPERIMENTS[0]?.experimentId ?? '');
const activeLessonId = ref<string>('');
const returnRoute = ref<string>('');
const lastEvidence = ref<EmbeddedLessonEvidence | null>(null);

const experiment = computed(() => embeddedExperimentOf(activeExperimentId.value) ?? null);
const board = computed(() => embeddedBoardProfileOf(experiment.value?.boardProfileId));
const experiments = computed(() => EMBEDDED_EXPERIMENTS);

function openExperiment(id: string, lessonId = '', ret = '') {
  if (!isEmbeddedExperimentId(id) || !embeddedExperimentOf(id)) return;
  activeExperimentId.value = id;
  activeLessonId.value = lessonId;
  returnRoute.value = ret;
  lastEvidence.value = null;
}

function onRecorded(evidence: EmbeddedLessonEvidence) {
  recordEmbeddedEvidence(evidence);
  lastEvidence.value = evidence;
}

function goBack() {
  if (returnRoute.value) router.push(returnRoute.value);
}

function statusOf(experimentId: string): 'passed' | 'none' {
  const hit = embeddedEvidenceList.value.find((e) => e.experimentId === experimentId);
  return hit && hit.status !== 'failed' ? 'passed' : 'none';
}

onMounted(() => {
  const launch = consumeEmbeddedExperimentLaunch();
  const q = router.currentRoute.value.query as Record<string, string | undefined>;
  if (launch) {
    openExperiment(launch.experimentId, launch.lessonId, launch.returnRoute);
  } else if (q.experiment && isEmbeddedExperimentId(q.experiment)) {
    openExperiment(q.experiment, q.lesson ?? '', q.return ?? '');
  }
});
</script>

<template>
  <div class="ewb">
    <SplitPane
      class="ewb-split"
      storage-key="embedded-side"
      :default-size="280"
      :min="200"
      :max="440"
      collapsible
      aria-label="调整实验列表与工作台宽度"
    >
    <template #first>
    <aside class="ewb-side">
      <div class="ewb-block">
        <div class="ewb-h">课程实验（{{ experiments.length }}）</div>
        <ul class="ewb-exp">
          <li v-for="exp in experiments" :key="exp.experimentId">
            <button
              class="ewb-exp-btn"
              :class="{ active: exp.experimentId === activeExperimentId, done: statusOf(exp.experimentId) === 'passed' }"
              @click="openExperiment(exp.experimentId, '', returnRoute)"
            >
              <span class="ewb-exp-dot"></span>
              <span class="ewb-exp-name">{{ exp.title }}</span>
              <span class="ewb-exp-tag">{{ exp.transport === 'virtual-loopback' ? '回环' : '模拟设备' }}</span>
            </button>
          </li>
        </ul>
      </div>
      <div class="ewb-block">
        <div class="ewb-h">板卡模板</div>
        <div v-for="b in EMBEDDED_BOARD_PROFILES" :key="b.id" class="ewb-board">
          <strong>{{ b.chip }}</strong>
          <span class="ewb-board-meta">{{ b.vendor }} · {{ b.defaultBaud }} · {{ b.frameworks.join('/') }}</span>
        </div>
        <p class="ewb-note">应用内模拟实验在「模拟实验」页；真机（ESP32-S3 / Uno / STC89C52）的编译烧录与真实串口在「真机工作台」页。</p>
      </div>
    </aside>

    </template>
    <template #second>
    <main class="ewb-main">
      <div v-if="board || returnRoute" class="ewb-top-right">
        <div v-if="board" class="ewb-boardcur">目标板：{{ board.chip }}（{{ board.defaultBaud }}）</div>
        <button v-if="returnRoute" class="ewb-back" @click="goBack">返回课程</button>
      </div>

      <nav class="ewb-tabs">
        <button :class="{ on: activeTab === 'sim' }" @click="activeTab = 'sim'">模拟实验</button>
        <button :class="{ on: activeTab === 'hw' }" @click="activeTab = 'hw'">真机工作台</button>
      </nav>

      <template v-if="activeTab === 'sim'">
      <div v-if="experiment" class="ewb-panel">
        <EmbeddedSerialPanel
          :experiment="experiment"
          :lesson-id="activeLessonId || experiment.experimentId"
          @recorded="onRecorded"
        />
      </div>
      <EmptyState v-else class="ewb-empty" compact title="左侧选择一个课程实验开始" />
      </template>

      <EmbeddedHardwarePanel
        v-else
        :course-package-id="'嵌入式开发'"
        :lesson-id="activeLessonId || 'hardware'"
        :experiment-id="activeExperimentId || 'embedded-real-serial'"
        @synced="onRecorded"
      />

      <section v-if="embeddedEvidenceList.length" class="ewb-evidence">
        <div class="ewb-h">最近实验证据</div>
        <ul>
          <li v-for="e in embeddedEvidenceList.slice(0, 6)" :key="e.experimentId + e.recordedAt" :class="e.status">
            <span class="ev-title">{{ e.experimentId }}</span>
            <span class="ev-status">{{ e.status }}</span>
            <span class="ev-sum">{{ e.serialSummary }}</span>
          </li>
        </ul>
      </section>
    </main>
    </template>
    </SplitPane>
  </div>
</template>

<style scoped>
.ewb { display: flex; gap: 0; height: 100%; min-height: 0; background: var(--el-bg-color); color: var(--el-text-color-primary); }
.ewb-split { flex: 1 1 auto; min-height: 0; display: flex; }
.ewb-side { width: 100%; flex: 1 1 auto; border-right: 1px solid var(--el-border-color-lighter); padding: 12px; overflow: auto; display: flex; flex-direction: column; gap: 18px; }
.ewb-h { font-size: 12px; font-weight: 600; color: var(--el-text-color-secondary); margin-bottom: 8px; letter-spacing: .04em; }
.ewb-exp, .ewb-evidence ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.ewb-exp-btn { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; padding: 7px 8px; border-radius: 6px; border: 1px solid transparent; background: transparent; cursor: pointer; }
.ewb-exp-btn:hover { background: var(--el-fill-color-light); }
.ewb-exp-btn.active { background: var(--el-color-primary-light-9); border-color: var(--el-color-primary-light-5); }
.ewb-exp-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--el-border-color); flex: none; }
.ewb-exp-btn.done .ewb-exp-dot { background: #67c23a; }
.ewb-exp-name { flex: 1; font-size: 13px; }
.ewb-exp-tag { font-size: 11px; color: var(--el-text-color-secondary); }
.ewb-board { display: flex; flex-direction: column; gap: 2px; padding: 6px 0; }
.ewb-board-meta { font-size: 12px; color: var(--el-text-color-secondary); }
.ewb-note { font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.5; }
.ewb-main { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 14px 16px; overflow: auto; gap: 12px; }
.ewb-top-right { align-self: flex-end; display: flex; flex-direction: row; align-items: center; gap: 10px; }
.ewb-tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--el-border-color-lighter); }
.ewb-tabs button { min-height: var(--ctl-h); padding: 0 16px; border: 1px solid transparent; border-bottom: 2px solid transparent; background: transparent; color: var(--el-text-color-secondary); cursor: pointer; }
.ewb-tabs button.on { color: var(--el-color-primary); border-bottom-color: var(--el-color-primary); font-weight: 600; }
.ewb-boardcur { font-size: 12px; color: var(--el-text-color-secondary); }
.ewb-back { min-height: var(--ctl-h); padding: 0 14px; border-radius: 6px; border: 1px solid var(--el-color-primary); color: var(--el-color-primary); background: transparent; cursor: pointer; }
.ewb-panel { flex: 1; min-height: 0; border: 1px solid var(--el-border-color-lighter); border-radius: 10px; padding: 12px; }
.ewb-empty { flex: 1; display: flex; align-items: center; justify-content: center; color: var(--el-text-color-secondary); }
.ewb-evidence { border-top: 1px solid var(--el-border-color-lighter); padding-top: 10px; }
.ewb-evidence li { display: flex; gap: 10px; align-items: baseline; font-size: 12px; padding: 4px 0; }
.ewb-evidence .ev-status { font-weight: 600; }
.ewb-evidence li.simulated-pass .ev-status, .ewb-evidence li.real-pass .ev-status { color: #67c23a; }
.ewb-evidence li.failed .ev-status { color: #f56c6c; }
.ewb-evidence .ev-sum { color: var(--el-text-color-secondary); }
</style>

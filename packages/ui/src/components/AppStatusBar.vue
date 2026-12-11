<!--
  AppStatusBar.vue — 应用底部状态栏（2026-10-31 建，2026-12-11 加运行统计段）

  桌面应用的标志性元素：模式 / 当前上下文 / 模型 / **本次任务的运行统计** 常驻可见，
  不用回头找入口就知道"我现在在哪、在跑什么、跑到哪了、烧了多少"。
  「当前上下文」随模式换口径（办公=工作区 / 开发=项目 / 店铺=项目 /
  运维=连接 / 安全=授权目标 / 工作流=当前工作流 / 剪辑=项目），见 territory。
  web 与 desktop 共用；移动端不渲染（TabBar 已占底部）。

  ★ 2026-12-11：把「轮次 / 步数 / tok·s / token / 缓存命中率 / 进度」并进来（对标
    DeepSeek Harness 的底部条）。这些数原先在输入框工具条里没有任何位置，只能塞进
    输入框上方的运行指示行，而那一行只有"任务运行中 + 停止"。放在底栏的好处：
    ① 跨页面常驻（切到别的智能体/工作台也看得见）；
    ② 输入框工具条得以瘦身 —— 上下文用量胶囊（桌面）已从工具条移到这里，
       工具条左侧只剩 `+` / 截图（移动端没有底栏，胶囊仍留在工具条，见 ChatInputArea）。
    数据来源：服务端每轮下发的 `task:usage` 累计值（见 llm-task-manager.ts emitRunUsage），
    前端只读不算账；provider 没回 usage 时后端标 `precise:false` → 这里显示「估算」角标。
-->
<template>
  <footer class="app-statusbar" role="status" aria-live="polite">
    <span class="st-item">
      <span class="st-dot" :class="{ busy }"></span>
      <strong>{{ pageLabel }}</strong>
    </span>
    <template v-if="workbenchRoute">
      <span class="st-sep"></span>
      <span class="st-item st-lead">工作方式 <b>{{ leadLabel }}</b></span>
      <template v-if="territory">
        <span class="st-sep"></span>
        <span class="st-item st-ctx">当前 <b>{{ currentLabel }}</b></span>
      </template>
    </template>
    <span v-if="modelLabel && !onChatPage" class="st-sep"></span>
    <span v-if="modelLabel && !onChatPage" class="st-item st-model">
      <el-icon :size="11"><Cpu /></el-icon>
      <b>{{ modelLabel }}</b>
    </span>

    <!-- ── 运行统计（2026-12-11，对标 DeepSeek Harness）──
         主视图只留「轮 / 步 / tok·s」+「token / 缓存命中」+「进度」三组一眼能读完的数，
         工具次数与墙钟耗时收进 title（同 DSH 的密度）：这条栏高 26px，堆成一长串
         反而一个都读不出来（实测截图被判"信息过载、留白节奏生硬"）。 -->
    <template v-if="usage">
      <span class="st-sep"></span>
      <span class="st-item st-run" :title="stepsTitle">
        <el-icon :size="11" :class="{ 'is-loading': busy }">
          <Loading v-if="busy" />
          <Odometer v-else />
        </el-icon>
        <b>{{ rounds }}</b> 轮<span class="st-dot-sep">·</span>
        <b>{{ usage.calls }}</b> 步
        <template v-if="tokPerSec !== null">
          <span class="st-dot-sep">·</span><b>{{ tokPerSec }}</b> tok/s
        </template>
      </span>

      <span class="st-sep st-sep-usage"></span>
      <span class="st-item st-usage" :title="tokensTitle">
        <b>{{ fmtTokens(totalTokens) }}</b> tok
        <i v-if="!usage.precise" class="st-est">估算</i>
        <template v-if="cacheHit !== null">
          <span class="st-dot-sep">·</span>缓存命中 <b>{{ cacheHit }}%</b>
        </template>
      </span>
    </template>

    <!-- 上下文用量明细：**常驻**底栏，不随运行统计有无而消失（它反映的是"上下文还剩多少"，
         新会话也要能看）。原先它挂在输入框工具条左下，2026-12-11 移到这里给工具条腾位置。 -->
    <span class="st-sep"></span>
    <ContextUsagePill
      :used-tokens="tokenCount"
      :limit-tokens="contextLimit"
      :declared-window="declaredContextWindow"
      :percent="tokenPercent"
      :compact-count="compactCount"
      :conversation-id="chatStore.currentConvId || ''"
      :agent-id="agentStore.selectedId || ''"
      :partial-window="loadedConvHasMore"
    />

    <span class="st-right">
      <span v-if="progressPct !== null" class="st-item st-progress" :class="`is-${progressLevel}`" :title="progressTitle">
        <el-icon :size="11"><PieChart /></el-icon>
        <b>{{ progressPct }}%</b>
      </span>
      <button
        v-if="canOpenTrajectory"
        type="button"
        class="st-item st-link"
        title="查看本会话完整轨迹（每一步的耗时与 token）"
        @click="openTrajectory"
      >
        轨迹
        <el-icon :size="10"><TopRight /></el-icon>
      </button>
      <span class="st-item st-clock">
        <el-icon :size="11"><Clock /></el-icon>
        {{ currentTime }}
      </span>
    </span>
  </footer>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Clock, Cpu, Loading, Odometer, PieChart, TopRight } from '@element-plus/icons-vue';
import { useRoute, useRouter } from 'vue-router';
import { useSettingsStore } from '../stores/settings';
import { useChatStore } from '../stores/chat';
import { usePlatformStore } from '../stores/platform';
import { useAgentStore } from '../stores/agent';
import { activeLead, activeMode, modeDefOf, type AppMode } from '../stores/mode';
import { useCodeStore } from '../stores/code';
import { workbenchContextOf } from '../stores/workbenchContext';
import { officePanel } from '../stores/officeWorkbench';
import { modeKeyOfRoute } from '../utils/modeWindow';
import { useChat } from '../composables/chat/useChat';
import { useTrajectoryBridge } from '../composables/trajectoryBridge';
import { fmtDuration } from '../composables/chat/round-timing';
import ContextUsagePill from './chat/ContextUsagePill.vue';

const settingsStore = useSettingsStore();
const chatStore = useChatStore();
const platformStore = usePlatformStore();
const codeStore = useCodeStore();
const agentStore = useAgentStore();
const route = useRoute();
const router = useRouter();
const now = ref(Date.now());
let clockTimer: ReturnType<typeof setInterval> | null = null;

/**
 * 上下文用量与轮次直接复用 useChat 的既有口径（tokenCount/tokenPercent/messageRounds）。
 * ★ 为什么不在这里重算：`tokenCount` 是 estimateTokens 按「正文+推理+工具调用」累加的，
 *   `contextLimit` 还要过 effectiveContextLimit 的 25% 折算与 16K 下限 ——
 *   在底栏另写一份必然与输入区漂移（同一个数两处不一样，是最难解释的 UI bug）。
 *   useChat 是模块级单例（useChat.ts:5274），这里只是多一个读取方，不会多建一份状态。
 */
const chat = useChat();
const { tokenCount, contextLimit, tokenPercent, declaredContextWindow, messageRounds, loadedConvHasMore } = chat;
const compactCount = computed(() =>
  messageRounds.value.reduce((n: number, r: any) => n + (r.compactMarkers?.length || 0), 0),
);

/**
 * 底栏走秒：只在任务运行中开 1s 定时器。
 * ★ 为什么不用现成的 30s clockTimer：那个粒度是给"时钟显示"用的，
 *   运行耗时 30s 一跳会让用户以为卡住。空闲时零定时器（不常驻空转）。
 */
const runTick = ref(0);
let runTimer: ReturnType<typeof setInterval> | null = null;
function stopRunTimer() {
  if (runTimer) { clearInterval(runTimer); runTimer = null; }
}

const routeMode = computed<AppMode | null>(() => {
  if (route.path === '/office') return 'office';
  return (modeKeyOfRoute(route.path) as AppMode | null) || null;
});
const workbenchRoute = computed(() => routeMode.value !== null);
const pageLabel = computed(() => {
  if (routeMode.value) return modeDefOf(routeMode.value).label.replace(/模式$/, '');
  const title = route.meta?.title;
  if (typeof title === 'string' && title.trim()) return title.trim();
  return modeDefOf(activeMode.value).label.replace(/模式$/, '');
});
const leadLabel = computed(() => (
  activeMode.value === 'office'
    ? (officePanel.value === 'manual' ? '人工' : 'AI')
    : (activeLead.value === 'ai' ? 'AI' : '人工')
));

/** 工作区取路径最后一段；未设置时给明确文案，不显示空串 */
const workspaceName = computed(() => {
  const dir = (settingsStore.settings.workspaceDir || '').trim();
  if (!dir) return '';
  const parts = dir.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || dir;
});

/** 兼容未挂载店铺控制台时的会话标题；正常由 ShopConsole 回填稳定项目上下文。 */
const convTitle = computed(() => {
  const conv = chatStore.conversations.find((c) => c.id === chatStore.currentConvId);
  return (conv?.title || '').trim();
});

const territory = computed<{ label: string; value: string } | null>(() => {
  switch (activeMode.value) {
    case 'office':
      return { label: '工作区', value: workspaceName.value || '未设置' };
    case 'dev':
      return { label: '项目', value: codeStore.projectName || '未选择项目' };
    case 'shop':
      return workbenchContextOf('shop')
        || { label: '项目', value: convTitle.value || '未选择项目' };
    default:
      return workbenchContextOf(activeMode.value);
  }
});
const currentLabel = computed(() => {
  if (activeMode.value === 'office') return workspaceName.value || '本机工作台';
  return territory.value?.value || '本机工作台';
});

const modelLabel = computed(() => {
  const conv = chatStore.conversations.find((c) => c.id === chatStore.currentConvId);
  const id = (conv?.modelId || settingsStore.settings.defaultModelId || '').trim();
  if (!id) return '';
  const m = platformStore.resolveModel(id, conv?.platformId);
  return m ? (m.alias || m.modelId || '').trim() : '';
});

const busy = computed(() => !!chatStore.streaming);
// 运行中才开 1s 走秒；结束立刻停表并补算一次，把最终耗时定格（空闲时零定时器）。
watch(busy, (b) => {
  if (b) {
    runTick.value++;
    if (!runTimer) runTimer = setInterval(() => { runTick.value++; }, 1000);
  } else {
    stopRunTimer();
    runTick.value++;
  }
}, { immediate: true });

// ── 运行统计段（2026-12-11）────────────────────────────────────────
const runRec = computed(() => chatStore.runStatsByConv?.[chatStore.currentConvId]);
const usage = computed(() => runRec.value?.usage || null);
const rounds = computed(() => messageRounds.value.length);
const totalTokens = computed(() => (usage.value ? usage.value.promptTokens + usage.value.completionTokens : 0));
/** tok/s 只按模型耗时算，不含工具等待 —— 慢工具会把速度显示成个位数，那是误导 */
const tokPerSec = computed(() => {
  const u = usage.value;
  if (!u || u.llmMs < 500 || u.completionTokens <= 0) return null;
  return Math.round(u.completionTokens / (u.llmMs / 1000));
});
/** 0% = 没命中，null = provider 没回 usage 不知道 —— 两者不能混显 */
const cacheHit = computed(() => {
  const u = usage.value;
  if (!u || !u.precise || u.promptTokens <= 0) return null;
  return Math.min(100, Math.round((u.cachedTokens / u.promptTokens) * 100));
});
const elapsedMs = computed(() => {
  const rec = runRec.value;
  if (!rec || !rec.startedAt) return 0;
  void runTick.value;
  return Math.max(0, (rec.endedAt || Date.now()) - rec.startedAt);
});
const stepsTitle = computed(() => {
  const u = usage.value;
  if (!u) return '';
  // 主视图只放「轮/步/tok·s」，工具次数与墙钟耗时收在这里（截图实测：全平铺一行读不出重点）
  return `本次运行：模型调用 ${u.calls} 次 · 工具调用 ${u.toolCalls} 次\n`
    + `输入 ${u.promptTokens} tok · 输出 ${u.completionTokens} tok · 命中缓存 ${u.cachedTokens} tok\n`
    + `总耗时 ${fmtDuration(elapsedMs.value)}，其中模型 ${fmtDuration(u.llmMs)}`;
});
const tokensTitle = computed(() => {
  const u = usage.value;
  if (!u) return '';
  return `输入 ${u.promptTokens} + 输出 ${u.completionTokens} = ${totalTokens.value} tok${u.precise ? '（provider 回传）' : '（按内容长度粗估）'}`;
});

/** 进度段：有任务计划按 done/total；没计划退回上下文占用（同样是"还剩多少"） */
const planProgress = computed(() => {
  const steps = chatStore.planSteps || [];
  if (!steps.length) return null;
  return { done: steps.filter((s: any) => s.status === 'done').length, total: steps.length };
});
const progressPct = computed(() => {
  if (planProgress.value) return Math.min(100, Math.round((planProgress.value.done / planProgress.value.total) * 100));
  if (tokenPercent.value > 0) return Math.min(100, Math.round(tokenPercent.value));
  return null;
});
const progressTitle = computed(() => (
  planProgress.value
    ? `任务计划进度：${planProgress.value.done}/${planProgress.value.total} 步完成`
    : `上下文已用 ${Math.round(tokenPercent.value)}%（点击查看分段明细）`
));
/** 配色档位沿用上下文胶囊既定阈值：≤70 主色、70–90 警示、>90 危险 */
const progressLevel = computed(() => {
  const p = progressPct.value ?? 0;
  return p > 90 ? 'danger' : p > 70 ? 'warn' : 'ok';
});

/**
 * 是否聊天页。两个用途：
 *   ① 轨迹入口 —— 切页签是聊天页内的行为，跨页跳转还要跟会话切换的重置逻辑抢时序，不值当；
 *   ② 聊天页**不再重复显示模型名** —— 输入框工具条右侧本就有模型胶囊（还带切换），
 *      同屏两处一样的名字是冗余（2026-12-11 用户提「别往输入框塞那么多东西」时一并收口）。
 *      离开聊天页（办公/店铺/运维等工作台）时底栏仍是唯一的模型可见处，不丢信息。
 */
const onChatPage = computed(() =>
  route.name === 'chat' || route.name === 'chat-detail' || String(route.path || '').startsWith('/chat'),
);
const canOpenTrajectory = onChatPage;
const { trajTab } = useTrajectoryBridge();
function openTrajectory() {
  trajTab.value = 'traj';
}

/** 80.1M / 1.2k 紧凑写法（DSH 口径）：>=1M 用 M，>=1k 用 k */
function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return String(n);
}

const currentTime = computed(() => new Date(now.value).toLocaleTimeString('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
}));

onMounted(() => {
  now.value = Date.now();
  clockTimer = setInterval(() => { now.value = Date.now(); }, 30_000);
});
onBeforeUnmount(() => {
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = null;
  stopRunTimer();
});
</script>

<style scoped>
.app-statusbar {
  flex: 0 0 26px;
  height: 26px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 10px;
  border-top: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-surface) 94%, var(--el-fill-color-light));
  color: var(--color-text-tertiary);
  font-size: 11px;
  user-select: none;
  overflow: hidden;
  white-space: nowrap;
}
.st-item { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
.st-item strong { color: var(--color-text); font-size: 11px; font-weight: 650; }
.st-item b {
  overflow: hidden;
  color: var(--color-text-secondary);
  font-weight: 550;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
.st-sep { width: 1px; height: 13px; background: color-mix(in srgb, var(--color-border) 76%, transparent); flex: 0 0 auto; }
.st-dot-sep { opacity: 0.4; margin: 0 1px; }
.st-right { margin-left: auto; display: inline-flex; align-items: center; gap: 12px; flex: 0 0 auto; }
.st-model { min-width: 0; max-width: 200px; }
.st-clock { font-variant-numeric: tabular-nums; }
/* 运行/用量段：数字比标签亮一档但仍弱于正文。
   ★ 2026-12-11 实测截图判「统计那串太淡看不清」→ 从 text-secondary 提到 text 的 82% 混合，
     在浅色主题下对比度足够，又不至于抢过页面正文。 */
.st-run b, .st-usage b, .st-progress b {
  color: color-mix(in srgb, var(--color-text) 82%, var(--color-text-tertiary));
  font-weight: 650;
}
.st-run .el-icon { opacity: 0.8; }
.st-est {
  font-style: normal;
  font-size: 9px;
  line-height: 1;
  padding: 1px 3px;
  border-radius: 3px;
  background: color-mix(in srgb, currentColor 14%, transparent);
  opacity: 0.75;
}
.st-progress.is-warn b { color: var(--el-color-warning, #e6a23c); }
.st-progress.is-danger b { color: var(--el-color-danger, #f56c6c); }
.st-link {
  border: 0;
  padding: 0 2px;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
  gap: 2px;
  transition: color 0.15s ease;
}
.st-link:hover { color: var(--color-primary); }
.st-dot {
  width: 6px; height: 6px; border-radius: 50%;
  background: var(--color-success);
  flex: 0 0 auto;
}
.st-dot.busy {
  background: var(--color-warning);
  animation: stPulse 1.4s ease-in-out infinite;
}
@keyframes stPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }

/* 窄窗降级顺序：先收「工作方式/当前上下文」这类静态归属信息，再收模型名，
   最后只剩「轮/步 + tok/s + token + 进度」—— 运行统计是这条栏的新主业，不能先牺牲它。 */
@media (max-width: 1180px) {
  .st-lead, .st-ctx { display: none; }
}
@media (max-width: 1000px) {
  .st-model { display: none; }
  .st-sep-usage { display: none; }
}
</style>

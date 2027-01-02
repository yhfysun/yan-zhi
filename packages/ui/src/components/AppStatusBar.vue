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
  <footer class="app-statusbar" data-yz-id="app-statusbar" role="status" aria-live="polite">
    <!-- 三区布局：左=归属信息，中=运行统计（居中），右=上下文/进度/轨迹/时钟。
         左右各 flex:1，中区自然居中（用户实报「居中点好看点」）。 -->
    <div class="st-left">
      <span class="st-item">
        <span class="st-dot" :class="{ busy }"></span>
        <strong>{{ pageLabel }}</strong>
      </span>
      <template v-if="workbenchRoute">
        <template v-if="hasDualForms(effectiveMode)">
          <span class="st-sep"></span>
          <span class="st-item st-form" :title="formTitle">形态 <b>{{ formLabel }}</b></span>
        </template>
        <template v-if="territory">
          <span class="st-sep"></span>
          <!-- dev：「当前」即项目目录 → 点击展开下拉，列出当前模式所有目录直接切换；
               「打开新目录…」才弹文件浏览器（2026-12-16）。切换走 codeStore.setProjectDir，
               CodeWorkbench 的 watch(projectDir) 自动同步 space / 恢复任务。 -->
          <el-dropdown v-if="effectiveMode === 'dev'" trigger="click" class="st-ctx-dd" @command="onProjCommand">
            <span class="st-item st-ctx st-clickable" role="button" tabindex="0" title="点击切换项目目录">当前 <b>{{ currentLabel }}</b><el-icon class="st-caret" :size="10"><ArrowDown /></el-icon></span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-for="d in recentDirs" :key="d" :command="d">
                  <span style="font-weight:600">{{ basenameOf(d) }}</span>
                  <span :title="d" style="margin-left:8px;font-size:11px;opacity:.5">{{ d }}</span>
                </el-dropdown-item>
                <el-dropdown-item divided command="__new__">
                  <el-icon><FolderOpened /></el-icon> 打开新目录…
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <span v-else class="st-item st-ctx">当前 <b>{{ currentLabel }}</b></span>
        </template>
      </template>
      <span v-if="modelLabel && !onChatPage" class="st-sep"></span>
      <span v-if="modelLabel && !onChatPage" class="st-item st-model">
        <el-icon :size="11"><Cpu /></el-icon>
        <b>{{ modelLabel }}</b>
      </span>
      <!-- dev 专属：git 分支 → 点击就地弹出管理（IDEA 风格：切分支 + 拉取/推送/新建），
           不再跳侧栏；复杂操作（冲突/合并/变基）兜底到完整源代码管理面板。 -->
      <template v-if="effectiveMode === 'dev' && gitBranch">
        <span class="st-sep"></span>
        <el-popover v-model:visible="gitPopVisible" placement="top-end" trigger="click" :width="300" popper-class="st-git-pop" @show="loadGitPop">
          <template #reference>
            <span class="st-item st-clickable" role="button" tabindex="0" title="Git 分支管理">
              <el-icon :size="11"><Share /></el-icon>
              <b>{{ gitBranch }}</b><i v-if="gitDirty" class="st-git-dirty">{{ gitDirty }}</i>
              <el-icon class="st-caret" :size="10"><ArrowDown /></el-icon>
            </span>
          </template>
          <div class="stg-head">
            <el-icon :size="12"><Share /></el-icon><b>{{ gitBranch }}</b>
            <span v-if="aheadBehind && (aheadBehind.ahead || aheadBehind.behind)" class="stg-ab">↑{{ aheadBehind.ahead }} ↓{{ aheadBehind.behind }}</span>
            <span class="stg-dirty" v-if="gitDirty">{{ gitDirty }} 改动</span>
          </div>
          <div class="stg-ops">
            <button class="stg-op" @click="doPull">拉取</button>
            <button class="stg-op" @click="doPush">推送</button>
            <button class="stg-op" @click="doNewBranch">新建分支</button>
          </div>
          <div class="stg-div"></div>
          <div class="stg-sec">切换分支</div>
          <div class="stg-brs">
            <button v-for="b in localBranches" :key="b" class="stg-br" :class="{ cur: b === gitBranch }" @click="doCheckout(b)">
              <el-icon v-if="b === gitBranch"><Check /></el-icon><span>{{ b }}</span>
            </button>
            <div v-if="!localBranches.length" class="stg-empty">加载中…</div>
          </div>
          <div class="stg-div"></div>
          <button class="stg-more" @click="goGitPanel(); gitPopVisible = false">打开完整源代码管理 →</button>
        </el-popover>
      </template>
    </div>

    <!-- ── 运行统计（2026-12-11，对标 DeepSeek Harness；本次可点弹详情 + hover）──
         主视图只留一眼能读完的数，点开各段看完整明细。两段都可点（用户实报
         「左边两个 hover/点击效果没有，看详情的」）。 -->
    <!-- 中间区固定 3 块（用户拍板）：Token 用量 / 缓存 / 上下文。每块可点弹详情；
         上下文块详情内含「压缩上下文」按钮，用户可主动压（复用 chatStore.compactNow）。 -->
    <div class="st-center">
      <template v-if="hasRunStats">
        <!-- 1. 运行：轮 / 步 / tok·s（DSH 底栏第一段）→ 点弹「会话统计」明细 -->
        <el-popover trigger="click" placement="top" :width="262" :show-arrow="false" popper-class="st-pop" :offset="6">
          <template #reference>
            <span class="st-item st-clickable st-run" role="button" tabindex="0" :title="stepsTitle">
              <el-icon :size="11"><Timer /></el-icon>
              <b>{{ dispRounds }}</b> 轮 <b>{{ dispSteps }}</b> 步<span v-if="dispTps !== null"> · {{ dispTps }} tok/s</span>
            </span>
          </template>
          <div class="st-pop-body">
            <div class="st-pop-title">会话统计<span class="st-pop-sub">{{ statsSource }}</span></div>
            <div class="st-pop-row"><span>轮次 · 步数</span><b>{{ dispRounds }} 轮 · {{ dispSteps }} 步</b></div>
            <div v-for="r in runTimingRows" :key="r.label" class="st-pop-row"><span>{{ r.label }}</span><b>{{ r.value }}</b></div>
          </div>
        </el-popover>

        <span class="st-sep"></span>

        <!-- 2. Token 用量（DSH 第二段：总量 + 缓存命中合并）→ 点弹「Token 用量」明细 -->
        <el-popover trigger="click" placement="top" :width="262" :show-arrow="false" popper-class="st-pop" :offset="6">
          <template #reference>
            <span class="st-item st-clickable st-usage" role="button" tabindex="0" :title="usageStatsTitle">
              <el-icon :size="11"><Coin /></el-icon>
              <b>{{ fmtTokens(dispTokens) }}</b> tok<i v-if="usage && !usage.precise" class="st-est">估算</i><span v-if="dispCache !== null"> · 缓存命中 <b>{{ dispCache }}%</b><template v-if="roundCacheHit !== null"> · 本轮 <b>{{ roundCacheHit }}%</b></template></span><span v-else-if="cacheNotReported"> · 缓存命中 <b>上游未上报</b></span>
            </span>
          </template>
          <div class="st-pop-body">
            <div class="st-pop-title">Token 用量<span class="st-pop-sub">{{ statsSource }}</span></div>
            <div v-for="r in usageDetailRows" :key="r.label" class="st-pop-row"><span>{{ r.label }}</span><b>{{ r.value }}</b></div>
            <div v-if="dispCache !== null" class="st-pop-div"></div>
            <div v-for="r in cacheDetailRows" :key="r.label" class="st-pop-row"><span>{{ r.label }}</span><b>{{ r.value }}</b></div>
            <template v-if="usageWindows.length">
              <div class="st-pop-div"></div>
              <div class="st-pop-title">本机滚动用量<span class="st-pop-sub">非账号官方额度</span></div>
              <div v-for="item in usageWindows" :key="item.key" class="st-pop-row">
                <span>{{ item.label }} · {{ item.calls }} 次</span>
                <b>{{ fmtTokens(item.totalTokens) }} tok · ¥{{ item.costCny.toFixed(2) }}</b>
              </div>
            </template>
          </div>
        </el-popover>

        <span class="st-sep"></span>
      </template>

      <!-- 3. 上下文（含主动压缩）：常驻，不随运行统计有无而消失 -->
      <ContextUsagePill
        show-label
        enable-compact
        :used-tokens="tokenCount"
        :limit-tokens="contextLimit"
        :declared-window="declaredContextWindow"
        :percent="tokenPercent"
        :compact-count="compactCount"
        :conversation-id="chatStore.currentConvId || ''"
        :agent-id="agentStore.selectedId || ''"
        :partial-window="loadedConvHasMore"
        :on-compact="compactCurrent"
      />
    </div>

    <div class="st-right">
      <!-- 游戏窗控件挂载点（2026-12-20 用户口径「能放状态栏的按钮就放状态栏，浮在画面上很丑」）：
           GameControlBar 用 Teleport 把「让 AI 代玩 / 分析游戏 / 急停 / 置顶」搬进状态栏，
           游戏画面不再被任何浮层遮挡。这里只留空容器，不写任何游戏逻辑（避免第二份实现）。 -->
      <span v-if="isGameWindow()" id="st-game-slot" class="st-game-slot"></span>
      <button
        type="button"
        class="st-item st-link"
        title="圈选界面元素并让开发助手修改（Ctrl+Shift+E）"
        aria-label="界面改进"
        @click="openDesignerEye"
      >
        <ScanSearch :size="12" />
      </button>
      <span v-if="progressPct !== null" class="st-item st-progress" :class="`is-${progressLevel}`" :title="progressTitle">
        <el-icon :size="11"><PieChart /></el-icon>
        <b>{{ progressPct }}%</b>
      </span>
      <button
        v-if="canOpenTrajectory"
        type="button"
        class="st-item st-link"
        :class="{ 'is-active': inTraj }"
        :title="inTraj ? '返回对话视图' : '查看本会话完整轨迹（每一步的耗时与 token）'"
        @click="toggleTrajectory"
      >
        {{ inTraj ? '对话' : '轨迹' }}
        <el-icon v-if="!inTraj" :size="10"><TopRight /></el-icon>
        <el-icon v-else :size="10"><ChatDotRound /></el-icon>
      </button>
      <!-- 时钟：hover/点击弹出日历（公历/农历/节假日/宜忌/任务/今日运势）。见 CalendarPopover。 -->
      <CalendarPopover :now="now" />
    </div>
  </footer>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ChatDotRound, Cpu, Coin, PieChart, Timer, TopRight, ArrowDown, Share, FolderOpened, Check } from '@element-plus/icons-vue';
import { ScanSearch } from 'lucide-vue-next';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useRoute, useRouter } from 'vue-router';
import { useSettingsStore } from '../stores/settings';
import { useChatStore } from '../stores/chat';
import { usePlatformStore } from '../stores/platform';
import { useAgentStore } from '../stores/agent';
import { api } from '../api/client';
import { activeMode, formOf, hasDualForms, modeDefOf, MODE_FORM_DESCRIPTIONS, MODE_FORM_LABELS, type AppMode } from '../stores/mode';
import { useCodeStore } from '../stores/code';
import { useGitStore, probeGitRepo, shouldSkipGitRead } from '../stores/git';
import { openProjectSwitcher } from '../composables/useProjectSwitcher';
import { workbenchContextOf } from '../stores/workbenchContext';
// 游戏窗（#/browser?window=game）里把游戏控件收进状态栏，见 GameControlBar 的 Teleport
import { isGameWindow } from '../utils/modeWindow';
import { modeKeyOfRoute } from '../utils/modeWindow';
import { useChat } from '../composables/chat/useChat';
import { useTrajectoryBridge, trajSummary } from '../composables/trajectoryBridge';
import { fmtDuration } from '../composables/chat/round-timing';
import ContextUsagePill from './chat/ContextUsagePill.vue';
import CalendarPopover from './chat/CalendarPopover.vue';

const settingsStore = useSettingsStore();
const chatStore = useChatStore();
const platformStore = usePlatformStore();
const codeStore = useCodeStore();
const agentStore = useAgentStore();
// ── dev 状态栏 git 段（2026-12-16 统一状态栏）：读 gitStore.status 单一源，与侧栏源码管理面板同步 ──
const gitStore = useGitStore();
const gitBranch = computed(() => String((gitStore.status as Record<string, unknown> | null)?.current || ''));
const gitDirty = computed(() => {
  const files = (gitStore.status as Record<string, unknown> | null)?.files;
  return Array.isArray(files) ? files.length : 0;
});
async function refreshGit() {
  const dir = codeStore.projectDir;
  if (activeMode.value !== 'dev' || !dir) return;
  const probe = await probeGitRepo(dir);
  if (shouldSkipGitRead(probe)) return;
  await gitStore.fetchStatus(dir);
}
function goGitPanel() { codeStore.sidebarView = 'git'; }
// ── dev 状态栏 git 管理 popup（IDEA 风格：就地切分支 / 拉取 / 推送 / 新建）──
const gitPopVisible = ref(false);
const aheadBehind = ref<{ ahead: number; behind: number } | null>(null);
const localBranches = computed(() => (gitStore.branches || []).filter((b: string) => !b.startsWith('remotes/') && !b.startsWith('origin/')));
async function loadGitPop() {
  const dir = codeStore.projectDir;
  if (!dir) return;
  try { await gitStore.fetchBranches(dir); } catch { /* ignore */ }
  try { aheadBehind.value = await gitStore.fetchAheadBehind(dir, gitBranch.value || undefined); } catch { aheadBehind.value = null; }
}
async function doCheckout(b: string) {
  const dir = codeStore.projectDir;
  if (!dir || b === gitBranch.value) return;
  const r: any = await gitStore.checkout(dir, b, 'smart');
  if (r?.error) { ElMessage.error('切换失败：' + r.error); return; }
  const res = r?.data ?? r;
  if (res && Array.isArray(res.conflicts) && res.conflicts.length) {
    ElMessage.warning('有冲突，请在源代码管理面板处理');
    goGitPanel(); gitPopVisible.value = false; return;
  }
  ElMessage.success('已切换到 ' + b);
  await refreshGit(); await loadGitPop();
}
async function doPull() {
  const dir = codeStore.projectDir; if (!dir) return;
  const r: any = await gitStore.pull(dir);
  ElMessage[r?.error ? 'error' : 'success'](r?.error ? '拉取失败：' + r.error : '已拉取');
  await refreshGit();
}
async function doPush() {
  const dir = codeStore.projectDir; if (!dir) return;
  const r: any = await gitStore.push(dir);
  ElMessage[r?.error ? 'error' : 'success'](r?.error ? '推送失败：' + r.error : '已推送');
  await refreshGit();
}
async function doNewBranch() {
  const dir = codeStore.projectDir; if (!dir) return;
  try {
    const { value } = await ElMessageBox.prompt('新分支名（基于当前分支创建并切换）', '新建分支', { confirmButtonText: '创建', inputPattern: /\S+/, inputErrorMessage: '名称不能为空' });
    if (!value) return;
    const r: any = await gitStore.createBranch(dir, value.trim());
    if (r?.error) ElMessage.error('创建失败：' + r.error);
    else { ElMessage.success('已创建 ' + value.trim()); await loadGitPop(); await refreshGit(); }
  } catch { /* 取消 */ }
}
// dev「当前」下拉：列出当前模式所有目录（最近使用 + 当前项目去重），点选即切换。
const recentDirs = computed(() => {
  const list = (settingsStore.settings.recentWorkspaceDirs || []).filter(Boolean);
  const set = new Set<string>(list);
  if (codeStore.projectDir) set.add(codeStore.projectDir);
  return Array.from(set);
});
function basenameOf(p: string): string {
  const clean = p.replace(/[\\/]+$/, '');
  return clean.split(/[\\/]/).filter(Boolean).pop() || clean;
}
function switchToDir(dir: string) {
  if (dir && dir !== codeStore.projectDir) codeStore.setProjectDir(dir);
  const list = (settingsStore.settings.recentWorkspaceDirs || []).filter((d: string) => d && d !== dir);
  list.unshift(dir);
  void settingsStore.update({ recentWorkspaceDirs: list.slice(0, 8) });
}
function onProjCommand(cmd: string) {
  if (cmd === '__new__') { openProjectSwitcher(); return; }
  switchToDir(cmd);
}
watch(() => codeStore.projectDir, () => { void refreshGit(); });
watch(() => gitStore.statusVersion, () => { void refreshGit(); });
onMounted(() => { void refreshGit(); });
const route = useRoute();
const router = useRouter();
const now = ref(Date.now());
let clockTimer: ReturnType<typeof setInterval> | null = null;
let usageWindowsTimer: ReturnType<typeof setInterval> | null = null;

function openDesignerEye() {
  window.dispatchEvent(new Event('yz:open-designer-eye'));
}

/**
 * 上下文用量与轮次直接复用 useChat 的既有口径（tokenCount/tokenPercent/messageRounds）。
 * ★ 为什么不在这里重算：`tokenCount` 是 estimateTokens 按「正文+推理+工具调用」累加的，
 *   `contextLimit` 还要过 effectiveContextLimit 的 25% 折算与 16K 下限 ——
 *   在底栏另写一份必然与输入区漂移（同一个数两处不一样，是最难解释的 UI bug）。
 *   useChat 是模块级单例（useChat.ts:5274），这里只是多一个读取方，不会多建一份状态。
 */
const chat = useChat();
const { tokenCount, contextLimit, tokenPercent, declaredContextWindow, messageRounds, loadedConvHasMore, selectedModelId } = chat;
const compactCount = computed(() =>
  messageRounds.value.reduce((n: number, r: any) => n + (r.compactMarkers?.length || 0), 0),
);
/** 主动压缩当前会话上下文：复用 useChat 的 store.compactNow（含运行中拒绝的友好提示）。 */
async function compactCurrent() {
  return chat.store.compactNow();
}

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
const effectiveMode = computed<AppMode>(() => routeMode.value || activeMode.value);
const workbenchRoute = computed(() => routeMode.value !== null);
const pageLabel = computed(() => {
  if (routeMode.value) return modeDefOf(routeMode.value).label.replace(/模式$/, '');
  const title = route.meta?.title;
  if (typeof title === 'string' && title.trim()) return title.trim();
  return modeDefOf(activeMode.value).label.replace(/模式$/, '');
});
const formLabel = computed(() => MODE_FORM_LABELS[formOf(effectiveMode.value)]);
const formTitle = computed(() => MODE_FORM_DESCRIPTIONS[formOf(effectiveMode.value)]);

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
  switch (effectiveMode.value) {
    case 'office':
      return { label: '工作区', value: workspaceName.value || '未设置' };
    case 'dev':
      return { label: '项目', value: codeStore.projectName || '未选择项目' };
    case 'shop':
      return workbenchContextOf('shop', chatStore.currentConvId)
        || { label: '项目', value: convTitle.value || '未选择项目' };
    default:
      return workbenchContextOf(effectiveMode.value, chatStore.currentConvId);
  }
});
const currentLabel = computed(() => {
  if (effectiveMode.value === 'office') return workspaceName.value || '本机工作台';
  return territory.value?.value || '本机工作台';
});

const modelLabel = computed(() => {
  // ★ 与输入框模型胶囊**同源**（useChat.selectedModelId）：此前底栏另取
  //   `conv.modelId || defaultModelId`，而智能体绑定模型 / 会话尚未落 modelId 时
  //   selectedModelId 走的是 agent.modelId → 同屏出现两个不同模型名（用户实报「不一致」）。
  //   统一读 selectedModelId，杜绝「同一个数两处不一样」。
  const id = (selectedModelId.value || '').trim();
  if (!id) return '';
  const m = platformStore.models.find((x) => x.id === id) || platformStore.resolveModel(id);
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
type UsageWindowSummary = {
  key: '5h' | '7d';
  label: string;
  calls: number;
  totalTokens: number;
  costCny: number;
};
const usageWindows = ref<UsageWindowSummary[]>([]);
async function refreshUsageWindows(): Promise<void> {
  try {
    const r = await api.get<{ windows?: UsageWindowSummary[] }>('/cost-budget/usage-windows');
    if ('data' in r) usageWindows.value = r.data.windows || [];
  } catch { /* 状态栏统计旁路，失败不打断主流程 */ }
}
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
  // 2027-01-01：上游 usage 根本没带缓存字段 → 不冒充 0% 命中（模板显示「上游未上报」）
  if (u.cacheReported === false) return null;
  return Math.min(100, Math.round((u.cachedTokens / u.promptTokens) * 100));
});
/** 本轮命中率（最近一轮 cached/prompt；2027-01-01 新增，验证前缀缓存是否即时生效） */
const roundCacheHit = computed(() => {
  const u = usage.value;
  if (!u || !u.precise) return null;
  const p = u.roundPromptTokens;
  if (p === undefined || p <= 0) return null;
  if (u.cacheReported === false) return null;
  return Math.min(100, Math.round(((u.roundCachedTokens || 0) / p) * 100));
});
/** 上游未上报缓存字段（响应有 usage 但没有 cache 字段） */
const cacheNotReported = computed(() => {
  const u = usage.value;
  return !!u && u.precise && u.cacheReported === false;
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

/**
 * ★ 打开历史会话时 runStatsByConv 没有实时 usage（那段统计只在任务跑过之后才有），
 *   底栏就空着——用户反馈「历史会话看不到轮/步/token」。这里回退到 trajectoryBridge
 *   按当前会话从库里拉的 trajSummary（对话/轨迹两态都常驻刷新），让同一条真状态栏
 *   对历史会话也显示这些数。优先实时 usage（跑动中更跟手），无则用库汇总。
 *   绝不再另起一条浮动栏——AppStatusBar 才是应用唯一的状态栏。
 */
const hasRunStats = computed(() => !!usage.value || trajSummary.steps > 0);
const dispRounds = computed(() => (usage.value ? rounds.value : trajSummary.turns));
const dispSteps = computed(() => (usage.value ? usage.value.calls : trajSummary.steps));
const dispTps = computed(() => (usage.value ? tokPerSec.value : (trajSummary.tps || null)));
const dispTokens = computed(() => (usage.value ? totalTokens.value : trajSummary.totalTokens));
const dispCache = computed(() => (usage.value ? cacheHit.value : trajSummary.cacheHitPct));
const usageStatsTitle = computed(() => {
  if (usage.value) return tokensTitle.value;
  const s = trajSummary;
  return `输入 ${s.promptTokens} + 输出 ${s.completionTokens} = ${s.totalTokens} tok（库汇总）`;
});

/** 数据来源标注：跑动中=实时，历史会话=库汇总。让用户知道数从哪来（同 DSH 的诚实口径）。 */
const statsSource = computed(() => (usage.value ? '本次运行 · 实时' : '本会话 · 库汇总'));

/** Token 用量详情行（点开 Token 块）。输入/输出/总量三项；缓存与命中率单列在「缓存」块。 */
const usageDetailRows = computed<{ label: string; value: string }[]>(() => {
  const src = usage.value
    ? { p: usage.value.promptTokens, c: usage.value.completionTokens, total: totalTokens.value }
    : { p: trajSummary.promptTokens, c: trajSummary.completionTokens, total: trajSummary.totalTokens };
  return [
    { label: '输入', value: `${src.p.toLocaleString()} tok` },
    { label: '输出', value: `${src.c.toLocaleString()} tok` },
    { label: '总量', value: `${fmtTokens(src.total)} tok` },
  ];
});

/** 运行计时行（并进 Token 块弹层下半）：调用次数与墙钟耗时。 */
const runTimingRows = computed<{ label: string; value: string }[]>(() => {
  if (usage.value) {
    const u = usage.value;
    const waitMs = Math.max(0, elapsedMs.value - u.llmMs);
    return [
      { label: '模型调用', value: `${u.calls} 次` },
      { label: '工具调用', value: `${u.toolCalls} 次` },
      { label: '模型用时', value: fmtDuration(u.llmMs) },
      { label: '工具/等待', value: fmtDuration(waitMs) },
      { label: '总耗时', value: fmtDuration(elapsedMs.value) },
    ];
  }
  const s = trajSummary;
  return [
    { label: '模型调用', value: `${s.calls} 次` },
    { label: '工具调用', value: `${s.toolCalls} 次` },
    { label: '模型用时', value: fmtDuration(s.modelMs) },
    { label: '工具/等待', value: fmtDuration(s.toolMs) },
  ];
});

/** 缓存详情行（点开「缓存」块）：命中/未命中/命中率/来源。 */
const cacheDetailRows = computed<{ label: string; value: string }[]>(() => {
  const src = usage.value
    ? { p: usage.value.promptTokens, k: usage.value.cachedTokens, precise: usage.value.precise }
    : { p: trajSummary.promptTokens, k: trajSummary.cachedTokens, precise: true };
  const miss = Math.max(0, src.p - src.k);
  const roundRow = roundCacheHit.value !== null
    ? { label: '本轮命中率', value: `${roundCacheHit.value}%（${(usage.value?.roundCachedTokens || 0).toLocaleString()} / ${(usage.value?.roundPromptTokens || 0).toLocaleString()} tok）` }
    : cacheNotReported.value
      ? { label: '本轮命中率', value: '上游未上报（响应 usage 不含缓存字段）' }
      : { label: '本轮命中率', value: '—' };
  return [
    { label: '命中缓存', value: `${src.k.toLocaleString()} tok` },
    { label: '未命中输入', value: `${miss.toLocaleString()} tok` },
    { label: '命中率', value: dispCache.value !== null ? `${dispCache.value}%` : (cacheNotReported.value ? '上游未上报' : '—（provider 未回传）') },
    roundRow,
    { label: '节省输入', value: src.k > 0 ? `≈ ${fmtTokens(src.k)} tok 复用` : '—' },
  ];
});

/** 进度段：有任务计划按 done/total；没计划退回上下文占用（同样是"还剩多少"） */
const planProgress = computed(() => {
  const steps = chatStore.planSteps || [];
  if (!steps.length) return null;
  return { done: steps.filter((s: any) => s.status === 'done').length, total: steps.length };
});
const progressPct = computed(() => {
  // 只表示「任务计划完成度」。不再在无计划时回退成上下文占用%——那个数旁边的 ContextUsagePill
  // 已经独立显示（还带同样的阈值配色），这里重复一份且把"计划全做完=100%"染成红色（危险阈值是给
  // 上下文用的），反而让人看不懂（用户实报「轨迹旁边红色100%是啥玩意」）。无计划就不显示这段。
  if (planProgress.value) return Math.min(100, Math.round((planProgress.value.done / planProgress.value.total) * 100));
  return null;
});
const progressTitle = computed(() => (
  planProgress.value
    ? `任务计划进度：${planProgress.value.done}/${planProgress.value.total} 步完成`
    : ''
));
/** 计划完成度配色：完成=绿（达成），进行中=主色。上下文占用那种"高=危险"的阈值不适用于进度。 */
const progressLevel = computed(() => {
  const p = progressPct.value ?? 0;
  return p >= 100 ? 'done' : 'ok';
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
// 轨迹入口做成来回切换：对话态显示「轨迹 ↗」点进轨迹；轨迹态显示「对话」点回对话。
const inTraj = computed(() => trajTab.value === 'traj');
function toggleTrajectory() {
  trajTab.value = inTraj.value ? 'chat' : 'traj';
}

/** 80.1M / 1.2k 紧凑写法（DSH 口径）：>=1M 用 M，>=1k 用 k */
function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return String(n);
}

onMounted(() => {
  now.value = Date.now();
  clockTimer = setInterval(() => { now.value = Date.now(); }, 30_000);
  void refreshUsageWindows();
  usageWindowsTimer = setInterval(() => { void refreshUsageWindows(); }, 60_000);
});
onBeforeUnmount(() => {
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = null;
  if (usageWindowsTimer) clearInterval(usageWindowsTimer);
  usageWindowsTimer = null;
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
.st-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-size: 11px;
  line-height: 1;
}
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
/* 三区：左右各 flex:1 把中区挤到正中（用户「居中点好看点」）。 */
.st-left { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 9px; }
.st-center { flex: 0 0 auto; display: flex; align-items: center; gap: 9px; }
.st-right { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; justify-content: flex-end; gap: 12px; }
/* 游戏控件挂载点：内容由 GameControlBar Teleport 进来，这里只负责与状态栏同一行、同一字号对齐 */
.st-game-slot { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.st-model { min-width: 0; max-width: 200px; }
.st-clock { font-variant-numeric: tabular-nums; }
/* 可点段：hover 给可见反馈（此前两段只有原生 title、无 hover，用户实报「hover 效果没有」）。 */
.st-clickable {
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 5px;
  transition: background 0.15s ease, box-shadow 0.15s ease;
}
.st-clickable:hover { background: color-mix(in srgb, var(--color-text) 8%, transparent); }
.st-clickable:focus-visible { outline: none; box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 45%, transparent); }
/* 运行/用量段：数字比标签亮一档但仍弱于正文。
   ★ 2026-12-11 实测截图判「统计那串太淡看不清」→ 从 text-secondary 提到 text 的 82% 混合，
     在浅色主题下对比度足够，又不至于抢过页面正文。 */
.st-run b, .st-usage b, .st-progress b {
  color: color-mix(in srgb, var(--color-text) 82%, var(--color-text-tertiary));
  font-weight: 650;
}
.st-run .el-icon { opacity: 0.8; }
.st-git-dirty {
  font-style: normal; margin-left: 4px; padding: 0 5px; border-radius: 8px;
  background: var(--color-primary, #c2410c); color: #fff; font-size: 10px; font-weight: 700;
}
.st-caret { margin-left: 3px; opacity: 0.55; vertical-align: middle; }
.st-ctx-dd { display: inline-flex; align-items: center; vertical-align: middle; }
.st-est {
  font-style: normal;
  font-size: 9px;
  line-height: 1;
  padding: 1px 3px;
  border-radius: 3px;
  background: color-mix(in srgb, currentColor 14%, transparent);
  opacity: 0.75;
}
.st-progress.is-done b { color: var(--el-color-success, #67c23a); }
.st-link {
  border: 0;
  padding: 2px 6px;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
  gap: 2px;
  border-radius: 5px;
  transition: color 0.15s ease, background 0.15s ease;
}
.st-link:hover { color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 10%, transparent); }
.st-link.is-active { color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 14%, transparent); }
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

/* 窄窗降级顺序：先收「形态/当前上下文」这类静态归属信息，再收模型名，
   最后只剩「轮/步 + tok/s + token + 进度」—— 运行统计是这条栏的新主业，不能先牺牲它。 */
@media (max-width: 1180px) {
  .st-form, .st-ctx { display: none; }
}
@media (max-width: 1000px) {
  .st-model { display: none; }
  .st-sep-usage { display: none; }
}
</style>

<!-- 弹层内容是 teleport 到 body 的，scoped 选择器够不着，故用非 scoped 块按 popper-class 命中。 -->
<style>
.st-pop.el-popover { padding: 10px 12px; min-width: 240px; }
.st-pop .st-pop-body { display: flex; flex-direction: column; gap: 2px; }
.st-pop .st-pop-title {
  display: flex; align-items: baseline; justify-content: space-between;
  font-size: 12px; font-weight: 650; color: var(--color-text);
  padding-bottom: 6px; margin-bottom: 4px;
  border-bottom: 1px solid var(--color-border);
}
.st-pop .st-pop-sub { font-size: 10px; font-weight: 400; color: var(--color-text-tertiary); }
.st-pop .st-pop-row {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 12px; line-height: 1.9; color: var(--color-text-secondary);
}
.st-pop .st-pop-row b { color: var(--color-text); font-weight: 600; font-variant-numeric: tabular-nums; }
/* dev git 管理 popup（IDEA 风格）——内容 teleport 到 body，须非 scoped */
.st-git-pop { padding: 10px 12px !important; }
.st-git-pop .stg-head { display: flex; align-items: center; gap: 6px; font-size: 12.5px; padding-bottom: 8px; }
.st-git-pop .stg-head b { font-weight: 650; }
.st-git-pop .stg-ab { color: var(--color-primary, #3b82f6); font-size: 11px; font-variant-numeric: tabular-nums; }
.st-git-pop .stg-dirty { margin-left: auto; color: var(--color-primary, #c2410c); font-size: 11px; }
.st-git-pop .stg-ops { display: flex; gap: 6px; }
.st-git-pop .stg-op { flex: 1; height: 27px; border: 1px solid var(--color-border, #d9d9d9); border-radius: 6px; background: transparent; cursor: pointer; font-size: 11.5px; color: var(--color-text, #1a1a1a); }
.st-git-pop .stg-op:hover { background: var(--glass-bg-hover, #f1efe9); }
.st-git-pop .stg-div { height: 1px; background: var(--glass-border, #e7e4dc); margin: 9px 0; }
.st-git-pop .stg-sec { font-size: 11px; color: var(--color-text-secondary, #888); margin-bottom: 4px; }
.st-git-pop .stg-brs { max-height: 220px; overflow: auto; display: flex; flex-direction: column; gap: 1px; }
.st-git-pop .stg-br { display: flex; align-items: center; gap: 6px; padding: 5px 8px; border: none; border-radius: 6px; background: transparent; cursor: pointer; font-size: 12px; text-align: left; color: var(--color-text, #1a1a1a); }
.st-git-pop .stg-br:hover { background: var(--glass-bg-hover, #f1efe9); }
.st-git-pop .stg-br.cur { color: var(--color-primary, #c2410c); font-weight: 600; }
.st-git-pop .stg-empty { font-size: 11px; color: var(--color-text-tertiary, #999); padding: 6px; }
.st-git-pop .stg-more { width: 100%; border: none; background: transparent; cursor: pointer; font-size: 11.5px; color: var(--color-text-secondary, #666); text-align: left; padding: 4px 2px; }
.st-git-pop .stg-more:hover { color: var(--color-primary, #c2410c); }
</style>

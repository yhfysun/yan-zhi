<template>
  <div class="chat-page" :class="{ 'conv-collapsed': sidebarCollapsed, 'drawer-open': drawerOpen, 'is-office-shell': isOfficeShell }"
       :style="{ '--chat-sidebar-w': (sidebarCollapsed ? 0 : sidebarW) + 'px', '--chat-context-w': contextMoved ? contextW + 'px' : '', '--chat-right-w': rightMoved ? rightW + 'px' : '' }">
    <div v-if="drawerOpen" class="drawer-overlay" @click="drawerOpen = false"></div>

    <!-- 窄屏（≤1199px 或移动外壳）下，上下文栏/预览栏为右侧覆盖抽屉：
         统一遮罩 = 点击遮罩关闭抽屉（此前无遮罩，抽屉又盖住了顶栏切换按钮，导致「关不了」）。
         >1199px 的桌面宽屏面板是常驻分栏，不需要遮罩（CSS 控制 display）。 -->
    <div
      v-if="contextSidebarOpen || store.rightPanelOpen"
      class="drawer-scrim"
      role="button"
      aria-label="点击关闭面板"
      @click="closeAllDrawers"
    ></div>

    <ChatSidebar v-if="!isOfficeShell" />

    <div v-if="!isOfficeShell && !sidebarCollapsed" class="rs-handle rs-handle-left" @mousedown="sidebarR.startDrag($event, 'left')"></div>

    <section class="chat-main">
      <div class="chat-column">
        <!-- 归档会话只读横幅（2026-10-16）：归档后可查看历史，但不能再发消息
             （对齐 ChatGPT：必须 Unarchive 才能继续）。按钮一步恢复，不用去侧栏翻。 -->
        <div v-if="currentConvArchived" class="conv-archived-banner">
          <el-icon><FolderChecked /></el-icon>
          <span>该会话已归档，历史记录可查看但不能再发送消息</span>
          <el-button size="small" type="primary" @click="unarchiveCurrent()">取消归档，继续对话</el-button>
        </div>
        <ChatTopbar />
        <!-- 会话图片带不再放这里：它属于「会话内容」，已改为挂在产出它的那轮回复末尾
             （见 ChatMessageList 的 imagesByRound）。放在聊天列顶部会变成横跨全宽的面板。 -->
        <!-- 轨迹页签：正文区就地换成这条会话的完整执行流程（主流程 + 子智能体树 + 工具结果配对）。
             输入框保留，用户可以边看流程边继续说；后台任务面板属于消息态，切到轨迹时收起。 -->
        <TrajectoryView
          v-if="trajTab === 'traj' && store.currentConvId"
          class="chat-traj-embed"
          embedded
          :conversation-id="store.currentConvId"
          :live="trajLive"
          :refresh-signal="trajTick"
          :streaming-text="trajStreamingText"
        />
        <ChatMessageList v-if="trajTab !== 'traj'" />
        <BackgroundJobsPanel
          v-if="trajTab !== 'traj'"
          :jobs="currentBackgroundJobs"
          @control="handleBackgroundJobControl"
          @continue="handleBackgroundJobContinue"
          @reveal="revealBackgroundArtifact"
        />
        <ChatInputArea />
        <!-- 轨迹状态栏：对标 DSH——贴聊天列最底（输入框之下），分三段可点击，
             每段点开一个向上弹出的详情浮层（会话统计 / Token 用量 / 上下文）。
             指标由 trajectoryBridge 按当前会话拉取，「对话」「轨迹」两个页签都常驻
             （任何大模型任务都有轮/步/token/缓存命中，不是只有轨迹态才有）。 -->
        <div v-if="trajSummary.steps" class="chat-traj-status">
          <el-popover placement="top-start" :width="248" trigger="click" popper-class="traj-pop">
            <template #reference>
              <span class="cts-seg">
                <span class="cts-ico">◷</span>
                <span>{{ trajSummary.turns }} 轮 {{ trajSummary.steps }} 步</span>
                <span v-if="trajSummary.tps" class="cts-sub">· {{ fmtTok(trajSummary.tps) }} tok/s</span>
              </span>
            </template>
            <div class="cts-pop">
              <div class="cts-pop-title">会话统计</div>
              <div class="cts-row"><span>模型用时</span><b>{{ fmtDur(trajSummary.modelMs) }}</b></div>
              <div class="cts-row"><span>工具调用用时</span><b>{{ fmtDur(trajSummary.toolMs) }}</b></div>
              <div class="cts-row"><span>输出速度</span><b>{{ trajSummary.tps ? trajSummary.tps + ' tok/s' : '—' }}</b></div>
              <div class="cts-row"><span>调用 / 工具</span><b>{{ trajSummary.calls }} / {{ trajSummary.toolCalls }}</b></div>
              <div v-if="trajSummary.subAgents" class="cts-row"><span>子智能体</span><b>{{ trajSummary.subAgents }}</b></div>
            </div>
          </el-popover>

          <span class="cts-div"></span>

          <el-popover placement="top-start" :width="248" trigger="click" popper-class="traj-pop">
            <template #reference>
              <span class="cts-seg">
                <span class="cts-ico">▦</span>
                <span>{{ fmtTok(trajSummary.totalTokens) }} tok</span>
                <span v-if="trajSummary.cacheHitPct !== null" class="cts-sub">· 缓存命中 {{ trajSummary.cacheHitPct }}%</span>
              </span>
            </template>
            <div class="cts-pop">
              <div class="cts-pop-title">Token 用量</div>
              <div class="cts-row"><span>总量</span><b>{{ fmtNumFull(trajSummary.totalTokens) }}</b></div>
              <div class="cts-row"><span>缓存命中</span><b>{{ trajSummary.cacheHitPct !== null ? trajSummary.cacheHitPct + '%' : '—' }}</b></div>
              <div class="cts-row"><span>未缓存输入</span><b>{{ fmtNumFull(Math.max(0, trajSummary.promptTokens - trajSummary.cachedTokens)) }}</b></div>
              <div class="cts-row"><span>缓存读取</span><b>{{ fmtNumFull(trajSummary.cachedTokens) }}</b></div>
              <div class="cts-row"><span>输出</span><b>{{ fmtNumFull(trajSummary.completionTokens) }}</b></div>
            </div>
          </el-popover>

          <template v-if="trajSummary.lastPromptTokens">
            <span class="cts-div"></span>
            <el-popover placement="top-start" :width="248" trigger="click" popper-class="traj-pop">
              <template #reference>
                <span class="cts-seg">
                  <span class="cts-ico">▤</span>
                  <span>上下文 ≈ {{ fmtTok(trajSummary.lastPromptTokens) }}</span>
                </span>
              </template>
              <div class="cts-pop">
                <div class="cts-pop-title">上下文占用</div>
                <div class="cts-row"><span>当前上下文</span><b>≈ {{ fmtNumFull(trajSummary.lastPromptTokens) }} tok</b></div>
                <div class="cts-row"><span>累计输入</span><b>{{ fmtNumFull(trajSummary.promptTokens) }}</b></div>
                <div class="cts-note">百分比需模型上下文窗口长度，暂未接入</div>
              </div>
            </el-popover>
          </template>
        </div>
        <!-- 办公模式 AI / 人工：右下角悬浮切换（与开发模式同一形态） -->
        <LeadToggle
          :model-value="officePanel === 'manual' ? 'human' : 'ai'"
          mode="office"
          @update:model-value="onOfficeLead"
        />
      </div>
      <div v-if="contextSidebarOpen" class="rs-handle rs-handle-right" @mousedown="contextR.startDrag($event, 'right')"></div>
      <ChatContextSidebar />
      <div v-if="store.rightPanelOpen" class="rs-handle rs-handle-right" @mousedown="rightR.startDrag($event, 'right')"></div>
      <ChatPreviewPane />
    </section>

    <ChatMountDialog />
    <ChatSkillCards />
    <ChatDialogs />
  </div>
</template>

<script setup lang="ts">
import { watch, onBeforeUnmount, nextTick, computed } from 'vue';
import { useRouter } from 'vue-router';
import { FolderChecked } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useChat } from '../composables/chat/useChat';
import { useResizable } from '../composables/useResizable';
import LeadToggle from '../components/workbench/LeadToggle.vue';
import { officePanel, setOfficePanel } from '../stores/officeWorkbench';
import { activeMode, type LeadMode } from '../stores/mode';
import { useMobileShell } from '../composables/useMobileShell';
import ChatSidebar from '../components/chat/ChatSidebar.vue';
import ChatTopbar from '../components/chat/ChatTopbar.vue';
import ChatMessageList from '../components/chat/ChatMessageList.vue';
import { useFileStore } from '../stores/file';
import TrajectoryView from './TrajectoryView.vue';
import { useTrajectoryBridge, trajSummary } from '../composables/trajectoryBridge';
import ChatInputArea from '../components/chat/ChatInputArea.vue';
import ChatContextSidebar from '../components/chat/ChatContextSidebar.vue';
import ChatPreviewPane from '../components/chat/ChatPreviewPane.vue';
import ChatMountDialog from '../components/chat/ChatMountDialog.vue';
import ChatSkillCards from '../components/chat/ChatSkillCards.vue';
import ChatDialogs from '../components/chat/ChatDialogs.vue';
import BackgroundJobsPanel from '../components/chat/BackgroundJobsPanel.vue';
import { useBackgroundJobsStore } from '../stores/background-jobs';

const { convCollapsed, isMobile, drawerOpen, store, contextSidebarOpen, currentConvArchived, currentConv, archiveConv } = useChat();
// 会话轨迹：桌面在聊天窗口内以「对话 | 轨迹」页签就地呈现（接线与移动抽屉共享，见 composables/trajectoryBridge.ts）
const { trajTab, trajTick, live: trajLive, streamingText: trajStreamingText } = useTrajectoryBridge();

/** 统计条数字缩写（与轨迹视图内部保持一致的量级） */
function fmtTok(n: number): string {
  if (!n) return '0';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(n);
}
// 毫秒 → “48分21秒”式（对标 DSH 会话统计）；不足 1 分钟给秒，0 给“—”
function fmtDur(ms: number): string {
  if (!ms || ms < 1000) return ms ? (ms / 1000).toFixed(1) + ' 秒' : '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return s + ' 秒';
  const m = Math.floor(s / 60);
  const rs = s % 60;
  if (m < 60) return `${m} 分 ${rs} 秒`;
  const h = Math.floor(m / 60);
  return `${h} 时 ${m % 60} 分`;
}
function fmtNumFull(n: number): string {
  return (n || 0).toLocaleString('en-US');
}

// 会话文件清单：图片带 / 交付卡片都读它。现状是只在「任务结束」回调里加载，
// 直接打开历史会话时清单可能没加载 → 这里按当前会话补一次幂等加载。
const fileStore = useFileStore();
watch(() => store.currentConvId, (id) => {
  if (id && fileStore.currentConvId !== id) void fileStore.loadConversationFiles(id);
}, { immediate: true });
const router = useRouter();
const mobileShell = useMobileShell();
const sidebarCollapsed = computed(() => !mobileShell.value && !isMobile.value && convCollapsed.value);
const isOfficeShell = computed(() => (
  !mobileShell.value
  && activeMode.value === 'office'
));
const backgroundJobs = useBackgroundJobsStore();
const currentBackgroundJobs = computed(() => {
  const id = store.currentConvId;
  return id ? (backgroundJobs.jobsByConv[id] || []) : [];
});

watch(
  () => store.currentConvId,
  (conversationId) => {
    if (conversationId) void backgroundJobs.load(conversationId);
  },
  { immediate: true },
);

async function handleBackgroundJobControl(jobId: string, operation: 'pause' | 'resume' | 'cancel') {
  if (operation === 'cancel') {
    try {
      await ElMessageBox.confirm('取消后未完成的产物可能不可用，确定取消这个后台任务？', '取消后台任务', {
        type: 'warning',
        confirmButtonText: '取消任务',
        cancelButtonText: '继续运行',
      });
    } catch {
      return;
    }
  }
  const result = await backgroundJobs.control(jobId, operation);
  if (!result.ok) ElMessage.error(result.error || '后台任务控制失败');
}

async function handleBackgroundJobContinue(jobId: string) {
  const result = await backgroundJobs.wake(jobId);
  if (!result.ok) ElMessage.error(result.error || '无法继续处理该后台任务');
}

function revealBackgroundArtifact(path: string) {
  const electron = (window as any).electronAPI;
  if (electron?.shell?.showItemInFolder) {
    void electron.shell.showItemInFolder(String(path).replace(/\//g, '\\'));
    return;
  }
  if (electron?.shell?.openPath) void electron.shell.openPath(path);
}

/** 办公模式：AI（聊天页）↔ 人工（工作台）；工作台的悬浮按钮走反向切换 */
function onOfficeLead(v: LeadMode) {
  if (v === 'human') {
    setOfficePanel('manual');
    void router.push('/office');
  } else {
    setOfficePanel('ai');
  }
}
const sidebarR = useResizable('chat_sidebar', 280, 200, 460);
const contextR = useResizable('chat_context', 286, 240, 480);
const rightR = useResizable('chat_right', 480, 320, 1200);
const { width: sidebarW } = sidebarR;
const { width: contextW, moved: contextMoved } = contextR;
const { width: rightW, moved: rightMoved } = rightR;

/** 点击遮罩：收起所有覆盖式抽屉（上下文栏 + 右侧预览栏） */
function closeAllDrawers() {
  if (contextSidebarOpen.value) contextSidebarOpen.value = false;
  if (store.rightPanelOpen) store.rightPanelOpen = false;
}

/** 归档横幅的「取消归档，继续对话」：恢复后横幅自动消失（currentConvArchived 变 false） */
async function unarchiveCurrent() {
  const c = currentConv.value;
  if (!c) return;
  try {
    await archiveConv(c, false);
  } catch { /* 失败时横幅仍在，用户可重试 */ }
}

// 弹窗避开右侧预览面板：面板展开时标记 body 并写入面板宽度，.el-overlay 据此收窄右边界
watch(
  () => [store.rightPanelOpen, rightW.value, rightMoved.value],
  async () => {
    await nextTick();
    const panel = document.querySelector('.right-panel.open') as HTMLElement | null;
    if (panel && panel.offsetWidth > 0) {
      document.body.classList.add('yz-right-panel-open');
      document.body.style.setProperty('--yz-right-w', panel.offsetWidth + 'px');
    } else {
      document.body.classList.remove('yz-right-panel-open');
      document.body.style.removeProperty('--yz-right-w');
    }
  },
  { flush: 'post', immediate: true },
);
// 离开对话页：隐藏原生 BrowserView，避免预览面板已随页面卸载而 BrowserView 仍残留在窗口上
onBeforeUnmount(() => {
  const api = (window as any).electronAPI?.browserView;
  if (api) { try { api.hide(); } catch { /* ignore */ } }
  document.body.classList.remove('yz-right-panel-open');
  document.body.style.removeProperty('--yz-right-w');
});
</script>

<style src="./chat.css"></style>

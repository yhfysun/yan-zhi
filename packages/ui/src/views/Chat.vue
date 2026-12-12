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
        <!-- 会话图片总览带：只在「对话」页签显示（切到轨迹时收起，避免两条带子叠着） -->
        <ConversationImageStrip v-if="trajTab !== 'traj'" :files="convImageFiles" />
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
        <!-- 轨迹统计条：贴聊天列最底部（输入框之下）。原先它画在 TrajectoryView 内部，
             位置落在「步骤流和输入框之间」，成了页面中间的孤儿行（用户实反馈“放错位置了吧，
             应该是最下面的状态栏”）。指标由 trajectoryBridge 外提，这里决定位置。 -->
        <div v-if="trajTab === 'traj' && trajSummary.steps" class="chat-traj-status">
          <span v-if="trajSummary.turns">{{ trajSummary.turns }} 轮</span>
          <span>{{ trajSummary.steps }} 步</span>
          <span v-if="trajSummary.calls">{{ trajSummary.calls }} 次调用</span>
          <span v-if="trajSummary.toolCalls">{{ trajSummary.toolCalls }} 工具</span>
          <span v-if="trajSummary.tps">{{ fmtTok(trajSummary.tps) }} tok/s</span>
          <span v-if="trajSummary.totalTokens">{{ fmtTok(trajSummary.totalTokens) }} tok</span>
          <span v-if="trajSummary.cacheHitPct !== null">缓存命中 {{ trajSummary.cacheHitPct }}%</span>
          <span v-if="trajSummary.subAgents">{{ trajSummary.subAgents }} 个子智能体</span>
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
import ConversationImageStrip from '../components/chat/ConversationImageStrip.vue';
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

// 会话图片总览带的数据：conversation_file（后端按 user_id 过滤）。
// 现状是只在「任务结束」回调里 loadConversationFiles，直接打开历史会话时清单可能没加载
// → 这里按当前会话补一次幂等加载（store 内部已按 currentConvId 记录，避免重复请求）。
const fileStore = useFileStore();
const convImageFiles = computed(() => fileStore.files);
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

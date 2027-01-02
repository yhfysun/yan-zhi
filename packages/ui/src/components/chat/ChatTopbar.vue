<template>
  <div v-if="isMobile" class="chat-topbar mobile-chat-topbar">
    <div class="mobile-chat-primary-row">
      <button class="mobile-chat-icon" type="button" aria-label="打开任务与文件" @click="drawerOpen = true">
        <el-icon :size="19"><Expand /></el-icon>
      </button>
      <button
        type="button"
        class="mobile-chat-title"
        :title="hasWorkspaceDisplay ? `${activeRemoteWorkspace ? '远程目录' : '工作目录'}：${workspaceDisplayDir}` : '未设置工作目录，点击选择'"
        @click="openWorkspaceDirPicker"
      >
        <strong>{{ currentConv?.title || '新任务' }}</strong>
        <small>
          <span v-if="convSpaceName">{{ convSpaceName }}</span>
          <span v-if="hasWorkspaceDisplay">{{ workspaceShort }}</span>
          <span v-if="convCost.costCny > 0">¥{{ fmtCost(convCost.costCny) }}</span>
        </small>
      </button>
      <button class="mobile-chat-icon is-primary" type="button" aria-label="新建任务" @click="startNewChat()">
        <el-icon :size="18"><DocumentAdd /></el-icon>
      </button>
      <button class="mobile-chat-icon" type="button" aria-label="更多" @click="openMobileNavDrawer">
        <el-icon :size="19"><MoreFilled /></el-icon>
      </button>
    </div>
    <!-- 移动端模式切换收口到「指挥台」：对话页顶栏只留指挥台入口 + 会话轨迹，不再放模式切换 -->
    <div class="mobile-chat-mode-row">
      <button class="mobile-chat-cockpit" type="button" aria-label="智能体指挥台" title="智能体指挥台" @click="goMobileCockpit">
        <el-icon :size="15"><Share /></el-icon><span>指挥台</span>
      </button>
      <button v-if="store.currentConvId" class="mobile-chat-traj" type="button" aria-label="会话轨迹" title="会话轨迹" @click="trajDrawerOpen = true">
        <el-icon :size="15"><DataLine /></el-icon><span>轨迹</span>
      </button>
    </div>
  </div>
  <div v-else class="chat-topbar">
    <el-button class="hamburger-btn" text circle @click="drawerOpen = !drawerOpen">
      <el-icon :size="20"><Expand /></el-icon>
    </el-button>
    <!-- 所属空间（2026-10-23 用户要求）：标题前先给一眼归属；悬停看最全信息
         （标题全称 + 空间 + 空间目录 + 当前工作目录） -->
    <span class="conv-head" :title="convHeadTip">
      <span v-if="convSpaceName" class="conv-space-chip">{{ convSpaceName }}</span>
      <span v-if="convSpaceName" class="conv-space-sep">/</span>
      <span class="conv-title-display">{{ currentConv?.title || '新任务' }}</span>
    </span>
    <!-- 工作目录（2026-10-23 用户实报「新任务也要有」）：欢迎页那一行只存在于空会话，
         一开始干活就消失；顶栏跟随整个任务生命周期，新任务也要能一眼看到落点，点击直接换目录。 -->
    <button
      type="button"
      class="conv-dir-chip"
      :class="{ 'is-empty': !hasWorkspaceDisplay }"
      :title="hasWorkspaceDisplay ? `${activeRemoteWorkspace ? '远程目录' : '工作目录'}：${workspaceDisplayDir}` : '未设置工作目录，点击选择一个'"
      @click="openWorkspaceDirPicker"
    >
      <el-icon :size="12"><FolderOpened /></el-icon>
      <span class="conv-dir-path">{{ hasWorkspaceDisplay ? workspaceDisplayDir : '未设置工作目录' }}</span>
    </button>
    <!-- 会话累计花费（2026-10-17 方案 §3.7）：等宽小字，点击展开明细（按模型/按来源）。
         ★ 不加大图标、不加 tip —— 它是"仪表读数"，不是入口。金额读库（切会话/刷新不丢），
           运行中由 task:cost 事件实时刷新。花费为 0 时不占位。 -->
    <el-popover
      v-if="convCost.costCny > 0"
      placement="bottom-start"
      :width="320"
      trigger="click"
      :show-arrow="false"
      popper-class="cost-detail-popover"
    >
      <template #reference>
        <span class="conv-cost" :class="{ 'is-over': convCost.costCny >= convCost.limitCny }">¥{{ fmtCost(convCost.costCny) }}</span>
      </template>
      <div class="cost-detail">
        <div class="cost-detail-head">
          <span>本会话累计花费</span>
          <span class="cost-detail-total">¥{{ fmtCost(convCost.costCny) }}</span>
        </div>
        <div class="cost-detail-limit">提醒档位 ¥{{ fmtCost(convCost.limitCny) }}（到阈值只提醒，任务不会停）</div>
        <div v-if="convCost.byModel.length" class="cost-detail-sec">
          <div class="cost-detail-sec-title">按模型</div>
          <div v-for="m in convCost.byModel" :key="m.label" class="cost-detail-row">
            <span class="cost-detail-label" :title="m.label">{{ m.label }}</span>
            <span class="cost-detail-val">¥{{ fmtCost(m.cny) }}</span>
          </div>
        </div>
        <div v-if="convCost.bySource.length" class="cost-detail-sec">
          <div class="cost-detail-sec-title">按来源</div>
          <div v-for="s in convCost.bySource" :key="s.source" class="cost-detail-row">
            <span class="cost-detail-label">{{ sourceLabel(s.source) }}（{{ s.calls }} 次）</span>
            <span class="cost-detail-val">¥{{ fmtCost(s.cny) }}</span>
          </div>
        </div>
        <div v-if="convCost.unpricedCalls > 0" class="cost-detail-warn">
          另有 {{ convCost.unpricedCalls }} 次调用未配置价格，实际金额可能更高
        </div>
        <div class="cost-detail-note">内置价为参考价（2026-10-17），实际以厂商账单为准</div>
        <!-- 提醒开关（2026-12-31 用户要求）：全局关 = 设置→会话费用预算同一配置的快捷入口；
             本会话静默 = 落库持久，只静默当前会话。两者都不影响记账。 -->
        <div class="cost-detail-actions">
          <el-button size="small" text :disabled="convCost.noticeMuted" @click="onMuteConvCostNotice">本会话不再提醒</el-button>
          <span class="cost-detail-global">
            <span>费用提醒</span>
            <el-switch :model-value="costAlertEnabled" size="small" @change="onToggleCostAlert" />
          </span>
        </div>
      </div>
    </el-popover>
    <el-tooltip content="新建任务" placement="bottom">
      <el-button size="small" circle class="new-chat-btn" @click="startNewChat()" aria-label="新建任务">
        <!-- 用 DocumentAdd（"新建文档"）而非 EditPen：EditPen 已被输入框工具条的
             「新建任务」圆钮占用，两者同屏会撞脸（2026-09-21 实测 2 处重复）。 -->
        <el-icon><DocumentAdd /></el-icon>
      </el-button>
    </el-tooltip>
    <div class="chat-topbar-actions">
      <!-- 模式切换已全部收口到「指挥台」：桌面由 WebTopBar ModeSwitcher 承担，移动端走 /mobile-home，
           顶栏不再重复放 MobileModeSwitch。 -->

      <!-- ★ 移动端隐藏（2026-11-15 用户实报顶栏图标重叠）：上下文栏/文件面板/右侧栏
           视图都是桌面工作区形态的能力（右侧栏本身手机上没有），入口全保留只会在
           窄顶栏挤成一团 —— 全部隐藏，移动端顶栏只留 模式切换 + 新建任务 + 头像。 -->
      <el-tooltip v-if="!isMobile" content="上下文栏" placement="bottom">
        <el-button size="small" circle :type="contextSidebarOpen ? 'primary' : ''" @click="toggleContextSidebar" aria-label="切换上下文栏">
          <!-- 用 DataLine 而非 Grid：Grid 已被右侧面板空态的「数据浏览」占用，
               两者同屏会撞脸（2026-09-21 实测 2 处重复）。 -->
          <el-icon><DataLine /></el-icon>
        </el-button>
      </el-tooltip>

      <!-- ★ 会话轨迹（2026-12-10 对标 DSH；12-11 按两轮实反馈迭代）：
           ① 最初是顶栏一个无文字的圆形小图标 → 用户反馈“找不到入口”；
           ② 改成带「轨迹」文字的按钮 → 用户要的是“在聊天窗口里就地看这条会话的流程”，不是弹抽屉。
           所以桌面端改为顶栏「对话 | 轨迹」页签，正文区随页签整体切换（内嵌视图见 Chat.vue）。 -->
      <div v-if="!isMobile && store.currentConvId" class="chat-view-tabs" role="tablist" aria-label="会话视图">
        <button type="button" role="tab" :class="{ on: trajTab === 'chat' }" :aria-selected="trajTab === 'chat'" @click="trajTab = 'chat'">对话</button>
        <button type="button" role="tab" :class="{ on: trajTab === 'traj' }" :aria-selected="trajTab === 'traj'" @click="trajTab = 'traj'">轨迹</button>
      </div>

      <ChatFilePanel v-if="!isMobile && !activeRemoteWorkspace" />

      <el-dropdown v-if="!isMobile" trigger="click">
        <el-button size="small" circle title="右侧栏视图" aria-label="右侧栏视图">
          <el-icon><Operation /></el-icon>
        </el-button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-if="supportsBrowser" @click="store.openTab({ kind: 'browser', name: '浏览器', url: '' })">
              <el-icon><Monitor /></el-icon><span>浏览器预览</span>
            </el-dropdown-item>
            <el-dropdown-item v-if="researchSources.length" @click="openResearchTab">
              <el-icon><Search /></el-icon><span>本次调研来源（{{ researchSources.length }}）</span>
            </el-dropdown-item>
            <!-- ★ 移动端隐藏（2026-11-15 用户实报）：Git 文件/控制台依赖桌面工作区与右侧栏
                 面板形态，手机上没有这些能力 —— 入口存在但点了没用（或点出空壳），直接不渲染。 -->
            <el-dropdown-item v-if="!isMobile" @click="openGitTab" :disabled="!hasWorkspaceDir || !!activeRemoteWorkspace">
              <el-icon><FolderOpened /></el-icon><span>Git 文件</span>
            </el-dropdown-item>
            <el-dropdown-item v-if="!isMobile" @click="openConsoleTab">
              <!-- 原为 Cpu：与 TabBar「模型」项同图标，下拉展开时同屏撞脸（2026-09-21 实测）。
                   控制台 = 服务端/平台控制台，用 Platform 更贴语义。 -->
              <el-icon><Platform /></el-icon><span>控制台</span>
            </el-dropdown-item>
            <el-dropdown-item divided @click="store.rightPanelOpen = !store.rightPanelOpen">
              <el-icon><Fold v-if="store.rightPanelOpen" /><Expand v-else /></el-icon>
              <span>{{ store.rightPanelOpen ? '收起右侧栏' : '展开右侧栏' }}</span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <el-dropdown v-if="isMobile && authStore.isLoggedIn" trigger="click">
        <span class="mobile-user-avatar" :title="userIdentityTitle(authStore.user)">{{ userAvatarLabel(authStore.user) }}</span>
        <template #dropdown>
          <el-dropdown-menu>
            <div class="user-dropdown-header">
              <span class="user-dropdown-name">
                {{ userDisplayName(authStore.user) }}<template v-if="authStore.user?.displayName && authStore.user?.username && authStore.user.displayName !== authStore.user.username"> · {{ authStore.user.username }}</template>
              </span>
            </div>
            <el-dropdown-item v-if="isNetworkEdition" @click="openFeedbackDialog()">
              <el-icon><Message /></el-icon>
              <span>问题反馈</span>
            </el-dropdown-item>
            <el-dropdown-item divided @click="authStore.logout()">
              <el-icon><SwitchButton /></el-icon>
              <span>退出登录</span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <!-- ★★★ 本机单机端（Capacitor）→ 中性「本机」头像，不给登录入口（2026-09-27）。
           移动端跑内嵌后端、身份恒为 guest（本地自带，非用户登录），与桌面端同一形态；
           此前是无条件 `v-else-if="isMobile"` → 移动端稳定渲染出「登录」死入口。 -->
      <span v-else-if="isMobile && (isLocalClient || authStore.isPersonalEdition)" class="mobile-user-avatar is-local" title="本机">{{ localIdentityInitial }}</span>
      <router-link v-else-if="isMobile && !authStore.isPersonalEdition" to="/login" class="mobile-user-avatar" style="text-decoration:none;font-size:14px">
        <el-icon :size="18"><Avatar /></el-icon>
      </router-link>
    </div>
  </div>

  <!-- 会话轨迹全屏抽屉（仅移动端：手机顶栏放不下「对话 | 轨迹」页签，正文区也没有内嵌空间） -->
  <el-dialog
    v-if="isMobile"
    v-model="trajDrawerOpen"
    fullscreen
    :show-close="false"
    class="traj-dialog"
    modal-class="traj-dialog-overlay"
    append-to-body
  >
    <TrajectoryView v-if="trajDrawerOpen && store.currentConvId" :conversation-id="store.currentConvId" :live="store.streaming" :refresh-signal="trajTick" :streaming-text="trajStreamingText" @back="trajDrawerOpen = false" />
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Expand, FolderOpened, Fold, DataLine, Monitor, Operation, DocumentAdd, SwitchButton, Avatar, Platform, MoreFilled, Search, Share, Message } from '@element-plus/icons-vue';
import TrajectoryView from '../../views/TrajectoryView.vue';
import { useTrajectoryBridge } from '../../composables/trajectoryBridge';
import { useChat } from '../../composables/chat/useChat';
import { openMobileNavDrawer } from '../../composables/useMobileNavDrawer';
import { openFeedbackDialog } from '../../composables/useFeedbackDialog';
import { useNetworkEdition } from '../../composables/useNetworkEdition';
import { usePlatform } from '../../composables/usePlatform';
import { useSettingsStore } from '../../stores/settings';
import { useSpaceStore } from '../../stores/space';
import { isLocalClient } from '../../api/client';
import ChatFilePanel from './ChatFilePanel.vue';
import { userAvatarLabel, userDisplayName, userIdentityTitle } from '../../utils/userIdentity';

const router = useRouter();
function goMobileCockpit(): void {
  void router.push('/mobile-home').catch(() => {});
}

const {
  drawerOpen, currentConv, store, isMobile, authStore,
  contextSidebarOpen, toggleContextSidebar,
  startNewChat, costStore,
  workspaceDisplayDir, hasWorkspaceDisplay, hasWorkspaceDir, activeRemoteWorkspace, openWorkspaceDirPicker,
  researchSources, openResearchTab,
} = useChat();

const settingsStore = useSettingsStore();
const spaceStore = useSpaceStore();
const { isNetworkEdition } = useNetworkEdition();
// 轨迹接线（内嵌页签 + 移动抽屉共用）见 composables/trajectoryBridge.ts
const { trajTab, trajDrawerOpen, trajTick, streamingText: trajStreamingText } = useTrajectoryBridge();
// 所属空间（2026-10-23）：只读展示，空间列表一般侧栏已加载；为空时这里补一次
const convSpace = computed(() => {
  const id = currentConv.value?.spaceId;
  if (!id) return null;
  return spaceStore.spaces.find((s) => s.id === id) || null;
});
const convSpaceName = computed(() => convSpace.value?.name || '');
const workspaceShort = computed(() => {
  if (activeRemoteWorkspace.value) {
    const parts = activeRemoteWorkspace.value.rootPath.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
    return `${activeRemoteWorkspace.value.platform}:${parts[parts.length - 1] || activeRemoteWorkspace.value.rootPath}`;
  }
  const value = workspaceDisplayDir.value.replace(/[\\/]+$/, '');
  if (!value) return '';
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts.slice(-2).join('/');
});
// 悬停给最全信息：标题全称（标题本身会省略号）+ 空间 + 空间目录 + 当前工作目录
const convHeadTip = computed(() => {
  const lines = [`标题：${currentConv.value?.title || '新任务'}`];
  if (convSpaceName.value) {
    const dir = convSpace.value?.dirPath;
    lines.push(`所属空间：${convSpaceName.value}${dir ? `\n空间目录：${dir}` : ''}`);
  }
  if (activeRemoteWorkspace.value) {
    lines.push(`远程任务目录：${activeRemoteWorkspace.value.platform} · ${activeRemoteWorkspace.value.rootPath}`);
  } else {
    const ws = settingsStore.settings.workspaceDir;
    if (ws) lines.push(`当前工作目录：${ws}`);
  }
  return lines.join('\n');
});
onMounted(() => {
  if (!spaceStore.spaces.length) void spaceStore.loadSpaces().catch(() => { /* 拉不到就不显示标签 */ });
});
// E12: 移动端不支持内置浏览器——隐藏「浏览器预览」下拉入口
const { supportsBrowser } = usePlatform();

/** 本会话累计花费（等宽小字的数据源；0 时不渲染） */
const convCost = computed(() => costStore.usageOf(currentConv.value?.id));

/** 金额格式：<1 显示 4 位（小额很常见，否则 ¥0.0032 会显示成 ¥0.00），≥1 显示 2 位 */
function fmtCost(n: number): string {
  const v = Number(n) || 0;
  return v < 1 ? v.toFixed(4) : v.toFixed(2);
}

// ── 提醒开关（2026-12-31 用户要求）────────────────────────────────────────────
// budget 可能为 null（应用启动后没进过设置页）⇒ 弹层打开时补拉一次，开关才不会显示错态。
const costAlertEnabled = computed(() => costStore.budget?.enabled !== false);
onMounted(() => { if (!costStore.budget) void costStore.loadBudget().catch(() => { /* 拉不到按默认态显示 */ }); });

/** 全局开关：只改 enabled 一个字段（后端 sanitize 对缺省字段回落现值，不会覆盖其他配置） */
async function onToggleCostAlert(v: any) {
  const ok = await costStore.saveBudget({ enabled: v === true });
  if (!ok) ElMessage.warning('保存失败，请到 设置 → 会话费用预算 里改');
}

/** 本会话静默：落库持久，只影响当前会话（记账照旧） */
async function onMuteConvCostNotice() {
  const ok = await costStore.muteNotice(currentConv.value?.id || '');
  if (!ok) ElMessage.warning('关闭提醒失败，请稍后再试');
}

/** 调用来源的中文名（与后端 source 口径一致） */
const SOURCE_LABELS: Record<string, string> = {
  main: '主对话', sub_agent: '子智能体', summary: '进展总结', judge: '自评/判断', probe: '连通性测试', gateway: '本地网关',
};
function sourceLabel(s: string): string {
  return SOURCE_LABELS[s] || s;
}

/** 本机身份首字母（本机单机端的中性头像，不暴露 guest 这个内部身份） */
const localIdentityInitial = computed(() => '本');

// 「代码模式」圆形按钮已删（决策 1）：进入开发模式统一走顶栏模式下拉。

// 模式切换统一走主顶栏 ModeSwitcher，此处不再保留重复入口

function openGitTab() {
  const dir = settingsStore.settings.workspaceDir || '';
  const repoName = dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'Git';
  store.openTab({ kind: 'git', name: repoName, repoPath: dir });
}

function openConsoleTab() {
  store.openTab({ kind: 'console', name: '控制台' });
}
</script>

<style scoped>
/* 会话视图页签「对话 | 轨迹」：内嵌在聊天窗口里就地切换（不是弹层） */
.chat-view-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 28px;
  padding: 2px;
  border-radius: 999px;
  background: var(--el-fill-color-light, rgba(0, 0, 0, .05));
  flex: none;
}
.chat-view-tabs button {
  border: 0;
  background: transparent;
  height: 24px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: .3px;
  line-height: 1;
  color: var(--color-text-secondary);
  cursor: pointer;
  transition: color .15s ease, background .15s ease, box-shadow .15s ease;
}
.chat-view-tabs button:hover { color: var(--color-text); }
.chat-view-tabs button.on {
  background: var(--color-primary);
  color: #fff;
  box-shadow: 0 1px 4px rgba(124, 58, 237, .32);
}
[data-theme="dark"] .chat-view-tabs { background: rgba(255, 255, 255, .07); }
.mobile-chat-topbar {
  display: flex;
  min-height: 0;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  padding: 4px 8px 6px;
}

.mobile-chat-primary-row,
.mobile-chat-mode-row {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}

.mobile-chat-mode-row {
  padding: 0 2px;
}

.mobile-chat-icon {
  display: grid;
  width: 44px;
  height: 44px;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: 13px;
  background: transparent;
  color: var(--color-text-secondary);
}

.mobile-chat-icon:active {
  background: var(--color-surface-hover);
}

.mobile-chat-icon.is-primary {
  color: var(--color-primary);
}

.mobile-chat-cockpit,
.mobile-chat-traj {
  display: inline-flex;
  min-width: 0;
  height: 32px;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
}
.mobile-chat-cockpit {
  border-color: color-mix(in srgb, var(--color-primary) 28%, transparent);
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
  color: var(--color-primary);
}

.mobile-chat-cockpit:active,
.mobile-chat-traj:active {
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.mobile-chat-title {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 2px;
  min-height: 44px;
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: var(--color-text);
  text-align: left;
}

.mobile-chat-title strong,
.mobile-chat-title small {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-chat-title strong {
  font-size: 15px;
  line-height: 1.3;
}

.mobile-chat-title small {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--color-text-tertiary);
  font-size: 10.5px;
}

.mobile-chat-title small span {
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-chat-mode-row :deep(.workspace-lead-switch) {
  width: 56px;
  min-width: 56px;
  height: 44px;
  flex: 0 0 auto;
  margin-left: auto;
}

/* 320px 一代小屏压缩第二行控件，不再隐藏会话标题。 */
@media (max-width: 360px) {
  .mobile-chat-topbar {
    gap: 4px;
    padding-inline: 6px;
  }

  .mobile-chat-primary-row,
  .mobile-chat-mode-row {
    gap: 4px;
  }

  :deep(.mode-pill) {
    padding: 0 7px;
    gap: 2px;
  }

  :deep(.mode-pill-text) {
    font-size: 12px;
    max-width: 54px;
  }

  .mobile-chat-traj {
    padding: 0 6px;
  }
}

.new-chat-btn {
  flex-shrink: 0;
  margin-left: 6px;
}

/* 工作目录：与空间标签同层级的弱化标签，长路径省略；点击打开目录选择对话框 */
.conv-dir-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 280px;
  padding: 2px 8px;
  border: 1px solid var(--el-border-color-lighter, #e5e7eb);
  border-radius: 999px;
  background: transparent;
  color: var(--el-text-color-secondary, #64748b);
  font-size: 12px;
  cursor: pointer;
}
.conv-dir-chip:hover {
  border-color: var(--el-color-primary-light-5, #a78bfa);
  color: var(--el-color-primary, #7c3aed);
}
.conv-dir-chip.is-empty { border-style: dashed; }
.conv-dir-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--el-font-family-mono, ui-monospace, monospace);
}

/* 移动端顶栏按钮多：目录只留一个短片段，别把标题挤掉 */
@media (max-width: 767px) {
  .conv-dir-chip { max-width: 120px; }
}

/* 会话累计花费：等宽小字（仪表读数，不是入口） */
.conv-cost {
  flex-shrink: 0;
  margin-left: 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1;
  opacity: 0.72;
  cursor: pointer;
  user-select: none;
}
.conv-cost:hover { opacity: 1; }
.conv-cost.is-over { color: var(--el-color-warning); opacity: 1; }

/* 花费明细弹层（el-popover 内容虽是 Teleport，但 Vue3 下仍带本组件的 scoped 属性） */
.cost-detail { font-size: 12px; line-height: 1.6; }
.cost-detail-head { display: flex; justify-content: space-between; font-weight: 600; }
.cost-detail-total { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.cost-detail-limit { margin-top: 2px; color: var(--el-text-color-secondary, #909399); }
.cost-detail-sec { margin-top: 10px; }
.cost-detail-sec-title { font-weight: 600; margin-bottom: 2px; }
.cost-detail-row { display: flex; justify-content: space-between; gap: 12px; }
.cost-detail-label {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--el-text-color-regular, #cfd3dc);
}
.cost-detail-val { flex-shrink: 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.cost-detail-warn { margin-top: 10px; color: var(--el-color-warning); }
.cost-detail-note { margin-top: 8px; color: var(--el-text-color-secondary, #909399); }
.cost-detail-actions {
  display: flex; justify-content: space-between; align-items: center;
  margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--el-border-color-lighter, rgba(255, 255, 255, .08));
}
.cost-detail-global {
  display: inline-flex; align-items: center; gap: 6px;
  color: var(--el-text-color-secondary, #909399);
}
</style>

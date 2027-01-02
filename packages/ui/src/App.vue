<template>
  <div class="app-shell" data-yz-id="app-shell" :data-mode="activeMode" :class="{ 'platform-desktop': isDesktop, 'platform-web': isWeb, 'platform-mobile': mobileShellAsRoot, 'nav-collapsed': collapsed, 'is-electron': isElectron, 'is-bare': isBareRoute, 'has-statusbar': showStatusBar, 'is-learning': activeMode === 'learning', 'is-mobile-settings-child': isMobileSettingsChild }">

    <!-- 独立子窗口（如差异窗口）：不套任何应用外壳，整窗交由页面自绘标题栏 -->
    <template v-if="isBareRoute">
      <main class="main-content full">
        <router-view />
      </main>
    </template>

    <!-- 首次启动三步引导（总方案 §六，批次 6）：非 bare 路由且未完成过引导才显示 -->
    <OnboardingGuide v-if="onboardingVisible" @done="onboardingVisible = false" />

    <!-- 内容区域 -->
    <div v-else class="app-body">
      <!-- 自定义布局对话框：不占顶栏按钮，由「更多 → 自定义侧栏布局」事件唤起 -->
      <LayoutControl />
      <template v-if="$route.name === 'login' || $route.name === 'license'">
        <main class="main-content full">
          <router-view />
        </main>
      </template>

      <template v-else>
        <!-- 插件提供的自定义布局：router-view 作为默认 slot 注入 -->
        <component v-if="pluginLayoutLoader" :is="pluginLayoutLoader">
          <router-view />
        </component>

        <!-- 内置默认布局 -->
        <template v-else>
        <!-- Capacitor 与 Web 手机视口共用同一套移动壳。桌面 Electron 的窄窗口仍保留
             桌面标题栏和紧凑 dock，避免把桌面工作流误切成手机交互。 -->
        <SideNav v-if="mobileShellAsRoot" />
        <!-- Mobile TopBar —— Capacitor 与 Web 手机视口渲染；宽屏 Web/桌面由外层导航接管。

             ★ 移动端顶栏只承担两件事（主导航已下移到 TabBar，见 SideNav 的 .tab-bar）：
               ① 定位：当前会话标题（chat）或页面名（其它页）
               ② 身份：主题切换 + 头像/登录（低频但必须有出口）
             原先还放着「首页/浏览器/消息/更多」横排导航 —— 那是把桌面顶栏照搬过来，
             竖屏下既挤又和 TabBar 语义重复。
             （对话页的搜索在会话列表抽屉里，不在此重复造一个入口。） -->
        <header
          v-if="mobileShellAsRoot && isMobileSettingsChild && !route.meta?.mobileOwnHeader"
          class="mobile-topbar mobile-settings-child-topbar"
        >
          <button class="mobile-icon-btn" type="button" aria-label="返回设置" @click="backToSettings">
            <el-icon :size="19"><ArrowLeft /></el-icon>
          </button>
          <span class="mobile-topbar-title">{{ pageTitle }}</span>
        </header>
        <!-- 2026-11-21 用户要求：笔记/学习/资讯页顶栏整行不渲染（「本」/「更多」按钮删除后
             只剩标题占一行空高度）。这几页没有顶栏级操作，内容区直接从状态栏下开始
             （.no-shell-topbar 让位规则只保留 safe-area）。聊天页有自己的 chat-topbar，
             模式页（工作等）顶栏仍保留模式切换与身份位。 -->
        <header
          v-else-if="mobileShellAsRoot && route.name !== 'chat' && !isShellPage && !isMobileSettingsChild && !hidesMobileWorkspaceControls"
          class="mobile-topbar"
          :class="{ 'has-workspace-controls': showMobileModeControls }"
        >
          <MobileModeSwitch v-if="showMobileModeControls" />
          <span class="mobile-topbar-title">{{ pageTitle }}</span>
          <div class="mobile-topbar-actions">
            <WorkspaceModeSwitch v-if="showMobileModeControls" />
            <WellbeingBell />
            <span v-if="authStore.isLoggedIn" class="mobile-user-avatar" :title="userIdentityTitle(authStore.user)">
              {{ userAvatarLabel(authStore.user) }}
            </span>
            <button v-else-if="!isLocalClient && !authStore.isPersonalEdition" class="mobile-user-avatar" type="button" aria-label="登录" @click="$router.push('/login')">登</button>
            <!-- 2026-11-21 用户要求：本地模式身份位「本」与「更多」按钮删除 —— 底部 TabBar 的
                 「我的」直达 /settings（含设置），抽屉里的入口全部可以从「我的」到达，
                 这两个常驻按钮只占空间没有独立价值（聊天页 ChatTopbar 的「更多」保留）。 -->
          </div>
        </header>
        <main data-yz-id="app-main-content" class="main-content" :class="{ 'is-chat': route.name === 'chat', 'no-shell-topbar': isShellPage || hidesMobileWorkspaceControls || hasMobileOwnHeader, 'is-office-ai-shell': officeAiShellActive }">
          <router-view v-slot="{ Component }">
            <!-- ★★ 2026-10-16 页面切换**不再用 `<transition>`**（用户实报「切模式黑屏、无任何报错」
                 ＋「切换有点慢」）。原因：`mode="out-in"` 把"旧视图可以退场了"这件事交给 Vue 的
                 过渡状态机，而那个状态机要靠完成回调推进 —— 实测**离开运维台那一次**回调会不跑
                 （`state.isLeaving` 永远为 true），内容区就只剩一个占位注释：旧视图已经摘掉、
                 新视图永远不来，页面一片空白且不抛任何异常。给 `:duration` 也没救回来
                 （那个回调是状态机内部的，不是 transitionend 那一层）。
                 改用最朴素的做法：`<component>` 直接渲染 + 一条**纯 CSS 逐帧动画**
                 （见 .main-content > * 的 yz-page-in）。切换时旧视图与新视图在**同一帧**里
                 换掉，没有"等谁"的环节，也就没有能停住的中间态；顺带比 out-in 少了
                 110ms 的串行 leave，切换更快。
                 :key="viewKey" 仍留着 —— 它是看门狗唯一的修复手段（内容区空了就重挂一次）。 -->
            <div
              v-if="officeAiShellActive"
              class="office-ai-shell"
              :class="{ 'sidebar-collapsed': officeAiSidebarCollapsed }"
              :style="{ '--office-ai-sidebar-w': officeAiSidebarR.width.value + 'px' }"
            >
              <OfficeAiSidebar v-if="!officeAiSidebarCollapsed" />
              <div
                v-if="!officeAiSidebarCollapsed"
                class="office-ai-sidebar-resize"
                :class="{ dragging: officeAiSidebarR.dragging.value }"
                role="separator"
                aria-label="调整办公 AI 侧栏宽度"
                aria-orientation="vertical"
                @mousedown="officeAiSidebarR.startDrag($event, 'left')"
              ></div>
              <div class="office-ai-route">
                <component :is="Component" :key="viewKey" />
              </div>
            </div>
            <component :is="Component" v-else :key="viewKey" />
          </router-view>
        </main>
        </template>
      </template>
    </div>

    <!-- 底部状态栏（2026-10-31）：桌面/web 常驻；移动端由 TabBar 占位，bare 子窗口不挂。
         开发模式工作台自带状态栏（Git 状态 / 就绪 / 光标），这里不再叠第二条。 -->
    <AppStatusBar v-if="showStatusBar" />

    <!-- 独立子窗口：无应用抽屉（设置浮层属于主窗口的导航体验） -->
    <SettingsDrawer v-if="!isShelllessRoute" />
    <FeedbackDialog v-if="!isShelllessRoute && isNetworkEdition" />
    <DesignerEyeOverlay v-if="!isShelllessRoute" />
    <WellbeingMonitor v-if="!isShelllessRoute" />

    <!-- 桌面设置统一使用 /settings 独立页。旧 SettingsDialog 已移除，禁止恢复第二套设置布局。 -->

    <!-- 移动端更多抽屉：由移动顶栏右侧按钮打开，桌面端永不展开 -->
    <MobileNavDrawer v-if="!isShelllessRoute" v-model="mobileNavDrawerOpen" />

    <!-- 远程控制被控端伴生（remote-control 插件）：配对确认弹窗 + WebRTC 采集应答。
         bare 路由（控制端页 /remote 本身、独立子窗口）不挂载；但手机被控端的 /remote 页
         同时承载「被连·本机」协助码/锁屏密码，必须保持被控信令在线，故手机端例外挂载。 -->
    <!-- 远控外壳随 remote-control 插件进包（选择集驱动）；未选该插件时这个节点根本不存在 -->
    <component :is="RcShellHost" v-if="showRcShellHost && RcShellHost" />

    <!-- 智能体首次下载：必须先由应用内弹窗确认目录，不能直接弹系统目录框。 -->
    <el-dialog
      v-model="browserDownloadPromptOpen"
      title="设置浏览器下载目录"
      width="460px"
      append-to-body
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      :show-close="false"
    >
      <div class="browser-download-prompt">
        <p>
          智能体正在下载
          <strong v-if="browserDownloadPrompt?.filename">{{ browserDownloadPrompt.filename }}</strong>
          <span v-else>文件</span>
          。确认目录后，后续浏览器下载会直接保存到该目录，不再打开系统目录窗口。
        </p>
        <div class="browser-download-path">{{ browserDownloadPrompt?.suggestedDir || '正在准备默认目录…' }}</div>
        <p class="browser-download-hint">选择“暂不设置”时，本次先保存到默认目录，且本会话不再重复询问。</p>
      </div>
      <template #footer>
        <el-button :disabled="browserDownloadPromptBusy" @click="cancelBrowserDownloadPrompt">暂不设置</el-button>
        <el-button :disabled="browserDownloadPromptBusy" @click="chooseOtherBrowserDownloadDir">选择其他目录</el-button>
        <el-button type="primary" :loading="browserDownloadPromptBusy" @click="acceptBrowserDownloadDir">使用此目录</el-button>
      </template>
    </el-dialog>

    <!-- 移动端冷启动等待层（2026-10-25）：内嵌 Node 后端就绪前路由守卫挂起（license.init
         里的 waitForBackend 最多 30s），首屏此前是**纯白**——用户会以为应用坏了
         （真机实测反馈「要等后端启动还是干嘛？」）。用可读的等待提示替代白屏：
         仅 Capacitor 壳渲染，路由就绪（无论落在哪个页）即消失。 -->
    <div v-if="isMobilePlatform && !appBooted" class="yz-boot-splash">
      <div class="yz-boot-card">
        <div class="yz-boot-logo">言</div>
        <div class="yz-boot-title">加载中…</div>
      </div>
    </div>

    <!-- 应用级浏览器运行时：必须挂在路由视图之外。
         切菜单会卸载 Chat/ChatPreviewPane；若 <webview> 跟着卸载，后台任务虽然还在
         WebSocket/服务端继续跑，但下一次 browser_* 动作已经没有 guest 可操作。
         这里保持宿主常驻，右栏只负责把占位矩形同步过来。隐藏态用透明而非
         display:none，保证 Chromium 仍保留页面执行上下文。 -->
    <div
      v-if="isElectron && !isShelllessRoute && appBrowserRuntimeMounted"
      class="app-browser-runtime"
      :class="{
        'is-visible': appBrowserRuntimeVisible,
        'is-expanded': appBrowserRuntimeExpanded,
      }"
      :style="appBrowserRuntimeStyle"
    >
      <BrowserPanel :scope="'preview'" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { ElMessage } from 'element-plus';
import OnboardingGuide from './components/common/OnboardingGuide.vue';
import LayoutControl from './components/shell/LayoutControl.vue';
import { isOnboardingDone } from './utils/onboarding';
import { installOverlayScrollbar } from './utils/overlayScrollbar';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft } from '@element-plus/icons-vue';
import AppStatusBar from './components/AppStatusBar.vue';
import { activeMode } from './stores/mode';
import { clearWorkbenchContext } from './stores/workbenchContext';
import { isRcMobileHostSupported } from './native/rc-host';
import { officeAiSidebarCollapsed } from './stores/officeWorkbench';
import { useAuthStore } from './stores/auth';
import { useSettingsStore } from './stores/settings';
import { usePluginStore } from './stores/plugin';
import SideNav from './components/SideNav.vue';
import MobileModeSwitch from './components/MobileModeSwitch.vue';
import { SHELL_VIEW_LOADERS } from './generated/build-modes';
import { syncPluginRoutes } from './router';
import { resolvePluginComponent } from './plugin-component-registry';
import { MODE_VIEW_LOADERS } from './generated/build-modes';
import { useLicenseStore } from './stores/license';
import { usePlatformStore } from './stores/platform';
import { waitForBackend } from './api/backend-ready';
import { getEffectiveServerBase, getLicenseCode, getToken, isLocalClient } from './api/client';

import { useMobileShell } from './composables/useMobileShell';
import { useNetworkEdition } from './composables/useNetworkEdition';
import { usePlatform } from './composables/usePlatform';
import { useSidebarState } from './composables/useSidebarState';
import { useResizable } from './composables/useResizable';
import { mobileNavDrawerOpen } from './composables/useMobileNavDrawer';
import { installNativeContextMenu } from './composables/useNativeContextMenu';
import WorkspaceModeSwitch from './components/workbench/WorkspaceModeSwitch.vue';
import { syncPluginWindowHotkeys } from './composables/pluginWindowHotkeys';
import { installSelectAllScope } from './utils/selectAllScope';
import { isModeWindow, isConvWindow, convIdOfWindow, modeKeyOfRoute } from './utils/modeWindow';
import * as modeModule from './stores/mode';
import { pluginModeMeta } from './stores/mode';
import { resolveModeAgentId, resolveAllowedModeAgentId, resolveModeAgentIdByMode } from './utils/modeAgent';
import { userAvatarLabel, userIdentityTitle } from './utils/userIdentity';
import { recordModeTransition } from './stores/modeTransitions';
import { usePetBridge } from './composables/usePetBridge';
import { useChatStore } from './stores/chat';
import { useAgentStore } from './stores/agent';
import { useCodeStore } from './stores/code';
import { useBrowserRuntimeStore } from './stores/browser-runtime';
import WellbeingMonitor from './components/wellbeing/WellbeingMonitor.vue';
import WellbeingBell from './components/wellbeing/WellbeingBell.vue';

// 首屏只挂外壳；这些体量较大的面板在真正使用或组件异步加载时再进入模块图。
const OfficeAiSidebar = defineAsyncComponent(() => import('./components/office/OfficeAiSidebar.vue'));
const SettingsDrawer = defineAsyncComponent(() => import('./components/SettingsDrawer.vue'));
const FeedbackDialog = defineAsyncComponent(() => import('./components/FeedbackDialog.vue'));
const MobileNavDrawer = defineAsyncComponent(() => import('./components/MobileNavDrawer.vue'));
const BrowserPanel = defineAsyncComponent(() => import('./components/BrowserPanel.vue'));
const DesignerEyeOverlay = defineAsyncComponent(() => import('./components/self-evolution/DesignerEyeOverlay.vue'));

type ChatComposable = ReturnType<(typeof import('./composables/chat/useChat'))['useChat']>;
let chatComposablePromise: Promise<ChatComposable> | null = null;
function getChatComposable(): Promise<ChatComposable> {
  chatComposablePromise ||= import('./composables/chat/useChat').then((mod) => mod.useChat());
  return chatComposablePromise;
}

const route = useRoute();
// router 提到 setup 顶层取一次（useRouter 内部是 inject，onMounted 回调里再调会拿 undefined）
const appRouter = useRouter();
const authStore = useAuthStore();
const { isNetworkEdition } = useNetworkEdition();
const settingsStore = useSettingsStore();
settingsStore.applyDarkMode(settingsStore.settings.darkMode);
// 低内存模式（B5）：启动即应用（与 applyDarkMode 同点位）—— 设置从磁盘读回是异步的，
// 但本地缓存里的值此刻已可用；load() 完成后 settings.ts 内还会再应用一次（幂等）。
settingsStore.applyLiteMode(settingsStore.settings.liteMode);
const pluginStore = usePluginStore();
/** 「是否按移动交互渲染」：视口窄或 Capacitor。 */
const isMobile = useMobileShell();
const { isDesktop, isWeb, isMobile: isMobilePlatform } = usePlatform();
const { collapsed } = useSidebarState();

/**
 * 是否由共享壳自己画移动顶栏、底部 TabBar 和单列内容区。
 * Web 手机视口直接复用 Capacitor 壳；宽屏 Web 仍由 apps/web 的 WebTopBar 接管。
 * Electron 保持桌面交互，不受浏览器窄屏策略影响。
 */
const mobileShellAsRoot = computed(() => (
  isMobilePlatform || (isWeb && isMobile.value)
));
const officeAiShellActive = computed(() => (
  !mobileShellAsRoot.value
  && activeMode.value === 'office'
  && ['/chat', '/scheduled-tasks', '/publish-queue', '/pet-settings'].includes(route.path)
));
const officeAiSidebarR = useResizable('office_ai_sidebar', 268, 232, 440);

// Electron 桌面端检测：由主进程通过 preload 注入 window.electronAPI.isElectron
const isElectron = typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;

/**
 * 独立子窗口路由（meta.bare）：不套应用外壳。
 * 用于桌面端开真窗口承载 diff 等重视图 —— 子窗口自己画标题栏与窗口控制，
 * 若再套一层 SideNav / 顶栏就会出现「窗口里还有一整套应用导航」的错位。
 */
const isBareRoute = computed(() => route.meta?.bare === true);
/** 首次启动引导可见性：bare 路由与已完成过引导的会话不再弹出（启动时判定一次） */
const onboardingVisible = !isBareRoute.value && !isOnboardingDone();
/** 企业登录/初始化使用完整品牌页：不挂应用状态栏、设置/反馈/设计器等外壳浮层。 */
const isAuthRoute = computed(() => route.name === 'login' || route.name === 'setup');
const isShelllessRoute = computed(() => isBareRoute.value || isAuthRoute.value);
/** 全局状态栏显隐（2026-12-16 统一）：所有模式共用同一条 AppStatusBar —— dev 不再另起 CodeStatusBar，
 *  其专属信息（项目切换 / git 分支）作为 AppStatusBar 的 dev 追加段呈现。这样时间、轮步、token、
 *  上下文、模型各模式一致，不会再出现「dev 底部没时间没 token」的不同步。 */
const showStatusBar = computed(() =>
  !isShelllessRoute.value && !mobileShellAsRoot.value,
);

/**
 * 远程控制外壳组件（被控端悬浮/接管层）。
 * 来源是**打包期生成表**：未选 remote-control 插件的包，这一段是 undefined ——
 * 既不渲染、也不会把 RemoteControlHost 的 chunk 带进产物（verify-plugin-prune 断言）。
 * 手机被控端（注册了原生 ScreenHost 桥）换用 hostMobile 槽（RcMobileHost.vue），
 * 桌面 / Web 走原 host 槽，行为不变。
 */
const rcShellLoader = isRcMobileHostSupported()
  ? SHELL_VIEW_LOADERS['remote-control']?.hostMobile
  : SHELL_VIEW_LOADERS['remote-control']?.host;
const RcShellHost = rcShellLoader
  ? defineAsyncComponent(rcShellLoader as () => Promise<never>)
  : null;
/**
 * 手机被控端在 /remote 页（bare 路由）也要挂被控信令：移动端的「远程控制 → 被连·本机」
 * 页要显示协助码/换码/锁屏密码，若按 bare 路由卸载，被控端一打开这页就离线、协助码消失。
 * 桌面端 /remote 是控制端独立窗口，仍不挂被控端伴生。
 */
const showRcShellHost = computed(() => {
  if (!RcShellHost) return false;
  if (!isShelllessRoute.value) return true;
  return route.name === 'remote' && isRcMobileHostSupported();
});

// 宠物伴星：把任务状态推给独立宠物窗（宠物窗自己加载 App.vue，内部会跳过）
usePetBridge();

// 剪贴板 / 截图 OCR 交给 AI（2026-10-29）：主进程把请求发给主窗口，这里先收下并切到会话页，
// 由 ChatInputArea 消费（window.__yzClipAi + yz:clip-ai 事件，见其 consumeClipAiRequest）。
// 面板小窗也用 App.vue，但主进程只发给主窗口，不会重复消费。
if (typeof window !== 'undefined') {
  const clipApi = (window as any).electronAPI?.clipboardPanel;
  if (clipApi?.onAiRequest) {
    clipApi.onAiRequest((payload: any) => {
      if (!payload || !payload.prompt) return;
      const req = {
        action: String(payload.action || 'ai'),
        label: String(payload.label || 'AI 处理'),
        prompt: String(payload.prompt),
        autosend: payload.autosend !== false,
      };
      (window as any).__yzClipAi = req;
      window.dispatchEvent(new Event('yz:clip-ai'));
      if (!route.path.startsWith('/chat')) void useRouter().push('/chat');
    });
  }
}

/**
 * 冷启动就绪位（2026-10-25）：路由首次导航完成前，路由守卫在 license.init 里等内嵌
 * 后端（waitForBackend，最多 30s）—— 这段窗口整个页面是未挂载的白屏。appBooted
 * 驱动 yz-boot-splash（仅移动端渲染）：给等待一个可见的形态，而不是"应用坏了"。
 * router.isReady() 在**无论落到哪个页**（chat/license 均可）后 resolve。
 */
const appBooted = ref(false);
void useRouter().isReady().then(() => { appBooted.value = true; });

/** Task 11.2：meta.mobilePageShell 路由（如 /settings 示范页）用页面自带四段式骨架——
 *  壳顶栏隐藏、.main-content 顶部不再让位 44px（见 .no-shell-topbar）。桌面端不受影响。 */
const isShellPage = computed(() => route.meta?.mobilePageShell === true);
/** 从移动设置进入的管理页：使用设置子页顶栏，不能继续显示当前业务模式切换。 */
const isMobileSettingsChild = computed(() => route.meta?.mobileSettingsChild === true);
/** 自带 MobilePageShell 页头的设置子页（手机操作 / 剪贴板 / 互传 / 通知同步）：不再叠全局顶栏与顶部留白 */
const hasMobileOwnHeader = computed(() => route.meta?.mobileOwnHeader === true);
/** 效率、资讯/舆情与学习是完整内容页，自带页头，不再叠一层全局顶栏。 */
const hidesMobileWorkspaceControls = computed(
  () => route.name === 'efficiency'
    || route.name === 'notes'
    || route.name === 'news'
    || route.name === 'sentiment'
    || route.path.startsWith('/learning'),
);

/** 独立工具页只显示页面标题；工作模式切换仅在真正的工作台模式页出现。 */
const MOBILE_TITLE_ONLY_ROUTES = new Set([
  '/scheduled-tasks', '/task-board', '/publish-queue', '/contacts', '/mail',
  '/phone-use', '/clip-sync', '/multi-device', '/transfer', '/transfer-mobile', '/notif-sync',
  '/knowledge', '/models', '/tools', '/skills', '/page-assets', '/agents', '/browser', '/memory', '/plugins',
]);
const showMobileModeControls = computed(() => {
  if (!mobileShellAsRoot.value || hidesMobileWorkspaceControls.value || isShellPage.value || isMobileSettingsChild.value) {
    return false;
  }
  if (route.path.startsWith('/admin/') || MOBILE_TITLE_ONLY_ROUTES.has(route.path)) return false;
  return route.path === '/office' || modeKeyOfRoute(route.path) !== null;
});

function backToSettings(): void {
  const group = typeof route.query.group === 'string' ? route.query.group : '';
  void appRouter.replace({
    path: '/settings',
    query: group ? { group } : {},
  }).catch(() => {});
}

/** 当前插件布局组件（懒加载函数）；null 表示用内置默认布局 */
const pluginLayoutLoader = shallowRef<(() => Promise<unknown>) | null>(null);
function resolvePluginLayout() {
  const id = settingsStore.settings.layout;
  if (id === 'default') { pluginLayoutLoader.value = null; return; }
  const def = pluginStore.layouts.find((l) => l.id === id);
  pluginLayoutLoader.value = def ? (resolvePluginComponent(def.component) ?? null) : null;
}

// ===== 页面切换：看门狗（2026-10-16）=====
//
// 事故复盘（用户实报「重启后切到运维模式再切别的模式黑屏，控制台一条错都没有」）：
//   那时路由视图是套在 `<transition mode="out-in">` 里的，而它要靠**完成回调**推进状态机
//   （enter-from 等 nextFrame 摘掉、旧视图等 leave 结束才换新视图）。这个回调一旦没跑到，
//   `state.isLeaving` 就永远是 true：`.main-content` 里只剩一个占位注释 ——
//   **旧视图已摘掉、新视图永远不来，页面永久空白**，而且不抛任何异常（过渡只是不推进）。
//   实测两处都能真出现：页面不可见时 Chromium 直接掐掉动画帧（requestAnimationFrame
//   实测完全不触发）；以及**离开运维台**那一次（切 `/ops` → `/code`、`/home` 都中过）。
//
// 处置分两层：
//   ① **根因层**：页面切换不再走 `<transition>`，改成纯 CSS 动画（见 router-view 与
//      .main-content > * 两处注释）—— 没有"等回调"这个环节，就没有能停住的中间态。
//      这一层同时也是"切换更快"：少了 out-in 串行的 110ms leave。
//   ② **兜底层**：本看门狗不看时序地检查「路由说我们在某个页面上、内容区却一个元素都没有」，
//      持续超过一次心跳就强制重挂当前视图。任何成因（含我没排查到的）都被它兜住 ——
//      用户报的痛点是"黑屏且无任何报错"，那就必须有一个不依赖具体成因的兜底，
//      而且它在动手时会在控制台留一行自足的线索。
const viewKey = ref(0);
/** 唯一的修复手段：把当前视图整棵重挂一次（见 ensureContentRendered）。 */
function forceRemountCurrentView() {
  viewKey.value += 1;
}

/** 「路由说我们在某个页面上，内容区却一个元素都没有」——只剩占位注释的空白。
 *
 *  ★ 2026-10-16 起，这个函数的存在意义是**兜底而非主力**：页面切换已从 `<transition>`
 *    换成纯 CSS 动画（见 router-view 处注释），那种"旧视图摘掉、新视图永远不来"的
 *    永久空白从机制上不该再出现。但它是**不看时序**的判定 —— 只要路由有匹配、
 *    内容区却空着超过一次心跳，就重挂。任何成因（含我没排查到的）都被这一条兜住。
 *
 *  ★ 这里**不能**加 `if (document.hidden) return`（我加过，是错的）：页面被判定不可见时
 *    帧会被掐，但 **DOM 照样同步建得出来**（实测隐藏状态下截图仍能渲染出内容）——
 *    隐藏期间内容区为空同样是异常，此时重挂一次就能把 DOM 补到位，
 *    等用户看过来时正确的页面已经在那儿了；反过来放行才会"一看就是黑的"。 */
function contentAreaStuck(): boolean {
  if (!route.matched.length) return false;      // 路由压根没匹配上，那是兜底路由的事
  const main = document.querySelector('.main-content');
  if (!main) return false;
  return main.children.length === 0;
}

/** 连续几次心跳都判定为卡住才动手：正常的 leave 只持续 150ms，不该被误判成卡住 */
const STUCK_TICKS_BEFORE_REPAIR = 2;
/** 同一地址两次重挂之间的冷却：限流而不是"修几次就放弃"——放弃就等于把它永久留在黑屏上 */
const REPAIR_COOLDOWN_MS = 5000;
let stuckTicks = 0;
const lastRepairAt = new Map<string, number>();
const repairCounts = new Map<string, number>();

function ensureContentRendered() {
  stuckTicks = contentAreaStuck() ? stuckTicks + 1 : 0;
  if (stuckTicks < STUCK_TICKS_BEFORE_REPAIR) return;
  stuckTicks = 0;
  const key = route.fullPath;
  const now = Date.now();
  if (now - (lastRepairAt.get(key) ?? 0) < REPAIR_COOLDOWN_MS) return;
  lastRepairAt.set(key, now);
  const n = (repairCounts.get(key) ?? 0) + 1;
  repairCounts.set(key, n);
  // 第一次留下一条**自足**的线索：用户报「黑屏但一条错都没有」，就得让这一行把
  // 「哪个地址、什么现场、页面可见与否」全带上，贴出来就能定位，不用再猜。
  if (n === 1) {
    const main = document.querySelector('.main-content');
    console.warn('[view] 内容区为空，已强制重挂当前页面', {
      路由: key,
      子元素数: main?.children.length ?? -1,
      内容区HTML: (main?.innerHTML ?? '').slice(0, 80),
      页面可见: !document.hidden,
      第几次修复: n,
    });
  }
  forceRemountCurrentView();
}

const onDocVisible = () => { if (!document.hidden) ensureContentRendered(); };

/**
 * 闲置时预热各模式工作台的模块（2026-10-16，用户反馈「切换有点慢，顺畅点」）。
 *
 * 实测：切换那一刻的 DOM 交换只要 3–13ms，慢的不是渲染，而是「切过去才去拉/编译那个模块」——
 * 模式工作台体量都不小（运维台 2300+ 行、开发台带 CodeMirror、剪辑台带时间轴），
 * dev 下第一次切还要现编译（秒级），prod 下也要现场解析执行。用户感知就是"切模式很慢"。
 * 预热之后首次切换只剩挂载成本。
 *
 * 三条约束：
 *   · 只在**空闲回调**里推进，且一次只热一个 —— 预热本身不能把主线程占满、反而更卡；
 *   · 失败静默：预热纯属优化，任何失败都不该影响功能（模块真出错时，切过去那一刻照常报错）；
 *   · 重复 import 走模块缓存，所以在看的那个也不必排除。
 */
function scheduleModeViewWarmup() {
  // ★ 只能预热本次构建实际包含的模式（生成表）：未选模式在这里**不能有 import 表达式**，
  //   否则 Rollup 仍会为它产出 chunk，打包裁剪就失效了。
  const loaders: Array<() => Promise<unknown>> = Object.values(MODE_VIEW_LOADERS);
  const ric = (window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  }).requestIdleCallback;
  const idle = (cb: () => void) => { if (ric) ric(cb, { timeout: 2000 }); else window.setTimeout(cb, 300); };
  let i = 0;
  const next = () => {
    if (i >= loaders.length) return;
    const load = loaders[i++];
    void load().catch(() => { /* 预热失败不影响功能 */ }).finally(() => idle(next));
  };
  idle(next);
}

// 会话/模式窗口共用的 chat 实例按需加载：登录页/非会话首屏不把整套聊天 store
// 与消息渲染依赖拖进启动模块图；首次切模式或打开会话时再加载一次。
const chatStore = useChatStore();

// 任务上下文隔离（防串模式 / 串会话）：切模式清旧模式上下文，同模式切会话清该模式全部上下文。
// 必须在工作台 watch 回填新值之前触发（本 watch 在 App setup 期创建，先于子组件 watch）。
watch([activeMode, () => chatStore.currentConvId], (next, prev) => {
  if (!prev || !prev[0]) return;
  if (prev[0] !== next[0]) clearWorkbenchContext(prev[0]);
  else if (prev[1] !== next[1]) clearWorkbenchContext(next[0]);
});
const browserRuntimeStore = useBrowserRuntimeStore();
const appBrowserRuntimeVisible = computed(() => isElectron && browserRuntimeStore.visible);
const appBrowserRuntimeExpanded = computed(() => appBrowserRuntimeVisible.value && chatStore.browserExpanded);
const appBrowserRuntimeMounted = ref(false);
const appBrowserRuntimeStyle = computed(() => {
  if (!appBrowserRuntimeVisible.value || appBrowserRuntimeExpanded.value) return undefined;
  const r = browserRuntimeStore.rect;
  return {
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
  };
});
watch(appBrowserRuntimeVisible, (visible) => {
  if (visible) appBrowserRuntimeMounted.value = true;
  // 离开聊天页时收起系统全屏，避免浏览器宿主已隐藏但窗口仍被浏览器实况占着。
  if (!visible && chatStore.browserExpanded) chatStore.browserExpanded = false;
}, { immediate: true });

interface BrowserDownloadDirPrompt {
  requestId: string;
  suggestedDir: string;
  filename: string;
}

const browserViewBridge = (window as unknown as {
  electronAPI?: {
    browserView?: {
      onDownloadDirPrompt?: (callback: (payload: BrowserDownloadDirPrompt) => void) => () => void;
      resolveDownloadDirPrompt?: (requestId: string, dir: string) => Promise<{ ok?: boolean; error?: string }>;
      pickDownloadDir?: () => Promise<{ ok?: boolean; dir?: string; canceled?: boolean }>;
      markDownloadDirUiReady?: () => Promise<{ ok?: boolean }>;
    };
  };
}).electronAPI?.browserView;
const browserDownloadPrompt = ref<BrowserDownloadDirPrompt | null>(null);
const browserDownloadPromptOpen = ref(false);
const browserDownloadPromptBusy = ref(false);
let offBrowserDownloadPrompt: (() => void) | undefined;

async function resolveBrowserDownloadPrompt(dir: string) {
  const pending = browserDownloadPrompt.value;
  if (!pending || browserDownloadPromptBusy.value) return;
  browserDownloadPromptBusy.value = true;
  try {
    const result = await browserViewBridge?.resolveDownloadDirPrompt?.(pending.requestId, dir);
    if (result?.ok === false) ElMessage.warning(result.error || '下载目录确认已失效，本次使用默认目录');
    browserDownloadPromptOpen.value = false;
    browserDownloadPrompt.value = null;
  } catch (err) {
    ElMessage.error(`下载目录确认失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    browserDownloadPromptBusy.value = false;
  }
}

function acceptBrowserDownloadDir() {
  void resolveBrowserDownloadPrompt(browserDownloadPrompt.value?.suggestedDir || '');
}

function cancelBrowserDownloadPrompt() {
  void resolveBrowserDownloadPrompt('');
}

async function chooseOtherBrowserDownloadDir() {
  if (browserDownloadPromptBusy.value) return;
  browserDownloadPromptBusy.value = true;
  try {
    const result = await browserViewBridge?.pickDownloadDir?.();
    if (result?.ok && result.dir) {
      browserDownloadPrompt.value = browserDownloadPrompt.value
        ? { ...browserDownloadPrompt.value, suggestedDir: result.dir }
        : null;
      browserDownloadPromptBusy.value = false;
      await resolveBrowserDownloadPrompt(result.dir);
    }
  } catch (err) {
    ElMessage.error(`选择下载目录失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    browserDownloadPromptBusy.value = false;
  }
}

let desktopRelayTimer: number | null = null;
let desktopRelayKey = '';

/** 轻量壳/桌面端把 browser + computer-use + 用户工作区执行能力注册到当前 AI 后端。 */
async function syncDesktopCapabilityRelay(): Promise<void> {
  try {
    const api = (window as unknown as {
      electronAPI?: {
        apiOrigin?: string;
        localCapabilityInfo?: () => Promise<{ ok?: boolean }>;
        desktopCapabilityBridge?: {
          start?: (opts: {
            serverBase: string;
            token: string;
            license: string;
            workspaceRoots?: string[];
          }) => Promise<unknown>;
        };
      };
    }).electronAPI;
    const localCapability = await api?.localCapabilityInfo?.().catch(() => null);
    if (!localCapability?.ok) return;
    // 完整桌面端连本机内嵌后端时用 apiOrigin；轻量壳/远程模式用配置的 serverBase。
    const serverBase = getEffectiveServerBase() || String(api?.apiOrigin || '');
    const token = getToken() || '';
    const license = getLicenseCode() || '';
    const rawWorkspace = String(settingsStore.settings.workspaceDir || '').trim();
    const workspaceRoots = rawWorkspace && /^[A-Za-z]:[\\/]|^\//.test(rawWorkspace) ? [rawWorkspace] : [];
    const key = `${serverBase}\n${token}\n${license}\n${JSON.stringify(workspaceRoots)}`;
    if (!api?.desktopCapabilityBridge?.start || !serverBase || key === desktopRelayKey) return;
    desktopRelayKey = key;
    const result = await api.desktopCapabilityBridge.start({
      serverBase,
      token,
      license,
      workspaceRoots,
    }) as { ok?: boolean } | undefined;
    if (result?.ok === false) desktopRelayKey = '';
  } catch { /* 远程后端旧版本/未登录都不影响远控 IP 直连 */ }
}

let offNativeContextMenu: (() => void) | null = null;
onMounted(async () => {
  // 桌面端原生右键菜单（2027-01-02）：输入框剪切/复制/粘贴 + 选中文本复制（仅 Electron 生效）
  offNativeContextMenu = installNativeContextMenu();
  offBrowserDownloadPrompt = browserViewBridge?.onDownloadDirPrompt?.((payload) => {
    if (!payload?.requestId) return;
    browserDownloadPrompt.value = {
      requestId: payload.requestId,
      suggestedDir: String(payload.suggestedDir || ''),
      filename: String(payload.filename || ''),
    };
    browserDownloadPromptOpen.value = true;
  });
  void browserViewBridge?.markDownloadDirUiReady?.();

  // 提醒通知点击：按 feature 分流到效率中心对应段（笔记/任务/随手记）
  {
    const bridge = (window as unknown as { electronAPI?: { notes?: { onOpenRequest?: (cb: (p: { noteId?: string; feature?: string }) => void) => () => void } } }).electronAPI?.notes;
    if (bridge?.onOpenRequest) {
      bridge.onOpenRequest((p) => {
        const feature = p?.feature;
        if (feature === 'task') {
          void appRouter.push({ path: '/efficiency', query: { tab: 'tasks' } });
        } else if (feature === 'ledger') {
          void appRouter.push({ path: '/efficiency', query: { tab: 'ledger' } });
        } else {
          void appRouter.push({ path: '/efficiency', query: p?.noteId ? { tab: 'notes', noteId: String(p.noteId) } : { tab: 'notes' } });
        }
      });
    }
  }

  // 登录/授权初始化可能晚于首屏；定时对指纹，凭据变化时重连能力桥。
  void syncDesktopCapabilityRelay();
  if ((window as unknown as { electronAPI?: { desktopCapabilityBridge?: unknown } }).electronAPI?.desktopCapabilityBridge) {
    desktopRelayTimer = window.setInterval(() => void syncDesktopCapabilityRelay(), 5000);
  }

  // 独立模式窗口（2026-10-18）：把 activeMode 同步到弹出路由对应的模式。
  // 子窗口与主窗口共享 localStorage 的 yz:mode —— 主窗口可能停在办公、弹出的却是运维窗口；
  // 工作台组件（lead/placement 等）按 activeMode 渲染，不同步会出现"路由在 /code、
  // 里面却按办公形态画"的错位。只影响子窗口自身（写回 localStorage 主窗口仅顶栏徽标跟着变，可接受）。
  if (isModeWindow()) {
    const mk = modeKeyOfRoute(route.path);
    if (mk) modeModule.setMode(mk as modeModule.AppMode);
  }
  // 会话独立窗口（2026-10-18）：完整交互界面固定打开指定会话。
  // ★ 必须走 selectConv —— `/chat/:convId` 的路径参数全仓无人消费（Chat.vue 不读
  //   route.params）。守卫已把 activeMode 拨回 office，这里等会话清单就绪后选中目标；
  //   就绪前 useChat.onMounted 的「恢复最近会话」可能先选中别的，最终以本引导为准。
  if (isConvWindow()) {
    modeModule.setMode('office');
    const cid = convIdOfWindow();
    if (cid) {
      void (async () => {
        try {
          await chatStore.loadConversations();
          const chat = await getChatComposable();
          await chat.selectConv(cid);
        } catch { /* 目标会话可能已删除：维持草稿态即可 */ }
      })();
    }
  }
  // 页面切换看门狗（见 ensureContentRendered 注释）：
  //   ② 回到可见 / 重新聚焦时查一次
  document.addEventListener('visibilitychange', onDocVisible);
  window.addEventListener('focus', ensureContentRendered);
  //   ③ 不看时序的定时兜底 —— 用户报的形态正是"页面一直可见、内容区却空着"
  window.setInterval(ensureContentRendered, 700);
  //   路由刚变过之后再复查一次（新视图本该在这一刻已经挂上）
  watch(() => route.fullPath, () => { window.setTimeout(ensureContentRendered, 1200); });
  // 全局 Ctrl+A 只作用于当前"窗口"（弹窗/抽屉/浮层/主内容区），不再全选整个应用
  installSelectAllScope();
  try {
    await settingsStore.load();
  } catch {
    // 设置读取失败时仍允许应用正常渲染
  }
  // ★ 授权码是业务请求的前置（2026-10-12 修复）：`/plugins` 属于授权门禁管控的接口，
  //   若在 keyring 授权码就绪前就拉，会拿到 403 → 插件路由/皮肤/布局全缺，
  //   只能重启才恢复（本函数注释里记的老坑）。init() 幂等，正常路径上零开销。
  await useLicenseStore().init();
  await bootPluginLayer();
  // 业务清单预热（模型/智能体）：非阻塞，见 warmUpBusinessData 注释
  void warmUpBusinessData();
  // 模式工作台模块预热（非阻塞、空闲时错峰，见 scheduleModeViewWarmup 注释）：
  // 排在启动那几件事之后，避免和首屏抢主线程
  scheduleModeViewWarmup();
});

/**
 * 拉插件清单并同步动态路由 / 布局。
 *
 * 为什么单独抽成一个函数还要能被重跑：授权门禁（后端 YZ_LICENSE_GUARD=1）开启时，
 * 首次启动停在授权页 → 此刻没有授权码，`/plugins` 会被 403 拒掉（它不属于豁免清单）。
 * 若只在 onMounted 跑一次，用户激活后插件路由/皮肤/布局全缺，必须重启应用才恢复 ——
 * 所以激活成功后要重跑这一段。未启用门禁时行为不变（onMounted 里跑一次）。
 */
async function bootPluginLayer() {
  try {
    await pluginStore.refresh();
    // ★ 模式插件运行时装载：enabled 插件贡献的 contributes.mode 并入模式表 ——
    //   内置模式以构建期表为准，**新 key**（随包/后装 .yzp 带来的模式）由此进入下拉与路由。
    modeModule.setRuntimeModeDefs(
      pluginStore.modeDefs.map((d) => ({
        key: d.key,
        label: d.label,
        icon: d.icon || 'Connection',
        desc: d.desc || '',
        route: d.route,
        pluginId: d.pluginId,
        desktopOnly: d.desktopOnly,
      })),
    );
    await syncPluginRoutes();
    resolvePluginLayout();
    // 皮肤主题的壁纸与主色都来自插件清单：插件就绪后按当前设置重应用。
    // 只补 applySkin 不补 applyPalette 的历史坑：启动时 plugin themes 未就绪，
    // applyPalette(皮肤id) 查不到主题直接 return → 主色族(--color-primary 等)停在默认朱砂橙，
    // 皮肤壁纸/玻璃都生效了、按钮/焦点/hover/滚动条渐变却全是默认橙色——观感即"皮肤没生效/灰蒙蒙"。
    settingsStore.applyPalette(settingsStore.settings.palette);
    settingsStore.applySkin(settingsStore.settings.skin);
  } catch {
    // 插件加载失败不阻塞主应用
  }
}

/**
 * 冷启动预热业务清单：模型（平台 + 模型）与智能体。
 *
 * ★★ 为什么必须在壳层做（2026-10-16 用户实报「模型/智能体数据经常容易丢，要点进平台页
 *   再回会话，下拉才出来」）：这两份清单此前**只**在 `useChat.onMounted`（会话页挂载）
 *   里各拉一次。冷启动那一次若没落地，列表就永久为空 —— 用户只能自己进「模型平台」
 *   逛一圈把共享缓存补回来。本组件恒挂载，在这里预热 = 不管用户落在哪个模式页，清单都已在路上。
 *
 * ★ 顺序不能反：先等内嵌后端就绪（没监听时请求直接扑空），再等授权码（keyring 异步 IPC，
 *   冷启动存在"后端已就绪但码还没读出来"的窗口，此时 `/platforms` 会 403，而
 *   `getWithRetry` 对 4xx **不重试**）—— 这两条正是"拉一次拉不到就永远没有"的成因。
 *
 * ★ 非阻塞（void）：预热不该拖慢首屏。下拉打开时还有一层 `ensure*` 兜底（见 ChatInputArea）。
 * ★ 幂等：`ensure*` 只在列表为空时发请求，进行中的请求复用同一个 Promise → 与下游展开兜底不会发两遍。
 *   与会话页 `useChat.onMounted` 那条路径（`loadPlatforms()/loadModels()` 无条件全量刷新）**可能**
 *   在时间上重叠、多打一次只读接口 —— 有意保留：那份"每次全量刷新"的语义还兼着修复
 *   被 `loadModels(pid)` 换成单平台清单的共享缓存，不能为了省一次请求把它改成 ensure*。
 */
async function warmUpBusinessData() {
  try {
    await waitForBackend();
    await useLicenseStore().init();
    const platformStore = usePlatformStore();
    const agentStore = useAgentStore();
    await Promise.allSettled([
      platformStore.ensurePlatforms(),
      platformStore.ensureModels(),
      agentStore.ensureAgents(),
    ]);
  } catch {
    // 预热失败不阻塞主应用：下拉展开时会再兜一次（见 ChatInputArea 的 ensure*）
  }
}

// 激活成功后补跑插件层：授权页拿不到 /plugins，激活后必须重新拉一次（见 bootPluginLayer 注释）
// ★ 业务清单同理：未激活时 /platforms 也是 403（冷启动那轮 `ensure*` 注定空手而归），
//   所以激活后必须连模型/智能体清单一起补拉，否则用户激活完还得手动进平台页。
const licenseStore = useLicenseStore();
watch(() => licenseStore.verified, (now, before) => {
  if (now && !before) {
    void bootPluginLayer();
    void warmUpBusinessData();
  }
});

// 布局切换或插件清单变化时重新解析
watch(() => [settingsStore.settings.layout, pluginStore.layouts], resolvePluginLayout, { deep: true });

// 插件运行中启用/禁用（如插件管理页开启 ops-shell）→ 即时同步动态路由，
// 否则 sidebar 已出现菜单入口但路由未注册，点击就是空白页
watch(() => pluginStore.routes, () => {
  void syncPluginRoutes();
}, { deep: true });

// 插件窗口全局快捷键（清单 contributes.windows[].accelerator）：启用/停用插件、
// 用户在设置里改组合，都整份同步给主进程；主进程差量注册/注销，停用即失效。
// 放在 App 层而不是插件页：快捷键在任何页面都得有效。
watch(
  () => [pluginStore.enabledPlugins, settingsStore.settings.pluginHotkeys],
  () => {
    void syncPluginWindowHotkeys(pluginStore.enabledPlugins, settingsStore.settings.pluginHotkeys);
  },
  { deep: true, immediate: true },
);

// 快捷键开窗的回执：围栏钉在桌面层，应用最大化时根本看不见 ——
// 成功要说"去哪看"，失败要说原因，否则用户看到的永远是"按了没反应"。
const pluginWindowEvents = (window as {
  electronAPI?: { pluginWindow?: { on?: (e: string, cb: (p: Record<string, unknown>) => void) => () => void } };
}).electronAPI?.pluginWindow;
const offWindowOpened = pluginWindowEvents?.on?.('opened', (p) => {
  if (!p?.hotkey) return;
  if (p.fallback) {
    ElMessage.warning('桌面层不可用，已用普通窗口打开围栏');
    return;
  }
  ElMessage.success(p.placement === 'desktop'
    ? '桌面围栏已打开：最小化本应用就能看到桌面'
    : '已打开');
});
const offWindowFailed = pluginWindowEvents?.on?.('failed', (p) => {
  if (!p?.hotkey) return;
  ElMessage.error(`打开失败：${String(p?.error || '未知原因')}`);
});
onUnmounted(() => {
  offNativeContextMenu?.();
  offNativeContextMenu = null;
  offBrowserDownloadPrompt?.();
  offBrowserDownloadPrompt = undefined;
  offWindowOpened?.();
  offWindowFailed?.();
  if (desktopRelayTimer) {
    clearInterval(desktopRelayTimer);
    desktopRelayTimer = null;
  }
});

// 插件启停会改变「运行时插件模式」：模式下拉/路由必须跟着变（停用即消失）
watch(() => pluginStore.modeDefs, (defs) => {
  modeModule.setRuntimeModeDefs(
    (defs || []).map((d) => ({
      key: d.key,
      label: d.label,
      icon: d.icon || 'Connection',
      desc: d.desc || '',
      route: d.route,
      pluginId: d.pluginId,
      desktopOnly: d.desktopOnly,
    })),
  );
  void syncPluginRoutes();
}, { deep: true });


const ROUTE_TITLES: Record<string, string> = {
  home: '首页',
  chat: '任务',
  'chat-hub': '消息',
  peers: '客户端节点',
    memory: '记忆中心',
  plugins: '插件管理',
  'data-sources': '数据源',
  ontologies: '本体管理',
  'sql-console': 'SQL 控制台',
  connections: 'IM 连接',
  knowledge: '知识库',
  browser: '浏览器',
  models: '模型平台',
  tools: '工具与连接',
  skills: 'Skill 商店',
  distill: 'Skill 蒸馏',
  agents: '智能体',
  'agent-canvas': '智能体画布',
  'platform-detail': '平台详情',
  'skill-detail': 'Skill 详情',
  code: '代码',
  'scheduled-tasks': '定时任务',
  'task-board': '任务看板',
  'publish-queue': '发布中心',
  team: '团队工作台',
  'multi-device': '多设备',
  transfer: '文件互传',
  'transfer-mobile': '文件互传',
  'notif-sync': '通知同步',
  'page-assets': '文件与产物',
  ops: '运维',
  sec: '安全',
  shop: '店铺运营',
  'learning-v2': '学习',
  learning: '学习',
  'visual-learning': '视觉学习',
  career: '求职',
  workflow: '工作流',
  automation: '自动化',
  clip: '剪辑',
  'design-studio': '智造设计',
  'modeling-studio': '建模工作室',
  'cnc-studio': '数控工作室',
  'electronics-studio': '电子工坊',
  'game-studio': '游戏工作室',
  'pet-settings': '宠物设置',
  notes: '笔记',
  efficiency: '效率',
  contacts: '通讯录',
  mail: '邮件',
  news: '资讯',
  sentiment: '舆情分析',
  settings: '设置',
  login: '登录',
  'admin-workspace': '企业空间',
  'admin-workspaces': '企业管理',
  'admin-feedback': '平台反馈',
  'admin-custom-requests': '推广中心',
  'admin-users': '平台用户',
  'admin-orgs': '平台组织',
  'admin-roles': '平台角色',
  'admin-enterprise': '平台工作台',
  'admin-gateway': '模型网关',
  'office-workbench': '办公工作台',
};

const pageTitle = computed(() => {
  const name = typeof route.name === 'string' ? route.name : '';
  if (ROUTE_TITLES[name]) return ROUTE_TITLES[name];
  if (route.path.startsWith('/ops')) return '运维';
  if (route.path.startsWith('/sec')) return '安全';
  if (route.path.startsWith('/shop')) return '店铺运营';
  if (route.path.startsWith('/learning')) return '学习';
  if (route.path.startsWith('/visual-learning')) return '视觉学习';
  if (route.path.startsWith('/career')) return '求职';
  return '言智';
});

authStore.loadUser();

// ===== 按模式记忆会话与智能体（用户拍板 2026-09-16：办公/代码互切要切会话+切智能体）=====
// 每个模式各记一份「当前会话 + 当前智能体」；切模式时旧模式存档、新模式恢复（没有存档则开新任务草稿）。
// 注意：只切视图上下文，不新建会话、不清消息（决策 10 契约仍然成立——切换的是「回到哪个会话」）。
{
  const { activeMode } = modeModule;
  const agentStore = useAgentStore();
  const codeStore = useCodeStore();
  const CTX_KEY = 'yz:mode:ctx';
  const LAST_AGENT_KEY = 'last_selected_agent_id';
  type ModeCtx = Record<string, { conv: string; agent: string }>;
  const readCtx = (): ModeCtx => { try { return JSON.parse(localStorage.getItem(CTX_KEY) || '{}') as ModeCtx; } catch { return {}; } };
  const writeCtx = (c: ModeCtx) => { try { localStorage.setItem(CTX_KEY, JSON.stringify(c)); } catch { /* ignore */ } };

  /** 存量存档一次性归位：历史 yz:mode:ctx / last_selected_agent_id 的串台 agent 不再生效 */
  function normalizePersistedModeAgents() {
    const ctx = readCtx();
    let changed = false;
    for (const [key, val] of Object.entries(ctx)) {
      const normalized = resolveAllowedModeAgentId(key, val?.agent);
      if (val?.agent !== normalized) {
        ctx[key] = { ...val, agent: normalized };
        changed = true;
      }
    }
    if (changed) writeCtx(ctx);
    try {
      const expected = resolveModeAgentIdByMode(activeMode.value);
      if (localStorage.getItem(LAST_AGENT_KEY) !== expected) localStorage.setItem(LAST_AGENT_KEY, expected);
    } catch { /* ignore */ }
  }
  normalizePersistedModeAgents();

  watch(activeMode, async (m, old) => {
    if (!old || old === m) return;
    // 1) 旧模式存档：当前会话 + 该模式主智能体（绝不存 selectedId，防串台反复落盘）
    const ctx = readCtx();
    ctx[old] = { conv: chatStore.currentConvId || '', agent: resolveModeAgentIdByMode(old) };
    writeCtx(ctx);
    try { localStorage.setItem(LAST_AGENT_KEY, resolveModeAgentIdByMode(m)); } catch { /* ignore */ }
    const chat = await getChatComposable();
    // 1.5) 场景标记归零（yz_scene_mode 是 localStorage 全局单键，不带模式前缀）：
    //   先清掉旧模式的场景人格，避免店铺运营 → 办公时草稿态残留「店铺运营」chip、
    //   并在首条消息把店铺场景提示词 + 选品技能注进办公新会话。
    //   第 4 步 startNewChat 会按 code/wf/shop 重新挂回各自场景；有存档会话走
    //   selectConv 时本就不该带模式场景标记。只清标记，不动智能体/挂载。
    chat.resetSceneForTaskMode();
    // 2) 新模式恢复：智能体先行
    // dev → 代码编写助手；wf → 工作流助手（工作流模式的 AI 形态宿主，负责补参/调工作流/解读结果）；
    // clip → 剪辑师；shop → 店铺运营助手（选品/经营人格，工具面与店铺任务对齐）；
    // 其余模式回落日常办公助手。缺了对应分支的话，进该模式只能绑「日常办公助手」+
    // 场景提示词，人格与职责对不上（助手不知道该去调工作流/该怎么剪/该怎么算利润）。
    const saved = ctx[m];
    // ★ 模式运行时化（P3）：兜底智能体优先取插件 manifest 的 contributes.mode.fallbackAgent
    //   （ops/sec/shop 已随插件声明）；未声明/未装载的模式回落下方硬编码表（dev/wf/clip
    //   仍是基座一等公民，P4 建插件时一并迁移）。
    const runtimeFallback = pluginModeMeta(m)?.fallbackAgent;
    const availableAgentIds = agentStore.visibleAgents.map((a) => a.id);
    const resolvedAgentId = resolveModeAgentId({
      mode: m,
      savedAgent: saved?.agent,
      availableAgentIds,
      runtimeFallback,
    });
    const agentId = availableAgentIds.includes(resolvedAgentId)
      ? resolvedAgentId
      : resolveModeAgentIdByMode(m);
    // syncConv=false：此刻 currentConvId 还停在旧模式会话上，回写会把新模式智能体
    // 绑进旧会话（实测把 a_builtin_code_agent 写进办公会话 → 切回办公助手"串"）。
    // 恢复的会话有自己的 agentId 绑定，第 4 步 selectConv 后由 applyConvAgent 接管。
    if (agentId && agentStore.visibleAgents.some((a) => a.id === agentId) && agentStore.selectedId !== agentId) {
      chat.onAgentSwitch(agentId, false);
    }
    // 3) ★ 先按新模式重载会话列表，再做归属判断。
    //
    // 为什么必须先重载：`conversations` 里装的还是**上一个模式**的列表
    // （loadConversations 按 mode 过滤，切模式前没重新拉过）。不重载的话，
    // 下面的 find 会拿旧列表去找新模式的会话 —— 找不到倒也罢了，
    // 更糟的是若存档里恰好存着一个别的模式的 convId，就会被"恢复"进新模式的界面。
    await chatStore.loadConversations();

    // 4) 会话：有存档、存在、且**确实是本模式的** → 恢复；否则开该模式的草稿。
    const convId = saved?.conv || '';
    const savedConv = convId ? chatStore.conversations.find((c) => c.id === convId) : undefined;
    // 归属校验两道：
    //   a) mode 必须等于当前模式（会话按模式隔离；迁移后存量会话都归 office）
    //   b) dev 还必须属于当前项目空间（防止历史脏数据把办公会话带进开发模式）
    const belongs =
      !!savedConv &&
      (savedConv.mode || 'office') === m &&
      (m !== 'dev' || savedConv.spaceId === codeStore.projectSpaceId);
    if (belongs) {
      await chat.selectConv(convId);
    } else {
      await chat.startNewChat(m === 'dev' ? codeStore.projectSpaceId : undefined);
    }
    // 5) 模式切换分隔提示（2b.5）：只记事件，由消息流渲染轻量分隔 + 下一轮 system prompt 追加，
    //    不伪造用户消息。等会话落定后再记，convId 才指向切换后真正停留的会话。
    recordModeTransition({ convId: chatStore.currentConvId || '', at: Date.now(), from: old, to: m });
  });

  // 固定角色工作台可能在切模式时还没拿到 agents 列表。
  // 列表就绪后再次收敛，避免输入区显示上一模式的智能体，或打开编辑弹窗改错人。
  watch(
    () => agentStore.agents.map((a) => `${a.id}:${a.hidden ? '0' : '1'}`).join('\u0000'),
    async () => {
      const m = activeMode.value;
      const availableAgentIds = agentStore.visibleAgents.map((a) => a.id);
      if (availableAgentIds.length === 0) return;
      const resolvedFallbackId = resolveModeAgentId({
        mode: m,
        savedAgent: agentStore.selectedId,
        availableAgentIds,
        runtimeFallback: pluginModeMeta(m)?.fallbackAgent,
      });
      const fallbackId = availableAgentIds.includes(resolvedFallbackId)
        ? resolvedFallbackId
        : resolveModeAgentIdByMode(m);
      if (fallbackId && agentStore.selectedId !== fallbackId) {
        const chat = await getChatComposable();
        chat.onAgentSwitch(fallbackId, false);
      }
    },
    { immediate: true },
  );
}

// 覆盖式滚动条：只亮当前鼠标所在的可滚动容器，滚动时短暂显示，结束后淡出
let uninstallOverlayScrollbar: (() => void) | null = null;
onMounted(() => { uninstallOverlayScrollbar = installOverlayScrollbar(); });
onUnmounted(() => {
  uninstallOverlayScrollbar?.();
  uninstallOverlayScrollbar = null;
});
</script>

<style>
@import './styles/tokens.css';
@import './styles/skin.css';
@import './styles/motion.css';
@import './styles/overlay.css';
@import './styles/menu.css';
@import './styles/surface.css';
@import './styles/element-unify.css';
@import './styles/task-row.css';
@import './styles/learning-theme.css';
@import './styles/mobile-mode-shell.css';

/* ===== 全局滚动条：常态隐藏 + 悬停容器才淡入；去掉 Windows 经典箭头，避免「网页感」 ===== */
html body * {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
/* 只有 JS 标记的「当前鼠标所在滚动容器 / 正在滚动」才显示 thumb（父级容器不跟着亮） */
html body .yz-scroll-hover,
html body .yz-scroll-active,
html body .yz-scroll-hover:hover,
html body .yz-scroll-active:hover {
  scrollbar-color: var(--scrollbar-thumb) transparent !important;
}
html body *::-webkit-scrollbar {
  width: 8px;
  height: 8px;
  background: transparent;
}
html body *::-webkit-scrollbar-track {
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
}
html body *::-webkit-scrollbar-corner { background: transparent !important; }
html body *::-webkit-scrollbar-button,
html body *::-webkit-scrollbar-button:start:decrement,
html body *::-webkit-scrollbar-button:end:increment {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
  background: transparent !important;
}
html body *::-webkit-scrollbar-thumb {
  border-radius: 999px !important;
  background-color: transparent !important;
  background-image: none !important;
  border: 2px solid transparent !important;
  background-clip: padding-box !important;
  box-shadow: none !important;
  transition: background-color 180ms ease;
}
html body .yz-scroll-hover::-webkit-scrollbar-thumb,
html body .yz-scroll-active::-webkit-scrollbar-thumb {
  background-color: var(--scrollbar-thumb) !important;
  background-clip: padding-box !important;
}
html body .yz-scroll-hover::-webkit-scrollbar-thumb:hover,
html body .yz-scroll-active::-webkit-scrollbar-thumb:hover,
html body .yz-scroll-hover::-webkit-scrollbar-thumb:active,
html body .yz-scroll-active::-webkit-scrollbar-thumb:active {
  background-color: var(--scrollbar-thumb-hover) !important;
  background-clip: padding-box !important;
}
/* 皮肤模式原本强制常显滚动条，这里统一为 hover / 滚动时才显示 */
html[data-skin="on"] body *::-webkit-scrollbar-thumb { background-color: transparent !important; }
html[data-skin="on"] body .yz-scroll-hover::-webkit-scrollbar-thumb,
html[data-skin="on"] body .yz-scroll-active::-webkit-scrollbar-thumb { background-color: var(--scrollbar-thumb) !important; }
html[data-skin="on"] body .yz-scroll-hover::-webkit-scrollbar-thumb:hover,
html[data-skin="on"] body .yz-scroll-active::-webkit-scrollbar-thumb:hover { background-color: var(--scrollbar-thumb-hover) !important; }
html[data-skin="on"] body *::-webkit-scrollbar-track { background: transparent !important; background-image: none !important; }

* { box-sizing: border-box; margin: 0; padding: 0; }
html, body, #app { height: 100%; }

body {
  font-family: var(--font-body);
  font-size: clamp(14px, 1vw + 8px, 16px);
  color: var(--color-text);
  background: var(--color-bg);
  overflow: hidden;
}


.app-shell { --app-statusbar-h: 0px; display: flex; flex-direction: column; height: 100%; position: relative; overflow: hidden; }
.app-shell.has-statusbar { --app-statusbar-h: 26px; }
.app-body { flex: 1; display: flex; overflow: hidden; min-height: 0; }
/* 学习态整窗化：隐藏全局状态栏，并取消 Web 顶栏占位 */
html.yz-learning-study .app-statusbar { display: none !important; }
html.yz-learning-study .platform-web .main-content { padding-top: 0 !important; }
html.yz-learning-study .tab-bar { display: none !important; }
html.yz-learning-study .platform-mobile .main-content,
html.yz-learning-study .main-content.no-shell-topbar {
  padding-bottom: 0 !important;
}

/* ===== 桌面端专属布局：CSS 变量驱动侧栏宽度联动、固定字号、实色背景、紧凑密度 ===== */
/* web/mobile 因 html,body,#app{height:100%} 仍正确铺满；高度从 100vh/dvh 改为 100% 以兼容桌面端被 flex 父容器包裹 */
.platform-desktop.app-shell {
  font-size: 14px;                /* 覆盖 body 的 clamp 流体字号，桌面端固定 */
  background: var(--color-bg);    /* 实色背景，确保无玻璃透出 */
}
.app-shell.is-learning {
  background: transparent !important;
}
.platform-desktop .main-content {
  margin-left: 0;                 /* 桌面端竖排 SideNav 已退役（导航上移标题栏），主区全宽 */
  padding-right: 0;
}
.platform-desktop .page { padding: 20px 24px; }

/* 页面级搜索工具栏（SearchToolbar 直接放在 .page 下时）与下方内容留出呼吸空间
   —— 2026-11-01 用户实报「贴这么近」：/models 搜索框紧贴平台卡片。
   包一层容器的页面（如 Agents 的 .agents-content）不受影响，各自控制间距。 */
.page > .st-bar { margin-bottom: 14px; }

/* ===== Web 端专属布局：WebTopBar 在外层（apps/web/src/App.vue）接管主导航 ===== */
.platform-web.app-shell { --titlebar-h: 42px; }
.platform-web .main-content {
  margin-left: 0;                 /* web 端 SideNav 已退役（导航上移 WebTopBar），主区全宽 */
  padding-right: 0;
  /* ★ 2026-12-08：删掉 padding-top: var(--titlebar-h)。WebTopBar 在 .web-root 的
     正常文档流中占位（apps/web/src/App.vue），这里再让 56px 就是每个页面顶部的
     重复空白带（此前只有 is-learning 修过，办公/模型/资讯等页一直在吃）。
     如确需顶栏让位，应由具体页面的容器自行处理。 */
}
.platform-web .page { padding-top: 24px; }  /* 主区已抬出 --titlebar-h，page 内顶部留 24px，避免与原 28px 叠加 */
.platform-desktop .page-title { font-size: 18px; }
.platform-desktop .card-grid {
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 16px;
}
.platform-desktop .card-grid-sm {
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 10px;
}

.main-content { flex: 1; overflow: hidden; position: relative; z-index: 1; margin-left: 52px; padding-right: 52px; display: flex; flex-direction: column; min-height: 0; }
.main-content.full { overflow: visible; margin-left: 0; }
.office-ai-shell {
  position: relative;
  display: grid;
  min-width: 0;
  min-height: 0;
  flex: 1;
  grid-template-columns: var(--office-ai-sidebar-w, 268px) minmax(0, 1fr);
  overflow: hidden;
  background: var(--el-bg-color);
}
.office-ai-shell.sidebar-collapsed {
  grid-template-columns: minmax(0, 1fr);
}
.office-ai-sidebar-resize {
  position: absolute;
  z-index: 4;
  top: 0;
  bottom: 0;
  left: calc(var(--office-ai-sidebar-w, 268px) - 4px);
  width: 8px;
  cursor: col-resize;
  touch-action: none;
}
.office-ai-sidebar-resize::after {
  position: absolute;
  top: 50%;
  left: 3px;
  width: 2px;
  height: 42px;
  border-radius: 999px;
  background: transparent;
  content: "";
  transform: translateY(-50%);
  transition: background 0.14s ease;
}
.office-ai-sidebar-resize:hover::after,
.office-ai-sidebar-resize.dragging::after {
  background: color-mix(in srgb, var(--color-primary) 65%, transparent);
}
.main-content.is-office-ai-shell { margin-left: 0; padding-right: 0; }
.office-ai-route {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
}
.office-ai-route > * {
  min-width: 0;
  min-height: 0;
  flex: 1;
}
/* 可滚动页面：.page 自管滚动 */
.page { padding: 28px 36px; flex: 1; overflow-y: auto; }

/* Mobile TopBar
   ★ 样式不再只挂 @media：模板用 v-if="mobileShellAsRoot"（平台判定）控制存在性，
     元素在桌面端根本不会渲染。Capacitor 横屏时视口 >767px，媒体查询不命中 →
     元素渲染了却停在 display:none，即「转横屏后自绘顶栏消失」。故与 TabBar 同理，
     样式与存在性判定保持一致，不再重复用宽度门控。

   ★★ 高度与底部 TabBar 统一走变量，供 .main-content 留白消费（此前是三处写死：
      顶栏 48 / TabBar 56 / 留白 calc(48px) 与 calc(56px)，改一处漏两处）。
      顶栏从 48 → 44：移动端顶栏只放标题+两个图标，44px 已达触控舒适上限；
      省下的 4px 让首屏多显示小半行消息。 */
.app-shell { --mobile-topbar-h: 56px; --mobile-tabbar-h: 60px; }

.mobile-topbar {
  display: flex;
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: calc(var(--mobile-topbar-h) + env(safe-area-inset-top, 0px));
  padding: 0 10px;
  padding-top: env(safe-area-inset-top, 0px);
  background: var(--glass-bg);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
  border-bottom: 1px solid var(--glass-border);
  z-index: 50;
  align-items: center;
  gap: 8px;
}

.mobile-topbar-title {
  font-size: 15px;
  font-weight: 650;
  color: var(--color-text);
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-topbar-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  margin-left: auto;
}

/* 工作台模式页由左侧模式胶囊承担当前位置，标题位让给 AI/人工切换，避免 390px 下被截成“游...”。 */
.mobile-topbar.has-workspace-controls .mobile-topbar-title { display: none; }

/* 顶栏图标按钮：44×44 触控区（视觉 30px 图标底），与 TabBar 项观感一致 */
.mobile-icon-btn {
  width: 44px;
  height: 44px;
  padding: 0;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--color-text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.mobile-icon-btn:hover, .mobile-icon-btn:active {
  background: var(--glass-bg-hover);
  color: var(--color-text);
}

.mobile-user-avatar {
  width: 44px;
  height: 44px;
  border: none;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 700;
  background: linear-gradient(135deg, var(--color-primary-light), color-mix(in srgb, var(--color-primary) 8%, transparent));
  color: var(--color-primary);
  cursor: pointer;
  user-select: none;
}

/* 本机身份头像：中性灰底（不用主题色 —— 主题色实底是"可点的登录入口"语义）。
   仅 hover 提亮，表明它是个可点开的菜单而不是状态指示。与 WebTopBar 的
   `.title-avatar.is-local` 同一形态（两端都是本机单机端，形态必须一致）。 */
.mobile-user-avatar.is-local {
  background: var(--glass-bg-hover, color-mix(in srgb, var(--color-text) 6%, transparent));
  color: var(--color-text-secondary);
}
.mobile-user-avatar.is-local:active {
  background: var(--glass-bg-active, color-mix(in srgb, var(--color-text) 10%, transparent));
  color: var(--color-text-primary, #0f172a);
}

/* ===== 页面切换进场动画（原 slide-fade 过渡的替代，见 router-view 处注释）=====
   ★ 为什么用 animation 而不是 transition：transition 需要一段 "active" 期，而页面的换入换出
     本来就该立刻完成 —— 过渡那套状态机一旦停住，就是"旧视图已摘掉、新视图永远不来"的
     永久空白（用户实报的黑屏，且不抛任何异常）。animation 在元素插入时自己跑，
     不需要任何回调来推进，也就没有能卡住的中间态。
   ★ 为什么只动 transform、绝不动 opacity：动画帧被系统掐掉时（窗口被遮挡/最小化、后台标签页）
     动画会停在 from 那一帧；只要 from 里没有 opacity，停住的最坏情况也只是"页面下沉一点点"，
     绝不会变成一块看不见的黑。这条是那两次黑屏事故换来的铁律，改这里之前先看 router-view 注释。
   ★ 幅度与时长（2026-10-16 用户反馈「切换是好了，就是少了点过渡」后调过一次）：
     位移 6px→10px、加一点 scale、时长 0.16s→0.2s，进场感明显一些但仍不拖沓。
     ★ 别再加回去：scale 不要小于约 0.99（再小就是肉眼可辨的"缩一下"），也永远不要 opacity。 */
.main-content > * { animation: yz-page-in 0.2s cubic-bezier(0.16, 1, 0.3, 1); }
@keyframes yz-page-in {
  from { transform: translateY(10px) scale(0.994); }
  to { transform: translateY(0) scale(1); }
}

/* Global Element Plus overrides */
.el-button { font-weight: 500; letter-spacing: 0.01em; transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1); }
.el-button:hover { filter: brightness(1.03); }
.el-button:active { filter: brightness(0.97); }
.el-button:not(.el-button--text):not(.el-button--primary):not(.el-button--success):not(.el-button--warning):not(.el-button--danger) {
  background: var(--btn-bg); border-color: transparent;
}
.el-button:not(.el-button--text):not(.el-button--primary):not(.el-button--success):not(.el-button--warning):not(.el-button--danger):hover {
  background: var(--btn-bg-hover); border-color: var(--btn-border);
}

/* Modernize el-button loading spinner: brand-color stroke + dash animation + rounded caps */
.el-button .el-loading-spinner {
  width: 18px; height: 18px;
}
.el-button .el-loading-spinner .circular {
  stroke: currentColor;
  stroke-width: 3;
  stroke-linecap: round;
  stroke-dasharray: 90 150;
  stroke-dashoffset: 0;
  animation: btn-rotate 1s linear infinite, btn-dash 1.4s ease-in-out infinite;
}
@keyframes btn-rotate { to { transform: rotate(360deg); } }
@keyframes btn-dash {
  0%   { stroke-dasharray: 1 150; stroke-dashoffset: 0; }
  50%  { stroke-dasharray: 90 150; stroke-dashoffset: -35; }
  100% { stroke-dasharray: 90 150; stroke-dashoffset: -124; }
}
/* dim the inner mask slightly so the spinner pops */
.el-button.is-loading::before { background-color: var(--el-mask-color); opacity: 0.4; }

.el-button:focus-visible, .el-input__wrapper:focus-within, .el-select .el-input__wrapper:focus-within {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* Cards */
.glass-card {
  background: var(--glass-bg); backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-md);
  transition: border-color 0.2s ease;
}
.glass-card:hover { border-color: var(--glass-border-strong); }

/* Mobile theme toggle（此前被误包进 Firefox-only @supports，移出修复其永不生效的 bug） */
.mobile-theme-btn {
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--btn-bg);
  color: var(--color-text-secondary);
  cursor: pointer;
  user-select: none;
  transition: background-color var(--motion-fast) var(--ease-standard), color var(--motion-fast) var(--ease-standard);
}
.mobile-theme-btn:hover {
  background: var(--btn-bg-hover);
  color: var(--color-text);
}
/* 滚动条已统一收敛至 styles/surface.css */

/* Skeleton shimmer */
.skeleton-shimmer {
  background: linear-gradient(90deg,
    var(--glass-border) 25%,
    var(--glass-bg-hover) 50%,
    var(--glass-border) 75%
  ) !important;
  background-size: 200% 100% !important;
  animation: shimmer 1.5s infinite !important;
}
@keyframes shimmer {
  0% { background-position: -200% 0; }
  100% { background-position: 200% 0; }
}

/* ===== Global page layout classes ===== */

.page-header {
  display: flex; justify-content: space-between; align-items: center;
  margin-bottom: 24px; gap: 16px;
}
.page-title { font-size: 22px; font-weight: 700; }
.page-sub { font-size: 13px; color: var(--color-text-secondary); }

/* Card grids — pages use class="card-grid" / class="card-grid-sm" in template */
.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 20px;
}
.card-grid-sm {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 12px;
}

/* ===== Mobile: skeleton + global overrides =====
   ★ 选择器口径说明（2026-09-20 修正）：
     · `.platform-mobile` —— Capacitor 端。自绘顶栏(48) + 底部 TabBar(56) 的**内容区留白**
       只归它管，且不挂媒体查询（横屏视口宽时同样要生效）。
     · `@media (max-width:767px)` —— 桌面/Web 的窄窗降级。**只管内容本身的紧凑化**
       （页面内边距、卡片列数、弹窗），不再替「移动外壳」留白。
   ⚠️ 曾经的错误做法：媒体查询里也给 `.main-content` 加 48px 顶 + 56px 底留白。
     但桌面/Web 端窄窗口根本不渲染 mobile-topbar / TabBar（它们是 Capacitor 专属）→
     顶部多留 48px 白、底部多留 56px 白，而真正提供导航的 WebTopBar 只有 36px。
   注意每条规则都带 !important（原有约定），跨分支复制时必须保持一致，否则优先级会打架。 */
@media (max-width: 767px) {
  .app-shell { flex-direction: column; }
  /* 窄窗一律禁止横向溢出（各端通用） */
  html, body, #app, .app-shell, .main-content { max-width: 100vw; overflow-x: hidden; }

  /* Global layout classes — compact */
  .page { padding: 14px !important; }
  .page-header { flex-direction: column; align-items: stretch; gap: 8px; margin-bottom: 14px; }
  .page-title { font-size: 18px; }
  .card-grid, .card-grid-sm { grid-template-columns: 1fr; gap: 12px; }

  /* Dialogs: narrow-viewport bottom sheet (spec「移动端弹窗规范」——窄屏不用桌面居中大对话框；
     48/56 为弹窗避让自绘顶栏/TabBar 的字面值，勿改成内容区留白)。
     保持 Element 的 el-overlay-dialog fixed+flex：el-dialog 用 absolute + 静态位定位，
     align-items: flex-end 把对话框压到底部（贴底圆角顶），ElMessageBox（确认框）不受影响 */
  .el-overlay { z-index: 9999 !important; overflow-y: auto !important; padding: 0 !important; }
}

/* Capacitor 端：自绘顶栏 + 底部 TabBar 的内容区让位。
   ★ 不挂媒体查询 —— 横屏时视口宽，媒体查询不命中，只有这里能兜住。
   ★★ 高度一律走 .app-shell 上的变量（--mobile-topbar-h / --mobile-tabbar-h），
      与 .mobile-topbar / .tab-bar 自身的 height 同源 —— 三处写死高度是此前
      「改一处漏两处、留白对不上」的根因。 */
.platform-mobile .app-shell { flex-direction: column; }
/* ★ 移动端解除 main-content 的层叠上下文（2026-11-15 真机实报）：桌面的
   z-index:1 让内部 fixed 沉浸台（学习各科目/闯关层 z3000）对外整体压到 z=1，
   被顶栏(50)/TabBar(100) 盖住 —— 沉浸台头部与顶栏重叠、底部前进按钮被
   TabBar 截断（用户截图实锤）。移动端 SideNav 已是底部 TabBar，z-index:1
   无存在必要 → 置 auto，放行内部 fixed 层正常覆盖全局导航（沉浸台语义）。 */
.platform-mobile .main-content {
  z-index: auto;
  margin-left: 0 !important;
  padding: 0 !important;
  padding-top: calc(var(--mobile-topbar-h, 44px) + env(safe-area-inset-top, 0px)) !important;
  padding-bottom: calc(var(--mobile-tabbar-h, 56px) + env(safe-area-inset-bottom, 0px)) !important;
}
/* 对话页（is-chat）在移动端**同样需要底部留白**（给 TabBar 让位）。
   ★★ 这里曾写 `padding-bottom: 0`，代价是 chat.css 只能用
   `.input-area { position: sticky; bottom: 56px }` 把输入框硬抬起来 ——
   而 sticky 是「相对滚动容器吸附」，输入框因此**与消息区重叠 56px**，
   再用 `.messages { padding-bottom: 140px }` 打补丁。两层补丁叠着，
   表现为「滚到底后最后一条消息上方多出一大截空白（实测 94px）」
   且输入框浮在内容上（用户报的「输入框挡住内容」）。
   正解：底部留白交给外壳统一给，chat.css 里输入框回归静态流。
   顶部仍为 0：对话页有自己的 chat-topbar，不需要外壳再让一次。 */
.platform-mobile .main-content.is-chat {
  padding-top: env(safe-area-inset-top, 0px) !important;
  padding-bottom: calc(var(--mobile-tabbar-h, 56px) + env(safe-area-inset-bottom, 0px)) !important;
}
/* 四段式骨架页（meta.mobilePageShell，如 /settings 示范页）：壳顶栏不渲染，
   顶部让位改由页面自己的 .mps-header 承担（其自带 safe-area 内边距） */
.platform-mobile .main-content.no-shell-topbar {
  padding-top: env(safe-area-inset-top, 0px) !important;
}
.platform-mobile .main-content.full {
  padding-top: 0 !important;
  padding-bottom: 0 !important;
}
.platform-mobile {
  width: 100%;
  max-width: 100vw;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  font-size: 14px;
  overscroll-behavior: none;
}
/* 懒加载组件的全局样式晚于主包追加；高一级优先级钉住应用壳宽度，避免再次被覆盖成按钮尺寸。 */
.app-shell.platform-mobile {
  width: 100%;
  min-width: 0;
  max-width: 100vw;
}

/* Native touch scrolling uses no persistent track/thumb. Keep the scroll
   containers and momentum, but remove the desktop-looking WebUI scrollbars. */
.platform-mobile * {
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  -ms-overflow-style: none;
  scrollbar-gutter: auto;
}

.platform-mobile *::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

.platform-mobile .page,
.platform-mobile .main-content,
.platform-mobile .page > * {
  min-height: 0;
}

.platform-mobile .el-button:not(.is-circle) {
  font-size: 13px;
}

/* Dialog 外壳在移动端统一为 9999；下拉默认 2000 会藏到遮罩后面。 */
.platform-mobile .el-select__popper {
  z-index: 10050 !important;
}

/* ★ §4 大壳弹窗全局钳宽：768-980px 视口是 <767px 兜底的盲区（GitConflictResolver
   1240px / GitCommitDialog 860px 等在该区间直接溢出视口）。桌面正常视口下各弹窗
   宽度都小于视口，此规则不触发；只在「弹窗比视口宽」时钳住（内联 width 不设
   max-width，样式表 max-width 可生效）。 */
.el-dialog { max-width: calc(100vw - 24px); }
/* 全屏业务弹窗（如移动端会话轨迹）必须真正铺满，不能被底部弹层规则压成 92vw。 */
.el-dialog.is-fullscreen {
  width: 100vw !important;
  max-width: 100vw !important;
  height: 100vh !important;
  height: 100dvh !important;
  max-height: none !important;
  margin: 0 !important;
  border-radius: 0 !important;
  display: flex !important;
  flex-direction: column !important;
}
.el-dialog.is-fullscreen > .el-dialog__header { display: none !important; }
.el-dialog.is-fullscreen > .el-dialog__body {
  flex: 1;
  min-height: 0;
  padding: 0 !important;
  overflow: hidden !important;
}
.traj-dialog-overlay .el-overlay-dialog {
  align-items: stretch !important;
  justify-content: stretch !important;
  padding: 0 !important;
}

/* ★ Capacitor 端：顶栏已显示当前页名（如「设置」），而页面里还有自己的
   <h2 class="page-title">（Settings.vue 的「设置」）→ 同屏两个一模一样的标题，白占一行。
   移动端顶栏承担定位职责后，页内大标题是冗余的 —— 整个隐藏。
   ★ .page-sub（副标题）保留：它是有信息量的说明文字，不是重复。 */
.platform-mobile .page-title { display: none; }
/* 移动顶栏已经显示页面名：PageFrame 的标题不再重复；若页头只有标题没有操作，整行收起。 */
.platform-mobile .main-content:not(.no-shell-topbar) .page-frame > .pf-header .pf-title { display: none; }
.platform-mobile .main-content:not(.no-shell-topbar) .page-frame > .pf-header:not(.has-actions):not(.has-back) { display: none; }

/* 设置子页由共享壳提供返回+标题：只隐藏 PageFrame 的重复标题，
   保留页头里的真实操作（如模型页「本地模型商城」）。没有操作的纯标题头直接收起。 */
.platform-mobile.is-mobile-settings-child .page-frame > .pf-header:not(.has-actions):not(.has-back) {
  display: none;
}
.platform-mobile.is-mobile-settings-child .page-frame > .pf-header .pf-heading .pf-text {
  display: none;
}
.platform-mobile.is-mobile-settings-child .page-frame > .pf-header {
  flex-direction: row;
  align-items: center;
  padding-top: 8px;
}

/* Capacitor 工作台：保留桌面功能，移动端先呈现可执行区，资源/授权细节后置。 */
.platform-mobile .console-shell .cs-aside-toggle {
  top: auto !important;
  bottom: 12px;
  width: 76px;
  height: 44px;
  gap: 6px;
  padding: 0 8px;
  transform: none !important;
  border-left: 1px solid var(--glass-border);
  border-radius: 0 12px 12px 0;
  box-shadow: 0 8px 24px rgba(24, 31, 44, .12);
}
.platform-mobile .console-shell .cs-aside-toggle .el-icon { font-size: 16px; }
.platform-mobile .console-shell .cs-aside-toggle-label {
  display: inline;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}
.platform-mobile .ops-console .ops-workspace {
  padding: 0 8px 8px;
}
.platform-mobile .ops-console .ops-tabs > .el-tabs__header {
  margin: 0 0 6px;
}
.platform-mobile .ops-console .ops-workspace > .ops-main-tab {
  min-width: 0;
}

.platform-mobile .sec-console {
  padding: 0 10px 12px;
}
.platform-mobile .sec-console .sec-header {
  min-height: 48px;
  gap: 8px;
  padding: 4px 0;
}
.platform-mobile .sec-console .sec-brand,
.platform-mobile .sec-console .sec-brand-sub,
.platform-mobile .sec-console .sec-meta,
.platform-mobile .sec-console .sec-fullbtn:first-child {
  display: none;
}
.platform-mobile .sec-console .sec-toggle {
  width: 100%;
  justify-content: flex-end;
  margin-left: 0;
  padding-left: 0;
  border-left: 0;
}
.platform-mobile .sec-console .sec-fullbtn {
  min-height: 36px;
  padding: 0 12px;
  white-space: nowrap;
}
.platform-mobile .sec-console .sec-switch {
  min-height: 36px;
}
.platform-mobile .sec-console .sec-ribbon {
  gap: 4px 7px;
  padding: 7px 8px;
  margin-bottom: 8px;
  font-size: 10.5px;
  line-height: 1.55;
}
.platform-mobile .sec-console .sec-grid {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.platform-mobile .sec-console .sec-col-right {
  order: -1;
  flex: none;
  height: auto;
  min-height: 0;
}
.platform-mobile .sec-console .sec-ws {
  flex: none;
  height: auto;
  overflow: visible;
}
.platform-mobile .sec-console .sec-col-left {
  display: flex;
  flex: none;
  height: auto;
  max-height: none;
  gap: 8px;
}
.platform-mobile .sec-console .sec-frame {
  margin: 0;
}
.platform-mobile .sec-console .sec-scan-cards {
  grid-template-columns: minmax(0, 1fr);
}
.platform-mobile .sec-console .sec-scan-card {
  min-height: 64px;
}
.platform-mobile .sec-console .sec-cmdbar-tip {
  display: none;
}
.platform-mobile .sec-console .sec-cmdhint {
  display: grid;
  min-height: 48px;
  grid-template-columns: 92px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
.platform-mobile .sec-console .sec-frame-head-tab {
  display: none;
}
.platform-mobile .sec-console .sec-tabs {
  display: grid;
  width: 100%;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  overflow: visible;
}
.platform-mobile .sec-console .sec-tab {
  min-width: 0;
  min-height: 44px;
  justify-content: center;
  padding: 8px 4px;
  text-align: center;
}
.platform-mobile .sec-console .sec-tab-num,
.platform-mobile .sec-console .sec-tab-sub {
  display: none;
}
.platform-mobile .sec-console .sec-tab-name {
  flex: none;
  font-size: 12px;
  letter-spacing: 0;
  white-space: nowrap;
}
.platform-mobile .sec-console .sec-tab-badge {
  position: absolute;
  top: 2px;
  right: 3px;
  margin-left: 0;
  padding: 1px 4px;
  font-size: 8px;
}
.platform-mobile .sec-console .sec-pane {
  padding: 10px;
}
.platform-mobile .sec-console .sec-cmdbar {
  flex-wrap: wrap;
}
.platform-mobile .sec-console .sec-cmdbar-input {
  min-width: 0;
  flex: 1 1 180px;
}

.platform-mobile .shop-console .shop-tabs > .el-tabs__header {
  margin-bottom: 6px;
}
.platform-mobile .shop-console .shop-tabs .el-tabs__nav-wrap {
  overflow-x: auto;
}

@media (max-width: 767px) {
  .el-overlay-dialog { display: flex !important; justify-content: center !important; align-items: flex-end !important; padding-top: calc(48px + env(safe-area-inset-top, 0px)) !important; padding-bottom: calc(56px + env(safe-area-inset-bottom, 0px)) !important; }
  .el-dialog {
    z-index: 9999 !important;
    position: absolute !important;
    width: 92vw !important;
    /* 贴底弹层：圆角只在顶部（与 ActionSheet 同一形态语言） */
    border-radius: var(--radius-lg) var(--radius-lg) 0 0 !important;
    max-width: calc(100vw - var(--yz-right-w, 0px) - 24px) !important;
    margin: 0 !important;
    max-height: calc(100dvh - 48px - env(safe-area-inset-top, 0px) - 56px - env(safe-area-inset-bottom, 0px) - 8px);
    display: flex !important; flex-direction: column !important;
    background: var(--el-bg-color) !important;
    -webkit-backdrop-filter: none !important; backdrop-filter: none !important;
  }
  .mount-dialog .el-dialog,
  .skill-mount-dialog .el-dialog,
  .snapshot-dialog .el-dialog,
  .agent-edit-dialog .el-dialog {
    width: 92vw !important;

  }
  .el-dialog__header { background: var(--el-bg-color) !important; border-bottom: 1px solid var(--el-border-color-lighter); }
  .el-dialog__body { flex: 1; overflow-y: auto; padding: 12px 16px; background: var(--el-bg-color) !important; }
  .el-dialog__footer { display: flex; flex-direction: row; flex-wrap: nowrap; justify-content: flex-end; gap: 8px; flex-shrink: 0; padding: 10px 16px 14px; background: var(--el-bg-color) !important; }
  .el-dialog__footer .el-button { flex-shrink: 0; white-space: nowrap; }

  /* Prevent overflow */
  .el-card, .el-form, .el-table { max-width: 100%; overflow-x: auto; }

  /* Forms */
  .el-form-item:not(.el-form-item--small) { flex-direction: column; align-items: flex-start; margin-bottom: 14px; }
  .el-form-item:not(.el-form-item--small) .el-form-item__label { width: 100% !important; text-align: left !important; padding-bottom: 4px; line-height: 1.4; font-size: 13px; }
  .el-form-item:not(.el-form-item--small) .el-form-item__content { width: 100% !important; margin-left: 0 !important; }
  .el-form-item .el-input-number, .el-form-item .el-select { width: 100% !important; }

  /* Toast */
  .el-message { top: 8px !important; left: 50% !important; transform: translateX(-50%) !important; min-width: auto !important; max-width: 90vw !important; }
  .el-select-dropdown { max-height: 50vh !important; }

  /* Finger-friendly controls on touch screens */
  .el-input__wrapper,
  .el-select__wrapper { min-height: 40px; }
  .el-button:not(.el-button--small):not(.el-button--text) { min-height: 40px; }
  .el-radio, .el-checkbox { min-height: 28px; }

  /* Solid page background */
  .page { background: var(--color-bg); }

  /* Solid glass-tabs on mobile (used by Settings) */
  .glass-tabs { background: var(--el-bg-color) !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; border: 1px solid var(--el-border-color-lighter); }

  /* ★ P0-G2：兜底盲区三件套（全局兜底此前只管 dialog/form/table）
     ① el-popover：SftpPanel :width="400" 等内联固定宽在窄屏溢出 —— 内联只设
        width、不设 max-width，样式表 max-width 可钳住；
     ② el-radio-group 默认 inline-flex 不换行 → 筛选按钮多时被裁切且不可达
        （ShopOrders 7 个状态按钮实报）；
     ③ 固定像素宽的 select/input-number/date-picker 在抽屉内容列可溢出，钳到容器。
     嵌入页按容器降级用 context class：.in-settings-drawer（SettingsDrawer 模板已挂）。 */
  .el-popover.el-popper { max-width: 92vw !important; box-sizing: border-box; }
  .el-radio-group { flex-wrap: wrap; row-gap: 4px; }
  .el-select, .el-input-number, .el-input, .el-date-editor { max-width: 100%; }
}

@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .dock-btn { background: var(--glass-bg); }
}

/* ===== add-card global ===== */
.add-card, .marketplace-card.add-card {
  border: 1.5px dashed var(--glass-border);
  background: rgba(255,255,255,0.25);
  cursor: pointer; transition: all 0.2s;
}
.add-card:hover, .marketplace-card.add-card:hover {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 5%, transparent);
}
.add-card-content {
  display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 8px; padding: 16px 0;
  color: var(--color-text-secondary);
}
.add-card-text { font-size: 14px; }

/* Action buttons: normal text buttons on desktop, mobile turns them into a 48px FAB */
.fab-add {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
@media (max-width: 767px) {
  .fab-add {
    position: fixed;
    right: 16px;
    bottom: calc(56px + 12px + env(safe-area-inset-bottom, 0px));
    z-index: 80;
    width: 48px;
    height: 48px;
    padding: 0;
    border-radius: 50%;
    box-shadow: 0 4px 16px color-mix(in srgb, var(--color-primary) 45%, transparent);
  }
}

.platform-mobile .el-button.fab-add {
  position: fixed;
  right: 16px;
  bottom: calc(56px + 12px + env(safe-area-inset-bottom, 0px));
  z-index: 80;
  width: 48px;
  min-width: 48px;
  height: 48px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  font-size: 0;
  border-radius: 50%;
  box-shadow: 0 4px 16px color-mix(in srgb, var(--color-primary) 45%, transparent);
}
.platform-mobile .el-button.fab-add .fab-add-label {
  display: none;
}
.platform-mobile .el-button.fab-add .el-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  font-size: 18px;
  line-height: 1;
}

/* ===== Electron 桌面端：VS Code 风格 ===== */
/* 独立窗口和兼容侧栏从应用标题栏下方开始 */
.is-electron.app-shell {
  --titlebar-h: 42px;
}
/* VS Code 风格：紧凑间距、桌面字体、原生滚动条 */
.is-electron .app-body {
  flex: 1; display: flex; overflow: hidden;
  font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif;
  font-size: 13px; /* 桌面端固定 13px，不用 clamp 流体字号 */
}

/* 紧凑间距：减小 padding/margin */
.is-electron .page { padding: 16px 20px; }
.is-electron .main-content { padding-right: 0; }
.is-electron .page-header { margin-bottom: 16px; }
.is-electron .page-title { font-size: 16px; }
.is-electron .card-grid { gap: 12px; }
.is-electron .card-grid-sm { gap: 8px; }

/* 背景统一走 --color-bg（跟随 tokens.css 深浅色 + 皮肤壁纸），不再各自为政 */
.is-electron [data-theme="dark"] .app-shell {
  background: var(--color-bg);
}
.is-electron [data-theme="dark"] .app-body {
  background: var(--color-bg);
}
.is-electron [data-theme="dark"] .main-content {
  background: var(--color-bg);
}

/* 浅色主题背景 */
.is-electron :root:not([data-theme="dark"]) .app-shell {
  background: var(--color-bg);
}
.is-electron :root:not([data-theme="dark"]) .app-body {
  background: var(--color-bg);
}

.local-model-download-body { display: flex; flex-direction: column; gap: 10px; }
.local-model-download-title { font-size: var(--font-size-lg); font-weight: 600; color: var(--color-text); }
.local-model-download-desc { font-size: var(--font-size-base); line-height: 1.55; color: var(--color-text-secondary); }
.local-model-download-message { min-height: 20px; font-size: var(--font-size-sm); color: var(--color-text-secondary); word-break: break-all; }
.browser-download-prompt { display: flex; flex-direction: column; gap: 10px; line-height: 1.55; }
.browser-download-prompt p { margin: 0; color: var(--color-text-secondary); }
.browser-download-prompt strong { color: var(--color-text); }
.browser-download-path {
  padding: 9px 11px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-fill-color-light);
  color: var(--color-text);
  font: 12px/1.5 ui-monospace, Consolas, monospace;
  word-break: break-all;
}
.browser-download-hint { font-size: var(--font-size-sm); }

/* ===== 移动端冷启动等待层（yz-boot-splash）：内嵌后端就绪前替代白屏 ===== */
.yz-boot-splash {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  /* 用固定色而非主题变量：此刻主题 CSS 可能尚未应用（初始化早期） */
  background: #f6f6f8;
}
[data-theme="dark"] .yz-boot-splash { background: #1d1d1c; }
.yz-boot-card { display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 0 32px; text-align: center; }
.yz-boot-logo {
  width: 64px; height: 64px; border-radius: 18px;
  display: flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, #7c6cf6, #6a5ae0);
  color: #fff; font-size: 30px; font-weight: 700;
  animation: yz-boot-pulse 1.6s ease-in-out infinite;
}
.yz-boot-title { font-size: 17px; font-weight: 600; color: #2a2a30; }
.yz-boot-sub { font-size: 13px; line-height: 1.6; color: #8a8a94; }
[data-theme="dark"] .yz-boot-title { color: #eceaf6; }
[data-theme="dark"] .yz-boot-sub { color: #8f8da0; }
@keyframes yz-boot-pulse {
  0%, 100% { transform: scale(1); opacity: 1; }
  50% { transform: scale(0.92); opacity: 0.82; }
}
@media (prefers-reduced-motion: reduce) {
  .yz-boot-logo { animation: none; }
}

/* 应用级浏览器宿主：
   - 可见：固定到聊天右栏占位矩形，参与真实点击；
   - 隐藏：仍铺满窗口留在 DOM 中（opacity:0 + 不接收指针），确保切菜单后 guest 不销毁；
   - 全屏：交给 BrowserPanel 自己的 shell-expanded，宿主同步铺满视口。 */
.app-browser-runtime {
  position: fixed;
  left: 0;
  top: 0;
  width: 100vw;
  height: 100vh;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  z-index: -1;
  opacity: 0;
  pointer-events: none;
  overflow: visible;
  background: var(--el-bg-color, #fff);
}
.app-browser-runtime > .browser-shell {
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.app-browser-runtime.is-visible {
  z-index: 12;
  opacity: 1;
  pointer-events: auto;
}
.app-browser-runtime.is-expanded {
  left: 0 !important;
  top: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  z-index: 2000;
  opacity: 1;
  pointer-events: auto;
}
</style>

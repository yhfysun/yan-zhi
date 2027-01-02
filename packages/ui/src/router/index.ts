// 路由定义
import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router';
import { useLicenseStore } from '../stores/license';
import { usePluginStore } from '../stores/plugin';
import { resolvePluginComponent } from '../plugin-component-registry';
import { loadPluginView } from '../plugin-runtime';
import {
  CUSTOM_VISUAL_VIEW_LOADERS,
  MODE_VIEW_LOADERS,
  SHELL_VIEW_LOADERS,
} from '../generated/build-modes';
import { isCapacitor, isElectron, isShellMode, hasRemoteBackendConfigured, onPasswordChangeRequired } from '../api/client';
import { waitForBackend } from '../api/backend-ready';
import { isNetworkEditionProduct } from '../composables/useNetworkEdition';
import { useAuthStore } from '../stores/auth';
import { activeMode, modeRoute, visibleModeDefs, isModeAvailable, setMode, type AppMode } from '../stores/mode';
import { barePathHashTarget } from './barePathHash';
import { guestAuthEntryRedirect } from './authEntryGuard';
import { modeKeyOfRoute } from '../utils/modeWindow';
import {
  CUSTOM_VISUAL_MODE_ROUTE_PREFIX,
  isCustomVisualModeKey,
} from '../components/learning/visual/custom-visual-modes';

/**
 * 裸路径引导：远控邀请/二维码给的是裸路径（见 barePathHash.ts 的说明），
 * 建路由前把不带 hash 的 /remote 重定向到 #/remote，否则会落到应用首页。
 */
if (typeof window !== 'undefined') {
  const target = barePathHashTarget(window.location.pathname, window.location.hash);
  if (target) {
    window.location.replace(`${window.location.origin}${window.location.pathname}#${target}${window.location.search}`);
  }
}

/**
 * 模式工作台路由（★ 2026-10-26 P4：全部改为**插件贡献路由**）。
 *
 * dev / wf / clip 三个模式的插件（dev-mode / wf-mode / clip-mode）在 manifest 的
 * `contributes.routes` 里声明了 /code、/workflow、/clip，由 `syncPluginRoutes()`
 * 在插件快照到位后 addRoute —— 与 ops/sec/shop 同一机制。因此这里**不再有静态表**：
 *
 *   · 为什么必须这样：模式 = 插件能力开关。静态路由会在插件停用/未打包时仍然存在，
 *     于是「入口还在、页面在、后端插件没了」—— 停用等于没停。
 *   · 冷启动直接落在这些路径上时，路由尚未注册 → 末尾兜底路由渲染 RouteFallback
 *     （"还在载入"），插件路由一到自动再进一次（见 whenPluginRoutesSynced /
 *     recoverIfCurrentRouteUnmatched）。这段时序对 ops/sec/shop 早就是常态。
 *   · 组件来源仍是构建期生成表 PLUGIN_VIEW_LOADERS（经 resolvePluginComponent），
 *     未选中的模式不会产出 chunk，`--modes` 裁剪语义不变。
 */

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/chat' },
  {
    // 独立子窗口承载的差异查看器（桌面端开真窗口时加载这条路由）。
    // meta.bare = 不套应用外壳（无侧栏/顶栏），整窗交给页面自己画标题栏。
    path: '/diff-window',
    name: 'diff-window',
    component: () => import('../views/DiffWindow.vue'),
    meta: { title: '差异', bare: true, guest: true },
  },
  {
    // 学习场景独立窗口：note = 写笔记弹窗的独立版；video = 视频课工作台独立版（关窗自动合并回主窗）。
    // bare 不套应用外壳，整窗由 ChildWindowFrame 画标题栏（可拖动、可拖边缩放、最小化/最大化/关闭）。
    path: '/standalone/:kind',
    name: 'standalone',
    component: () => import('../views/StandaloneWindow.vue'),
    meta: { title: '独立窗口', bare: true, guest: true },
  },
  {
    // 独立执行窗口（2026-10-17）：把一个任务单独开 OS 窗口跑给用户/录屏看。
    // 只读执行监视器（状态 + 计划进度 + 消息流），交互仍在主窗口会话页。
    // 同 diff-window：bare 不套应用外壳；guest 免授权门禁（子窗口独立渲染进程）。
    path: '/task-window/:convId',
    name: 'task-window',
    component: () => import('../views/TaskRunWindow.vue'),
    meta: { title: '任务执行', bare: true, guest: true },
  },
  {
    // 超级剪贴板面板（2026-10-29）：独立透明置顶小窗，主进程用 childUrl('/clip-panel') 加载。
    // bare = 不套应用外壳（整窗自己画面板）；guest = 面板不该被授权门禁拦（历史是本地数据）。
    path: '/clip-panel',
    name: 'clip-panel',
    component: () => import('../views/ClipPanel.vue'),
    meta: { title: '剪贴板', bare: true, guest: true },
  },
  {
    // 宠物弹层（方案 B，2026-10-29）：菜单/任务面板/输入条/气泡各自独立小窗。
    path: '/pet-popup/:kind',
    name: 'pet-popup',
    component: () => import('../views/PetPopup.vue'),
    meta: { title: '宠物弹层', bare: true, guest: true },
  },
  {
    // 宠物伴星（2026-10-28）：独立透明置顶窗只挂这一页，不套应用外壳。
    path: '/pet-window',
    name: 'pet-window',
    component: () => import('../views/PetWindow.vue'),
    meta: { title: '宠物', bare: true, guest: true },
  },
  ...(MODE_VIEW_LOADERS.live
    ? [{
        // 直播模式：人工直播 / 宠物直播 / 直播游戏共用一条合成与推流管线。
        path: '/live',
        name: 'live',
        component: MODE_VIEW_LOADERS.live,
        meta: { title: '直播模式' },
      } as RouteRecordRaw]
    : []),
  {
    path: '/home',
    name: 'home',
    component: () => import('../views/Home.vue'),
    meta: { title: '首页' },
  },
  // 内容馆独立入口（问题账本 #22）：不绑学习模式，更多菜单/笔记页可达
  {
    path: '/video-hub',
    name: 'video-hub',
    component: () => import('../views/VideoHubView.vue'),
    meta: { title: '视频馆' },
  },
  {
    path: '/library',
    name: 'library-hall',
    component: () => import('../views/LibraryView.vue'),
    meta: { title: '图书馆' },
  },
  ...(CUSTOM_VISUAL_VIEW_LOADERS.workbench
    ? [{
        path: `${CUSTOM_VISUAL_MODE_ROUTE_PREFIX}/:modeKey`,
        name: 'custom-visual-learning',
        component: CUSTOM_VISUAL_VIEW_LOADERS.workbench,
        meta: { title: '自定义视觉模式', mobilePageShell: true },
      } as RouteRecordRaw]
    : []),
  ...(CUSTOM_VISUAL_VIEW_LOADERS.author
    ? [{
        path: '/visual-mode-author',
        name: 'visual-mode-author',
        component: CUSTOM_VISUAL_VIEW_LOADERS.author,
        meta: { title: '视觉模式作者台', mobilePageShell: true },
      } as RouteRecordRaw]
    : []),
  {
    path: '/license',
    name: 'license',
    component: () => import('../views/License.vue'),
    meta: { title: '授权激活', guest: true },
  },
  {
    // 授权管理（已激活后从「更多」进）：看当前码/版本档位/机器绑定，并可换码。
    // 与 /license 的分工见 LicenseManage.vue 顶部注释。
    path: '/license-manage',
    name: 'license-manage',
    component: () => import('../views/LicenseManage.vue'),
    meta: { title: '授权管理' },
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('../views/Login.vue'),
    meta: { title: '登录', guest: true },
  },
  {
    // multi 模式首次安装：创建管理员账号（仅 setupRequired 时由守卫导入）
    path: '/setup',
    name: 'setup',
    component: () => import('../views/Setup.vue'),
    meta: { title: '初始化管理员', guest: true },
  },
  {
    path: '/admin/workspace',
    name: 'admin-workspace',
    component: () => import('../views/admin/WorkspaceAdmin.vue'),
    meta: { title: '企业空间', requiresTenantAdmin: true },
  },
  {
    path: '/admin/workspaces',
    name: 'admin-workspaces',
    component: () => import('../views/admin/Workspaces.vue'),
    meta: { title: '企业管理', requiresSuperAdmin: true },
  },
  {
    path: '/admin/enterprise',
    name: 'admin-enterprise',
    component: () => import('../views/admin/Enterprise.vue'),
    meta: { title: '平台工作台', requiresSuperAdmin: true },
  },
  {
    path: '/admin/gateway',
    name: 'admin-gateway',
    component: () => import('../views/admin/Gateway.vue'),
    meta: { title: '模型网关', requiresSuperAdmin: true },
  },
  {
    path: '/admin/design-image-requests',
    name: 'admin-design-image-requests',
    component: () => import('../views/admin/DesignImageRequests.vue'),
    meta: { title: '生图请求记录', requiresSuperAdmin: true },
  },
  {
    // 安全与入口（2026-12-19，融入百智办公 B5/B3）
    path: '/admin/security',
    name: 'admin-security',
    component: () => import('../views/EnterpriseSecurityPanel.vue'),
    meta: { title: '安全与入口', requiresSuperAdmin: true },
  },
  {
    // 记忆同步源管理（2026-12-19，融入 OpenHuman O1）
    path: '/memory-sync',
    name: 'memory-sync',
    component: () => import('../views/MemorySyncManager.vue'),
    meta: { title: '记忆同步' },
  },
  {
    // 管理后台（multi 模式 + admin 权限点）：组织 / 角色 / 用户 / 权限
    path: '/admin/users',
    name: 'admin-users',
    component: () => import('../views/admin/Users.vue'),
    meta: { title: '平台用户', requiresSuperAdmin: true },
  },
  {
    path: '/admin/feedback',
    name: 'admin-feedback',
    component: () => import('../views/admin/Feedback.vue'),
    meta: { title: '平台反馈', requiresSuperAdmin: true, networkEditionOnly: true },
  },
  {
    path: '/admin/custom-requests',
    name: 'admin-custom-requests',
    component: () => import('../views/admin/CustomRequests.vue'),
    meta: { title: '推广中心', requiresSuperAdmin: true },
  },
  {
    path: '/admin/orgs',
    name: 'admin-orgs',
    component: () => import('../views/admin/Orgs.vue'),
    meta: { title: '平台组织', requiresSuperAdmin: true },
  },
  {
    path: '/admin/roles',
    name: 'admin-roles',
    component: () => import('../views/admin/Roles.vue'),
    meta: { title: '平台角色', requiresSuperAdmin: true },
  },
  {
    // 移动端首页「智能体指挥台」：运行中数量 + 任务列表 + 自动派活（TabBar「工作」落地页）
    path: '/mobile-home',
    name: 'mobile-home',
    component: () => import('../views/MobileHome.vue'),
    meta: { title: '指挥台', mobilePageShell: true, mobileOwnHeader: true },
  },
  {
    path: '/chat',
    name: 'chat',
    component: () => import('../views/Chat.vue'),
    meta: { title: '任务' },
  },
  {
    path: '/scheduled-tasks',
    name: 'scheduled-tasks',
    component: () => import('../views/ScheduledTasks.vue'),
    meta: { title: '定时任务' },
  },
  {
    path: '/audit',
    name: 'audit-timeline',
    component: () => import('../views/AuditTimeline.vue'),
    meta: { title: '审计时间线' },
  },
  {
    // 任务看板（议题层）：跨会话的项目层。刻意不进 App.vue / WebTopBar.vue 的
    // 侧栏白名单 —— 那两个数组有测试按字面量断言，且看板要完整宽度。
    path: '/task-board',
    name: 'task-board',
    component: () => import('../views/TaskBoard.vue'),
    meta: { title: '任务看板' },
  },
  {
    // 对比中心（2026-12-14）：A/B(/C) 来源 → 目录条目 / 文本并排 / 图片 / 表格 / 三路合并。
    // 独立功能页（非模式）：不参与模式授权裁剪；后端 API 见 apps/server/src/routes/diff.ts。
    path: '/diff',
    name: 'diff-hub',
    component: () => import('../views/DiffHub.vue'),
    meta: { title: '对比中心' },
  },
  {
    // 通讯录（核心模块 2026-12-15）：联系人 CRUD + 名片/二维码/vCard 文本识别。
    // 后端 API 见 apps/server/src/routes/contacts.ts（/api/contacts）。
    path: '/contacts',
    name: 'contacts',
    component: () => import('../views/Contacts.vue'),
    meta: { title: '通讯录' },
  },
  {
    // 邮件（核心模块 2026-12-15）：IMAP 收 + 解析 + 一键退订 + 快捷回复（SMTP 发送）。
    // 后端 API 见 apps/server/src/routes/mail.ts（/api/mail）。同步/发送需真实账号与网络。
    path: '/mail',
    name: 'mail',
    component: () => import('../views/Mail.vue'),
    meta: { title: '邮件' },
  },
  {
    path: '/phone-use',
    name: 'phone-use',
    component: () => import('../views/PhoneUseSettings.vue'),
    meta: { title: '手机操作', mobileSettingsChild: true, mobileOwnHeader: true },
  },
  {
    // 跨设备剪贴板（2026-12-10,P0）：移动端同步历史列表；从设置「剪贴板」分区进入
    path: '/clip-sync',
    name: 'clip-sync',
    component: () => import('../views/ClipSyncMobile.vue'),
    meta: { title: '跨设备剪贴板', mobileSettingsChild: true, mobileOwnHeader: true },
  },
  {
    // 多设备协同中心（2026-12-11）：设备列表 / KVM 布局画布 / 通知过滤 / 互传入口
    path: '/multi-device',
    name: 'multi-device',
    component: () => import('../views/MultiDevice.vue'),
    meta: { title: '多设备协同' },
  },
  {
    // 跨设备文件互传（2026-12-11，P1）：独立页，不放进 /remote（避免与远控「会话独占」语义纠缠）
    path: '/transfer',
    name: 'transfer',
    component: () => import('../views/Transfer.vue'),
    meta: { title: '文件互传' },
  },
  {
    // 移动版文件互传（2026-12-11，P1）：发送到电脑 / 接收落 Directory.Data
    path: '/transfer-mobile',
    name: 'transfer-mobile',
    component: () => import('../views/TransferMobile.vue'),
    meta: { title: '文件互传', mobileSettingsChild: true, mobileOwnHeader: true },
  },
  {
    // 移动版通知同步（2026-12-11，P1）：权限状态显性化 + 去系统设置授权入口
    path: '/notif-sync',
    name: 'notif-sync',
    component: () => import('../views/NotifSyncMobile.vue'),
    meta: { title: '手机通知同步', mobileSettingsChild: true, mobileOwnHeader: true },
  },
  {
    path: '/pet-settings',
    name: 'pet-settings',
    component: () => import('../views/PetSettings.vue'),
    meta: { title: '宠物设置' },
  },
  {
    path: '/publish-queue',
    name: 'publish-queue',
    component: () => import('../views/PublishQueue.vue'),
    meta: { title: '发布中心' },
  },
  {
    // 办公工作台（P2）：文件树 / 文档画布 / AI 右栏；入口在顶栏「工作台」。
    // 与 /chat 同属 office 模式（MODE_ROUTE_KEYS 已映射），切换不回聊天页布局。
    path: '/office',
    name: 'office-workbench',
    component: () => import('../views/office/OfficeWorkbench.vue'),
    meta: { title: '办公工作台', mobilePageShell: true },
  },
  // 大厦办公 / 星系办公：各为独立模式，两个一键切换（不挂在办公模式侧栏内）
  {
    path: '/tower',
    name: 'tower-office',
    component: () => import('../views/WorkforceSpace.vue'),
    meta: { title: '大厦办公', mobilePageShell: true },
  },
  {
    path: '/nebula',
    name: 'nebula-office',
    component: () => import('../views/WorkforceSpace.vue'),
    meta: { title: '星系办公', mobilePageShell: true },
  },
  {
    path: '/chat-hub',
    name: 'chat-hub',
    component: () => import('../views/ChatHub.vue'),
    meta: { title: '消息' },
  },
  {
    path: '/chat/:convId',
    name: 'chat-detail',
    component: () => import('../views/Chat.vue'),
  },
  {
    path: '/peers',
    name: 'peers',
    component: () => import('../views/Peers.vue'),
    meta: { title: '客户端节点' },
  },
  {
    path: '/team',
    name: 'team',
    component: () => import('../views/TeamHub.vue'),
    meta: { title: '团队工作台' },
  },
  {
    path: '/connections',
    name: 'connections',
    component: () => import('../views/Connections.vue'),
    meta: { title: 'IM 连接' },
  },
  {
    path: '/knowledge',
    name: 'knowledge',
    component: () => import('../views/Knowledge.vue'),
    meta: { title: '知识库', guest: true },
  },
  {
    // 效率中心：笔记 / 任务 / 随手记 三段（docs/笔记任务随手记三分离方案-2026-12-14.md）
    path: '/efficiency',
    name: 'efficiency',
    component: () => import('../views/Efficiency.vue'),
    meta: { title: '效率' },
  },
  {
    // 笔记旧路由 → 重定向到效率中心（保留 query 参数如 noteId）
    path: '/notes',
    redirect: (to: { query: Record<string, unknown> }) => ({ path: '/efficiency', query: { ...to.query, tab: 'notes' } }),
  },
  {
    // 资讯中心：公开 RSS 聚合 + 应用内正文 + 证券行情。
    // 独立功能页，不改变当前工作模式；移动端底部导航和管理页模式切换都不承接它。
    path: '/news',
    name: 'news',
    component: () => import('../views/News.vue'),
    meta: { title: '资讯' },
  },
  {
    // 舆情分析：资讯情感分类 + 企业舆情档案 + 上市公司 K 线快照。
    path: '/sentiment',
    name: 'sentiment',
    component: () => import('../views/Sentiment.vue'),
    meta: { title: '舆情' },
  },
  {
    path: '/models',
    name: 'models',
    component: () => import('../views/Models.vue'),
    meta: { title: '模型平台', mobileSettingsChild: true },
  },
  {
    // 免费 Token 中心（2027-01-01）：主线内建，避免随可选插件被版本档裁掉
    path: '/free-token-center',
    name: 'free-token-center',
    component: () => import('../views/FreeTokenCenter.vue'),
    meta: { title: '免费 Token 中心', mobileSettingsChild: true },
  },
  {
    path: '/models/:platformId',
    name: 'platform-detail',
    component: () => import('../views/PlatformDetail.vue'),
    meta: { title: '平台详情' },
  },
  {
    // MCP 管理已并入 /tools 工具页「MCP 服务」tab；旧路由重定向兼容历史链接与插件注入
    path: '/mcp',
    redirect: { path: '/tools', query: { tab: 'mcp' } },
  },
  {
    path: '/mcp/:id',
    redirect: (to) => ({ path: '/tools', query: { tab: 'mcp', focus: String(to.params.id ?? '') } }),
  },
  {
    path: '/tools',
    name: 'tools',
    component: () => import('../views/ToolMarket.vue'),
    meta: { title: '工具与连接' },
  },
  {
    path: '/skills',
    name: 'skills',
    component: () => import('../views/Skills.vue'),
    meta: { title: 'Skill 商店' },
  },
  {
    path: '/page-assets',
    name: 'page-assets',
    component: () => import('../views/page-assets/PageAssets.vue'),
    meta: { title: '页面资产' },
  },
  {
    path: '/skills/:id',
    name: 'skill-detail',
    component: () => import('../views/Skills.vue'),
    meta: { title: 'Skill 技能', mobileSettingsChild: true },
  },
  {
    path: '/agents',
    name: 'agents',
    component: () => import('../views/Agents.vue'),
    meta: { title: '智能体', mobileSettingsChild: true },
  },
  {
    path: '/browser',
    name: 'browser',
    component: () => import('../views/Browser.vue'),
    meta: { title: '浏览器' },
  },
  {
    path: '/agents/:id',
    name: 'agent-canvas',
    component: () => import('../views/AgentCanvas.vue'),
    meta: { title: '智能体画布' },
  },
  {
    path: '/distill',
    name: 'distill',
    component: () => import('../views/SkillDistill.vue'),
    meta: { title: 'Skill 蒸馏' },
  },
  {
    path: '/memory',
    name: 'memory',
    component: () => import('../views/MemoryPage.vue'),
    meta: { title: '记忆中心' },
  },
  {
    path: '/plugins',
    name: 'plugins',
    component: () => import('../views/PluginsPage.vue'),
    meta: { title: '插件管理' },
  },
  // 远程控制「控制端」页（remote-control 插件）：手机/局域网浏览器访问被控端托管的
  // 本页完成配对（授权码）并全屏操控被控端电脑。
  // bare = 不套应用外壳；guest = 免 license 门禁（控制端鉴权是插件层授权码/设备令牌）。
  //
  // ★ 插件选择集驱动：未选 remote-control 的包，SHELL_VIEW_LOADERS 里没有这一段 →
  //   路由与 chunk 都不产出（此前是静态 import，任何 --plugins 组合都裁不掉它）。
  ...(SHELL_VIEW_LOADERS['remote-control']
    ? [{
        path: '/remote',
        name: 'remote',
        component: SHELL_VIEW_LOADERS['remote-control'].page,
        meta: { title: '远程控制', bare: true, guest: true },
      } as RouteRecordRaw]
    : []),
  {
    path: '/assist/:token',
    name: 'assist',
    component: () => import('../views/BrowserAssist.vue'),
    meta: { title: '接力', bare: true, guest: true },
  },
  {
    path: '/data-sources',
    name: 'data-sources',
    component: () => import('../views/DataSourcesPage.vue'),
    meta: { title: '数据源' },
  },
  {
    path: '/ontologies',
    name: 'ontologies',
    component: () => import('../views/OntologyPage.vue'),
    meta: { title: '本体管理' },
  },
  {
    path: '/std-attributes',
    name: 'std-attributes',
    component: () => import('../views/StdAttributesPage.vue'),
    meta: { title: '标准属性' },
  },
  {
    path: '/sql-console',
    name: 'sql-console',
    component: () => import('../views/DataConsolePage.vue'),
    meta: { title: 'SQL 控制台' },
  },
  {
    path: '/document-types',
    name: 'document-types',
    component: () => import('../views/DocumentTypesPage.vue'),
    meta: { title: '文档类型' },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('../views/Settings.vue'),
    // mobilePageShell（Task 11.2）：移动端用页面自带四段式骨架（MobilePageShell），
    // 共享壳据此隐藏 mobile-topbar；仅移动外壳消费，桌面端无感。
    meta: { title: '设置', mobilePageShell: true },
  },
  {
    path: '/system-monitor',
    name: 'system-monitor',
    component: () => import('../views/SystemMonitor.vue'),
    meta: { title: '电脑资源监控', requiresSystemSettings: true },
  },
  {
    // ★ 兜底页（2026-10-16）：**必须留在数组最后**（vue-router 按注册顺序匹配，前面先命中）。
    //
    // 为什么要有（用户实报「切到别的模式还是黑屏、没有任何报错」）：无匹配路径时
    // `<router-view>` 什么都不渲染，深色主题下整个内容区就是一块黑，控制台只有一条
    // `[Vue Router warn]: No match found ...` —— 用户不知道发生了什么，也退不出来。
    // 兜底页把这种状态变成「看得见的一句话 + 一个出口按钮」。
    // 插件贡献的模式路由（/ops、/sec、/shop）冷启动时还没注册，也会先落到这里，
    // 页面文案因此分「插件层还没就绪」与「真的没有这个地址」两种（见 RouteFallback.vue）。
    //
    // ⚠️ meta.fallback 是给守卫认的标记：挂了它之后 `to.matched` 不再为空，
    //    所有「是否没匹配上」的判断都必须改用 isFallbackRoute()（见其注释）。
    path: '/:pathMatch(.*)*',
    name: 'route-fallback',
    component: () => import('../views/RouteFallback.vue'),
    // 不给 guest：未激活授权时，无匹配路径仍应被授权门禁弹到 /license（与挂兜底页之前一致）。
    meta: { title: '页面未就绪', fallback: true },
  },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

// 移动端（Capacitor）屏蔽的桌面专属路由。插件动态路由还会额外检查 meta.desktopOnly。
const MOBILE_BLOCKED_PATHS = new Set([
  '/code', '/embedded', '/browser', '/distill', '/ontologies', '/std-attributes',
  '/sql-console', '/data-sources', '/peers', '/connections',
  '/diff-window', '/task-window', '/clip-panel', '/live',
  '/pet-settings', '/pet-window', '/pet-popup', '/git-explorer',
]);

function isMobileBlockedPath(path: string): boolean {
  for (const blocked of MOBILE_BLOCKED_PATHS) {
    if (path === blocked || path.startsWith(blocked + '/')) return true;
  }
  return false;
}

/**
 * 模式路由 → 模式 key。授权分级（版本档）据此拦截**未授权模式**的路由。
 *
 * 为什么要在这里拦：前端隐藏入口只挡住了"点得着"的路径，手输 `#/ops`、
 * 历史书签、外部跳转仍能直达 —— 这层是「前端入口禁用」的兜底，缺了它等于没禁。
 * 注意运维/安全是插件贡献的路由（`syncPluginRoutes` 动态加），也要一并覆盖。
 */
const MODE_ROUTE_KEYS: Record<string, AppMode> = {
  '/chat': 'office',
  '/live': 'live',
  '/pet-settings': 'office',
  '/scheduled-tasks': 'office',
  '/audit': 'office',
  '/task-board': 'office',
  '/publish-queue': 'office',
  '/office': 'office',
  '/workflow': 'wf',
  '/automation': 'rpa',
  '/code': 'dev',
  '/embedded': 'embedded',
  '/clip': 'clip',
  '/ops': 'ops',
  '/sec': 'sec',
  '/shop': 'shop',
  '/learning': 'learning',
  '/learning-v2': 'learning',
  '/learning/guardian': 'learning',
  '/visual-learning': 'visual-learning',
  '/visual-mode-author': 'visual-learning',
  '/director': 'director',
  '/design-studio': 'design-studio',
  '/modeling-studio': 'modeling-studio',
  '/cnc-studio': 'cnc-studio',
  '/electronics-studio': 'electronics-studio',
  '/game-studio': 'game-studio',
  '/video-commerce': 'video-commerce',
};

/**
 * 路由 → 模式唯一口径。
 *
 * 静态表保留别名（/learning-v2、/office 等）；插件 / 运行时模式必须再走
 * allModeDefs 反查，否则 /game-studio、/director 会出现“页面是工作台，
 * activeMode 仍是 office”的串模式问题。
 */
function resolveRouteMode(path: string): AppMode | undefined {
  return MODE_ROUTE_KEYS[path] ?? (modeKeyOfRoute(path) as AppMode | null) ?? undefined;
}

/** 未授权模式的重定向落点：第一个可见模式的路由（阉割版 = /chat）。 */
function firstLicensedRoute(): string {
  const first = visibleModeDefs.value[0];
  return first ? modeRoute(first.key) : '/chat';
}

/**
 * 模式路由是否**真的注册在路由表里**（★ 2026-10-16 新增，治「切换模式后黑屏」）。
 *
 * 为什么需要：`/ops`、`/sec`、`/shop` 这类模式路由由插件贡献、冷启动时才 addRoute。
 *   「模式记忆」重定向（下面 beforeEach 里 /chat → modeRoute(activeMode)）此前**不看
 *   目标路由存不存在**就直接把用户送过去 —— 一旦那个插件路由还没注册上（dev 冷启动
 *   后端慢、插件接口 403、插件被禁用），重定向的落点就是一条无匹配路径：
 *   内容区整块空白、控制台只有一条 `No match found` 的 warn，且**每次想去对话都被弹回
 *   同一个空白页** —— 用户看到的就是「切到别的模式还是黑屏」。有了这道判断，
 *   路由没就绪时就不再抢着重定向，用户能正常去 /chat，等插件路由真到了再走模式记忆。
 *
 * ⚠️ 用 getRoutes().some(path 相等) 而不是 router.hasRoute(name)：模式 key 与路由 name
 *   并不总是一致（office→'chat'、dev→'code'、wf→'workflow'），只有 path 口径是统一的。
 *   也不用 router.resolve()：它对无匹配路径同样会打那条 warn（白白刷控制台）。
 */
function isModeRouteRegistered(m: AppMode): boolean {
  if (isCustomVisualModeKey(m)) {
    return router.getRoutes().some((r) =>
      r.path === `${CUSTOM_VISUAL_MODE_ROUTE_PREFIX}/:modeKey`,
    );
  }
  const target = modeRoute(m);
  return router.getRoutes().some((r) => r.path === target);
}

/**
 * 「这条导航到底有没有落在一个真页面上」的统一口径（2026-10-16 与兜底页一起引入）。
 *
 * 为什么不能只看 `to.matched.length === 0`：末尾挂了一条 `/:pathMatch(.*)*` 兜底路由之后，
 * 任何无匹配路径都会 matched 到兜底页 ⇒ length 恒 ≥1，旧判断全部失效。所以改成看
 * `meta.fallback` 标记。**凡是要判断"没匹配上"的地方都必须走这里**，别再写 length===0。
 */
function isFallbackRoute(r: { matched: Array<{ meta?: Record<string, unknown> }> }): boolean {
  return r.matched.length === 0 || r.matched.some((m) => !!m.meta?.fallback);
}

/**
 * 插件路由「首次同步完成」的信号 —— 治冷启动竞态，也是兜底页「自动再进一次」的扳机。
 *
 * `/ops`、`/sec`、`/shop` 的模式路由**是插件贡献的**（见各插件 manifest 的
 * `contributes.routes`），RouteRecord 由 `syncPluginRoutes()` 在
 * `onMounted → pluginStore.refresh()` 之后才 addRoute。而冷启动时用户可能一上来
 * 就落在这些路径上：桌面端上次会话的窗口 URL、书签、外部跳转、移动端 deep link、
 * 多窗口的第二个窗口。首次导航跑在 addRoute 之前 → 无匹配。
 *
 * ★★ 2026-10-16 撤掉「守卫里阻塞等插件路由」的旧兜底（用户实报「切到运维模式整块黑屏」
 *    ＋控制台只有一条 `No match found for location with path "/ops"`）。
 * 旧做法：`to.matched` 为空且目标是模式路由时 `await waitForPluginRoutes()`（3s，dev 一度
 *   放宽到 10s）再重导航。两个问题：
 *     ① **等待期间内容区什么都没有** —— 导航挂在 pending，`<router-view>` 不渲染，
 *        深色主题下看就是"黑屏"，且这段时间点什么都没反应（导航被占住）；
 *     ② 等待有上限，超时后照样落在「没这条路由」上 —— 后端慢（dev 现编译）时只是把黑屏推迟。
 * 现做法：**不阻塞**，让这次导航按「没匹配上」走完 → 末尾的兜底路由接住它 → 渲染
 *   RouteFallback（"还在载入 / 没有这个页面" + 重试 + 回对话）；插件路由一注册完就
 *   自动再进一次（本信号 + recoverIfCurrentRouteUnmatched 两条路都盯着）。
 *   冷启动 / 后端慢 / 插件被禁用三种情况走同一条路径，不再有三套时序假设。
 */
let pluginRoutesSynced = false;
let resolvePluginRoutesSynced: (() => void) | null = null;
const pluginRoutesSyncedSignal = new Promise<void>((resolve) => {
  resolvePluginRoutesSynced = resolve;
});

/** 插件路由首次同步完成的信号；已同步则立即 resolve。兜底页据此决定"自动再进一次"的时机。 */
export function whenPluginRoutesSynced(): Promise<void> {
  return pluginRoutesSynced ? Promise.resolve() : pluginRoutesSyncedSignal;
}

/** 插件路由是否已同步过（同步即真值、不回退）。兜底页据此区分「还在加载」与「确实没有」。 */
export function arePluginRoutesSynced(): boolean {
  return pluginRoutesSynced;
}

function markPluginRoutesSynced(): void {
  if (pluginRoutesSynced) return;
  pluginRoutesSynced = true;
  resolvePluginRoutesSynced?.();
  resolvePluginRoutesSynced = null;
}

router.beforeEach(async (to) => {
  // 移动端重功能路由重定向到对话页，避免手动输 URL 进入
  if (isCapacitor && isMobileBlockedPath(to.path)) {
    // ★ 回 /chat 前必须把 activeMode 拨回 office（2026-10-25 真机空白根因）：
    //   localStorage 恢复出被屏蔽的模式（如 dev，legacy yz:code:active 迁移）时，
    //   下面「模式记忆」会把 /chat 再次弹回 /code → 本分支又弹回 /chat → 无限重定向，
    //   vue-router 判定死循环并**中止导航**：内容区永远空白、route.name 落空 →
    //   标题落到兜底「日常办公助手」、顶栏变成 App 级形态（真机截图全部吻合）。
    //   先拨回 office，模式记忆便不再抢跳，环从源头断开。
    if (activeMode.value !== 'office') setMode('office');
    return { path: '/chat' };
  }
  // multi 模式登录门禁：未初始化 → /setup 首次管理员创建；未登录 → /login。
  // /license、/login、/setup、meta.guest 页面放行。
  // guest 本地单机没有登录概念：即使手输 /login 或 /setup，也必须回应用主页。
  const authStore = useAuthStore();
  if (!authStore.statusLoaded) {
    // 本机内嵌后端（桌面/移动端）是异步拉起的：先等端口就绪再探鉴权状态，
    // 否则冷启动首个 /auth/status 会打空，导致「线上后端误免登录 / 个人版本机误判」。
    if (!hasRemoteBackendConfigured()) await waitForBackend();
    await authStore.fetchStatus();
  }
  const guestAuthRedirect = guestAuthEntryRedirect(to.path, authStore.authRequired);
  if (guestAuthRedirect) return { path: guestAuthRedirect };
  if (authStore.authRequired) {
    // 带着合法 token 刷新页面时，权限可能还没加载（模式过滤/管理页判定都依赖它）
    if (!authStore.user && localStorage.getItem('auth_token')) {
      await authStore.loadUser();
    }
    if (to.path !== '/setup' && to.path !== '/login' && to.path !== '/license' && !to.meta.guest) {
      if (authStore.setupRequired) return { path: '/setup' };
      if (!authStore.isLoggedIn) return { path: '/login' };
      // 首次登录未设密码：带 token0 进主界面会让每个业务接口 403，被各页面包装成
      // 「尚未配置模型平台 / 预检暂不可用」等迷惑文案（2027-01-01 实测）→ 直接弹回改密页。
      if (authStore.mustChangePassword) return { path: '/login' };
    }
  }
  // 不需要激活码的产品形态（个人版 / 移动端 / 企业登录版）：授权页与授权管理页不再可达。
  if ((to.path === '/license' || to.path === '/license-manage') && !authStore.activationRequired) {
    return { path: authStore.authRequired && !authStore.isLoggedIn ? '/login' : '/chat' };
  }
  // 授权码门禁：仅旧式单机试用包需要；未激活时拦截到授权页（license/login 页本身放行）
  if (to.path !== '/license' && to.path !== '/login' && !to.meta.guest) {
    const licenseStore = useLicenseStore();
    await licenseStore.init();
    if (authStore.activationRequired && !licenseStore.verified) {
      return { path: '/license' };
    }
  }
  // multi 模式：模式路由还要过用户菜单权限（menu.<mode>），角色没给的模式弹回第一个可用模式
  if (authStore.authRequired && authStore.isLoggedIn && Object.keys(MODE_ROUTE_KEYS).includes(to.path)) {
    const modeKey = resolveRouteMode(to.path);
    if (authStore.permissions.length && !authStore.hasPermission('menu.' + modeKey)) {
      return { path: '/chat' };
    }
  }
  // 平台管理后台只对内置超级管理员开放；企业管理员走独立的企业空间页。
  if (to.meta.requiresSuperAdmin) {
    if (!authStore.isLoggedIn || !authStore.isSuperAdmin) {
      return { path: '/chat' };
    }
  }
  if (to.meta.requiresTenantAdmin) {
    if (!authStore.isLoggedIn || !authStore.isTenantAdmin) {
      return { path: '/chat' };
    }
  }
  if (to.meta.requiresAdmin) {
    if (!authStore.isLoggedIn || (!authStore.isSuperAdmin && !authStore.isTenantAdmin)) {
      return { path: '/chat' };
    }
  }
  if (to.meta.requiresSystemSettings && authStore.authRequired && !authStore.isSuperAdmin) {
    return { path: '/chat' };
  }
  if (
    to.meta.networkEditionOnly
    && !isNetworkEditionProduct({
      isElectron,
      isShellMode,
      isPersonalEdition: authStore.isPersonalEdition,
    })
  ) {
    return { path: '/chat' };
  }
  // ★ 版本档 + 构建期裁剪：目标路由属于未授权、或未编译进本包的模式 → 挡回首个可用模式。
  //   必须在 licenseStore.init() 之后 —— 授权信息（放行模式清单）是 init 时拿到的，
  //   放在前面会因 modes 未就绪而全部放行（等于没拦）。
  const targetMode = resolveRouteMode(to.path);
  if (targetMode && !isModeAvailable(targetMode)) {
    return { path: firstLicensedRoute() };
  }
  /**
   * ★★★ 直接进模式路由（手输 / 刷新 / 书签）必须同步 activeMode（2026-10-21 实测踩到）：
   *   此前只有「弹出窗口」会同步。主窗口直接打开 `#/clip` 时 activeMode 仍停在办公 →
   *   工作台里「新建项目」调用 createConversation 带的是 office →
   *   **剪辑项目被静默存成一条办公会话**（列表里看不到，工程文件却写了），
   *   用户只看到"点新建没反应"。这正是剪辑方案里记过的同类缺陷，换个入口又冒出来。
   *   /chat 不参与同步：它映射到 office，且下面「模式记忆」重定向依赖原 activeMode。
   */
  if (targetMode && targetMode !== 'office' && activeMode.value !== targetMode) {
    setMode(targetMode);
  }
  // 会话独立窗口（window=conv，2026-10-18）：强制办公形态。子窗口与主窗口共享
  // localStorage 的 yz:mode —— 主窗口若停在 dev 等模式，这里不先把 activeMode 拨回
  // office，下面那条「模式记忆」就会把 /chat 弹到别的模式工作台，会话窗口直接串台。
  // 只影响子窗口自身（写回 localStorage，主窗口运行中不重读，可接受）。
  if (to.query?.window === 'conv' && activeMode.value !== 'office') {
    setMode('office');
  }
  // ★ 移动端：恢复出的模式若落在屏蔽路径（dev/浏览器等，来自旧版本 localStorage 或
  //   legacy yz:code:active 迁移），就地归位 office —— 否则 /chat 会以 dev 风味渲染
  //   （代码欢迎页/代码输入框），而模式记忆又被上面第二道闸拦住，模式永远错位。
  if (isCapacitor && activeMode.value !== 'office' && isMobileBlockedPath(modeRoute(activeMode.value))) {
    setMode('office');
  }
  // 学习任务必须留在学习模式内完成：场景卡/陪练任何按钮都不应把用户送进办公聊天详情。
  // 这是交互层的兜底，模式切换器会先 setMode('office') 再导航，不会被误拦。
  if (to.name === 'chat-detail' && activeMode.value === 'learning') {
    return { path: '/learning' };
  }
  // 模式记忆（泛化）：停留在非办公模式时去了别的页面，再回「任务」应恢复该模式工作台。
  // 各模式是同一份工作上下文的多个视图，切换入口统一在顶栏模式下拉（原「任务」项）。
  // ★ 只拦「列表页」/chat；学习模式自己的 /chat/:convId 已在上方单独挡回 /learning。
  //   页面内场景/陪练不再依赖聊天详情路由，避免任务跨模式或重复建会话。
  if (
    to.path === '/chat' &&
    activeMode.value !== 'office' &&
    // 当前模式已失权 / 未编译进本包时不再跳回它（否则换低档码或精简包会弹到不存在的页面）
    isModeAvailable(activeMode.value) &&
    // ★ 2026-10-16：目标模式路由还没注册时**不许**抢着重定向 —— 否则落点是空白页，
    //   而且会把每一次「回对话」都弹回同一个空白页（见 isModeRouteRegistered 注释）。
    isModeRouteRegistered(activeMode.value) &&
    // ★ 2026-10-25：目标是移动端屏蔽路径（如 dev 的 /code）时不许跳 —— 与顶部屏蔽分支
    //   构成死循环的另一半。setMode 兜底在屏蔽分支里，这里是第二道闸。
     !(isCapacitor && isMobileBlockedPath(modeRoute(activeMode.value)))
  ) {
    return { path: modeRoute(activeMode.value) };
  }
  // ★ 冷启动竞态这里**刻意什么都不做**：/ops 这类插件贡献的模式路由此时还没 addRoute，
  //   本次导航会落到末尾的兜底路由（meta.fallback）→ 渲染 RouteFallback（"还在载入…"），
  //   插件路由一到（syncPluginRoutes → markPluginRoutesSynced）就自动再进一次。
  //   旧的"await 等插件路由再重导航"已撤 —— 见文件上方那段说明（等待期间就是黑屏）。
});

/** 动态挂载插件贡献的前端路由（在 usePluginStore.refresh 之后调用） */
export async function syncPluginRoutes(): Promise<void> {
  try {
    const pluginStore = usePluginStore();
    for (const r of pluginStore.routes) {
      if (isCapacitor && r.meta?.desktopOnly) continue;
      if (router.hasRoute(r.name)) continue;
      const built = resolvePluginComponent(r.component);
      const canBundle = !!(r.pluginId && r.frontendEntry && r.component);
      if (!built && !canBundle) continue;
      router.addRoute({
        path: r.path,
        name: r.name,
        component: (() => resolvePluginRouteComponent(r, built)) as () => Promise<unknown>,
        meta: r.meta,
      });
    }
    // 首次同步完成 → 放行冷启动里等着的导航（见 whenPluginRoutesSynced）
    markPluginRoutesSynced();
    // ★ 2026-10-26 P4：dev/wf/clip 的 /code、/workflow、/clip 也改成插件贡献后，
    //   首次导航一定跑在 addRoute 之前 → 上面「模式记忆」那道闸（isModeRouteRegistered）
    //   在冷启动时必然不成立，用户会停在 /chat 而不是自己的模式工作台。
    // ★★ 恢复改为**每次 sync 都尝试**（2026-11-16 移动端实锤「重启后学习模式还是
    //    聊天页面」）：原来仅首次恢复，但移动端冷启动首次 sync 常跑在**内嵌后端
    //    就绪之前** —— 快照为空 ⇒ /learning 尚未注册 ⇒ 恢复空转且 firstSync 被消费；
    //    等后端就绪、快照补齐再 sync 时已不再恢复 ⇒ 用户永远停在 /chat。
    //    恢复条件与 beforeEach 的「模式记忆」同语义（只认 /chat 列表页 + 模式可用 +
    //    路由已注册），多次执行安全：用户已切回 office 时天然跳过，不会打扰任何人。
    restoreActiveModeRouteAfterSync();
    recoverIfCurrentRouteUnmatched();
  } catch {
    /* plugin store 未就绪 */
  }
}

/**
 * 插件路由组件解析（P4 前端 bundle 化）：
 *   ① 优先从插件前端 bundle（yz://plugin/<id>/frontend/index.mjs）取视图 —— 视图不再编进主包；
 *   ② bundle 未构建 / 装载失败 / 没有这个视图 → 回落构建期 PLUGIN_VIEW_LOADERS；
 *   ③ 都没有 → 兜底页（绝不黑屏）。
 * ②是关键：打包链没跑 --with-frontend 时行为与以前完全一致，零回归。
 */
async function resolvePluginRouteComponent(
  r: { component?: string; pluginId?: string; frontendEntry?: string },
  built?: () => Promise<unknown>,
): Promise<unknown> {
  if (r.pluginId && r.frontendEntry && r.component) {
    const view = await loadPluginView(r.pluginId, r.frontendEntry, r.component).catch(() => undefined);
    if (view) return (view as { default?: unknown }).default ?? view;
  }
  if (built) {
    const m = await built();
    return (m as { default?: unknown })?.default ?? m;
  }
  return (await import('../views/RouteFallback.vue')).default;
}

/**
 * 插件路由首次同步后，若当前停在对话页而「记忆中的模式」路由刚就绪 → 回该模式工作台。
 *
 * 只做**首次**（见调用点）。判据与 beforeEach 的「模式记忆」逐条对齐（同一个语义，
 * 两处实现不要漂移）：非 office、模式可用（授权 ∩ 构建期裁剪）、目标路由确已注册。
 */
function restoreActiveModeRouteAfterSync(): void {
  const cur = router.currentRoute.value;
  // ★ 只认列表页 /chat：/chat/:convId 是用户明确要开的会话详情，不许弹回模式工作台
  //   （与 beforeEach 的模式记忆同一语义，两处实现不要漂移）
  if (cur.path !== '/chat') return;
  const m = activeMode.value;
  if (m === 'office' || !isModeAvailable(m) || !isModeRouteRegistered(m)) return;
  if (isCapacitor && isMobileBlockedPath(modeRoute(m))) return;
  void router.replace({ path: modeRoute(m), query: cur.query, hash: cur.hash });
}

/**
 * ★ 2026-10-16「迟到注册自愈」：路由注册完，若**当前**停在一条无匹配的路径上，就地重导航一次。
 *
 * 为什么必须有（用户实报「进运维模式再切别的模式还是黑屏、无报错」）：冷启动那条路径
 *   「等插件路由 → 3s(dev 10s) 超时 → 放行 → 导航带着 unmatched 落定」之后，路由表**才**
 *   补上 —— 而 Vue 不会因为你 addRoute 就重跑一次导航，`<router-view>` 便永远渲染空。
 *   页面上没有任何报错、外壳还在，观感就是"黑屏卡住"。
 *   有了这一句，无论注册迟到多久，当前页都会自己恢复。
 *
 * replace 而非 push：这条重导航是修页面，不是用户操作，不该进历史栈。
 * 防环：重导航会再走一遍 beforeEach，此时 matched 已非空（刚注册上）⇒ 不会再次触发；
 *   即便极端情况下仍匹配不上，coldStartRetried 也挡着那次「等待」分支。
 */
function recoverIfCurrentRouteUnmatched(): void {
  const cur = router.currentRoute.value;
  if (!isFallbackRoute(cur)) return;
  // 只捞「本该是模式页」的地址（/ops 这类插件路由）。两条不捞的理由：
  //   · START_LOCATION（首次导航还没落定，path='/'）：捞它就等于把用户**想去 /ops** 的
  //     那次导航改写成回首页 —— 而它随后会正常走完，无需插手；
  //   · 真正的野路径：捞它只会原地再失败一次，交给兜底页自己的「重试」按钮。
  const mode = resolveRouteMode(cur.path);
  if (!mode || !isModeRouteRegistered(mode)) return;
  void router.replace({ path: cur.path, query: cur.query, hash: cur.hash });
}

// 任何业务接口被改密闸 403 拦下时立即弹回改密页（不依赖用户再手动导航）。
onPasswordChangeRequired(() => {
  const authStore = useAuthStore();
  // 重新读一次 /auth/me 的 passwordUnset：空密码占位账号清掉 token0，不保留"自动登录"半程态。
  void authStore.loadUser().then(() => {
    authStore.mustChangePassword = true;
  });
  if (router.currentRoute.value.path !== '/login') {
    void router.replace({ path: '/login' });
  }
});

export default router;

<template>
  <!-- 桌面平台：可折叠带标签侧栏（分组导航） -->
  <nav v-if="isDesktop" class="side-nav side-nav-desktop" :class="{ collapsed }">
    <div class="nav-top">
      <button
        v-if="!collapsed"
        class="nav-collapse-top"
        type="button"
        title="收起侧栏"
        aria-label="收起侧栏"
        @click="toggle()"
      >
        <el-icon :size="16"><Fold /></el-icon>
        <span>收起侧栏</span>
      </button>
      <template v-for="g in navGroups" :key="g.label">
        <div v-if="!collapsed" class="nav-group-label">{{ g.label }}</div>
        <template v-for="item in g.items" :key="item.path">
          <el-tooltip
            :content="item.label"
            placement="right"
            :show-after="400"
            :disabled="!collapsed"
          >
            <router-link v-if="item.kind === 'route'" :to="item.path" class="nav-item" :class="{ active: isActive(item.path) }">
              <el-icon :size="20"><component :is="item.icon" /></el-icon>
              <span class="nav-label">{{ item.label }}</span>
            </router-link>
            <router-link v-else to="/settings" class="nav-item">
              <el-icon :size="20"><component :is="item.icon" /></el-icon>
              <span class="nav-label">{{ item.label }}</span>
            </router-link>
          </el-tooltip>
        </template>
      </template>
    </div>

    <div class="nav-bottom">
      <!-- ★★ 两个分支的判定必须用 `authStore.isLoggedIn`（已排除内部 guest 身份）：
           本地单机应用的后端恒定以 guest 作为数据归属身份，前端若用 `!!user` 判定，
           就会把 guest 渲染成"已登录账号"（绿点 + 用户名 + 退出登录），
           用户看到的正是「默认帮我登录了一个 guest 账号」（2026-09-22 反馈）。
           `isLoggedIn` 在 auth store 里已改为 `!!user && !isGuestIdentity(user)`。 -->
      <el-dropdown v-if="authStore.isLoggedIn" trigger="click" popper-class="sidenav-user-popper">
        <div class="nav-avatar-wrap" :title="userIdentityTitle(authStore.user)">
          <span class="nav-avatar">{{ userAvatarLabel(authStore.user) }}<i class="login-dot" /></span>
          <span class="nav-label nav-username">{{ userDisplayName(authStore.user) }}</span>
        </div>
        <template #dropdown>
          <el-dropdown-menu>
            <div class="user-dropdown-header">
              <span class="user-dropdown-name">{{ userDisplayName(authStore.user) }}<template v-if="authStore.user?.displayName && authStore.user?.username && authStore.user.displayName !== authStore.user.username"> · {{ authStore.user.username }}</template></span>
            </div>
            <el-dropdown-item @click="$router.push('/settings')">
              <el-icon><Setting /></el-icon>
              <span>设置</span>
            </el-dropdown-item>
            <el-dropdown-item @click="$router.push('/memory')">
              <el-icon><Collection /></el-icon>
              <span>记忆管理</span>
            </el-dropdown-item>
            <el-dropdown-item divided @click="$router.push('/data-sources')">
              <el-icon><DataLine /></el-icon>
              <span>数据源</span>
            </el-dropdown-item>
            <el-dropdown-item @click="$router.push('/ontologies')">
              <el-icon><Share /></el-icon>
              <span>本体管理</span>
            </el-dropdown-item>
            <el-dropdown-item @click="$router.push('/std-attributes')">
              <el-icon><Collection /></el-icon>
              <span>标准属性</span>
            </el-dropdown-item>
            <el-dropdown-item @click="$router.push('/sql-console')">
              <el-icon><Operation /></el-icon>
              <span>SQL 控制台</span>
            </el-dropdown-item>
            <el-dropdown-item @click="$router.push('/document-types')">
              <el-icon><Document /></el-icon>
              <span>文档类型</span>
            </el-dropdown-item>
            <el-dropdown-item v-for="it in pluginMoreItems" :key="'more-' + it.id" @click="$router.push(it.route)">
              <el-icon><component :is="resolvePluginIcon(it.icon)" /></el-icon>
              <span>{{ it.label }}</span>
            </el-dropdown-item>
            <el-dropdown-item v-if="authStore.activationRequired" divided @click="$router.push('/license-manage')">
              <el-icon><Key /></el-icon>
              <span>授权管理</span>
            </el-dropdown-item>
            <el-dropdown-item v-if="!isElectron" divided @click="authStore.logout()">
              <el-icon><SwitchButton /></el-icon>
              <span>退出登录</span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <!-- ★★★ 本机单机端（桌面 Electron ∪ 移动 Capacitor）→ 中性「本机」身份，**不给登录入口**
           （2026-09-27 修：此前是 `isElectron ? undefined : push('/login')` —— 移动端
           `isElectron` 为 false → 渲染成一个**点了进 /login 却登不进任何账号**的入口）。
           判据与 WebTopBar 完全一致：本地端身份自带（内嵌后端恒定 guest），无登录概念。
           ★ 桌面端形态见 WebTopBar 的 `.title-avatar.is-local`（桌面顶栏承担身份区，
           本侧栏分支只在 Web 窄窗/W 端 dock 场景出现）。 -->
      <el-tooltip v-else-if="isLocalClient || authStore.isPersonalEdition" content="本机" placement="right" :disabled="!collapsed">
        <div class="nav-avatar-wrap is-local">
          <span class="nav-avatar is-local">本</span>
          <span class="nav-label nav-username">本机</span>
        </div>
      </el-tooltip>
      <!-- Web 端才有真登录需求：未登录 → 登录入口 -->
      <el-tooltip v-else :content="'登录'" placement="right" :disabled="!collapsed">
        <div class="nav-avatar-wrap is-login-entry" @click="$router.push('/login')">
          <span class="nav-avatar"><el-icon :size="20"><Avatar /></el-icon></span>
          <span class="nav-label nav-username">登录</span>
        </div>
      </el-tooltip>
      <!-- 折叠 / 展开切换按钮 -->
      <button
        class="nav-collapse-btn"
        type="button"
        :title="collapsed ? '展开侧栏' : '折叠侧栏'"
        @click="toggle()"
      >
        <el-icon :size="18"><component :is="collapsed ? Expand : Fold" /></el-icon>
        <span class="nav-label nav-collapse-label">{{ collapsed ? '展开' : '折叠' }}</span>
      </button>
    </div>
  </nav>

  <!-- Web 宽屏：52px 图标 dock -->
  <nav v-else-if="!isMobile" class="side-nav">
    <div class="nav-top">
      <template v-for="item in navItems" :key="item.path">
        <el-tooltip :content="item.label" placement="right" :show-after="400">
          <router-link v-if="item.kind === 'route'" :to="item.path" class="nav-item" :class="{ active: isActive(item.path) }">
            <el-icon :size="20"><component :is="item.icon" /></el-icon>
          </router-link>
          <router-link v-else to="/settings" class="nav-item">
            <el-icon :size="20"><component :is="item.icon" /></el-icon>
          </router-link>
        </el-tooltip>
      </template>
    </div>

    <div class="nav-bottom">
      <el-tooltip :content="settingsStore.settings.darkMode ? '切换浅色模式' : '切换深色模式'" placement="right" :disabled="isTouchLike">
        <button class="nav-item nav-theme-toggle" type="button" aria-label="切换主题" @click="toggleTheme">
          <el-icon :size="20"><component :is="settingsStore.settings.darkMode ? Sunny : Moon" /></el-icon>
        </button>
      </el-tooltip>
      <el-dropdown v-if="authStore.isLoggedIn" trigger="click" popper-class="sidenav-user-popper">
        <span class="nav-avatar" :title="userIdentityTitle(authStore.user)">
          {{ userAvatarLabel(authStore.user) }}<i class="login-dot" />
        </span>
        <template #dropdown>
          <el-dropdown-menu>
            <div class="user-dropdown-header">
              <span class="user-dropdown-name">{{ userDisplayName(authStore.user) }}<template v-if="authStore.user?.displayName && authStore.user?.username && authStore.user.displayName !== authStore.user.username"> · {{ authStore.user.username }}</template></span>
            </div>
            <el-dropdown-item @click="$router.push('/settings')">
              <el-icon><Setting /></el-icon>
              <span>设置</span>
            </el-dropdown-item>
            <el-dropdown-item @click="$router.push('/memory')">
              <el-icon><Collection /></el-icon>
              <span>记忆管理</span>
            </el-dropdown-item>
            <el-dropdown-item divided @click="$router.push('/data-sources')">
              <el-icon><DataLine /></el-icon>
              <span>数据源</span>
            </el-dropdown-item>
            <el-dropdown-item @click="$router.push('/ontologies')">
              <el-icon><Share /></el-icon>
              <span>本体管理</span>
            </el-dropdown-item>
            <el-dropdown-item @click="$router.push('/std-attributes')">
              <el-icon><Collection /></el-icon>
              <span>标准属性</span>
            </el-dropdown-item>
            <el-dropdown-item @click="$router.push('/sql-console')">
              <el-icon><Operation /></el-icon>
              <span>SQL 控制台</span>
            </el-dropdown-item>
            <el-dropdown-item @click="$router.push('/document-types')">
              <el-icon><Document /></el-icon>
              <span>文档类型</span>
            </el-dropdown-item>
            <el-dropdown-item v-for="it in pluginMoreItems" :key="'more2-' + it.id" @click="$router.push(it.route)">
              <el-icon><component :is="resolvePluginIcon(it.icon)" /></el-icon>
              <span>{{ it.label }}</span>
            </el-dropdown-item>
            <el-dropdown-item v-if="authStore.activationRequired" divided @click="$router.push('/license-manage')">
              <el-icon><Key /></el-icon>
              <span>授权管理</span>
            </el-dropdown-item>
            <el-dropdown-item divided @click="authStore.logout()">
              <el-icon><SwitchButton /></el-icon>
              <span>退出登录</span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <!-- 本机单机端（桌面/移动）→ 中性「本机」；Web 端 → 登录入口（同上方分支口径） -->
      <el-tooltip v-else-if="isLocalClient || authStore.isPersonalEdition" content="本机" placement="right">
        <span class="nav-item">
          <el-icon :size="20"><Avatar /></el-icon>
        </span>
      </el-tooltip>
      <el-tooltip v-else content="登录" placement="right">
        <span class="nav-item" @click="$router.push('/login')">
          <el-icon :size="20"><Avatar /></el-icon>
        </span>
      </el-tooltip>
    </div>
  </nav>

  <!-- 移动端底部 TabBar：五个核心入口（工作 / 笔记 / 学习 / 资讯 / 我的）。
       Capacitor 与 Web 手机视口共用；桌面/宽屏 Web 由各自的顶部导航承担。

       ★ 为什么是这 5 项：移动端首屏能放的 TabBar 项上限就是 4~5 个，
       超过就必然挤压文字或降级成纯图标。这里按「用户每天真正会点开的东西」收敛：
         工作（=当前模式主页面）/ 笔记 / 学习 / 资讯 / 我的。
       文件是任务侧栏里的二级工具，不再占用常驻位；配置管理统一收进「我的 → 设置」。 -->
  <!-- 移动 TabBar 必须挂在 app-shell 之外：资讯正文/行情等二级层会给 app-shell
       加 inert，若导航仍留在壳内，视觉上虽可见但点击会被浏览器整体拦截。 -->
  <Teleport to="body">
    <nav v-if="isMobile" class="tab-bar">
      <template v-for="item in mobilePrimaryItems" :key="item.key">
        <router-link
          v-if="item.kind === 'route'"
          :to="item.path"
          class="tab-bar-item"
          :class="{ active: item.active }"
        >
          <el-icon :size="21"><component :is="item.icon" /></el-icon>
          <span class="tab-bar-label">{{ item.label }}</span>
        </router-link>
        <button
          v-else
          type="button"
          class="tab-bar-item"
          :class="{ active: item.active }"
          @click="item.run?.()"
        >
          <el-icon :size="21"><component :is="item.icon" /></el-icon>
          <span class="tab-bar-label">{{ item.label }}</span>
        </button>
      </template>
    </nav>
  </Teleport>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ChatDotRound, Setting, UserFilled, User, Avatar, SwitchButton, Fold, Expand, Monitor, Collection, Moon, Sunny, HomeFilled, Promotion, DataLine, Operation, Share, Key, Cpu, Document, OfficeBuilding, Files, Reading, Notebook, Tickets, TrendCharts, Message, Picture } from '@element-plus/icons-vue';
import { Code } from 'lucide-vue-next';
import { useAuthStore } from '../stores/auth';
import { useSettingsStore } from '../stores/settings';
import { useMobileShell } from '../composables/useMobileShell';
import { usePlatform } from '../composables/usePlatform';
import { useSidebarState } from '../composables/useSidebarState';
import { usePluginStore } from '../stores/plugin';
import { visibleModeDefs, isModeLicensed, activeMode, setMode, modeRoute } from '../stores/mode';
import { requestMobileTabRoot } from '../composables/mobileTabRoot';

/** 触屏（无 hover 能力）禁用 tooltip：tap 后气泡残留遮挡内容（2026-11-15 真机实报） */
const isTouchLike = (() => {
  try { return window.matchMedia('(hover: none)').matches; } catch { return false; }
})();
import { isModeWindow } from '../utils/modeWindow';
import { userAvatarLabel, userDisplayName, userIdentityTitle } from '../utils/userIdentity';
import { resolvePluginIcon } from '../plugin-icons';
import { isElectron, isCapacitor, isLocalClient } from '../api/client';
import { useNetworkEdition } from '../composables/useNetworkEdition';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const settingsStore = useSettingsStore();
const { isNetworkEdition } = useNetworkEdition();
/** 移动外壳判定（视口窄或 Capacitor 端），Web 手机视口与原生端共用。 */
const isMobile = useMobileShell();
const { isDesktop } = usePlatform();
const { collapsed, toggle } = useSidebarState();

interface NavItem {
  path: string;
  label: string;
  tabLabel?: string;
  icon: any;
  /** route = 路由跳转；settings = 打开设置抽屉 */
  kind: 'route' | 'settings';
  group: string;
  /** 移动端 TabBar 不显示该项（如内置浏览器仅桌面端） */
  hideOnMobile?: boolean;
  /** 该项属于哪个模式（用于授权收敛）；不填 = 与模式无关。 */
  mode?: string;
}

const builtinNavItems: NavItem[] = [
  { path: '/home', label: '首页', tabLabel: '首页', icon: HomeFilled, kind: 'route', group: '工作台' },
  { path: '/chat', label: '任务', tabLabel: '任务', icon: ChatDotRound, kind: 'route', group: '工作台' },
  { path: '/code', label: '代码', tabLabel: '代码', icon: Code, kind: 'route', group: '工作台', hideOnMobile: true, mode: 'dev' },
  { path: '/browser', label: '浏览器', tabLabel: '浏览器', icon: Monitor, kind: 'route', group: '工作台', hideOnMobile: true },
  { path: '/chat-hub', label: '消息', tabLabel: '消息', icon: Promotion, kind: 'route', group: '工作台' },
  { path: '/diff', label: '对比', tabLabel: '对比', icon: Files, kind: 'route', group: '工作台', hideOnMobile: true },
  { path: '/news', label: '资讯', tabLabel: '资讯', icon: Tickets, kind: 'route', group: '资讯' },
  { path: '/sentiment', label: '舆情', tabLabel: '舆情', icon: TrendCharts, kind: 'route', group: '资讯' },
  { path: '/models', label: '模型平台', tabLabel: '模型', icon: Cpu, kind: 'route', group: '平台配置' },
  { path: '/team', label: '团队工作台', tabLabel: '团队', icon: UserFilled, kind: 'route', group: '平台配置' },
  { path: '/page-assets', label: '页面资产', tabLabel: '页面资产', icon: Files, kind: 'route', group: '系统' },
  { path: '', label: '设置', tabLabel: '设置', icon: Setting, kind: 'settings', group: '系统' },
];

/** 模式路由 → 模式 key：插件贡献的入口（如运维 /ops、安全 /sec）与内置项共用同一套授权判定。 */
const MODE_ROUTES: Record<string, string> = {
  '/chat': 'office',
  '/workflow': 'wf',
  '/code': 'dev',
  '/ops': 'ops',
  '/sec': 'sec',
  '/shop': 'shop',
};

/** 该路由是否属于「当前授权未放行」的模式。非模式路由（/home、/settings 等）一律放行。 */
function routeBlockedByLicense(path: string): boolean {
  const mode = MODE_ROUTES[path];
  if (!mode) return false;
  return !isModeLicensed(mode as Parameters<typeof isModeLicensed>[0]);
}

const pluginStore = usePluginStore();
function matchWhen(when?: string): boolean {
  if (!when || when === 'all') return true;
  if (when === 'desktop') return isDesktop;
  if (when === 'mobile') return isMobile.value;
  if (when === 'web') return !isDesktop && !isMobile.value;
  return true;
}
/** 侧栏「插件」分组：不含声明进「更多」菜单的项。未授权模式的插件入口一并滤掉。 */
const pluginNavItems = computed<NavItem[]>(() =>
  pluginStore.sidebar
    .filter((item) => matchWhen(item.when))
    .filter((item) => !item.moreGroup || item.moreGroup === 'nav')
    .filter((item) => !routeBlockedByLicense(item.route))
    .map((item) => ({
      path: item.route,
      label: item.label,
      tabLabel: item.label,
      icon: resolvePluginIcon(item.icon),
      kind: 'route' as const,
      group: '插件',
    })),
);
/** 「更多」菜单项（Web 端渲染进用户下拉；桌面端由 TitleBar 承担）。未授权模式的入口同样滤掉。 */
const pluginMoreItems = computed(() =>
  pluginStore.sidebar
    .filter((item) => matchWhen(item.when))
    .filter((item) => item.moreGroup && item.moreGroup !== 'nav')
    .filter((item) => !routeBlockedByLicense(item.route)),
);

/** 内置条目按授权过滤：读 visibleModeDefs 是响应式的，换码后左栏会即时收敛（无需重启）。
 *  ★ 独立模式窗口（?window=mode）里隐藏所有**模式切换**类条目（builtinNavItems 里带 mode 的）——
 *    窗口锁定单模式（用户拍板 2026-10-18）；任务/浏览器/消息等非模式条目保留。 */
const compactEnterpriseMember = computed(
  () => authStore.isLoggedIn && !authStore.isPersonalEdition && !authStore.isSuperAdmin && !authStore.isTenantAdmin,
);
const tenantAdminShell = computed(
  () => authStore.isLoggedIn && !authStore.isPersonalEdition && authStore.isTenantAdmin && !authStore.isSuperAdmin,
);
function visibleForRole(item: NavItem): boolean {
  if (authStore.isPersonalEdition || authStore.isSuperAdmin || !authStore.isLoggedIn) return true;
  if (item.kind === 'settings') return true;
  if (item.path.startsWith('/admin/')) return true;
  if (compactEnterpriseMember.value) {
    if (item.path === '/chat' || item.path === '/models') return true;
    if ((item.path === '/efficiency' || item.path === '/notes') && authStore.hasPermission('menu.efficiency')) return true;
    if (item.path === '/news' && authStore.hasPermission('menu.news')) return true;
    if (item.path.startsWith('/learning') && authStore.hasPermission('menu.learning')) return true;
    return false;
  }
  if (tenantAdminShell.value) {
    return item.path === '/chat'
      || item.path === '/models'
      || item.path === '/page-assets'
      || Boolean(item.mode);
  }
  return true;
}

const navItems = computed<NavItem[]>(() =>
  [...builtinNavItems, ...adminNavItems.value, ...pluginNavItems.value]
    .filter((i) => !(i as any).hideOnMobile || !isMobile.value)
    .filter((i) => !i.mode || (!isModeWindow() && visibleModeDefs.value.some((d) => d.key === i.mode)))
    .filter(visibleForRole),
);

/** 管理后台入口（2026-11-01）：guest 本地单机 = 本机管理员（后端 me 返回全树权限）也显示；
 *  multi 模式下只有拥有 admin 权限点的登录用户可见。 */
const adminNavItems = computed<NavItem[]>(() => {
  if (authStore.isPersonalEdition) return [];
  if (authStore.isSuperAdmin) {
    return [
      { path: '/admin/workspaces', label: '企业管理', tabLabel: '企业管理', icon: OfficeBuilding, kind: 'route' as const, group: '平台' },
      { path: '/admin/workspace', label: '当前企业设置', tabLabel: '企业设置', icon: Setting, kind: 'route' as const, group: '平台' },
      { path: '/admin/custom-requests', label: '推广中心', tabLabel: '推广', icon: Tickets, kind: 'route' as const, group: '平台' },
      ...(isNetworkEdition.value
        ? [{ path: '/admin/feedback', label: '平台反馈', tabLabel: '平台反馈', icon: Message, kind: 'route' as const, group: '平台' }]
        : []),
      { path: '/admin/users', label: '平台用户', tabLabel: '平台用户', icon: UserFilled, kind: 'route' as const, group: '平台' },
      { path: '/admin/orgs', label: '平台组织', tabLabel: '平台组织', icon: OfficeBuilding, kind: 'route' as const, group: '平台' },
      { path: '/admin/roles', label: '平台角色', tabLabel: '平台角色', icon: Key, kind: 'route' as const, group: '平台' },
      { path: '/admin/enterprise', label: '平台工作台', tabLabel: '平台工作台', icon: DataLine, kind: 'route' as const, group: '平台' },
      { path: '/admin/design-image-requests', label: '生图请求记录', tabLabel: '生图记录', icon: Picture, kind: 'route' as const, group: '平台' },
    ];
  }
  if (authStore.isTenantAdmin) {
    return [
      { path: '/admin/workspace', label: '企业空间', tabLabel: '企业空间', icon: OfficeBuilding, kind: 'route' as const, group: '企业' },
    ];
  }
  return [];
});
/** 桌面展开态按 group 分组渲染 */
const navGroups = computed(() => {
  const groups: Array<{ label: string; items: NavItem[] }> = [];
  for (const item of navItems.value) {
    let g = groups.find((x) => x.label === item.group);
    if (!g) { g = { label: item.group, items: [] }; groups.push(g); }
    g.items.push(item);
  }
  return groups;
});
/** 移动端底部 TabBar：五个核心入口（用户拍板）。
 *  key 单独给（不用 path 当 key）：无路由项 path 是空串，用 path 当 key 会撞车少渲染一项。
 *
 *  ★★ 这几个图标是"常驻可见"的，**必须与对话页其它区域的图标互不重叠**
 *  （TabBar 一直挂在屏幕上，撞脸最容易被用户看见）。对照表：
 *    · 学习   → Reading    ✗ 学习页内阅读动作使用书本/文档类符号，不使用同一入口图
 *    · 资讯   → Tickets    ✗ 资讯页内收藏/票券类动作不使用同一入口图
 *    · 我的   → User       ✗ 对话页身份位、编辑动作分别使用 Avatar / Tools
 *    · 工作   → HomeFilled ✗ 页面内“首页”动作使用导航语义，不与底部常驻入口重复
 *  由 `composables/mobileIconUniqueness.test.ts` 守门（读源码断言不做跨区域撞脸）。 */
interface MobilePrimaryItem {
  key: string;
  label: string;
  icon: any;
  kind: 'route' | 'action';
  path: string;
  active: boolean;
  run?: () => void;
}

function openCurrentWork(): void {
  if (activeMode.value === 'shop' || activeMode.value === 'learning') {
    setMode('office');
    void router.push(modeRoute('office')).catch(() => {});
    return;
  }
  void router.push(modeRoute(activeMode.value)).catch(() => {});
}

/** 移动端首页「指挥台」：运行中数量 + 任务列表 + 自动派活 */
function openMobileCockpit(): void {
  if (activeMode.value === 'shop' || activeMode.value === 'learning') setMode('office');
  void router.push('/mobile-home').catch(() => {});
}

function openNotes(): void {
  if (route.path.startsWith('/efficiency') || route.path.startsWith('/notes')) {
    requestMobileTabRoot('efficiency');
    return;
  }
  void router.push('/efficiency').catch(() => {});
}

function openNews(): void {
  if (route.path.startsWith('/sentiment')) {
    void router.push('/news').catch(() => {});
    return;
  }
  if (route.path.startsWith('/news')) {
    requestMobileTabRoot('news');
    return;
  }
  void router.push('/news').catch(() => {});
}

const mobilePrimaryItems = computed<MobilePrimaryItem[]>(() => {
  const workRoute = activeMode.value === 'shop' || activeMode.value === 'learning'
    ? '/chat'
    : modeRoute(activeMode.value);
  const learningVisible = visibleModeDefs.value.some((d) => d.key === 'learning');
  const learningRoute = visibleModeDefs.value.find((d) => d.key === 'learning')?.route || '/learning-v2';
  const settingsChildActive = route.meta?.mobileSettingsChild === true;
  const workItem: MobilePrimaryItem = {
    key: 'work',
    label: '工作',
    icon: HomeFilled,
    kind: 'action',
    path: '/mobile-home',
    active: route.path.startsWith('/mobile-home') || route.path === '/chat' || route.path.startsWith('/chat/')
      || route.path === '/tower' || route.path === '/nebula',
    run: openMobileCockpit,
  };
  const meItem: MobilePrimaryItem = {
    key: 'me',
    label: '我的',
    icon: User,
    kind: 'route',
    path: '/settings',
    active: isActive('/settings') || settingsChildActive,
  };
  if (compactEnterpriseMember.value) {
    const canEfficiency = authStore.hasPermission('menu.efficiency');
    const canLearning = learningVisible && authStore.hasPermission('menu.learning');
    const canNews = authStore.hasPermission('menu.news');
    if (canEfficiency || canLearning || canNews) {
      return [
        workItem,
        ...(canEfficiency
          ? [{
              key: 'efficiency',
              label: '效率',
              icon: Notebook,
              kind: 'action' as const,
              path: '/efficiency',
              active: route.path.startsWith('/efficiency') || route.path.startsWith('/notes'),
              run: openNotes,
            }]
          : [{
              key: 'models',
              label: '模型',
              icon: Cpu,
              kind: 'route' as const,
              path: '/models',
              active: isActive('/models'),
            }]),
        ...(canLearning ? [{
          key: 'learning',
          label: '学习',
          icon: Reading,
          kind: 'route' as const,
          path: learningRoute,
          active: route.path.startsWith('/learning'),
        }] : []),
        ...(canNews ? [{
          key: 'news',
          label: '资讯',
          icon: Tickets,
          kind: 'action' as const,
          path: '/news',
          active: route.path.startsWith('/news') || route.path.startsWith('/sentiment'),
          run: openNews,
        }] : []),
        meItem,
      ];
    }
    return [
      workItem,
      {
        key: 'models',
        label: '模型',
        icon: Cpu,
        kind: 'route',
        path: '/models',
        active: isActive('/models'),
      },
      meItem,
    ];
  }
  if (tenantAdminShell.value) {
    return [
      workItem,
      {
        key: 'efficiency',
        label: '效率',
        icon: Notebook,
        kind: 'action',
        path: '/efficiency',
        active: route.path.startsWith('/efficiency') || route.path.startsWith('/notes'),
        run: openNotes,
      },
      {
        key: 'workspace',
        label: '企业',
        icon: OfficeBuilding,
        kind: 'route',
        path: '/admin/workspace',
        active: isActive('/admin/workspace'),
      },
      {
        key: 'news',
        label: '资讯',
        icon: Tickets,
        kind: 'action',
        path: '/news',
        active: route.path.startsWith('/news') || route.path.startsWith('/sentiment'),
        run: openNews,
      },
      meItem,
    ];
  }
  const workActive = (route.path.startsWith('/mobile-home') || route.path === workRoute
    || route.path === '/tower' || route.path === '/nebula')
    && activeMode.value !== 'shop'
    && activeMode.value !== 'learning';
  return [
    {
      key: 'work',
      label: '工作',
      icon: HomeFilled,
      kind: 'action',
      path: '/mobile-home',
      active: workActive,
      run: openMobileCockpit,
    },
    {
      key: 'notes',
      label: '效率',
      icon: Notebook,
      kind: 'action',
      path: '/efficiency',
      active: route.path.startsWith('/efficiency') || route.path.startsWith('/notes'),
      run: openNotes,
    },
    ...(learningVisible ? [{
      key: 'learning',
      label: '学习',
      icon: Reading,
      kind: 'route' as const,
      path: learningRoute,
      active: route.path.startsWith('/learning'),
    }] : []),
    {
      key: 'news',
      label: '资讯',
      icon: Tickets,
      kind: 'action',
      path: '/news',
      active: route.path.startsWith('/news') || route.path.startsWith('/sentiment'),
      run: openNews,
    },
    {
      key: 'me',
      label: '我的',
      icon: User,
      kind: 'route',
      path: '/settings',
      active: isActive('/settings') || settingsChildActive,
    },
  ];
});

function isActive(path: string) {
  return route.path === path || route.path.startsWith(path + '/');
}

function toggleTheme() {
  settingsStore.update({ darkMode: !settingsStore.settings.darkMode });
}
</script>

<style scoped>
.side-nav {
  position: fixed; left: 0; top: 0; bottom: 0; width: 52px;
  display: flex; flex-direction: column; align-items: center;
  background: var(--glass-bg);
  backdrop-filter: var(--glass-filter);
  -webkit-backdrop-filter: var(--glass-filter);
  border-right: 1px solid var(--glass-border);
  padding: 10px 0;
  z-index: 100;
}

.nav-top {
  flex: 1; display: flex; flex-direction: column; align-items: center; gap: 2px;
  padding-top: 4px;
  overflow-y: auto;
  overflow-x: hidden;
  width: 100%;
}

.nav-collapse-top {
  display: flex;
  width: calc(100% - 8px);
  min-height: 34px;
  flex: none;
  align-items: center;
  gap: 8px;
  margin: 0 4px 6px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.nav-collapse-top:hover {
  border-color: var(--color-border-strong);
  background: var(--glass-bg-hover);
  color: var(--color-text);
}

.nav-bottom {
  display: flex; flex-direction: column; align-items: center; padding-bottom: 4px;
}

.nav-item {
  width: 40px; height: 40px;
  display: flex; align-items: center; justify-content: center;
  border-radius: 10px; cursor: pointer;
  color: var(--color-text-secondary);
  transition: all 0.18s cubic-bezier(0.16, 1, 0.3, 1);
  position: relative; text-decoration: none;
  border: none; background: transparent; font-family: inherit; padding: 0;
  flex-shrink: 0;
}
.nav-item:hover {
  color: var(--color-text);
  background: var(--glass-bg-hover);
}
.nav-item.active {
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
}
.nav-item.active::before {
  content: ''; position: absolute; left: 0; top: 25%; height: 50%;
  width: 3px; background: var(--color-primary); border-radius: 0 2px 2px 0;
}
.nav-item:active { transform: scale(0.93); }

.nav-avatar {
  position: relative;
  width: 36px; height: 36px; border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
  font-size: 14px; font-weight: 700;
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
  color: var(--color-primary);
  cursor: pointer; user-select: none;
  transition: all 0.2s ease;
}
.nav-avatar:hover {
  transform: scale(1.06);
  box-shadow: 0 2px 8px color-mix(in srgb, var(--color-primary) 20%, transparent);
}
/* 登录状态点：绿点 = 已登录在线 */
.nav-avatar .login-dot {
  position: absolute; right: -2px; bottom: -2px;
  width: 11px; height: 11px; border-radius: 50%;
  background: #22c55e;
  border: 2px solid var(--glass-bg);
}
/* 未登录入口：主题色实底按钮，明确可点 */
.nav-avatar-wrap.is-login-entry .nav-avatar {
  background: var(--color-primary);
  color: #fff;
}
/* 本机身份（本地单机端）：中性灰底 + 次级文字色 —— 不用主题色实底，
   那套配色是"可点的登录入口"语义。与 WebTopBar 的 .title-avatar.is-local 一致。 */
.nav-avatar-wrap.is-local .nav-avatar.is-local {
  background: var(--glass-bg-hover, color-mix(in srgb, var(--color-text) 6%, transparent));
  color: var(--color-text-secondary);
}

/* ===== 桌面端可折叠带标签侧栏（覆盖 .side-nav 默认值） ===== */
.side-nav-desktop {
  width: 220px;
  top: var(--titlebar-h, 0px);
  align-items: stretch;
  padding: 10px 8px;
  background: var(--el-bg-color, #fff);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  transition: width var(--motion-panel) var(--ease-out);
}
.side-nav-desktop.collapsed {
  width: 56px;
}
[data-theme="dark"] .side-nav-desktop {
  background: var(--el-bg-color, #1b1d23);
}

.side-nav-desktop .nav-top {
  align-items: stretch;
  gap: 2px;
}

/* 分组标题（仅桌面展开态显示） */
.nav-group-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--color-text-secondary);
  opacity: 0.7;
  padding: 10px 14px 4px;
  white-space: nowrap;
  user-select: none;
}

.side-nav-desktop .nav-item {
  width: auto;
  height: 40px;
  padding: 0 14px;
  gap: 12px;
  border-radius: 10px;
  justify-content: flex-start;
}
.side-nav-desktop.collapsed .nav-item {
  width: 40px;
  padding: 0;
  justify-content: center;
}

.side-nav-desktop .nav-label {
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  flex: 1;
  text-align: left;
}
.side-nav-desktop.collapsed .nav-label {
  display: none;
}
.side-nav-desktop.collapsed .nav-group-label {
  display: none;
}

.side-nav-desktop .nav-bottom {
  align-items: stretch;
  gap: 4px;
  padding: 0 4px 4px;
}

/* 用户头像行：展开时整行可点，折叠时只剩圆形头像 */
.side-nav-desktop .nav-avatar-wrap {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 40px;
  padding: 0 8px 0 7px;
  border-radius: 10px;
  cursor: pointer;
  transition: all 0.18s ease;
}
.side-nav-desktop .nav-avatar-wrap:hover {
  background: var(--glass-bg-hover);
}
.side-nav-desktop.collapsed .nav-avatar-wrap {
  width: 40px;
  padding: 0;
  justify-content: center;
}
.side-nav-desktop .nav-avatar-wrap .nav-avatar {
  flex-shrink: 0;
}

/* 折叠 / 展开切换按钮 */
.nav-collapse-btn {
  width: 100%;
  height: 36px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 14px;
  border: none;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  border-radius: 10px;
  transition: all 0.18s ease;
  font-family: inherit;
}
.side-nav-desktop.collapsed .nav-collapse-btn {
  width: 40px;
  height: 40px;
  padding: 0;
  justify-content: center;
  margin: 0 auto;
}
.nav-collapse-btn:hover {
  color: var(--color-text);
  background: var(--glass-bg-hover);
}
.nav-collapse-btn .nav-collapse-label {
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  flex: 1;
  text-align: left;
}

/* ===== Mobile bottom TabBar =====
   ★ 样式不再挂在 @media (max-width: 767px) 下：模板用 v-if="isMobile"（移动外壳判定）
     控制存在性，元素在桌面端根本不会渲染，宽度条件属于重复门控。
     原先挂媒体查询的坏处：Capacitor 横屏（视口常 800px+）时元素渲染了却没有样式
     （.tab-bar 停在 display:none），表现为「转横屏后底部导航整个消失」。
     现在样式与存在性判定一致，横竖屏都正常。 */
.tab-bar {
  display: flex;
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  /* ★ 高度走 App.vue 的变量 —— .main-content 的底部留白消费同一个变量，
     避免「改 TabBar 高度忘改留白」导致最后一条内容被压住。 */
  height: calc(var(--mobile-tabbar-h, 60px) + env(safe-area-inset-bottom, 0px));
  padding-bottom: env(safe-area-inset-bottom, 0px);
  background: var(--color-surface);
  border-top: 1px solid var(--color-border);
  box-shadow: 0 -6px 22px rgba(22, 31, 39, 0.06);
  z-index: 5000;
  justify-content: space-around;
  align-items: center;
  padding-top: 5px;
  gap: 2px;
  pointer-events: auto;
}

.tab-bar-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 3px;
  min-width: 0;
  min-height: 50px;
  text-decoration: none;
  color: var(--color-text-secondary);
  font-size: 11px;
  font-weight: 600;
  border-radius: 14px;
  padding: 5px 3px;
  margin: 0 3px;
  transition: color 0.18s ease, background-color 0.18s ease;
  position: relative;
  border: none; background: transparent; font-family: inherit;
  /* 文字永不换行：4 项时宽度足够，但极端窄屏（<320px）仍需防折行 */
  white-space: nowrap;
}

.tab-bar-item:hover {
  color: var(--color-text);
}

.tab-bar-item.active {
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.tab-bar-item.active .el-icon {
  transform: translateY(-1px) scale(1.08);
  transition: transform var(--motion-base) var(--ease-entrance);
}

.tab-bar-item.active::before {
  display: none;
}

.tab-bar-label {
  font-size: 11px;
  line-height: 1.1;
}

.tab-bar-more {
  cursor: pointer;
}

.tab-more-mask {
  position: fixed;
  inset: 0;
  z-index: 1200;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: flex-end;
}

.tab-more-sheet {
  width: 100%;
  max-height: 72vh;
  overflow: auto;
  background: var(--el-bg-color, #fff);
  border-radius: 16px 16px 0 0;
  padding: 12px 12px calc(16px + env(safe-area-inset-bottom, 0px));
}

.tab-more-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 4px 12px;
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
}

.tab-more-close {
  width: 32px;
  height: 32px;
  border: none;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
  border-radius: 8px;
}

.tab-more-close:hover {
  color: var(--color-text);
  background: var(--glass-bg-hover);
}

.tab-more-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.tab-more-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 12px 4px;
  border-radius: 12px;
  color: var(--color-text-secondary);
  font-size: 12px;
  text-decoration: none;
  transition: color 0.18s ease, background-color 0.18s ease;
}

.tab-more-item:hover {
  color: var(--color-text);
  background: var(--glass-bg-hover);
}

.tab-more-item.active {
  color: var(--color-primary);
  background: rgba(124, 58, 237, 0.1);
}

.tab-more-fade-enter-active,
.tab-more-fade-leave-active {
  transition: opacity 0.2s ease;
}

.tab-more-fade-enter-from,
.tab-more-fade-leave-to {
  opacity: 0;
}

.tab-more-fade-enter-active .tab-more-sheet,
.tab-more-fade-leave-active .tab-more-sheet {
  transition: transform 0.22s ease;
}

.tab-more-fade-enter-from .tab-more-sheet,
.tab-more-fade-leave-to .tab-more-sheet {
  transform: translateY(100%);
}
</style>

<style>
/* 用户菜单：圆角/边框/阴影交由 styles/menu.css 统一基座，仅保留布局定制 */
.sidenav-user-popper {
  min-width: 140px !important;
}
.sidenav-user-popper .el-dropdown-menu__item {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 14px; border-radius: var(--radius-sm); font-size: 13px;
}
</style>

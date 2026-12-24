<!--
  ModeSwitcher.vue — 顶栏模式下拉（原「任务」导航项原位升级，决策 1）
  - 复用 .title-nav-item 样式（与 首页/浏览器/消息 完全一致），零新增顶栏控件
  - **无选中白底、无下拉箭头**（用户拍板 2026-09-16）：桌面 hover 即出下拉，点击模式项即选中
  - 触屏 / 无 hover 设备（触屏笔记本、平板、Web 窄屏）改用 click 展开模式菜单，
    避免“模式入口只能悬停、手指点不开”的可用性缺口
  - ★ 2026-09-17：浮层内容改用 **HoverMenu** 渲染（原来是自己那套 .mode-menu/.mode-item）。
    原因：两套菜单各自写样式 → 图标规范漂移（模式下拉是裸 15px 灰图标，
    「更多」是 28px 圆角色块 + 主色图标），用户一眼就看出「不是统一的」。
    现在「更多」与「模式」共用同一份 HoverMenu 结构与样式，只有数据不同。
  - 用 el-popover 而非 el-dropdown：dropdown 会把内容包进 el-scrollbar（overflow 裁剪）
  - 运维/安全依赖 ops-shell / sec-lab 插件且 desktopOnly → 未启用或移动端置灰（HoverMenu 的 disabled）
  - 浮层展开时通知 BrowserPanel 避让原生 BrowserView（复用 titleBarOverlayOpen）
-->
<template>
  <!-- 独立模式窗口里整条隐藏（打开即锁定单模式，用户拍板 2026-10-18）；
       主窗口即使只有一个可见模式也要渲染弹出按钮（单模式同样可弹独立窗口）。 -->
  <span v-if="!locked" class="mode-switcher-anchor">
    <!-- 多个模式：按钮 + 下拉；只有一个模式（lite）：保留定位按钮，但不渲染无意义的下拉。 -->
    <el-popover
      v-if="hasChoice"
      v-model:visible="open"
      :disabled="suppressHover"
      :trigger="isTouchLike ? 'click' : 'hover'"
      placement="bottom-start"
      :show-arrow="false"
      :show-after="isTouchLike ? 0 : 120"
      :hide-after="isTouchLike ? 0 : 120"
      :width="'auto'"
      popper-class="yz-menu-popper mode-switcher-popper"
    >
      <template #reference>
        <button
          class="title-nav-item mode-switcher"
          :class="{ active: onModeRoute }"
          type="button"
          :title="triggerTitle"
          aria-haspopup="menu"
          :aria-expanded="open"
          @click="goCurrentMode"
        >
          <el-icon :size="15"><component :is="currentIcon" /></el-icon>
          <span class="mode-label">{{ shortLabel(currentDef) }}</span>
        </button>
      </template>
      <HoverMenu :items="menuItems" :width="216" @select="onPick" />
    </el-popover>
    <button
      v-else
      class="title-nav-item mode-switcher"
      :class="{ active: onModeRoute }"
      type="button"
      :title="triggerTitle"
      @click="onSingleModeClick"
    >
      <el-icon :size="15"><component :is="currentIcon" /></el-icon>
      <span class="mode-label">{{ shortLabel(currentDef) }}</span>
    </button>
    <!-- 单模式包仍保留独立窗口入口；多模式包把它放进模式菜单，避免顶栏多一个按钮。 -->
    <button
      v-if="!hasChoice"
      class="title-nav-item mode-popout"
      type="button"
      title="在独立窗口打开当前模式（窗口内固定本模式）"
      @click="openStandalone"
    >
      <el-icon :size="15"><TopRight /></el-icon>
    </button>
  </span>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  Aim,
  Check,
  Lock,
  Box,
  ChatDotRound,
  Monitor,
  Platform,
  Connection,
  VideoCamera,
  VideoPlay,
  Film,
  Grid,
  Shop,
  TopRight,
  Reading,
  MagicStick,
  Suitcase,
  DataAnalysis,
  Cpu,
  Histogram,
  Star,
} from '@element-plus/icons-vue';
import {
  activeMode, allModeDefs, formOf, setMode, modeRoute, visibleModeDefs,
  type AppMode, type ModeDef,
} from '../../stores/mode';
import { isModeWindow } from '../../utils/modeWindow';
import { usePluginStore } from '../../stores/plugin';
import { groupModeDefs } from './mode-groups';
import { isCapacitor } from '../../api/client';
import { setTitleBarOverlayOpen } from '../../composables/useTitleBarOverlay';
import HoverMenu from '../HoverMenu.vue';
import type { HoverMenuItem } from '../HoverMenu.vue';

const route = useRoute();
const router = useRouter();
const pluginStore = usePluginStore();

const open = defineModel<boolean>({ default: false });
// 与 WebTopBar「更多」菜单同口径：触屏笔记本的 hover 也可能为 none，优先保证能点开。
const isTouchLike = (() => {
  try { return window.matchMedia('(hover: none)').matches; } catch { return false; }
})();

/**
 * 点选后短暂屏蔽 hover 触发。
 * 原因：trigger=hover 时，点了菜单项 → setMode + router.push → 组件重渲染，
 * 而鼠标此刻仍停在浮层区域 → el-popover 立刻判定「hover 中」把浮层又打开
 * （实测：点「开发」跳 /code 后浮层依旧可见）。屏蔽 300ms 让鼠标有时间移开。
 */
const suppressHover = ref(false);
let suppressTimer: ReturnType<typeof setTimeout> | null = null;
function suppress() {
  suppressHover.value = true;
  open.value = false;
  if (suppressTimer) clearTimeout(suppressTimer);
  suppressTimer = setTimeout(() => { suppressHover.value = false; suppressTimer = null; }, 300);
}

// 当前模式徽标：图标 + 名称（窄宽时 .mode-label 隐藏，仅图标）
// ★ 从「可见模式」里找而不是 MODE_DEFS 全量：低档码下当前模式若不在可见集合里
//   （理论上 store 已回落 office，这里再兜一层），也不会渲染出一个已失权的标签。
const currentDef = computed<ModeDef>(
  () => visibleModeDefs.value.find((d) => d.key === activeMode.value) || visibleModeDefs.value[0] || allModeDefs.value[0],
);
const currentIcon = computed(() => iconOf(currentDef.value.icon));

/** 可见模式多于一个才渲染下拉：阉割版仅办公时整条模式入口不该出现。 */
const hasChoice = computed(() => visibleModeDefs.value.length > 1);

/** 判断当前路由是否属于指定模式（办公模式有两个路由：/chat AI 形态、/office 人工形态） */
function isOnModeRoute(key: AppMode): boolean {
  if (route.path === modeRoute(key)) return true;
  if (key === 'office' && route.path === '/office') return true;
  return false;
}

/**
 * 办公是「一个模式、两种形态」：工作形态 = /chat，审查形态 = /office，由 officePanel 记忆。
 * modeRoute('office') 只会返回 baked 的 /chat，所以凡是要「进入办公」的跳转都不能直接用它——
 * 否则上次停在办公审查形态、切走再点回来会被强制弹回工作形态。
 * ★ 只认办公**自己**的 officePanel，绝不按「离开的那个模式的 lead」去改写它：
 *   多数工作台模式（dev/learning/novel…）默认审查形态，若据此强行进 /office 会顶掉工作入口。
 *   形态切换由应用顶栏形态切换器负责，这里只负责落到上次停留的形态。
 */
function officeRouteForForm(): '/office' | '/chat' {
  return formOf('office') === 'review' ? '/office' : '/chat';
}

/** 顶栏按钮选中态：当前路由就是该模式的路由（与「浏览器/消息」active 口径一致） */
const onModeRoute = computed(() => isOnModeRoute(activeMode.value));

/** 按钮 title：未在当前模式页时提示「点击进入」 */
const triggerTitle = computed(() =>
  onModeRoute.value ? `${shortLabel(currentDef.value)}（当前模式）` : `点击进入${shortLabel(currentDef.value)}`,
);

/** 单模式包没有下拉，点击按钮必须直接回到该模式页面（触屏同样可用）。 */
function onSingleModeClick() {
  goCurrentMode();
}

function goCurrentMode() {
  // 触屏：单击交给 el-popover 的 click trigger 展开/收起模式菜单；选择当前模式项即可回到该模式。
  // 桌面保留 2026-09-16 决策：hover 出菜单，点击触发器回到当前模式 / 收起 hover 菜单。
  if (isTouchLike) return;
  suppress();
  // 已在当前模式的路由上（含办公审查形态 /office）→ 不重复导航
  if (isOnModeRoute(activeMode.value)) return;
  if (activeMode.value === 'office') {
    void router.push(officeRouteForForm());
    return;
  }
  router.push(modeRoute(activeMode.value));
}

// 模式图标名（MODE_DEFS.icon）→ 组件。★ 新增模式必须在这里补图标，
// 否则 iconOf 静默回落 ChatDotRound（"模式图标显示成气泡"就是漏登记）。
// 注：VideoCamera（剪辑模式）是历史漏登记项 —— 2026-10-12 补 douyin 时一并补上；
//     douyin 模式已于 2026-10-16 下线，其图标 Promotion 随之从本表移除。
const ICONS: Record<string, unknown> = {
  Aim, ChatDotRound, Monitor, Platform, Lock, Box, Connection, VideoCamera, VideoPlay, Film, Grid, Shop, Reading, MagicStick,
  Suitcase, DataAnalysis, Cpu, Histogram, Star,
};
function iconOf(name: string) {
  return ICONS[name] || ChatDotRound;
}

/**
 * 导航按钮与菜单项默认不带「模式」两字（用户拍板 2026-09-16）。
 * 直播是例外：用户明确要求一级入口叫「直播模式」，避免和直播间内的主播类型混淆。
 */
function shortLabel(def: ModeDef): string {
  if (def.key === 'live') return '直播模式';
  return def.label.replace(/模式$/, '');
}

/** 菜单条目：结构交给 HoverMenu 渲染（check = 当前模式，disabled = 插件未启用/仅桌面端）
 *
 *  ★ 只遍历 visibleModeDefs：未授权的模式**完全隐藏**（用户拍板）——
 *    不出现置灰项、不带「需升级」提示文字。授权是硬边界，不是可选项。
 */
const menuItems = computed<HoverMenuItem[]>(() => {
  const toItem = (def: typeof visibleModeDefs.value[number]): HoverMenuItem => {
    const base = {
      key: def.key,
      label: shortLabel(def),
      icon: iconOf(def.icon) as HoverMenuItem['icon'],
      desc: def.desc,
    };
    const on = isOnModeRoute(def.key);
    if (!def.pluginId) return { ...base, check: on };
    if (def.desktopOnly && isCapacitor) {
      return { ...base, desc: undefined, disabled: true, disabledReason: '仅桌面端可用' };
    }
    const enabled = pluginStore.plugins.some(
      (p) => p.manifest.id === def.pluginId && p.state === 'enabled',
    );
    return enabled
      ? { ...base, check: on }
      : { ...base, desc: undefined, disabled: true, disabledReason: '对应插件未启用' };
  };

  const groups = groupModeDefs(visibleModeDefs.value);
  // 组内只有一项时直接摊平，避免「点进去只有一个模式」的多余层级。
  const grouped = groups.map((group) => {
    const children = group.modes.map(toItem);
    if (children.length === 1) return children[0];
    const active = children.some((child) => child.check);
    return {
      key: `group-${group.key}`,
      label: group.label,
      desc: `${children.length} 个模式`,
      check: active,
      children,
    } satisfies HoverMenuItem;
  });

  return [
    ...grouped,
    { key: 'mode-menu-divider', label: '', divider: true },
    { key: '__open_standalone__', label: '在独立窗口打开', icon: TopRight },
  ];
});

function onPick(item: HoverMenuItem) {
  if (item.key === '__open_standalone__') {
    suppress();
    void openStandalone();
    return;
  }
  const key = item.key as AppMode;
  // 不可用项：HoverMenu 已置灰且不派发 select，此处仅防御
  const def = allModeDefs.value.find((d) => d.key === key);
  if (def?.pluginId && (item.disabled || !isModeAvailable(key))) {
    // 插件未启用：引导去插件管理页自行决定（决策 15：不自动启用高危插件）
    suppress();
    router.push('/plugins');
    return;
  }
  suppress(); // 先收起并屏蔽 hover，再跳（否则重渲染后鼠标仍在浮层上会立刻重开）
  // 已在该模式页（含办公人工形态 /office）→ 不做任何事（下拉只负责「切到别的模式」）
  if (isOnModeRoute(key)) return;
  // ★ 契约（决策 10）：只做「记模式 + 跳路由」——不新建会话、不清消息、不换 spaceId
  setMode(key);
  // 办公有两种形态，落到它上次停留的形态（officePanel），不能硬跳 modeRoute('/chat') 把人工弹成 AI。
  if (key === 'office') {
    router.push(officeRouteForForm());
    return;
  }
  router.push(modeRoute(key));
}

function isModeAvailable(key: AppMode): boolean {
  const def = allModeDefs.value.find((d) => d.key === key);
  if (!def?.pluginId) return true;
  if (def.desktopOnly && isCapacitor) return false;
  return pluginStore.plugins.some((p) => p.manifest.id === def.pluginId && p.state === 'enabled');
}

/** 独立模式窗口里锁定（本组件随之整条隐藏） */
const locked = isModeWindow();

/**
 * 把当前模式弹到独立 OS 窗口（Trae 式，2026-10-18）。
 * - 桌面端走 child-window IPC 开真窗口（同模式 key 聚焦复用，不重复开）；
 *   Web 端 openChildWindow 内部降级为新标签页。
 * - 路由带 ?window=mode 标记：子窗口里的 ModeSwitcher / 侧栏模式条目据此隐藏（锁定单模式）。
 * - 不调 setMode：主窗口的模式状态不动（子窗口内容由路由决定）。
 */
async function openStandalone() {
  const def = currentDef.value;
  const route = `${modeRoute(def.key)}?window=mode`;
  const { openChildWindow } = await import('../../utils/childWindow');
  const ok = await openChildWindow({
    key: `mode-${def.key}`,
    route,
    width: 1440,
    height: 900,
  });
  if (!ok) {
    // Web / 不支持真窗口：降级为新标签页加载同一路由（?window=mode 锁定照常生效）
    window.open(`${location.origin}${location.pathname}#${route}`, '_blank');
  }
}

// 浮层展开 → 避让 BrowserView（与「更多」菜单同一机制）
watch(open, (v) => {
  setTitleBarOverlayOpen('mode-switcher', v);
});

onMounted(() => {
  if (!pluginStore.loaded) void pluginStore.refresh().catch(() => {});
});

onBeforeUnmount(() => {
  if (suppressTimer) { clearTimeout(suppressTimer); suppressTimer = null; }
});
</script>

<script lang="ts">
export default { name: 'ModeSwitcher' };
</script>

<style scoped>
/* 自带完整的导航项样式 —— 不依赖父组件 scoped 样式。
   （历史坑：子组件根元素带自己的 scope id，父组件 `.title-nav-item[data-v-x]` 命中不到，
   会退化成浏览器默认按钮：白底黑字 + 丢失 -webkit-app-region:no-drag → 点击/hover
   被窗口拖拽吞掉。故此处完整声明。） */
.mode-switcher {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary, #b0b8bc);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  /* 关键：标题栏内必须显式声明不可拖拽，否则点击/hover 全被窗口拖拽吞掉 */
  -webkit-app-region: no-drag;
  /* 关键 2：父层 .title-content 是 pointer-events:none（透传给拖拽层），
     本按钮在 el-popover 的 slot 里、拿不到父组件 scoped 的 pointer-events:auto，
     必须自带，否则真实 hover/click 全部失效（合成事件测不出来，只能真鼠标验证） */
  pointer-events: auto;
  transition: background 0.15s ease, color 0.15s ease;
}

/* 外层定位锚点：只做包裹，不参与布局（避免多包一层 span 后与相邻导航项的间距变化） */
.mode-switcher-anchor {
  display: inline-flex;
  -webkit-app-region: no-drag;
}

.mode-switcher:hover {
  background: var(--glass-bg-hover, #173848);
  color: var(--color-text, #effafe);
}

.mode-switcher.active {
  background: color-mix(in srgb, var(--color-primary, #38bdf8) 14%, var(--glass-bg, transparent));
  color: var(--color-primary, #38bdf8);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-primary, #38bdf8) 22%, transparent);
}

/* 独立窗口弹出按钮（Trae 式）：与模式下拉同款式，hover 提示主色 */
.mode-popout {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary, #b0b8bc);
  cursor: pointer;
  -webkit-app-region: no-drag;
  pointer-events: auto;
  transition: background 0.15s ease, color 0.15s ease;
}
.mode-popout:hover {
  background: var(--glass-bg-hover, #173848);
  color: var(--color-primary, #38bdf8);
}

/* 窄宽（<1100px）：只留图标 */
@media (max-width: 1100px) {
  .mode-label {
    display: none;
  }
}
</style>

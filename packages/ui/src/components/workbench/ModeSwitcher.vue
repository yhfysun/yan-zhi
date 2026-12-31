<!--
  顶栏模式入口。桌面按“分类 → 模式卡片”切换，触屏设备点击展开；
  模式切换只负责记住模式并跳路由，不创建会话、不清消息、不更换工作目录。
-->
<template>
  <span v-if="!locked" class="mode-switcher-anchor">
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
          aria-haspopup="dialog"
          :aria-expanded="open"
          @click="goCurrentMode"
        >
          <el-icon :size="15"><component :is="currentIcon" /></el-icon>
          <span class="mode-label">{{ shortLabel(currentDef) }}</span>
        </button>
      </template>

      <section
        v-if="activeGroup"
        class="mode-picker"
        role="dialog"
        aria-label="切换工作模式"
        @keydown.esc="closeMenu"
      >
        <header class="mode-picker-head">
          <span class="mode-current-icon">
            <el-icon :size="18"><component :is="currentIcon" /></el-icon>
          </span>
          <div class="mode-picker-title">
            <span>工作模式</span>
            <strong>切换工作区</strong>
          </div>
          <span class="mode-picker-current">当前 · {{ shortLabel(currentDef) }}</span>
        </header>

        <div class="mode-picker-body">
          <div class="mode-picker-groups" role="tablist" aria-label="模式分类">
            <button
              v-for="group in groupedModes"
              :key="group.key"
              type="button"
              role="tab"
              class="mode-group-tab"
              :class="[`mode-tone-${group.tone}`, { active: activeGroupKey === group.key }]"
              :aria-selected="activeGroupKey === group.key"
              @mouseenter="activeGroupKey = group.key"
              @focus="activeGroupKey = group.key"
              @click="activeGroupKey = group.key"
            >
              <span class="mode-group-dot" />
              <span class="mode-group-copy">
                <strong>{{ group.label }}</strong>
                <small>{{ group.modes.length }} 个模式</small>
              </span>
            </button>
          </div>

          <div
            class="mode-picker-pane"
            :class="`mode-tone-${activeGroup.tone}`"
            role="tabpanel"
          >
            <header class="mode-pane-head">
              <div>
                <strong>{{ activeGroup.label }}</strong>
                <span>{{ activeGroup.description }}</span>
              </div>
              <small>{{ activeGroup.modes.length }} 个</small>
            </header>
            <div
              class="mode-card-grid"
              :class="{ 'is-single': activeGroupSingleColumn }"
              role="tabpanel"
            >
              <button
                v-for="option in activeOptions"
                :key="option.def.key"
                type="button"
                class="mode-card"
                :class="{ active: option.active, disabled: option.disabled }"
                :disabled="option.disabled"
                :title="option.disabledReason || option.def.desc"
                :aria-current="option.active ? 'page' : undefined"
                @click="selectMode(option)"
              >
                <span class="mode-card-icon">
                  <el-icon :size="17"><component :is="option.icon" /></el-icon>
                </span>
                <span class="mode-card-copy">
                  <strong>{{ option.label }}</strong>
                  <small>{{ option.disabled ? option.disabledReason : option.def.desc }}</small>
                </span>
                <el-icon v-if="option.disabled" class="mode-card-state"><Lock /></el-icon>
                <el-icon v-else-if="option.active" class="mode-card-state is-check"><Check /></el-icon>
              </button>
            </div>
          </div>
        </div>

        <footer class="mode-picker-foot">
          <span>各模式共用当前任务与工作目录</span>
          <button type="button" @click="openStandalone">
            <el-icon :size="14"><TopRight /></el-icon>
            在独立窗口打开
          </button>
        </footer>
      </section>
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
import { computed, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Check, Lock, TopRight } from '@element-plus/icons-vue';
import {
  activeMode,
  allModeDefs,
  formOf,
  modeRoute,
  requestModeReset,
  setMode,
  visibleModeDefs,
  type AppMode,
  type ModeDef,
} from '../../stores/mode';
import { usePluginStore } from '../../stores/plugin';
import { isCapacitor } from '../../api/client';
import { isModeWindow } from '../../utils/modeWindow';
import { setTitleBarOverlayOpen } from '../../composables/useTitleBarOverlay';
import { groupModeDefs, type ModeGroup } from './mode-groups';
import { resolveModeIcon } from './mode-icons';

interface ModeOption {
  def: ModeDef;
  label: string;
  icon: Component;
  active: boolean;
  disabled: boolean;
  disabledReason: string;
}

const route = useRoute();
const router = useRouter();
const pluginStore = usePluginStore();

const open = defineModel<boolean>({ default: false });
const activeGroupKey = ref('');
const suppressHover = ref(false);
let suppressTimer: ReturnType<typeof setTimeout> | null = null;

const isTouchLike = (() => {
  try { return window.matchMedia('(hover: none)').matches; } catch { return false; }
})();

const locked = isModeWindow();
const currentDef = computed<ModeDef>(
  () => visibleModeDefs.value.find((def) => def.key === activeMode.value)
    || visibleModeDefs.value[0]
    || allModeDefs.value[0],
);
const currentIcon = computed(() => resolveModeIcon(currentDef.value?.icon));
const hasChoice = computed(() => visibleModeDefs.value.length > 1);
const groupedModes = computed<ModeGroup[]>(() => groupModeDefs(visibleModeDefs.value));
const activeGroup = computed<ModeGroup | undefined>(
  () => groupedModes.value.find((group) => group.key === activeGroupKey.value) || groupedModes.value[0],
);
const activeOptions = computed<ModeOption[]>(
  () => (activeGroup.value?.modes || []).map((def) => toOption(def)),
);
/* ★ 2026-12-31 用户实报「hover 换分类面板突然变长」：网格高度跟随内容 → 分类间跳高。
 *  口径：≤4 个模式退单列（一行一个铺满），>4 双列；网格统一固定 6 行（双列 12 格
 *  ≥ 当前最大组 11 个），分类切换高度不变，超出部分内部滚动。 */
const SINGLE_COLUMN_MAX = 4;
const activeGroupSingleColumn = computed(
  () => (activeGroup.value?.modes.length || 0) <= SINGLE_COLUMN_MAX,
);
const onModeRoute = computed(() => isOnModeRoute(activeMode.value));
const triggerTitle = computed(() =>
  onModeRoute.value ? `${shortLabel(currentDef.value)}（当前模式）` : `点击进入${shortLabel(currentDef.value)}`,
);

function shortLabel(def?: ModeDef): string {
  if (!def) return '办公';
  if (def.key === 'live') return '直播模式';
  return def.label.replace(/模式$/, '');
}

function isOnModeRoute(key: AppMode): boolean {
  if (route.path === modeRoute(key)) return true;
  return key === 'office' && route.path === '/office';
}

function officeRouteForForm(): '/office' | '/chat' {
  return formOf('office') === 'review' ? '/office' : '/chat';
}

function availabilityOf(def: ModeDef): { disabled: boolean; reason: string } {
  if (def.desktopOnly && isCapacitor) {
    return { disabled: true, reason: '仅桌面端可用' };
  }
  if (!def.pluginId) return { disabled: false, reason: '' };
  const plugin = pluginStore.plugins.find((item) => item.manifest.id === def.pluginId);
  if (!plugin && pluginStore.loaded) {
    return { disabled: true, reason: '对应插件未启用' };
  }
  if (plugin && plugin.state !== 'enabled') {
    return { disabled: true, reason: '对应插件未启用' };
  }
  return { disabled: false, reason: '' };
}

function toOption(def: ModeDef): ModeOption {
  const availability = availabilityOf(def);
  return {
    def,
    label: shortLabel(def),
    icon: resolveModeIcon(def.icon),
    active: isOnModeRoute(def.key),
    disabled: availability.disabled,
    disabledReason: availability.reason,
  };
}

function focusCurrentGroup(): void {
  const currentGroup = groupedModes.value.find((group) =>
    group.modes.some((def) => def.key === activeMode.value),
  );
  activeGroupKey.value = currentGroup?.key || groupedModes.value[0]?.key || '';
}

function suppress(): void {
  suppressHover.value = true;
  open.value = false;
  if (suppressTimer) clearTimeout(suppressTimer);
  suppressTimer = setTimeout(() => {
    suppressHover.value = false;
    suppressTimer = null;
  }, 300);
}

function closeMenu(): void {
  open.value = false;
}

function goCurrentMode(): void {
  if (isTouchLike) return;
  suppress();
  if (isOnModeRoute(activeMode.value)) {
    requestModeReset();
    return;
  }
  if (activeMode.value === 'office') {
    void router.push(officeRouteForForm());
    return;
  }
  void router.push(modeRoute(activeMode.value));
}

function onSingleModeClick(): void {
  goCurrentMode();
}

function selectMode(option: ModeOption): void {
  if (option.disabled) return;
  const key = option.def.key;
  suppress();
  if (isOnModeRoute(key)) {
    requestModeReset();
    return;
  }
  setMode(key);
  if (key === 'office') {
    void router.push(officeRouteForForm());
    return;
  }
  void router.push(modeRoute(key));
}

async function openStandalone(): Promise<void> {
  const def = currentDef.value;
  if (!def) return;
  suppress();
  const target = `${modeRoute(def.key)}?window=mode`;
  const { openChildWindow } = await import('../../utils/childWindow');
  const ok = await openChildWindow({
    key: `mode-${def.key}`,
    route: target,
    width: 1440,
    height: 900,
  });
  if (!ok) {
    window.open(`${location.origin}${location.pathname}#${target}`, '_blank');
  }
}

watch(open, (visible) => {
  setTitleBarOverlayOpen('mode-switcher', visible);
  if (visible) focusCurrentGroup();
});

watch(groupedModes, () => {
  if (!groupedModes.value.some((group) => group.key === activeGroupKey.value)) {
    focusCurrentGroup();
  }
});

onMounted(() => {
  if (!pluginStore.loaded) void pluginStore.refresh().catch(() => {});
});

onBeforeUnmount(() => {
  if (suppressTimer) {
    clearTimeout(suppressTimer);
    suppressTimer = null;
  }
});
</script>

<script lang="ts">
export default { name: 'ModeSwitcher' };
</script>

<style scoped>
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
  -webkit-app-region: no-drag;
  pointer-events: auto;
  transition: background 0.15s ease, color 0.15s ease;
}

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

.mode-picker {
  --group-accent: var(--color-primary, #38bdf8);
  display: flex;
  width: min(624px, calc(100vw - 24px));
  /* 固定 6 行卡片网格后整体约 600px：480px 旧上限会把面板压到内部滚动，
   * 这里放宽到能完整容纳固定高度；小屏仍由 calc(100vh - 48px) 兜底。 */
  max-height: min(624px, calc(100vh - 48px));
  flex-direction: column;
  overflow: hidden;
  border-radius: 10px;
  color: var(--color-text);
  background: var(--el-bg-color-overlay, var(--glass-bg));
}

.mode-tone-operations { --group-accent: #0f9f83; }
.mode-tone-work { --group-accent: #3b82f6; }
.mode-tone-study { --group-accent: #d97706; }
.mode-tone-fun { --group-accent: #e25d75; }
.mode-tone-custom { --group-accent: #64748b; }
.mode-tone-more { --group-accent: #8b5cf6; }

.mode-picker-head {
  display: flex;
  min-height: 62px;
  flex: none;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--color-border);
}

.mode-current-icon {
  display: grid;
  width: 36px;
  height: 36px;
  flex: none;
  place-items: center;
  border-radius: 10px;
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
  color: var(--color-primary);
}

.mode-picker-title {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}

.mode-picker-title span {
  color: var(--color-text-tertiary);
  font-size: 10.5px;
  font-weight: 650;
}

.mode-picker-title strong {
  font-size: 14px;
  line-height: 1.25;
}

.mode-picker-current {
  max-width: 180px;
  overflow: hidden;
  padding: 4px 8px;
  border-radius: 999px;
  background: var(--color-surface-hover);
  color: var(--color-text-secondary);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mode-picker-body {
  display: grid;
  min-height: 0;
  flex: 1;
  grid-template-columns: 166px minmax(0, 1fr);
}

.mode-picker-groups {
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: 4px;
  overflow-y: auto;
  padding: 8px;
  border-right: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-text) 2.5%, transparent);
  scrollbar-width: none;
}

.mode-picker-groups::-webkit-scrollbar,
.mode-card-grid::-webkit-scrollbar {
  display: none;
}

.mode-group-tab {
  display: flex;
  width: 100%;
  min-height: 48px;
  align-items: center;
  gap: 9px;
  padding: 7px 9px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.mode-group-tab:hover,
.mode-group-tab:focus-visible {
  outline: none;
  background: color-mix(in srgb, var(--group-accent) 8%, transparent);
  color: var(--color-text);
}

.mode-group-tab.active {
  background: color-mix(in srgb, var(--group-accent) 13%, transparent);
  color: var(--color-text);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--group-accent) 22%, transparent);
}

.mode-group-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--group-accent);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--group-accent) 12%, transparent);
}

.mode-group-copy {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 1px;
}

.mode-group-copy strong {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mode-group-copy small {
  color: var(--color-text-tertiary);
  font-size: 10.5px;
}

.mode-picker-pane {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  padding: 10px;
}

.mode-pane-head {
  display: flex;
  min-height: 44px;
  flex: none;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 2px 4px 9px;
}

.mode-pane-head > div {
  min-width: 0;
}

.mode-pane-head strong,
.mode-pane-head span {
  display: block;
}

.mode-pane-head strong {
  font-size: 13px;
  line-height: 1.35;
}

.mode-pane-head span {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 1.35;
}

.mode-pane-head small {
  flex: none;
  padding-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 10.5px;
}

.mode-card-grid {
  display: grid;
  min-height: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  /* 固定 6 行（双列 12 格 ≥ 最大组），分类切换高度恒定；少模式组退单列（见 is-single） */
  grid-template-rows: repeat(6, 66px);
  gap: 7px;
  overflow-y: auto;
  padding: 1px 2px 2px;
  overscroll-behavior: contain;
  scrollbar-width: none;
}

.mode-card-grid.is-single {
  grid-template-columns: minmax(0, 1fr);
}

.mode-card {
  display: grid;
  min-width: 0;
  min-height: 66px;
  grid-template-columns: 34px minmax(0, 1fr) 18px;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease, transform 0.15s ease;
}

.mode-card:hover:not(:disabled),
.mode-card:focus-visible {
  outline: none;
  border-color: color-mix(in srgb, var(--group-accent) 38%, var(--color-border));
  background: color-mix(in srgb, var(--group-accent) 6%, var(--color-surface));
}

.mode-card:active:not(:disabled) {
  transform: translateY(1px);
}

.mode-card.active {
  border-color: color-mix(in srgb, var(--group-accent) 46%, var(--color-border));
  background: color-mix(in srgb, var(--group-accent) 10%, var(--color-surface));
}

.mode-card.disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.mode-card-icon {
  display: grid;
  width: 34px;
  height: 34px;
  place-items: center;
  border-radius: 9px;
  background: color-mix(in srgb, var(--group-accent) 11%, transparent);
  color: var(--group-accent);
}

.mode-card-copy {
  min-width: 0;
}

.mode-card-copy strong,
.mode-card-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mode-card-copy strong {
  font-size: 12.5px;
  line-height: 1.3;
}

.mode-card-copy small {
  margin-top: 3px;
  color: var(--color-text-secondary);
  font-size: 10.5px;
  line-height: 1.3;
}

.mode-card-state {
  color: var(--color-text-tertiary);
  font-size: 13px;
}

.mode-card-state.is-check {
  color: var(--group-accent);
}

.mode-picker-foot {
  display: flex;
  min-height: 42px;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 12px;
  border-top: 1px solid var(--color-border);
  color: var(--color-text-tertiary);
  font-size: 10.5px;
}

.mode-picker-foot button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  cursor: pointer;
}

.mode-picker-foot button:hover {
  background: var(--color-surface-hover);
  color: var(--color-primary);
}

@media (max-width: 560px) {
  .mode-picker-body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }

  .mode-picker-groups {
    flex-direction: row;
    overflow-x: auto;
    overflow-y: hidden;
    border-right: 0;
    border-bottom: 1px solid var(--color-border);
  }

  .mode-group-tab {
    width: auto;
    min-width: 132px;
    flex: none;
  }

  .mode-card-grid {
    grid-template-columns: minmax(0, 1fr);
    /* 触屏点击展开的小屏：恢复自然高度（固定 6 行在小屏放不下） */
    grid-template-rows: none;
    grid-auto-rows: 66px;
  }
}

@media (max-width: 1100px) {
  .mode-label {
    display: none;
  }
}
</style>

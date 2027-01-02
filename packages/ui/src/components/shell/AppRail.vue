<!-- AppRail.vue —— 桌面应用壳 Rail 图标轨（应用全面重构总方案 §三，批次 2，2027-01-02）
     56px 图标轨：任务 / 资料库 / 4 场景包（hover 展开面板）/ 底部设置。
     首页入口由顶栏品牌 logo（返回首页）承担，rail 不再重复放言字 logo 与 home 图标。
     纯增量组件：不改 WebTopBar / SideNav，旧壳保留（data-shell 灰度）。
     图标统一走 16 栅格线性 SVG（stroke=currentColor），不用 emoji，避免跨平台字形漂移。
     样式全部走 semantic token（tokens.css v2），皮肤层 data-skin="on" 自动生效毛玻璃。 -->
<template>
  <nav class="yz-rail" data-yz-id="app-rail" aria-label="主导航">
    <template v-for="entry in railEntries" :key="entry.key">
      <div
        v-if="entry.kind === 'pack'"
        class="rail-pack-anchor"
        @mouseenter="openPack(entry.key, $event)"
        @mouseleave="scheduleClose"
      >
        <button
          type="button"
          class="rail-item"
          :class="{ on: activePack === entry.key }"
          :aria-label="`${entry.name}场景包`"
          :title="`${entry.name}场景包`"
          @click="panelPack = null; emit('pack-click', entry.key)"
        >
          <span class="rail-ic">
            <svg class="rail-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"
              stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path v-for="d in ICON_PATHS[entry.key] || []" :key="d" :d="d" />
            </svg>
          </span>
          <span v-if="activePack === entry.key" class="rail-on-bar" aria-hidden="true"></span>
        </button>
      </div>
      <button
        v-else
        type="button"
        class="rail-item"
        :class="{ on: isEntryActive(entry) }"
        :aria-label="entry.label"
        :title="entry.label"
        @click="emit('navigate', routeOf(entry))"
      >
        <span class="rail-ic">
          <svg class="rail-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path v-for="d in ICON_PATHS[entry.icon]" :key="d" :d="d" />
          </svg>
        </span>
      </button>
    </template>
    <div class="rail-flex"></div>
    <button
      type="button"
      class="rail-item"
      :aria-label="'设置'"
      :title="'设置'"
      @click="emit('navigate', '/settings')"
    >
      <span class="rail-ic">
        <svg class="rail-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path v-for="d in ICON_PATHS.settings" :key="d" :d="d" />
        </svg>
      </span>
    </button>
    <Teleport to="body">
      <div
        v-if="panelPack"
        class="yz-pack-panel"
        data-yz-id="scene-pack-panel"
        :style="panelStyle"
        @mouseenter="cancelClose"
        @mouseleave="scheduleClose"
      >
        <div class="pack-hd">
          <b>{{ panelPack.name }}场景包</b>
          <span>{{ panelPack.modes.length }} 个视图</span>
        </div>
        <div class="pack-grid">
          <button
            v-for="m in panelPack.modes"
            :key="m.key"
            type="button"
            class="pack-item"
            @click="chooseMode(m)"
          >
            <span class="pk-nm">{{ m.short }}</span>
            <span class="pk-ds">{{ m.desc }}</span>
          </button>
        </div>
      </div>
    </Teleport>
  </nav>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, ref } from 'vue';
import { SCENE_PACKS, type ScenePack } from '../../utils/scene-packs';
import { navLayout } from '../../utils/nav-layout';
import { lastWorkforceRoute } from '../../utils/workforce-view';

const props = defineProps<{
  /** 当前激活路由（用于高亮，由壳层传入） */
  activeRoute: string;
  /** 当前激活模式 key（保留兼容，高亮实际以 activeRoute 为准） */
  activeMode?: string;
}>();
const emit = defineEmits<{
  (e: 'navigate', route: string): void;
  (e: 'pack-click', packKey: string): void;
  (e: 'mode-click', modeKey: string, route: string): void;
}>();

/** 16 栅格线性图标路径（stroke=currentColor，不依赖 emoji 字形） */
const ICON_PATHS: Record<string, string[]> = {
  tower: [
    'M3 13.5 8 4l5 9.5', 'M5.2 10h5.6', 'M2.5 13.5h11', 'M4.5 13.5V15h7v-1.5',
  ],
  office: [
    'M2.6 5.7h10.8a1 1 0 0 1 1 1v6.6a1 1 0 0 1-1 1H2.6a1 1 0 0 1-1-1V6.7a1 1 0 0 1 1-1Z',
    'M5.8 5.7V4.4a1 1 0 0 1 1-1h2.4a1 1 0 0 1 1 1v1.3',
    'M1.6 8.2h12.8',
  ],
  chat: ['M2.5 4.1A1.6 1.6 0 0 1 4.1 2.5h7.8a1.6 1.6 0 0 1 1.6 1.6v4.8a1.6 1.6 0 0 1-1.6 1.6H7.2l-3 2.4V10.5h-.1a1.6 1.6 0 0 1-1.6-1.6V4.1Z'],
  library: ['M2.5 4.6h3.6l1.2 1.4h6.2a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1V5.6a1 1 0 0 1 1-1Z'],
  dev: ['M5.8 5 2.6 8l3.2 3', 'M10.2 5l3.2 3-3.2 3', 'M9.1 3.4 6.9 12.6'],
  creation: [
    'M8 2.2c3.5 0 6 2.2 6 4.9 0 1.6-1.2 2.6-2.8 2.6h-1c-.7 0-1.2.5-1.2 1.1 0 .3.1.5.3.8.2.2.3.5.3.8 0 .7-.6 1.1-1.5 1.1-3.4 0-6-2.4-6-5.7S4.5 2.2 8 2.2Z',
    'M5.3 6.5h.01', 'M7.4 5.1h.01', 'M10.1 5.1h.01',
  ],
  commerce: ['M3.3 5.4h9.4l.8 7.4H2.5l.8-7.4Z', 'M5.6 5.4a2.4 2.4 0 0 1 4.8 0'],
  learning: [
    'M8 4.2c-1.5-.8-3.1-.8-4.8 0V12c1.7-.8 3.3-.8 4.8 0 1.5-.8 3.1-.8 4.8 0V4.2c-1.7-.8-3.3-.8-4.8 0Z',
    'M8 4.2V12',
  ],
  settings: [
    // 24 栅格齿轮（lucide settings 轮廓），viewBox 见下方独立 svg
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
    'M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  ],
};

const primaryItems = [
  { key: 'tower', label: '3D 办公', icon: 'tower', route: '/tower' },
];

type RailEntry =
  | { kind: 'route'; key: string; label: string; icon: string; route: string }
  | { kind: 'pack'; key: string; name: string };

/**
 * 侧栏项按用户自定义布局（nav-layout.ts）排序与过滤：
 * 顺序、显隐都由用户在「自定义布局」里控制，缺省为标准全显。
 */
const railEntries = computed<RailEntry[]>(() => {
  const layout = navLayout.value;
  const hidden = new Set(layout.hidden);
  const out: RailEntry[] = [];
  for (const key of layout.order) {
    if (hidden.has(key)) continue;
    const routeItem = primaryItems.find((it) => it.key === key);
    if (routeItem) {
      out.push({ kind: 'route', key: routeItem.key, label: routeItem.label, icon: routeItem.icon, route: routeItem.route });
      continue;
    }
    const pack = SCENE_PACKS.find((p) => p.key === key);
    if (pack) out.push({ kind: 'pack', key: pack.key, name: pack.name });
  }
  return out;
});

/** 「3D 办公」入口恢复上次选择的视图（/tower 或 /nebula）；其余入口原样跳转 */
function routeOf(entry: { key: string; route: string }): string {
  return entry.key === 'tower' ? lastWorkforceRoute() : entry.route;
}

/** 高亮只认当前路由所属场景包：避免离开模式页（如 /library、/settings）时旧包继续亮着 */
function isEntryActive(entry: { key: string; route: string }): boolean {
  // 大厦与星系同属一个 3D 办公入口，页内按钮直接切换，Rail 不重复摆两个菜单
  return props.activeRoute === entry.route || (entry.key === 'tower' && props.activeRoute === '/nebula');
}
const activePack = computed<string | null>(() => {
  const path = props.activeRoute.split('?')[0];
  return SCENE_PACKS.find((p) => p.modes.some((m) => m.route === path))?.key ?? null;
});

const panelPack = ref<ScenePack | null>(null);
const panelStyle = ref<Record<string, string>>({});
let closeTimer: ReturnType<typeof setTimeout> | null = null;

function openPack(packKey: string, ev: MouseEvent) {
  cancelClose();
  const pack = SCENE_PACKS.find((p) => p.key === packKey);
  if (!pack) return;
  panelPack.value = pack;
  const anchor = (ev.currentTarget as HTMLElement).getBoundingClientRect();
  const top = Math.max(8, Math.min(window.innerHeight - 380, anchor.top - 24));
  panelStyle.value = { left: `${anchor.right + 8}px`, top: `${top}px` };
}
function scheduleClose() {
  cancelClose();
  closeTimer = setTimeout(() => { panelPack.value = null; }, 160);
}
function cancelClose() {
  if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
}
function chooseMode(m: { key: string; route: string }) {
  panelPack.value = null;
  emit('mode-click', m.key, m.route);
}
onBeforeUnmount(() => cancelClose());
</script>

<style scoped>
.yz-rail {
  width: 56px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: var(--space-2) 0;
  background: var(--chat-sidebar-bg, var(--color-surface));
  border-right: var(--hairline) solid var(--color-border);
}
.rail-item {
  width: 40px; height: 40px;
  border: none; background: transparent;
  border-radius: var(--radius-card);
  display: flex; align-items: center; justify-content: center;
  color: var(--color-text-secondary);
  cursor: pointer;
  position: relative;
  transition: background var(--motion-fast) var(--ease-standard), color var(--motion-fast) var(--ease-standard);
}
.rail-item:hover { background: var(--color-surface-hover); color: var(--color-text); }
.rail-item.on { background: var(--state-info-soft); color: var(--color-primary, rgb(59 130 246 / 100%)); }
.rail-ic { display: flex; align-items: center; justify-content: center; line-height: 1; }
.rail-svg { width: 18px; height: 18px; display: block; }
.rail-on-bar {
  position: absolute; right: -8px; top: 8px;
  width: 3px; height: 24px; border-radius: 3px;
  background: var(--color-primary, rgb(59 130 246 / 100%));
}
.rail-flex { flex: 1; }
.yz-pack-panel {
  position: fixed; z-index: var(--z-popover, 2100);
  width: 340px;
  background: var(--surface-float, var(--color-surface));
  border: var(--hairline) solid var(--color-border);
  border-radius: var(--radius-overlay);
  box-shadow: var(--shadow-3);
  padding: var(--space-2);
}
.pack-hd {
  display: flex; justify-content: space-between; align-items: baseline;
  padding: var(--space-1) var(--space-2) var(--space-2);
  font-size: var(--font-size-sm); color: var(--color-text-tertiary);
}
.pack-hd b { color: var(--color-text); font-size: var(--font-size-base); }
.pack-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-1); }
.pack-item {
  text-align: left;
  min-width: 0;
  border: var(--hairline) solid var(--color-border);
  background: transparent;
  border-radius: var(--radius-card);
  padding: var(--space-2) var(--space-3);
  cursor: pointer;
  display: flex; flex-direction: column; gap: 3px;
  transition: background var(--motion-fast) var(--ease-standard), border-color var(--motion-fast) var(--ease-standard);
}
.pack-item:hover { background: var(--ac-soft, rgb(59 130 246 / 8%)); border-color: var(--color-primary, rgb(59 130 246 / 100%)); }
.pk-nm { font-size: var(--font-size-base); font-weight: 600; color: var(--color-text); }
.pk-ds { font-size: var(--font-size-xs); color: var(--color-text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>

<!-- LayoutControl.vue —— 自定义布局对话框（2027-01-02）
     不占顶栏任何按钮：由「更多 → 自定义侧栏布局」或设置页触发
     window 事件 yz-open-layout-customize 打开。
     含布局预设（标准 / 极简 / 专注）、显示左侧导航轨、侧栏项显隐与排序、恢复默认。 -->
<template>
  <el-dialog
    v-model="customizeOpen"
    title="自定义布局"
    width="440px"
    append-to-body
    class="yz-layout-dialog"
  >
    <div class="yz-lp">
      <div class="yz-lp-hd">布局预设</div>
      <button
        v-for="p in NAV_PRESETS"
        :key="p.key"
        type="button"
        class="yz-lp-preset"
        :class="{ on: layout.preset === p.key }"
        @click="applyNavPreset(p.key)"
      >
        <span class="yz-lp-radio" aria-hidden="true"></span>
        <span class="yz-lp-preset-txt">
          <span class="yz-lp-preset-nm">{{ p.label }}</span>
          <span class="yz-lp-preset-ds">{{ p.desc }}</span>
        </span>
      </button>
      <div class="yz-lp-sep"></div>
      <label class="yz-lp-check">
        <input type="checkbox" :checked="layout.showRail" @change="onToggleRail" />
        <span>显示左侧导航轨</span>
      </label>
      <div class="yz-lp-hd yz-lp-hd--list">侧栏入口（勾选显示，箭头调整顺序）</div>
      <ul class="yz-lc-list">
        <li v-for="(key, idx) in layout.order" :key="key" class="yz-lc-row">
          <input
            type="checkbox"
            :checked="!layout.hidden.includes(key)"
            :aria-label="`显示${titleOf(key)}`"
            @change="(e) => toggleNavItem(key, (e.target as HTMLInputElement).checked)"
          />
          <span class="yz-lc-nm">{{ titleOf(key) }}</span>
          <button
            type="button"
            class="yz-lc-mv"
            :disabled="idx === 0"
            :aria-label="`上移${titleOf(key)}`"
            @click="moveNavItem(key, -1)"
          >↑</button>
          <button
            type="button"
            class="yz-lc-mv"
            :disabled="idx === layout.order.length - 1"
            :aria-label="`下移${titleOf(key)}`"
            @click="moveNavItem(key, 1)"
          >↓</button>
        </li>
      </ul>
      <div class="yz-lp-sep"></div>
      <button type="button" class="yz-lp-link" @click="resetNavLayout">恢复默认布局</button>
    </div>
  </el-dialog>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';
import {
  NAV_PRESETS,
  applyNavPreset,
  moveNavItem,
  navLayout,
  resetNavLayout,
  setNavLayout,
  toggleNavItem,
  type NavRailKey,
} from '../../utils/nav-layout';
import { SCENE_PACKS } from '../../utils/scene-packs';

/** 打开自定义布局对话框的事件名（更多菜单 / 设置页统一发这个事件） */
const OPEN_LAYOUT_CUSTOMIZE_EVENT = 'yz-open-layout-customize';

const layout = navLayout;
const customizeOpen = ref(false);

function onOpen() { customizeOpen.value = true; }

function onToggleRail(e: Event) {
  setNavLayout({ showRail: (e.target as HTMLInputElement).checked });
}

const ROUTE_TITLES: Record<string, string> = { tower: '3D 办公' };

function titleOf(key: NavRailKey): string {
  if (ROUTE_TITLES[key]) return ROUTE_TITLES[key];
  return `${SCENE_PACKS.find((p) => p.key === key)?.name ?? key}场景包`;
}

onMounted(() => window.addEventListener(OPEN_LAYOUT_CUSTOMIZE_EVENT, onOpen));
onBeforeUnmount(() => window.removeEventListener(OPEN_LAYOUT_CUSTOMIZE_EVENT, onOpen));
</script>

<style scoped>
.yz-lp { display: flex; flex-direction: column; gap: 2px; }
.yz-lp-hd {
  padding: 2px 4px 6px;
  font-size: var(--font-size-xs);
  color: var(--color-text-tertiary);
}
.yz-lp-hd--list { margin-top: 8px; }
.yz-lp-preset {
  display: flex; align-items: flex-start; gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: var(--radius-card);
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.yz-lp-preset:hover { background: var(--color-surface-hover); }
.yz-lp-radio {
  flex: 0 0 auto;
  width: 14px; height: 14px;
  margin-top: 2px;
  border-radius: var(--radius-pill);
  border: 1.5px solid var(--color-border);
  box-sizing: border-box;
}
.yz-lp-preset.on .yz-lp-radio {
  border-color: var(--color-primary);
  background: radial-gradient(circle, var(--color-primary) 0 4px, transparent 4px);
}
.yz-lp-preset-txt { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.yz-lp-preset-nm { font-size: var(--font-size-base); color: var(--color-text); }
.yz-lp-preset-ds { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.yz-lp-sep { height: var(--hairline); background: var(--color-border); margin: 6px 0; }
.yz-lp-check {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 8px;
  border-radius: var(--radius-card);
  font-size: var(--font-size-base);
  color: var(--color-text);
  cursor: pointer;
}
.yz-lp-check:hover { background: var(--color-surface-hover); }
.yz-lp-link {
  padding: 6px 8px;
  border: none;
  border-radius: var(--radius-card);
  background: transparent;
  color: var(--color-text);
  font-size: var(--font-size-base);
  text-align: left;
  cursor: pointer;
}
.yz-lp-link:hover { background: var(--color-surface-hover); }
.yz-lc-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.yz-lc-row {
  display: flex; align-items: center; gap: 8px;
  height: var(--row-h);
  padding: 0 6px;
  border-radius: var(--radius-card);
}
.yz-lc-row:hover { background: var(--color-surface-hover); }
.yz-lc-nm { flex: 1; min-width: 0; font-size: var(--font-size-base); color: var(--color-text); }
.yz-lc-mv {
  width: var(--ctl-h-sm); height: var(--ctl-h-sm);
  border: var(--hairline) solid var(--color-border);
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}
.yz-lc-mv:hover:not(:disabled) { color: var(--color-text); background: var(--color-surface-hover); }
.yz-lc-mv:disabled { opacity: 0.35; cursor: default; }
</style>

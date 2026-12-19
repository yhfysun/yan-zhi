<template>
  <div ref="wrapRef" class="hm-wrap" @mouseleave="scheduleClose">
    <div ref="listRef" class="hm-list" @scroll.passive="closeSubNow">
      <template v-for="(item, idx) in items" :key="item.key ?? item.label ?? idx">
        <!-- 分隔线项 -->
        <div v-if="item.divider" class="hm-divider" />
        <!-- 含子菜单：hover / 点击均展开二级（禁用项不展开） -->
        <div
          v-else-if="item.children?.length"
          class="hm-item"
          :class="{ 'is-open': openKey === groupKey(item, idx), 'is-active': item.check, 'is-disabled': item.disabled }"
          :data-hm-key="groupKey(item, idx)"
          :title="item.disabled ? item.disabledReason : undefined"
          @mouseenter="openItem(item, idx, $event)"
          @click="openItem(item, idx, $event)"
        >
          <span v-if="item.icon" class="hm-ic"><el-icon :size="15"><component :is="item.icon" /></el-icon></span>
          <div class="hm-info">
            <div class="hm-label">{{ item.label }}</div>
            <div v-if="item.disabled ? item.disabledReason : item.desc" class="hm-desc">
              {{ item.disabled ? item.disabledReason : item.desc }}
            </div>
          </div>
          <el-icon v-if="item.disabled" class="hm-lock" title="不可用"><Lock /></el-icon>
          <el-icon v-else class="hm-arrow"><ArrowRight /></el-icon>
        </div>
        <!-- 叶子项（禁用项不可点） -->
        <div
          v-else
          class="hm-item"
          :class="{ 'is-disabled': item.disabled }"
          :title="item.disabled ? item.disabledReason : undefined"
          @mouseenter="closeSubNow"
          @click="pick(item)"
        >
          <span v-if="item.icon" class="hm-ic"><el-icon :size="15"><component :is="item.icon" /></el-icon></span>
          <div class="hm-info">
            <div class="hm-label">{{ item.label }}</div>
            <div v-if="item.disabled ? item.disabledReason : item.desc" class="hm-desc">
              {{ item.disabled ? item.disabledReason : item.desc }}
            </div>
          </div>
          <el-icon v-if="item.disabled" class="hm-lock" title="不可用"><Lock /></el-icon>
          <el-icon v-else-if="item.check" class="hm-check"><Check /></el-icon>
        </div>
      </template>
    </div>

    <!-- 二级面板：右侧弹出，顶部固定分组名 + 项数 -->
    <transition name="hm-sub-fade">
      <div
        v-if="activeItem?.children?.length"
        ref="subRef"
        class="hm-sub"
        :class="{ 'is-left': subSide === 'left' }"
        :style="{
          top: `${subTop}px`,
          maxHeight: subMaxHeight === null ? undefined : `${subMaxHeight}px`,
        }"
        @mouseenter="cancelClose"
      >
        <div class="hm-sub-head">{{ activeItem.label }} · {{ activeItem.children.length }}</div>
        <div ref="subListRef" class="hm-sub-list">
          <div
            v-for="child in activeItem.children"
            :key="child.key ?? child.label"
            class="hm-item"
            :class="{ 'is-disabled': child.disabled }"
            :title="child.disabled ? child.disabledReason : undefined"
            @click="pick(child)"
          >
            <span v-if="child.icon" class="hm-ic"><el-icon :size="15"><component :is="child.icon" /></el-icon></span>
            <div class="hm-info">
              <div class="hm-label">{{ child.label }}</div>
              <div v-if="child.disabled ? child.disabledReason : child.desc" class="hm-desc">
                {{ child.disabled ? child.disabledReason : child.desc }}
              </div>
            </div>
            <el-icon v-if="child.disabled" class="hm-lock" title="不可用"><Lock /></el-icon>
            <el-icon v-else-if="child.check" class="hm-check"><Check /></el-icon>
          </div>
        </div>
      </div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import type { Component } from 'vue';
import { ArrowRight, Check, Lock } from '@element-plus/icons-vue';

export interface HoverMenuItem {
  /** 稳定 key（缺省用 label） */
  key?: string;
  label: string;
  icon?: Component;
  /** 次要说明（灰字） */
  desc?: string;
  /** 叶子项路由（由父组件在 select 事件里自行跳转） */
  path?: string;
  /** 分隔线（只渲染线，不渲染项，label 可省） */
  divider?: boolean;
  /** 有子菜单时点击/hover 展开二级面板 */
  children?: HoverMenuItem[];
  /** 叶子项选中态对勾 */
  check?: boolean;
  /** 不可用：置灰 + 不可点 + 右侧锁图标（title/desc 显示 disabledReason） */
  disabled?: boolean;
  /** 不可用原因（替代 desc 展示） */
  disabledReason?: string;
}

const props = defineProps<{
  items: HoverMenuItem[];
  /** 一级菜单宽度（px），默认 216 */
  width?: number;
}>();

const emit = defineEmits<{
  /** 叶子项被点击（含二级面板内的项） */
  (e: 'select', item: HoverMenuItem): void;
}>();

const VIEWPORT_MARGIN = 8;
const SUB_PANEL_GAP = 8;
const SUB_PANEL_MAX_HEIGHT = 320;
const SUB_PANEL_FALLBACK_WIDTH = 240;

const wrapRef = ref<HTMLElement | null>(null);
const listRef = ref<HTMLElement | null>(null);
const subRef = ref<HTMLElement | null>(null);
const subListRef = ref<HTMLElement | null>(null);
const openKey = ref<string | null>(null);
const subTop = ref(0);
const subMaxHeight = ref<number | null>(null);
const subSide = ref<'right' | 'left'>('right');
const listWidth = computed(() => `${props.width ?? 216}px`);

let closeTimer: ReturnType<typeof setTimeout> | null = null;

const activeItem = computed(() =>
  props.items.find((it, idx) => openKey.value === groupKey(it, idx) && it.children?.length),
);

function groupKey(item: HoverMenuItem, idx: number): string {
  return item.key ?? item.label ?? String(idx);
}

/** hover / 点击一级分组项：展开其二级面板（面板 top 对齐被 hover 项） */
function openItem(item: HoverMenuItem, idx: number, ev: MouseEvent) {
  if (!item.children?.length || item.disabled) return; // 禁用项不展开二级
  cancelClose();
  const key = groupKey(item, idx);
  if (openKey.value === key) return;
  openKey.value = key;
  subMaxHeight.value = null;
  subSide.value = 'right';
  const anchor = ev.currentTarget as HTMLElement | null;
  void nextTick(() => positionSubmenu(anchor));
}

/**
 * 二级面板默认贴着当前项，但始终收进视口：
 * - 下方空间不够时整体上移，仍不够则由内部列表滚动；
 * - 右侧空间不够时自动翻到主菜单左侧。
 */
function positionSubmenu(anchor: HTMLElement | null) {
  const wrap = wrapRef.value;
  const panel = subRef.value;
  if (!anchor || !wrap || !panel) return;

  const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  const wrapRect = wrap.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  const naturalHeight = Math.max(panel.scrollHeight, panel.offsetHeight);
  const viewportLimitedHeight = Math.max(1, viewportHeight - VIEWPORT_MARGIN * 2);
  const panelHeightCap = Math.min(SUB_PANEL_MAX_HEIGHT, viewportLimitedHeight);
  const desiredHeight = Math.min(naturalHeight, panelHeightCap);

  const preferredTop = anchorRect.top - wrapRect.top - 2;
  const minTop = VIEWPORT_MARGIN - wrapRect.top;
  const maxTop = viewportHeight - VIEWPORT_MARGIN - wrapRect.top - desiredHeight;
  subTop.value = Math.round(Math.max(minTop, Math.min(preferredTop, maxTop)));

  const availableHeight = viewportHeight - VIEWPORT_MARGIN - (wrapRect.top + subTop.value);
  subMaxHeight.value = Math.max(1, Math.min(panelHeightCap, availableHeight));

  const panelWidth = panel.offsetWidth || SUB_PANEL_FALLBACK_WIDTH;
  const rightSpace = viewportWidth - wrapRect.right - SUB_PANEL_GAP - VIEWPORT_MARGIN;
  const leftSpace = wrapRect.left - SUB_PANEL_GAP - VIEWPORT_MARGIN;
  subSide.value = rightSpace >= panelWidth || rightSpace >= leftSpace ? 'right' : 'left';

  if (subListRef.value) subListRef.value.scrollTop = 0;
}

function closeSubNow() {
  cancelClose();
  openKey.value = null;
}

/** 鼠标斜穿菜单时不误关：150ms 延迟 */
function scheduleClose() {
  cancelClose();
  closeTimer = setTimeout(() => {
    openKey.value = null;
  }, 150);
}

function cancelClose() {
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
}

function pick(item: HoverMenuItem) {
  if (item.disabled) return; // 禁用项不触发选中
  closeSubNow();
  emit('select', item);
}

defineExpose({ closeSubNow });
</script>

<style scoped>
.hm-wrap {
  position: relative;
  display: flex;
}

.hm-list {
  display: flex;
  flex-direction: column;
  width: v-bind(listWidth);
  max-height: min(520px, 70vh);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
}

.hm-list::-webkit-scrollbar,
.hm-sub-list::-webkit-scrollbar {
  display: none;
}

.hm-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
  transition: background 0.15s;
}

.hm-item:hover {
  background: var(--glass-bg-hover);
}

/* 禁用项：置灰、不可点、不响应悬浮 */
.hm-item.is-disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
.hm-item.is-disabled:hover {
  background: transparent;
}

.hm-item.is-open {
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
}

.hm-item.is-active .hm-label {
  color: var(--color-primary);
}

.hm-ic {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
}

.hm-info {
  flex: 1;
  min-width: 0;
}

.hm-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text);
  line-height: 1.3;
}

.hm-desc {
  font-size: 11.5px;
  color: var(--color-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  /* 宽度跟随 .hm-info（flex:1 + min-width:0）由容器决定，没有硬上限。
     历史坑：曾写死 max-width:170px → 模式下拉的描述（「写代码 · 改 Bug · 读项目」）
     在 196px 容器里被截成「写代码 · 改 Bug · 读…」，看起来像文案没写完。 */
}

.hm-arrow {
  font-size: 12px;
  color: var(--color-text-secondary);
  flex-shrink: 0;
}

.hm-lock {
  font-size: 12px;
  color: var(--color-text-tertiary);
  flex-shrink: 0;
}

.hm-check {
  font-size: 14px;
  color: var(--color-primary);
  flex-shrink: 0;
}

.hm-divider {
  height: 1px;
  margin: 4px 8px;
  background: var(--glass-border);
}

/* 二级面板：绝对定位右侧 */
.hm-sub {
  position: absolute;
  left: calc(100% + 8px);
  min-width: 200px;
  max-width: 300px;
  max-height: min(320px, calc(100vh - 16px));
  padding: 6px;
  border-radius: var(--radius-md, 12px);
  border: 1px solid var(--glass-border);
  background: var(--el-bg-color-overlay, var(--glass-bg));
  box-shadow: var(--shadow-lg);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  z-index: 1;
}

.hm-sub.is-left {
  right: calc(100% + 8px);
  left: auto;
}

.hm-sub-head {
  flex: none;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  padding: 6px 10px 4px;
}

.hm-sub-list {
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
}

.hm-sub-fade-enter-active,
.hm-sub-fade-leave-active {
  transition: opacity 0.12s ease, transform 0.12s ease;
}
.hm-sub-fade-enter-from,
.hm-sub-fade-leave-to {
  opacity: 0;
  transform: translateX(-4px);
}
.hm-sub.is-left.hm-sub-fade-enter-from,
.hm-sub.is-left.hm-sub-fade-leave-to {
  transform: translateX(4px);
}
</style>

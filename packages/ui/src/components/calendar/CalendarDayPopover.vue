<!-- 日历当天活动浮层：两处日历共用的 hover 气泡 + 点击详情卡。
     按「任务分类」分组展示用户设置的任务、通过应用实际做的事（含学习），
     具体色值走全局语义 token，亮暗/皮肤模式自动跟随。 -->
<template>
  <Teleport to="body">
    <div v-if="visible && day" class="cad-root" :class="'is-' + mode">
      <div v-if="mode === 'detail'" class="cad-mask" @click="emit('close')"></div>
      <div
        ref="panelEl"
        class="cad-panel"
        :class="{ 'is-detail': mode === 'detail' }"
        :style="panelStyle"
        @mouseenter="emit('enter')"
        @mouseleave="emit('leave')"
      >
        <div class="cad-head">
          <div>
            <div class="cad-date">{{ title }}</div>
            <div class="cad-sub">{{ relText }} · {{ activity ? `共 ${activity.total} 项活动` : '暂无活动' }}</div>
          </div>
          <button v-if="mode === 'detail'" type="button" class="cad-close" title="关闭" @click="emit('close')">✕</button>
        </div>

        <div v-if="!activity || !activity.groups.length" class="cad-empty">这天还没有安排或操作记录</div>
        <div v-else class="cad-groups">
          <div v-for="g in shownGroups" :key="g.category" class="cad-group">
            <div class="cad-group-h">
              <i class="cad-dot" :class="'tone-' + toneOf(g.category)"></i>
              <span class="cad-group-label">{{ g.label }}</span>
              <em class="cad-group-count">{{ g.count }} 项</em>
            </div>
            <button
              v-for="item in shownItems(g)"
              :key="item.id"
              type="button"
              class="cad-item"
              @click="onOpen(item.ref)"
            >
              <span class="cad-time">{{ timeText(item.time) }}</span>
              <span class="cad-title">{{ item.title }}</span>
            </button>
          </div>
        </div>

        <div v-if="activity && (hiddenGroups > 0 || hiddenItems > 0)" class="cad-foot">
          <button type="button" class="cad-more" @click="emit('open-detail', day)">
            另有 {{ hiddenItems + hiddenGroupsTCount }} 项 · 查看全部 ›
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  activityDateTitle, activityTimeText, activityToneOf, relativeText,
} from './calendar-core';
import type { ActivityGroup, ActivityItem, ActivityRefType, DayActivity } from './calendar-core';

const props = withDefaults(defineProps<{
  visible: boolean;
  day?: string;
  activity?: DayActivity | null;
  anchor?: HTMLElement | null;
  mode?: 'hover' | 'detail';
  now?: number;
}>(), { day: '', activity: null, mode: 'hover', now: () => Date.now() });

const emit = defineEmits<{
  close: [];
  enter: [];
  leave: [];
  'open-detail': [day: string];
  'open-ref': [ref: { type: ActivityRefType; id: string }];
}>();

const toneOf = activityToneOf;
const timeText = activityTimeText;
const title = computed(() => (props.day ? activityDateTitle(props.day) : ''));
const relText = computed(() => (props.day ? relativeText(props.day, props.now) : ''));

const shownGroups = computed<ActivityGroup[]>(() => {
  const gs = props.activity?.groups || [];
  return props.mode === 'detail' ? gs : gs.slice(0, 3);
});
const hiddenGroups = computed(() => Math.max(0, (props.activity?.groups?.length || 0) - 3));
const hiddenGroupsTCount = computed(() =>
  (props.activity?.groups || []).slice(3).reduce((n, g) => n + g.count, 0));
const hiddenItems = computed(() => shownGroups.value.reduce((n, g) => n + Math.max(0, g.count - shownItems(g).length), 0));
function shownItems(g: ActivityGroup): ActivityItem[] {
  return props.mode === 'detail' ? g.items : g.items.slice(0, 2);
}
function onOpen(ref: { type: ActivityRefType; id: string }) {
  emit('open-ref', ref);
  emit('close');
}

// 紧贴 hover 的格子定位：优先正下方 6px，只有下方放不下才按**实际高度**翻到上方，
// 杜绝旧版用固定估算高度导致气泡被推到浮层顶部、离格子老远的问题。
const PANEL_WIDTH = 296;
const GAP = 6;
const panelEl = ref<HTMLElement | null>(null);
const pos = ref({ left: 16, top: 16 });
function updatePosition() {
  if (props.mode === 'detail') return;
  const r = props.anchor?.getBoundingClientRect();
  if (!r || !r.width) return;
  const h = panelEl.value?.offsetHeight || 0;
  const margin = 8;
  const left = Math.max(margin, Math.min(r.left + r.width / 2 - PANEL_WIDTH / 2, window.innerWidth - PANEL_WIDTH - margin));
  let top = r.bottom + GAP;
  if (h && top + h > window.innerHeight - margin && r.top - h - GAP >= margin) {
    top = r.top - h - GAP;
  }
  pos.value = { left, top: Math.max(margin, Math.min(top, window.innerHeight - h - margin || top)) };
}
const panelStyle = computed(() => (
  props.mode === 'detail'
    ? {}
    : { left: `${pos.value.left}px`, top: `${pos.value.top}px`, width: `${PANEL_WIDTH}px` }
));

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.visible) emit('close');
}
watch(
  () => [props.visible, props.day, props.activity, props.anchor, props.mode],
  () => { if (props.visible) void nextTick(updatePosition); },
);
onMounted(() => {
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', updatePosition);
  void nextTick(updatePosition);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('resize', updatePosition);
});
</script>

<style scoped>
.cad-root { position: fixed; inset: 0; z-index: 2400; pointer-events: none; }
.cad-root.is-detail { pointer-events: auto; }
.cad-mask { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.28); }
.cad-panel {
  position: fixed;
  pointer-events: auto;
  max-height: min(440px, calc(100vh - 32px));
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px 14px;
  border: 1px solid var(--glass-border-strong, var(--color-border-strong, var(--color-border)));
  border-radius: 12px;
  background: var(--surface-modal);
  box-shadow: var(--overlay-shadow, 0 10px 32px rgba(0, 0, 0, 0.2));
  color: var(--color-text);
  font-size: 12.5px;
}
.cad-panel.is-detail {
  top: 50%;
  left: 50%;
  width: min(420px, calc(100vw - 32px));
  transform: translate(-50%, -50%);
  padding: 16px 18px;
  max-height: min(70vh, 620px);
}
.cad-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding-bottom: 8px; border-bottom: 1px solid var(--glass-border, var(--color-border)); }
.cad-date { font-size: 14px; font-weight: 680; }
.cad-sub { margin-top: 2px; color: var(--color-text-secondary); font-size: 11.5px; }
.cad-close { border: 0; background: transparent; color: var(--color-text-secondary); cursor: pointer; font-size: 14px; padding: 0 2px; }
.cad-close:hover { color: var(--color-text); }
.cad-empty { padding: 18px 0 10px; color: var(--color-text-tertiary); text-align: center; }
.cad-groups { display: flex; flex-direction: column; gap: 10px; padding-top: 10px; }
.cad-group-h { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
.cad-dot { width: 7px; height: 7px; border-radius: 50%; flex: 0 0 auto; }
.tone-schedule { background: var(--cad-schedule); }
.tone-automation { background: var(--cad-automation); }
.tone-learning { background: var(--cad-learning); }
.tone-artifacts { background: var(--cad-artifacts); }
.tone-task { background: var(--cad-task); }
.cad-group-label { font-weight: 650; }
.cad-group-count { margin-left: auto; color: var(--color-text-secondary); font-size: 11px; font-style: normal; font-weight: 500; }
.cad-item {
  display: flex;
  width: 100%;
  align-items: baseline;
  gap: 8px;
  padding: 4px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
  font: inherit;
  text-align: left;
}
.cad-item:hover { background: var(--color-surface-hover); }
.cad-time { flex: 0 0 38px; color: var(--color-text-tertiary); font-size: 11px; font-variant-numeric: tabular-nums; }
.cad-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cad-foot { margin-top: 10px; padding-top: 8px; border-top: 1px dashed var(--glass-border, var(--color-border)); }
.cad-more { border: 0; background: transparent; color: var(--color-primary); cursor: pointer; font: inherit; font-size: 12px; padding: 0; }
.cad-more:hover { text-decoration: underline; }
</style>

<style>
/* 两处日历的日期描边圈与浮层色点共用同一组语义色，跟随主题与皮肤 */
:root {
  --cad-schedule: var(--color-warning);
  --cad-automation: var(--color-danger);
  --cad-learning: var(--color-success);
  --cad-artifacts: color-mix(in srgb, var(--color-primary) 60%, var(--color-success));
  --cad-task: var(--color-primary);
}
</style>

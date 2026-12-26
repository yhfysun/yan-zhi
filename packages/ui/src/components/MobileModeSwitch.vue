<template>
  <button
    class="mode-pill"
    type="button"
    :aria-label="`当前模式：${currentLabel}，点击切换`"
    :aria-expanded="open"
    aria-haspopup="dialog"
    @click="open = true"
  >
    <el-icon :size="16"><component :is="currentIcon" /></el-icon>
    <span class="mode-pill-text">{{ currentShort }}</span>
  </button>

  <Teleport to="body">
    <Transition name="mode-sheet">
      <div v-if="open" class="mode-sheet-mask" @click.self="close">
        <section
          ref="sheetRef"
          class="mode-sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-mode-title"
        >
          <div class="mode-sheet-top">
            <header class="mode-sheet-head">
              <div>
                <span>工作模式</span>
                <h2 id="mobile-mode-title">选择工作区</h2>
              </div>
              <button type="button" class="mode-sheet-close" aria-label="关闭模式选择" @click="close">
                <el-icon :size="18"><Close /></el-icon>
              </button>
            </header>

            <div class="mode-sheet-tabs" role="tablist" aria-label="模式分类">
              <button
                type="button"
                role="tab"
                class="mode-sheet-tab"
                :class="{ active: selectedGroup === 'all' }"
                :aria-selected="selectedGroup === 'all'"
                @click="selectedGroup = 'all'"
              >
                <span>全部</span>
                <small>{{ visibleDefs.length }}</small>
              </button>
              <button
                v-for="group in groupedOptions"
                :key="group.key"
                type="button"
                role="tab"
                class="mode-sheet-tab"
                :class="[`mode-tone-${group.tone}`, { active: selectedGroup === group.key }]"
                :aria-selected="selectedGroup === group.key"
                @click="selectedGroup = group.key"
              >
                <span>{{ group.label }}</span>
                <small>{{ group.options.length }}</small>
              </button>
            </div>
          </div>

          <div class="mode-sheet-list">
            <section
              v-for="group in displayedGroups"
              :key="group.key"
              class="mode-sheet-group"
              :class="`mode-tone-${group.tone}`"
            >
              <header class="mode-sheet-group-head">
                <span class="mode-sheet-group-mark" />
                <strong>{{ group.label }}</strong>
                <small>{{ group.options.length }}</small>
              </header>
              <div class="mode-option-list">
                <button
                  v-for="option in group.options"
                  :key="option.def.key"
                  type="button"
                  class="mode-option"
                  :class="{ active: option.active, disabled: option.disabled }"
                  :disabled="option.disabled"
                  :aria-current="option.active ? 'page' : undefined"
                  :title="option.disabledReason || option.def.desc"
                  @click="onPick(option.def.key)"
                >
                  <span class="mode-option-icon">
                    <el-icon :size="19"><component :is="option.icon" /></el-icon>
                  </span>
                  <span class="mode-option-copy">
                    <strong>{{ option.label }}</strong>
                    <small>{{ option.disabled ? option.disabledReason : option.def.desc }}</small>
                  </span>
                  <el-icon v-if="option.disabled" class="mode-option-lock" :size="16"><Lock /></el-icon>
                  <el-icon v-else-if="option.active" class="mode-option-check" :size="18"><Check /></el-icon>
                  <el-icon v-else class="mode-option-arrow" :size="15"><ArrowRight /></el-icon>
                </button>
              </div>
            </section>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue';
import { ArrowRight, Check, Close, Lock } from '@element-plus/icons-vue';
import {
  activeMode,
  formOf,
  modeRoute,
  setMode,
  visibleModeDefs,
  type ModeDef,
} from '../stores/mode';
import { usePluginStore } from '../stores/plugin';
import { isCapacitor } from '../api/client';
import { groupModeDefs, type ModeGroup } from './workbench/mode-groups';
import { resolveModeIcon } from './workbench/mode-icons';

interface ModeOption {
  def: ModeDef;
  label: string;
  icon: Component;
  active: boolean;
  disabled: boolean;
  disabledReason: string;
}

interface GroupedModeOptions extends Omit<ModeGroup, 'modes'> {
  options: ModeOption[];
}

const visibleDefs = visibleModeDefs;
const currentMode = activeMode;
const pluginStore = usePluginStore();
const open = ref(false);
const selectedGroup = ref('all');
const sheetRef = ref<HTMLElement | null>(null);
let previousBodyOverflow = '';

const currentDef = computed(
  () => visibleDefs.value.find((def) => def.key === currentMode.value)
    || visibleDefs.value[0],
);
const currentLabel = computed(() => currentDef.value?.label || '办公模式');
const currentShort = computed(() => currentLabel.value.replace(/模式$/, ''));
const currentIcon = computed(() => resolveModeIcon(currentDef.value?.icon));
const groupedOptions = computed<GroupedModeOptions[]>(() =>
  groupModeDefs(visibleDefs.value).map((group) => ({
    key: group.key,
    label: group.label,
    description: group.description,
    tone: group.tone,
    options: group.modes.map(toOption),
  })),
);
const displayedGroups = computed<GroupedModeOptions[]>(() => {
  if (selectedGroup.value === 'all') return groupedOptions.value;
  return groupedOptions.value.filter((group) => group.key === selectedGroup.value);
});

function shortLabel(def: ModeDef): string {
  if (def.key === 'live') return '直播模式';
  return def.label.replace(/模式$/, '');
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
    active: def.key === currentMode.value,
    disabled: availability.disabled,
    disabledReason: availability.reason,
  };
}

function close(): void {
  open.value = false;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') close();
}

function officeRouteForForm(): '/office' | '/chat' {
  return formOf('office') === 'review' ? '/office' : '/chat';
}

function onPick(key: string | number | object): void {
  const mode = String(key);
  close();
  if (mode === currentMode.value) return;
  setMode(mode);
  const target = mode === 'office' ? officeRouteForForm() : modeRoute(mode);
  void import('../router').then(({ default: router }) => {
    void router.push(target).catch(() => { /* same-route navigation */ });
  });
}

watch(open, async (value) => {
  if (value) {
    selectedGroup.value = 'all';
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeydown);
    await nextTick();
    sheetRef.value?.querySelector<HTMLButtonElement>('.mode-option:not(:disabled)')?.focus();
    return;
  }
  document.body.style.overflow = previousBodyOverflow;
  document.removeEventListener('keydown', onKeydown);
});

watch(groupedOptions, (groups) => {
  if (selectedGroup.value !== 'all' && !groups.some((group) => group.key === selectedGroup.value)) {
    selectedGroup.value = 'all';
  }
});

onMounted(() => {
  if (!pluginStore.loaded) void pluginStore.refresh().catch(() => {});
});

onBeforeUnmount(() => {
  document.body.style.overflow = previousBodyOverflow;
  document.removeEventListener('keydown', onKeydown);
});
</script>

<style scoped>
.mode-pill {
  --group-accent: var(--color-primary);
  display: inline-flex;
  height: 44px;
  min-height: 44px;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 13px;
  line-height: 1;
}

.mode-pill:active {
  background: var(--color-surface-hover);
  transform: scale(0.98);
}

.mode-pill-text {
  max-width: 70px;
  overflow: hidden;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mode-sheet-mask {
  position: fixed;
  inset: 0;
  z-index: 5200;
  display: flex;
  align-items: flex-end;
  padding-bottom: calc(56px + env(safe-area-inset-bottom, 0px));
  background: rgba(13, 18, 22, 0.42);
}

.mode-sheet {
  display: flex;
  width: 100%;
  max-height: min(78dvh, calc(100dvh - 72px - env(safe-area-inset-bottom, 0px)), 680px);
  flex-direction: column;
  overflow: hidden;
  padding: 0 0 calc(12px + env(safe-area-inset-bottom, 0px));
  border-radius: 24px 24px 0 0;
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: 0 -12px 36px rgba(17, 24, 39, 0.18);
}

.mode-sheet-top {
  position: relative;
  flex: none;
  padding: 0 12px;
  background: var(--color-surface);
}

.mode-sheet-head {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 2px 10px;
}

.mode-sheet-head::before {
  position: absolute;
  top: 7px;
  left: 50%;
  width: 36px;
  height: 4px;
  transform: translateX(-50%);
  border-radius: 999px;
  background: var(--color-border-strong);
  content: '';
}

.mode-sheet-head span {
  color: var(--color-text-tertiary);
  font-size: 11px;
  font-weight: 650;
}

.mode-sheet-head h2 {
  margin: 3px 0 0;
  font-size: 20px;
  line-height: 1.25;
}

.mode-sheet-close {
  display: grid;
  width: 44px;
  height: 44px;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: 12px;
  background: var(--color-surface-hover);
  color: var(--color-text-secondary);
}

.mode-sheet-tabs {
  display: flex;
  gap: 7px;
  overflow-x: auto;
  padding: 2px 0 12px;
  scrollbar-width: none;
}

.mode-sheet-tabs::-webkit-scrollbar,
.mode-sheet-list {
  scrollbar-width: none;
}

.mode-sheet-tabs::-webkit-scrollbar,
.mode-sheet-list::-webkit-scrollbar {
  display: none;
}

.mode-sheet-tab {
  display: inline-flex;
  min-height: 38px;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 0 11px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.mode-sheet-tab small {
  display: grid;
  min-width: 18px;
  height: 18px;
  place-items: center;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--color-surface-hover);
  color: var(--color-text-tertiary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.mode-sheet-tab.active {
  border-color: color-mix(in srgb, var(--group-accent, var(--color-primary)) 40%, var(--color-border));
  background: color-mix(in srgb, var(--group-accent, var(--color-primary)) 9%, var(--color-surface));
  color: var(--color-text);
}

.mode-sheet-list {
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 0 12px 2px;
  overscroll-behavior: contain;
}

.mode-sheet-group {
  --group-accent: var(--color-primary);
  padding: 3px 0 11px;
}

.mode-tone-operations { --group-accent: #0f9f83; }
.mode-tone-work { --group-accent: #3b82f6; }
.mode-tone-study { --group-accent: #d97706; }
.mode-tone-fun { --group-accent: #e25d75; }
.mode-tone-custom { --group-accent: #64748b; }
.mode-tone-more { --group-accent: #8b5cf6; }

.mode-sheet-group-head {
  display: flex;
  min-height: 30px;
  align-items: center;
  gap: 7px;
  padding: 0 3px 6px;
}

.mode-sheet-group-mark {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--group-accent);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--group-accent) 12%, transparent);
}

.mode-sheet-group-head strong {
  flex: 1;
  font-size: 12px;
  font-weight: 650;
}

.mode-sheet-group-head small {
  color: var(--color-text-tertiary);
  font-size: 10.5px;
}

.mode-option-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.mode-option {
  display: grid;
  width: 100%;
  min-height: 64px;
  grid-template-columns: 42px minmax(0, 1fr) 22px;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  background: var(--color-surface);
  color: var(--color-text);
  text-align: left;
}

.mode-option:active:not(:disabled) {
  background: var(--color-surface-hover);
}

.mode-option.active {
  border-color: color-mix(in srgb, var(--group-accent) 42%, var(--color-border));
  background: color-mix(in srgb, var(--group-accent) 8%, var(--color-surface));
}

.mode-option.disabled {
  opacity: 0.56;
}

.mode-option-icon {
  display: grid;
  width: 42px;
  height: 42px;
  place-items: center;
  border-radius: 12px;
  background: color-mix(in srgb, var(--group-accent) 11%, var(--color-surface-hover));
  color: var(--group-accent);
}

.mode-option-copy {
  min-width: 0;
}

.mode-option-copy strong,
.mode-option-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mode-option-copy strong {
  font-size: 14.5px;
}

.mode-option-copy small {
  margin-top: 3px;
  color: var(--color-text-secondary);
  font-size: 11.5px;
}

.mode-option-check {
  color: var(--group-accent);
}

.mode-option-lock,
.mode-option-arrow {
  color: var(--color-text-tertiary);
}

.mode-sheet-enter-active,
.mode-sheet-leave-active {
  transition: opacity var(--motion-base) var(--ease-standard);
}

.mode-sheet-enter-active .mode-sheet,
.mode-sheet-leave-active .mode-sheet {
  transition: transform var(--motion-slow) var(--ease-entrance);
}

.mode-sheet-enter-from,
.mode-sheet-leave-to {
  opacity: 0;
}

.mode-sheet-enter-from .mode-sheet,
.mode-sheet-leave-to .mode-sheet {
  transform: translateY(100%);
}

@media (max-width: 350px) {
  .mode-sheet-head {
    padding-top: 18px;
  }

  .mode-sheet-head h2 {
    font-size: 18px;
  }

  .mode-option {
    grid-template-columns: 40px minmax(0, 1fr) 18px;
    gap: 8px;
    padding: 7px 8px;
  }

  .mode-option-icon {
    width: 40px;
    height: 40px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mode-sheet-enter-active,
  .mode-sheet-leave-active,
  .mode-sheet-enter-active .mode-sheet,
  .mode-sheet-leave-active .mode-sheet {
    transition-duration: 1ms;
  }
}
</style>

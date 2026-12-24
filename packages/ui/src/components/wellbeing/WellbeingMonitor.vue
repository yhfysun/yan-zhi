<template>
  <span v-if="false" />
</template>

<script setup lang="ts">
import { h, onMounted, onUnmounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElNotification } from 'element-plus';
import { useAuthStore } from '../../stores/auth';
import { useWellbeingStore, type AppNotification } from '../../stores/wellbeing';

const ACTIVITY_STATE_KEY = 'yz:wellbeing:activity-state';
const WEATHER_CHECK_INTERVAL_MS = 15 * 60_000;
const TICK_MS = 15_000;
const RECENT_ACTIVITY_MS = 5 * 60_000;
// 天气/休息提醒用右下角浮层：避开顶部标题栏、窗口控制按钮和右侧面板标题。
const NOTIFICATION_POSITION = 'bottom-right' as const;
const NOTIFICATION_OFFSET = 20;

interface ActivityState {
  identity: string;
  sessionId: string;
  activeSeconds: number;
  cycle: number;
  snoozeUntil: number;
  hiddenAt: number;
  savedAt: number;
}

const authStore = useAuthStore();
const store = useWellbeingStore();
const router = useRouter();
const route = useRoute();

let tickTimer: ReturnType<typeof setInterval> | null = null;
let weatherTimer: ReturnType<typeof setInterval> | null = null;
let lastActivityAt = Date.now();
let lastWeatherCheckAt = 0;
let checkingWeather = false;
let sendingBreak = false;
let currentIdentity = '';
let activityState: ActivityState = createActivityState('');
let listenersInstalled = false;

function newSessionId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function createActivityState(identity: string): ActivityState {
  return {
    identity,
    sessionId: newSessionId(),
    activeSeconds: 0,
    cycle: 0,
    snoozeUntil: 0,
    hiddenAt: 0,
    savedAt: Date.now(),
  };
}

function loadActivityState(identity: string): ActivityState {
  try {
    const raw = sessionStorage.getItem(ACTIVITY_STATE_KEY);
    const parsed = raw ? JSON.parse(raw) as ActivityState : null;
    if (parsed && parsed.identity === identity && parsed.sessionId) {
      return {
        identity,
        sessionId: String(parsed.sessionId),
        activeSeconds: Math.max(0, Number(parsed.activeSeconds) || 0),
        cycle: Math.max(0, Number(parsed.cycle) || 0),
        snoozeUntil: Math.max(0, Number(parsed.snoozeUntil) || 0),
        hiddenAt: Math.max(0, Number(parsed.hiddenAt) || 0),
        savedAt: Math.max(0, Number(parsed.savedAt) || Date.now()),
      };
    }
  } catch { /* 忽略损坏的会话状态 */ }
  return createActivityState(identity);
}

function persistActivityState(): void {
  try {
    sessionStorage.setItem(ACTIVITY_STATE_KEY, JSON.stringify(activityState));
  } catch { /* 隐私模式 */ }
}

function resetActivityState(identity: string, keepSession = false): void {
  const previous = activityState;
  activityState = createActivityState(identity);
  if (keepSession && previous.sessionId) {
    activityState.sessionId = previous.sessionId;
    activityState.cycle = previous.cycle + 1;
  }
  persistActivityState();
}

function openNotification(item: AppNotification): void {
  void store.markRead(item.id);
  const path = item.actionRoute || '/efficiency';
  void router.push({ path, query: item.actionQuery || {} }).catch(() => {});
}

function showPopup(item: AppNotification): void {
  const seenKey = `yz:wellbeing:popped:${item.id}`;
  try {
    if (sessionStorage.getItem(seenKey)) return;
    sessionStorage.setItem(seenKey, '1');
  } catch { /* 无法记录时仍显示一次 */ }

  ElNotification({
    title: item.title,
    message: h('div', { class: 'yz-wellbeing-notice-copy' }, [
      h('span', item.body),
      h('button', {
        type: 'button',
        onClick: () => openNotification(item),
      }, item.kind === 'break' ? '看看时间记录' : '查看天气'),
    ]),
    type: item.kind === 'weather' ? 'warning' : 'info',
    duration: item.kind === 'break' ? 9000 : 7500,
    position: NOTIFICATION_POSITION,
    offset: NOTIFICATION_OFFSET,
    customClass: 'yz-wellbeing-notice',
    onClick: () => openNotification(item),
  });
}

async function checkWeatherForLogin(force = false): Promise<void> {
  if (!currentIdentity || checkingWeather) return;
  checkingWeather = true;
  lastWeatherCheckAt = Date.now();
  try {
    await store.ensureLoaded();
    const alerts = await store.checkWeather(force);
    for (const item of alerts) showPopup(item);
  } catch { /* 天气源暂时不可用时不影响其他功能 */ }
  finally {
    checkingWeather = false;
  }
}

async function tickBreakReminder(): Promise<void> {
  if (!currentIdentity) return;
  const prefs = store.preferences;
  if (!prefs.enabled) {
    activityState.savedAt = Date.now();
    persistActivityState();
    return;
  }

  const now = Date.now();
  const elapsed = Math.max(0, Math.min(35_000, now - activityState.savedAt));
  if (
    document.visibilityState === 'visible'
    && now - lastActivityAt < RECENT_ACTIVITY_MS
  ) {
    activityState.activeSeconds += elapsed / 1000;
  }
  activityState.savedAt = now;

  if (
    !sendingBreak
    && document.visibilityState === 'visible'
    && now >= activityState.snoozeUntil
    && activityState.activeSeconds >= prefs.remindAfterMinutes * 60
  ) {
    sendingBreak = true;
    const activeMinutes = Math.max(
      prefs.remindAfterMinutes,
      Math.floor(activityState.activeSeconds / 60),
    );
    const cycle = activityState.cycle;
    activityState.activeSeconds = 0;
    activityState.cycle += 1;
    activityState.snoozeUntil = now + 5 * 60_000;
    persistActivityState();
    try {
      const item = await store.createBreakReminder({
        sessionId: activityState.sessionId,
        cycle,
        activeMinutes,
      });
      if (item) showPopup(item);
    } catch { /* 提醒失败时继续下一轮 */ }
    finally {
      sendingBreak = false;
    }
  } else {
    persistActivityState();
  }
}

function onActivity(): void {
  lastActivityAt = Date.now();
}

function onVisibilityChange(): void {
  const now = Date.now();
  if (document.visibilityState === 'hidden') {
    activityState.hiddenAt = now;
    activityState.savedAt = now;
    persistActivityState();
    return;
  }
  const awayMs = activityState.hiddenAt ? now - activityState.hiddenAt : 0;
  const breakMs = Math.max(1, store.preferences.breakMinutes) * 60_000;
  if (awayMs >= breakMs) {
    resetActivityState(currentIdentity, true);
  } else {
    activityState.savedAt = now;
  }
  activityState.hiddenAt = 0;
  persistActivityState();
  if (now - lastWeatherCheckAt > WEATHER_CHECK_INTERVAL_MS) void checkWeatherForLogin();
  void store.refreshNotifications();
}

function installActivityListeners(): void {
  if (listenersInstalled) return;
  listenersInstalled = true;
  const opts: AddEventListenerOptions = { passive: true };
  window.addEventListener('pointerdown', onActivity, opts);
  window.addEventListener('keydown', onActivity, opts);
  window.addEventListener('wheel', onActivity, opts);
  window.addEventListener('touchstart', onActivity, opts);
  window.addEventListener('scroll', onActivity, opts);
  document.addEventListener('visibilitychange', onVisibilityChange);
}

function removeActivityListeners(): void {
  if (!listenersInstalled) return;
  listenersInstalled = false;
  window.removeEventListener('pointerdown', onActivity);
  window.removeEventListener('keydown', onActivity);
  window.removeEventListener('wheel', onActivity);
  window.removeEventListener('touchstart', onActivity);
  window.removeEventListener('scroll', onActivity);
  document.removeEventListener('visibilitychange', onVisibilityChange);
}

async function onIdentityChange(identity: string): Promise<void> {
  if (!identity) {
    currentIdentity = '';
    return;
  }
  if (currentIdentity === identity) return;
  currentIdentity = identity;
  activityState = loadActivityState(identity);
  await store.ensureLoaded(true);
  await checkWeatherForLogin();
  await tickBreakReminder();
}

watch(
  () => authStore.user?.id || '',
  (identity) => { void onIdentityChange(identity); },
  { immediate: true },
);

onMounted(() => {
  installActivityListeners();
  tickTimer = setInterval(() => { void tickBreakReminder(); }, TICK_MS);
  weatherTimer = setInterval(() => {
    if (route.name === 'login' || route.name === 'license') return;
    void checkWeatherForLogin();
    void store.refreshNotifications().catch(() => {});
  }, WEATHER_CHECK_INTERVAL_MS);
});

onUnmounted(() => {
  removeActivityListeners();
  if (tickTimer) clearInterval(tickTimer);
  if (weatherTimer) clearInterval(weatherTimer);
  tickTimer = null;
  weatherTimer = null;
});
</script>

<style>
.yz-wellbeing-notice {
  border-radius: 12px !important;
  border: 1px solid var(--color-border-strong) !important;
  background: var(--color-bg-elevated) !important;
  box-shadow: var(--shadow-lg) !important;
}
.yz-wellbeing-notice.right {
  right: 20px;
}

.yz-wellbeing-notice .el-notification__group {
  min-width: 0;
}

.yz-wellbeing-notice .el-notification__title {
  color: var(--color-text);
  font-size: 14px;
  font-weight: 650;
}

.yz-wellbeing-notice .el-notification__content {
  margin-top: 4px;
}

.yz-wellbeing-notice-copy {
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--color-text-secondary);
  font-size: 12.5px;
  line-height: 1.55;
}

.yz-wellbeing-notice-copy button {
  align-self: flex-start;
  padding: 4px 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 40%, var(--color-border));
  border-radius: 7px;
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

@media (max-width: 767px) {
  .yz-wellbeing-notice {
    width: calc(100vw - 24px) !important;
  }
  .yz-wellbeing-notice.right {
    right: 12px;
  }
}
</style>

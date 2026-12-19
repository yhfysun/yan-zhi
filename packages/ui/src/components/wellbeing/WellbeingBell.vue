<template>
  <el-popover
    v-model:visible="open"
    trigger="click"
    placement="bottom-end"
    :show-arrow="false"
    :width="324"
    popper-class="yz-menu-popper wellbeing-bell-popper"
    @show="refresh"
  >
    <template #reference>
      <button
        type="button"
        class="wellbeing-bell"
        title="消息提醒"
        aria-label="消息提醒"
        @click="refresh"
      >
        <Bell :size="17" />
        <span v-if="store.unreadCount" class="wellbeing-bell-badge">
          {{ store.unreadCount > 9 ? '9+' : store.unreadCount }}
        </span>
      </button>
    </template>
    <section class="wellbeing-bell-panel" aria-label="消息提醒">
      <header>
        <strong>提醒</strong>
        <button v-if="store.unreadCount" type="button" @click="readAll">
          <CheckCheck :size="14" />全部已读
        </button>
      </header>
      <div v-if="store.notifications.length" class="wellbeing-bell-list">
        <button
          v-for="item in store.notifications"
          :key="item.id"
          type="button"
          class="wellbeing-bell-item"
          :class="{ unread: !item.readAt }"
          @click="openItem(item)"
        >
          <span class="wellbeing-bell-icon" :class="item.kind">
            <Sun v-if="item.kind === 'weather'" :size="15" />
            <Coffee v-else :size="15" />
          </span>
          <span class="wellbeing-bell-copy">
            <strong>{{ item.title }}</strong>
            <small>{{ item.body }}</small>
            <time>{{ formatTime(item.at) }}</time>
          </span>
        </button>
      </div>
      <div v-else class="wellbeing-bell-empty">
        <Bell :size="16" />
        <span>{{ store.lastError || '暂无提醒' }}</span>
      </div>
    </section>
  </el-popover>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Bell, CheckCheck, Coffee, Sun } from 'lucide-vue-next';
import { useWellbeingStore, type AppNotification } from '../../stores/wellbeing';

const store = useWellbeingStore();
const router = useRouter();
const open = ref(false);

function formatTime(at: number): string {
  const date = new Date(at);
  const now = new Date();
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return sameDay ? `${hh}:${mm}` : `${date.getMonth() + 1}/${date.getDate()} ${hh}:${mm}`;
}

function readAll(): void {
  void store.markAllRead();
}

function refresh(): void {
  void store.refreshNotifications();
}

function openItem(item: AppNotification): void {
  open.value = false;
  void store.markRead(item.id);
  void router.push({
    path: item.actionRoute || '/efficiency',
    query: item.actionQuery || {},
  }).catch(() => {});
}

watch(open, (visible) => { if (visible) refresh(); });

onMounted(() => {
  void store.ensureLoaded();
});
</script>

<style scoped>
.wellbeing-bell {
  position: relative;
  display: inline-grid;
  width: 34px;
  height: 34px;
  flex: none;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.wellbeing-bell:hover {
  border-color: color-mix(in srgb, var(--color-primary) 38%, var(--color-border));
  color: var(--color-primary);
}

.wellbeing-bell-badge {
  position: absolute;
  top: -5px;
  right: -5px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border: 2px solid var(--color-bg);
  border-radius: 999px;
  background: var(--color-danger);
  color: #fff;
  font-size: 8.5px;
  font-weight: 700;
  line-height: 12px;
  text-align: center;
}
</style>

<style>
.wellbeing-bell-popper {
  --color-text: #e6ecf8;
  --color-text-secondary: #aeb6c2;
  --color-text-tertiary: #7f899d;
  --color-border: rgba(255, 255, 255, 0.09);
  --color-border-strong: rgba(255, 255, 255, 0.16);
  --color-surface: rgba(255, 255, 255, 0.035);
  --color-surface-hover: rgba(255, 255, 255, 0.08);
  --color-primary: #8fa8ff;
  padding: 0 !important;
  overflow: hidden;
  border-color: var(--color-border) !important;
  background: #171b24 !important;
  color: var(--color-text) !important;
}

.wellbeing-bell-panel {
  color: var(--color-text);
}

.wellbeing-bell-panel > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 12px 9px;
  border-bottom: 1px solid var(--color-border);
}

.wellbeing-bell-panel > header strong {
  font-size: 13px;
}

.wellbeing-bell-panel > header button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-primary);
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
}

.wellbeing-bell-list {
  max-height: min(430px, 62vh);
  overflow-y: auto;
  padding: 5px;
}

.wellbeing-bell-item {
  display: flex;
  width: 100%;
  align-items: flex-start;
  gap: 9px;
  padding: 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.wellbeing-bell-item:hover {
  background: var(--color-surface-hover);
}

.wellbeing-bell-item.unread {
  background: color-mix(in srgb, var(--color-primary) 7%, transparent);
}

.wellbeing-bell-icon {
  display: grid;
  width: 28px;
  height: 28px;
  flex: none;
  place-items: center;
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
  color: var(--color-primary);
}

.wellbeing-bell-icon.weather {
  background: color-mix(in srgb, #d58a2f 14%, transparent);
  color: #c47a24;
}

.wellbeing-bell-copy {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}

.wellbeing-bell-copy strong {
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wellbeing-bell-copy small {
  display: -webkit-box;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.wellbeing-bell-copy time {
  color: var(--color-text-tertiary);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}

.wellbeing-bell-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 88px;
  color: var(--color-text-tertiary);
  font-size: 12px;
}
</style>

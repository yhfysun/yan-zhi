<template>
  <MobilePageShell title="跨设备剪贴板" back>
    <div class="clip-sync-page">
      <section class="clip-sync-hero">
        <div class="clip-sync-status" :class="{ on: syncOn }">
          <span class="clip-sync-dot" aria-hidden="true"></span>
          <div>
            <h2>{{ syncOn ? '同步进行中' : '同步未开启' }}</h2>
            <p>{{ syncHint }}</p>
          </div>
        </div>
        <div class="clip-sync-actions">
          <el-button class="clip-sync-btn" @click="goSettings">
            <el-icon><Setting /></el-icon>
            同步设置
          </el-button>
          <el-button class="clip-sync-btn" type="danger" plain :disabled="!entries.length" @click="clearAll">
            <el-icon><Delete /></el-icon>
            清空本地记录
          </el-button>
        </div>
      </section>

      <section class="clip-sync-section">
        <div class="clip-sync-section-head">
          <h3>同步内容（{{ entries.length }}）</h3>
          <p class="clip-sync-note">点击条目复制到手机剪贴板；远端内容不会自动改写本机剪贴板</p>
        </div>
        <div v-if="!entries.length" class="clip-sync-empty">暂无同步内容 —— 在电脑上复制文字后，几秒内会出现在这里</div>
        <div v-else class="clip-sync-list">
          <button
            v-for="e in entries"
            :key="e.id + ':' + e.createdAt"
            type="button"
            class="clip-sync-item"
            @click="copyOut(e)"
          >
            <div class="clip-sync-text">{{ e.text || '（图片条目，请到电脑端查看）' }}</div>
            <div class="clip-sync-meta">
              <span class="clip-sync-origin" :class="e.origin">{{ e.origin === 'remote' ? '来自 ' + e.deviceName : '本机' }}</span>
              <span class="clip-sync-time">{{ timeLabel(e.createdAt) }}</span>
            </div>
          </button>
        </div>
      </section>
    </div>
  </MobilePageShell>
</template>

<script setup lang="ts">
// 移动版跨设备剪贴板列表（2026-12-10,P0）。
// 桌面端的历史面板是 ClipPanel.vue（窗口/快捷键/AI 子菜单全套）；移动端只需要
// 「看到同步了什么 → 点一下复制」，与 PanelFeature 不同层，单独一个轻页面。
// 能力经 PlatformAdapter.clipboardSync 注入（core 类型），本组件不依赖 @capacitor/*。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Delete, Setting } from '@element-plus/icons-vue';
import { useRouter } from 'vue-router';
import MobilePageShell from '../components/common/MobilePageShell.vue';
import type { ClipSyncAdapter, ClipSyncHistoryEntry } from '@yan-zhi/core';

const router = useRouter();
const entries = ref<ClipSyncHistoryEntry[]>([]);
const syncOn = ref(false);
const adapterError = ref('');

/** 惰性取适配器：core 动态导入（与 Settings.vue 的 smsAdapter 同套路，避免静态依赖时序） */
async function clipSyncAdapter(): Promise<ClipSyncAdapter | null> {
  const mod = await import('@yan-zhi/core');
  return mod.getPlatformAdapter().clipboardSync ?? null;
}

const syncHint = computed(() => {
  if (adapterError.value) return adapterError.value;
  return syncOn.value
    ? '电脑上复制的内容会出现在下方，点击即可复制到手机'
    : '到「设置 → 剪贴板」开启跨设备同步并填入桌面节点地址与配对令牌';
});

function timeLabel(t: number): string {
  if (!t) return '';
  const d = new Date(t);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return sameDay ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

async function refresh() {
  const a = await clipSyncAdapter();
  if (!a) { adapterError.value = '当前环境不支持剪贴板同步'; return; }
  adapterError.value = '';
  syncOn.value = a.getConfig().enabled;
  entries.value = await a.history();
}

async function copyOut(e: ClipSyncHistoryEntry) {
  if (!e.text) return;
  const a = await clipSyncAdapter();
  if (!a) return;
  try {
    await a.copyOut(e.text);
    ElMessage.success('已复制到手机剪贴板');
  } catch {
    ElMessage.error('复制失败，请长按条目手动选择');
  }
}

async function clearAll() {
  const a = await clipSyncAdapter();
  if (!a) return;
  try {
    await ElMessageBox.confirm('只清空本机同步记录，电脑端的同步历史不受影响。确定清空？', '清空本地记录', { type: 'warning' });
  } catch { return; }
  await a.clearHistory();
  await refresh();
  ElMessage.success('本地记录已清空');
}

function goSettings() {
  void router.push({ path: '/settings', query: { group: 'general' } });
}

let unsubscribe: (() => void) | null = null;
onMounted(async () => {
  await refresh();
  const a = await clipSyncAdapter();
  if (a?.onChanged) unsubscribe = a.onChanged(() => { void refresh(); });
});
onBeforeUnmount(() => {
  if (unsubscribe) { try { unsubscribe(); } catch { /* ignore */ } unsubscribe = null; }
});
</script>

<style scoped>
.clip-sync-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 14px calc(24px + env(safe-area-inset-bottom, 0px));
}
.clip-sync-hero {
  padding: 14px;
  border: 1px solid var(--glass-border, var(--el-border-color-lighter));
  border-radius: 16px;
  background: var(--glass-bg, var(--el-bg-color));
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
}
.clip-sync-status {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.clip-sync-status h2 {
  margin: 0 0 4px;
  font-size: 16px;
  line-height: 1.35;
}
.clip-sync-status p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--el-text-color-secondary);
}
.clip-sync-dot {
  flex: none;
  width: 10px;
  height: 10px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--el-color-info);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--el-color-info) 14%, transparent);
}
.clip-sync-status.on .clip-sync-dot {
  background: var(--el-color-success);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--el-color-success) 16%, transparent);
}
.clip-sync-actions {
  display: flex;
  gap: 10px;
  margin-top: 14px;
}
.clip-sync-btn {
  flex: 1;
  min-height: 44px;
  margin: 0;
  border-radius: 11px;
  font-size: 13.5px;
}
.clip-sync-section {
  padding: 14px;
  border: 1px solid var(--glass-border, var(--el-border-color-lighter));
  border-radius: 16px;
  background: var(--glass-bg, var(--el-bg-color));
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
}
.clip-sync-section h3 {
  margin: 0 0 6px;
  font-size: 15px;
  font-weight: 650;
}
.clip-sync-section-head .clip-sync-note {
  margin: 0 0 12px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--el-text-color-secondary);
}
.clip-sync-empty {
  padding: 28px 14px;
  border-radius: 13px;
  background: color-mix(in srgb, var(--el-text-color-primary) 4%, transparent);
  text-align: center;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.clip-sync-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.clip-sync-item {
  width: 100%;
  min-height: 64px;
  padding: 12px 13px;
  text-align: left;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 14px;
  background: var(--el-bg-color);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.clip-sync-item:active {
  background: var(--el-fill-color-light);
}
.clip-sync-text {
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--el-text-color-primary);
  white-space: pre-wrap;
  word-break: break-all;
  display: -webkit-box;
  -webkit-line-clamp: 5;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.clip-sync-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  font-size: 11.5px;
}
.clip-sync-origin {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}
.clip-sync-origin.remote {
  color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 10%, transparent);
}
.clip-sync-origin.local {
  color: var(--el-color-success);
  background: color-mix(in srgb, var(--el-color-success) 12%, transparent);
}
.clip-sync-time { color: var(--el-text-color-secondary); }
</style>

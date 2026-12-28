<template>
  <MobilePageShell title="手机通知同步" back>
    <div class="nfm-page">
      <section class="nfm-card nfm-hero">
        <div class="nfm-status" :class="perm.state">
          <span class="nfm-status-dot" aria-hidden="true"></span>
          <div>
            <h2>{{ statusTitle }}</h2>
            <p>{{ perm.reason || statusHint }}</p>
          </div>
        </div>
        <div class="nfm-toggle-row">
          <span>同步到电脑</span>
          <el-switch v-model="enabled" @change="onToggle" />
        </div>
        <el-button v-if="perm.state !== 'granted'" class="nfm-grant-btn" type="primary" @click="goSettings">
          <el-icon><Setting /></el-icon>
          去系统设置授权
        </el-button>
      </section>

      <section class="nfm-card nfm-list-card">
        <div class="nfm-head">
          <div>
            <h3>最近采集（{{ items.length }}）</h3>
            <p class="nfm-sub">授权后，新通知会出现在这里</p>
          </div>
          <el-button class="nfm-refresh-btn" @click="refresh">
            <el-icon><Refresh /></el-icon>
            刷新
          </el-button>
        </div>
        <p class="nfm-note">
          默认只同步 IM 与验证码类应用；包名白/黑名单在电脑端「多设备协同」里修改。验证码类通知在电脑端会直接写入剪贴板，不进会话。
        </p>
        <div v-if="!items.length" class="nfm-empty">暂无通知</div>
        <ul v-else class="nfm-list">
          <li v-for="(n, i) in items" :key="`${n.key}:${n.postedAt}:${i}`">
            <div class="nfm-item-top">
              <span class="nfm-app">{{ n.appName || n.packageName }}</span>
              <span v-if="n.replyable" class="nfm-badge">可回复</span>
            </div>
            <div class="nfm-title">{{ n.title }}</div>
            <div class="nfm-body">{{ n.body }}</div>
          </li>
        </ul>
        <el-button class="nfm-clear-btn" type="danger" plain :disabled="!items.length" @click="clearAll">
          <el-icon><Delete /></el-icon>
          清空本地队列
        </el-button>
      </section>
    </div>
  </MobilePageShell>
</template>

<script setup lang="ts">
// 移动版通知同步设置（2026-12-11，P1）。
// 方案硬要求：通知使用权是「系统设置里手动授权」型权限，UI **必须显性化未授权状态**，
// 不能静默失败 —— 所以这里把 state / reason 直接摆在首屏，并给出「去系统设置授权」入口。
// 能力经 PlatformAdapter.notifications 注入（core 类型），本组件不依赖 @capacitor/*。
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { Refresh, Delete, Setting } from '@element-plus/icons-vue';
import MobilePageShell from '../components/common/MobilePageShell.vue';
import type { NotificationSyncAdapter } from '@yan-zhi/core';

interface NotifItem {
  key: string;
  packageName: string;
  appName: string;
  title: string;
  body: string;
  postedAt: number;
  replyable: boolean;
}

const enabled = ref(false);
const items = ref<NotifItem[]>([]);
const perm = reactive<{ granted: boolean; state: 'granted' | 'denied' | 'unavailable'; reason: string }>({
  granted: false,
  state: 'unavailable',
  reason: '',
});

async function notifAdapter(): Promise<NotificationSyncAdapter | null> {
  const mod = await import('@yan-zhi/core');
  return mod.getPlatformAdapter().notifications ?? null;
}

const statusTitle = computed(() => {
  if (perm.state === 'granted') return enabled.value ? '通知同步进行中' : '已授权（未开启同步）';
  if (perm.state === 'denied') return '未获得通知使用权';
  return '当前环境不支持';
});

const statusHint = computed(() => {
  if (perm.state === 'granted') return '新通知会同步到电脑；验证码类会直接写入电脑剪贴板';
  return '需要手动授权后才会采集通知';
});

async function refresh() {
  const a = await notifAdapter();
  if (!a) {
    perm.state = 'unavailable';
    perm.reason = '当前环境不支持通知同步（仅 Android）';
    return;
  }
  const p = await a.permission();
  perm.granted = p.granted;
  perm.state = p.state;
  perm.reason = p.reason;
  enabled.value = a.getConfig().enabled;
  items.value = await a.recent();
}

async function onToggle(next: string | number | boolean) {
  const a = await notifAdapter();
  if (!a) return;
  const on = !!next;
  a.setConfig({ enabled: on });
  if (!on) {
    await a.stop();
    ElMessage.info('已停止同步');
    return;
  }
  const r = await a.start();
  if (!r.ok) {
    // 未授权时给出明确原因，不静默失败
    ElMessage.error(r.reason || '启动失败');
    enabled.value = false;
    a.setConfig({ enabled: false });
    await refresh();
    return;
  }
  ElMessage.success('通知同步已开启');
  await refresh();
}

async function goSettings() {
  const a = await notifAdapter();
  if (!a) return;
  const opened = await a.openSettings();
  if (!opened) ElMessage.error('无法打开系统设置，请手动前往「设置 → 应用与通知 → 特殊应用权限 → 通知使用权」');
  else ElMessage.info('请在系统设置里找到「言智」并开启，返回后点刷新');
}

async function clearAll() {
  const a = await notifAdapter();
  if (!a) return;
  await a.clear();
  await refresh();
  ElMessage.success('本地队列已清空');
}

onMounted(() => { void refresh(); });
</script>

<style scoped>
.nfm-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 14px calc(24px + env(safe-area-inset-bottom, 0px));
}
.nfm-card {
  padding: 14px;
  border: 1px solid var(--glass-border, var(--el-border-color-lighter));
  border-radius: 16px;
  background: var(--glass-bg, var(--el-bg-color));
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
}
.nfm-status { display: flex; align-items: flex-start; gap: 10px; }
.nfm-status-dot {
  flex: none;
  width: 10px;
  height: 10px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--el-color-info);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--el-color-info) 14%, transparent);
}
.nfm-status.granted .nfm-status-dot { background: var(--el-color-success); box-shadow: 0 0 0 4px color-mix(in srgb, var(--el-color-success) 16%, transparent); }
.nfm-status.denied .nfm-status-dot { background: var(--el-color-warning); box-shadow: 0 0 0 4px color-mix(in srgb, var(--el-color-warning) 16%, transparent); }
.nfm-status h2 { margin: 0 0 4px; font-size: 16px; line-height: 1.35; }
.nfm-status p { margin: 0; font-size: 12.5px; line-height: 1.6; color: var(--el-text-color-secondary); }
.nfm-toggle-row {
  min-height: 48px;
  margin-top: 12px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-radius: 12px;
  background: color-mix(in srgb, var(--el-text-color-primary) 4%, transparent);
  font-size: 14px;
  font-weight: 600;
}
.nfm-grant-btn { width: 100%; min-height: 46px; margin-top: 10px; border-radius: 12px; font-size: 14.5px; }
.nfm-grant-btn .el-icon { margin-right: 6px; }
.nfm-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.nfm-head h3 { margin: 0; font-size: 15px; font-weight: 650; }
.nfm-sub { margin: 4px 0 0; font-size: 12.5px; color: var(--el-text-color-secondary); }
.nfm-refresh-btn { flex: none; min-height: 44px; margin: 0; border-radius: 11px; font-size: 13px; }
.nfm-refresh-btn .el-icon { margin-right: 4px; }
.nfm-note {
  margin: 10px 0 12px;
  padding: 10px 12px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--el-text-color-primary) 4%, transparent);
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--el-text-color-secondary);
}
.nfm-empty {
  padding: 24px 12px;
  border-radius: 13px;
  background: color-mix(in srgb, var(--el-text-color-primary) 4%, transparent);
  text-align: center;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.nfm-list { list-style: none; margin: 0 0 12px; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.nfm-list li {
  padding: 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 14px;
  background: var(--el-bg-color);
}
.nfm-item-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.nfm-app { font-size: 12px; color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nfm-badge {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  color: var(--el-color-success);
  background: color-mix(in srgb, var(--el-color-success) 12%, transparent);
}
.nfm-title { font-size: 14px; font-weight: 600; margin: 4px 0 2px; line-height: 1.45; }
.nfm-body { font-size: 13px; line-height: 1.55; color: var(--el-text-color-regular); word-break: break-word; }
.nfm-clear-btn { width: 100%; min-height: 44px; border-radius: 12px; font-size: 14px; }
.nfm-clear-btn .el-icon { margin-right: 6px; }
</style>

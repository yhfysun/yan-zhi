<template>
  <MobilePageShell title="手机通知同步" back>
    <div class="nfm-page">
      <section class="nfm-hero">
        <div class="nfm-status" :class="perm.state">
          <h2>{{ statusTitle }}</h2>
          <p>{{ perm.reason || statusHint }}</p>
        </div>
        <div class="nfm-actions">
          <el-switch v-model="enabled" active-text="同步到电脑" @change="onToggle" />
          <el-button v-if="perm.state !== 'granted'" type="primary" @click="goSettings">去系统设置授权</el-button>
        </div>
      </section>

      <section class="nfm-section">
        <div class="nfm-head">
          <h3>最近采集（{{ items.length }}）</h3>
          <el-button size="small" @click="refresh">刷新</el-button>
        </div>
        <p class="nfm-note">
          默认只同步 IM 与验证码类应用（隐私默认窄）；包名白/黑名单在电脑端「多设备协同」里改。
          验证码类通知在电脑端会直接写入剪贴板，不进会话。
        </p>
        <div v-if="!items.length" class="nfm-empty">暂无通知 —— 授权后，新通知会出现在这里</div>
        <ul v-else class="nfm-list">
          <li v-for="(n, i) in items" :key="`${n.key}:${n.postedAt}:${i}`">
            <div class="nfm-app">{{ n.appName || n.packageName }}</div>
            <div class="nfm-title">{{ n.title }}</div>
            <div class="nfm-body">{{ n.body }}</div>
          </li>
        </ul>
        <el-button type="danger" plain :disabled="!items.length" @click="clearAll">清空本地队列</el-button>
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
.nfm-page { padding: 12px; }
.nfm-status { border-radius: 8px; padding: 12px; margin-bottom: 12px; background: var(--el-fill-color-light); }
.nfm-status.granted { background: var(--el-color-success-light-9); }
.nfm-status.denied { background: var(--el-color-warning-light-9); }
.nfm-status h2 { margin: 0 0 4px; font-size: 16px; }
.nfm-status p { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.6; }
.nfm-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.nfm-section { margin-top: 20px; }
.nfm-head { display: flex; align-items: center; justify-content: space-between; }
.nfm-head h3 { margin: 0; font-size: 14px; }
.nfm-note { font-size: 12px; color: var(--el-text-color-secondary); margin: 8px 0 12px; line-height: 1.6; }
.nfm-empty { font-size: 12px; color: var(--el-text-color-secondary); padding: 12px 0; }
.nfm-list { list-style: none; margin: 0 0 12px; padding: 0; }
.nfm-list li { padding: 10px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.nfm-app { font-size: 12px; color: var(--el-text-color-secondary); }
.nfm-title { font-size: 14px; font-weight: 600; margin: 2px 0; }
.nfm-body { font-size: 13px; color: var(--el-text-color-regular); }
</style>

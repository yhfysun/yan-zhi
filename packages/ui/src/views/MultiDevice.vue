<template>
  <div class="md-page">
    <header class="md-head">
      <h2>多设备协同</h2>
      <p>设备身份 · 键鼠边缘穿越 · 手机通知 · 文件互传</p>
    </header>

    <section class="md-card">
      <h3>已配对设备</h3>
      <div v-if="!devices.length" class="md-empty">
        暂无设备 —— 在手机端填入桌面端「剪贴板 → 跨设备同步」的配对令牌后，这里会出现设备
      </div>
      <ul v-else class="md-devices">
        <li v-for="d in devices" :key="d.id">
          <span class="md-dot" :class="{ on: d.online }" aria-hidden="true"></span>
          <span class="md-name">{{ d.name }}</span>
          <span class="md-platform">{{ d.platform || '未知平台' }}</span>
          <span class="md-caps">{{ (d.capabilities || []).join(' / ') }}</span>
          <span class="md-state">{{ d.online ? '在线' : '离线' }}</span>
        </li>
      </ul>
    </section>

    <section class="md-card">
      <div class="md-card-head">
        <h3>键鼠边缘穿越</h3>
        <el-button v-if="!session.active" type="primary" @click="startKvm">启用</el-button>
        <el-button v-else type="danger" @click="stopKvm">收回键鼠</el-button>
      </div>
      <p class="md-note">
        把指针移到屏幕边缘并继续向外推，键鼠会切到相邻设备。拖动下方画布里的设备矩形来排布相对位置，
        指针只在<strong>相邻设备接触处</strong>穿越。
      </p>
      <el-alert
        type="warning"
        :closable="false"
        title="已知限制"
        description="首期仅支持 Windows ↔ Windows；不支持 UAC 弹窗、锁屏、Ctrl+Alt+Del 与管理员窗口（这些场景下注入会被系统拦掉）。Wi-Fi 拥塞时指针可能卡顿（首期不做 UDP 通道）。"
      />
      <div class="md-canvas">
        <div v-if="!layout.devices.length" class="md-empty">画布为空 —— 先把本机加入画布，再到另一台设备上保存布局</div>
        <div
          v-for="d in layout.devices"
          :key="d.deviceId"
          class="md-rect"
          :style="rectStyle(d)"
          @mousedown="startDrag(d, $event)"
        >
          <span class="md-rect-name">{{ d.deviceName || d.deviceId }}</span>
          <span class="md-rect-size">{{ d.width }}×{{ d.height }}</span>
        </div>
      </div>
      <div class="md-actions">
        <el-button @click="addSelfToLayout">把本机加入画布</el-button>
        <el-button type="primary" :disabled="!layout.devices.length" @click="saveLayout">保存布局</el-button>
      </div>
    </section>

    <section class="md-card">
      <h3>手机通知</h3>
      <div class="md-row">
        <el-switch v-model="notif.enabled" active-text="接收通知镜像" @change="saveNotif" />
        <el-switch v-model="notif.aiSummary" active-text="其余通知送 AI 摘要" @change="saveNotif" />
      </div>
      <p class="md-note">
        验证码类通知会<strong>直接写入剪贴板并提示，不进会话</strong>；其余通知在开启摘要后填入输入框，由你确认后再发送。
      </p>
      <el-radio-group v-model="notif.mode" @change="saveNotif">
        <el-radio-button value="whitelist">白名单</el-radio-button>
        <el-radio-button value="blacklist">黑名单</el-radio-button>
        <el-radio-button value="all">全部</el-radio-button>
      </el-radio-group>
      <el-input
        v-model="notifPackagesText"
        type="textarea"
        :rows="6"
        placeholder="每行一个包名，如 com.tencent.mm"
      />
      <div class="md-actions">
        <el-button type="primary" @click="saveNotif">保存过滤配置</el-button>
        <el-button type="danger" plain @click="clearNotif">清空通知镜像</el-button>
      </div>
    </section>

    <section class="md-card">
      <h3>文件互传</h3>
      <p class="md-note">独立互传页（不放进远控会话，避免与「会话独占」语义纠缠）。</p>
      <el-button @click="goTransfer">打开互传页</el-button>
    </section>
  </div>
</template>

<script setup lang="ts">
// 多设备协同中心（2026-12-11）。
// 方案要求的三件事在这里落地：设备身份列表、KVM 布局画布（拖拽排布）、通知包名过滤（可见可改）。
// 服务端是唯一真相源：布局与过滤配置都落 app_config，这里只做读写与展示。
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { useRouter } from 'vue-router';
import { API_BASE, buildRequestHeaders } from '../api/client';

interface DeviceInfo {
  id: string;
  name: string;
  platform: string;
  capabilities: string[];
  online: boolean;
  lastSeenAt: number;
}

interface KvmRect {
  deviceId: string;
  deviceName?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const router = useRouter();
const devices = ref<DeviceInfo[]>([]);
const selfId = ref('');
const selfName = ref('');
const session = reactive({ active: false, capturing: false, deviceId: '' });
const layout = reactive<{ devices: KvmRect[] }>({ devices: [] });
const notif = reactive({
  enabled: true,
  aiSummary: false,
  mode: 'whitelist' as 'whitelist' | 'blacklist' | 'all',
  packages: [] as string[],
});
const notifPackagesText = ref('');

/** 画布缩放：真实屏幕像素 → 画布像素（1920 宽 → 480） */
const CANVAS_SCALE = 4;

async function getJson(path: string): Promise<any> {
  const r = await fetch(`${API_BASE}${path}`, { headers: buildRequestHeaders() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

async function sendJson(path: string, method: string, body?: unknown): Promise<any> {
  const r = await fetch(`${API_BASE}${path}`, {
    method,
    headers: { ...buildRequestHeaders(), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

async function refresh() {
  try {
    const hello = await getJson('/devices/hello');
    selfId.value = hello?.data?.deviceId || '';
    selfName.value = hello?.data?.deviceName || '';
  } catch { /* 后端未起：保持空 */ }
  try {
    devices.value = (await getJson('/devices'))?.data || [];
  } catch { devices.value = []; }
  try {
    const l = (await getJson('/kvm/layout'))?.data;
    layout.devices = Array.isArray(l?.devices) ? l.devices : [];
  } catch { layout.devices = []; }
  try {
    const s = (await getJson('/kvm/session'))?.data;
    session.active = !!s?.active;
    session.capturing = !!s?.capturing;
    session.deviceId = s?.deviceId || '';
  } catch { /* ignore */ }
  try {
    const f = (await getJson('/notifications/filter'))?.data;
    notif.enabled = f?.enabled !== false;
    notif.aiSummary = !!f?.aiSummary;
    notif.mode = f?.mode || 'whitelist';
    notif.packages = Array.isArray(f?.packages) ? f.packages : [];
    notifPackagesText.value = notif.packages.join('\n');
  } catch { /* ignore */ }
}

function rectStyle(d: KvmRect) {
  return {
    left: `${Math.round(d.x / CANVAS_SCALE)}px`,
    top: `${Math.round(d.y / CANVAS_SCALE)}px`,
    width: `${Math.max(80, Math.round(d.width / CANVAS_SCALE))}px`,
    height: `${Math.max(50, Math.round(d.height / CANVAS_SCALE))}px`,
  };
}

// ---- 画布拖拽 ----
let dragging: { rect: KvmRect; startX: number; startY: number; origX: number; origY: number } | null = null;

function startDrag(rect: KvmRect, ev: MouseEvent) {
  dragging = { rect, startX: ev.clientX, startY: ev.clientY, origX: rect.x, origY: rect.y };
  window.addEventListener('mousemove', onDrag);
  window.addEventListener('mouseup', endDrag);
}

function onDrag(ev: MouseEvent) {
  if (!dragging) return;
  dragging.rect.x = Math.round(dragging.origX + (ev.clientX - dragging.startX) * CANVAS_SCALE);
  dragging.rect.y = Math.round(dragging.origY + (ev.clientY - dragging.startY) * CANVAS_SCALE);
}

function endDrag() {
  dragging = null;
  window.removeEventListener('mousemove', onDrag);
  window.removeEventListener('mouseup', endDrag);
}

function addSelfToLayout() {
  if (!selfId.value) { ElMessage.error('未取到本机设备身份（后端未启动？）'); return; }
  if (layout.devices.some((d) => d.deviceId === selfId.value)) { ElMessage.info('本机已在画布中'); return; }
  layout.devices.push({
    deviceId: selfId.value,
    deviceName: selfName.value,
    x: 0,
    y: 0,
    width: window.screen?.width || 1920,
    height: window.screen?.height || 1080,
  });
}

async function saveLayout() {
  try {
    await sendJson('/kvm/layout', 'PUT', { devices: layout.devices });
    ElMessage.success('布局已保存');
    await refresh();
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  }
}

async function startKvm() {
  if (!selfId.value) { ElMessage.error('未取到本机设备身份（后端未启动？）'); return; }
  try {
    const r = await sendJson('/kvm/session/start', 'POST', { deviceId: selfId.value, deviceName: selfName.value });
    if (!r?.ok) { ElMessage.error(r?.data?.reason || '启动失败'); return; }
    ElMessage.success('键鼠边缘穿越已启用');
    await refresh();
  } catch (e: any) {
    ElMessage.error(e?.message || '启动失败');
  }
}

async function stopKvm() {
  try {
    await sendJson('/kvm/session/stop', 'POST', {});
    ElMessage.success('已收回键鼠');
    await refresh();
  } catch (e: any) {
    ElMessage.error(e?.message || '停止失败');
  }
}

async function saveNotif() {
  const packages = notifPackagesText.value.split('\n').map((s) => s.trim()).filter(Boolean);
  try {
    await sendJson('/notifications/filter', 'PUT', {
      enabled: notif.enabled,
      aiSummary: notif.aiSummary,
      mode: notif.mode,
      packages,
    });
    ElMessage.success('通知过滤配置已保存');
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  }
}

async function clearNotif() {
  try {
    await sendJson('/notifications', 'DELETE');
    ElMessage.success('通知镜像已清空');
  } catch (e: any) {
    ElMessage.error(e?.message || '清空失败');
  }
}

function goTransfer() {
  router.push('/transfer');
}

onMounted(() => { void refresh(); });
</script>

<style scoped>
.md-page { padding: 20px 24px; max-width: 960px; margin: 0 auto; }
.md-head h2 { margin: 0 0 4px; font-size: 20px; }
.md-head p { margin: 0 0 16px; color: var(--el-text-color-secondary); font-size: 13px; }
.md-card { border: 1px solid var(--el-border-color); border-radius: 8px; padding: 16px; margin-bottom: 16px; }
.md-card h3 { margin: 0 0 12px; font-size: 15px; }
.md-card-head { display: flex; align-items: center; justify-content: space-between; }
.md-note { color: var(--el-text-color-secondary); font-size: 13px; margin: 8px 0 12px; line-height: 1.6; }
.md-empty { color: var(--el-text-color-secondary); font-size: 13px; padding: 12px 0; }
.md-devices { list-style: none; margin: 0; padding: 0; }
.md-devices li { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--el-border-color-lighter); font-size: 13px; }
.md-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--el-color-info-light-3); }
.md-dot.on { background: var(--el-color-success); }
.md-name { font-weight: 600; }
.md-platform, .md-caps, .md-state { color: var(--el-text-color-secondary); }
.md-canvas { position: relative; height: 300px; border: 1px dashed var(--el-border-color); border-radius: 6px; margin: 12px 0; overflow: auto; }
.md-rect { position: absolute; border: 1px solid var(--el-color-primary); border-radius: 4px; background: var(--el-color-primary-light-9); cursor: move; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 12px; user-select: none; }
.md-rect-name { font-weight: 600; }
.md-rect-size { color: var(--el-text-color-secondary); }
.md-actions { display: flex; gap: 8px; margin-top: 12px; }
.md-row { display: flex; gap: 24px; align-items: center; }
</style>

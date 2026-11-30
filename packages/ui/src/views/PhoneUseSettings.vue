<template>
  <MobilePageShell title="手机操作" back>
    <div class="phone-use-page">
      <section class="phone-use-hero">
        <div class="phone-use-status" :class="{ connected: status.connected, paused: status.paused }">
          <span class="phone-use-dot" aria-hidden="true"></span>
          <div>
            <h2>{{ statusLabel }}</h2>
            <p>{{ status.reason || '言智只在你发起的任务中读取当前屏幕并执行动作。' }}</p>
          </div>
        </div>
        <div class="phone-use-actions">
          <el-button class="phone-use-btn" type="primary" :disabled="!status.supported" @click="openSettings">
            <el-icon><Setting /></el-icon>
            打开无障碍设置
          </el-button>
          <el-button v-if="!status.paused" class="phone-use-btn" type="danger" plain :disabled="!status.connected" @click="stop">
            <el-icon><CircleClose /></el-icon>
            立即急停
          </el-button>
          <el-button v-else class="phone-use-btn" type="warning" @click="resume">
            <el-icon><VideoPlay /></el-icon>
            由我恢复
          </el-button>
        </div>
      </section>

      <section class="phone-use-section">
        <div class="phone-use-section-head">
          <h3>执行边界</h3>
          <button type="button" class="phone-use-refresh" aria-label="刷新状态" @click="refresh">
            <el-icon><Refresh /></el-icon>
          </button>
        </div>
        <div class="phone-use-boundary">
          <div><span class="phone-use-mark ok"></span>可读取当前页面控件并点击、输入、滚动</div>
          <div><span class="phone-use-mark ok"></span>每次动作后重新观察，支持任务停止和全程记录</div>
          <div><span class="phone-use-mark no"></span>系统权限页、安装器、设置页和言智自身永不可操作</div>
          <div><span class="phone-use-mark no"></span>密码、验证码、登录、支付、转账、下单必须由你完成</div>
          <div><span class="phone-use-mark no"></span>模型可以急停，但不能自行恢复</div>
        </div>
      </section>

      <section class="phone-use-section">
        <h3>使用方式</h3>
        <ol class="phone-use-steps">
          <li>点击“打开无障碍设置”，在系统中找到并开启“言智手机操作”。</li>
          <li>回到对话，在输入框“+”菜单选择可执行动作的工具权限，再直接描述要完成的事情。</li>
          <li>遇到登录、验证码或付款时，言智会停下并把手机交给你。</li>
        </ol>
      </section>

      <section v-if="status.supported" class="phone-use-section">
        <h3>无线调试与后台屏</h3>
        <div class="phone-use-debug-grid">
          <div><span>开发者选项</span><b>{{ wireless.stateReadable ? (wireless.developerOptionsEnabled ? '已开启' : '未开启') : '无法读取' }}</b></div>
          <div><span>无线调试</span><b>{{ wireless.stateReadable ? (wireless.wirelessDebuggingEnabled ? '已开启' : '未开启') : '无法读取' }}</b></div>
          <div><span>设备端口</span><b>{{ wireless.wirelessPort || '未读取到' }}</b></div>
          <div><span>安全配对</span><b>{{ wireless.paired ? '已保存凭据' : '未配对' }}</b></div>
          <div><span>ADB Shell</span><b>{{ wireless.adbConnected ? `已验证 UID ${wireless.shellUid}` : '未验证' }}</b></div>
          <div><span>后台屏 Helper</span><b>{{ wireless.helperConnected ? `已连接 #${wireless.helperDisplayId}` : '未接入' }}</b></div>
        </div>
        <p class="phone-use-debug-note">{{ wireless.reason }}</p>
        <div class="phone-use-actions">
          <el-button class="phone-use-btn" @click="openDeveloperOptions">
            <el-icon><Tools /></el-icon>
            打开开发者选项
          </el-button>
          <el-button class="phone-use-btn" @click="openWirelessDebugging">
            <el-icon><Connection /></el-icon>
            打开无线调试
          </el-button>
          <el-button class="phone-use-btn" :loading="discovering" @click="toggleDiscovery">
            <el-icon><Search /></el-icon>
            {{ discovering ? '停止发现' : '发现附近设备' }}
          </el-button>
        </div>
        <div v-if="wireless.discoveredServices.length" class="phone-use-service-list">
          <button
            v-for="service in wireless.discoveredServices"
            :key="`${service.kind}:${service.name}:${service.port}`"
            type="button"
            class="phone-use-service"
            @click="useDiscoveredService(service)"
          >
            <span>{{ service.kind === 'pairing' ? '配对服务' : '调试服务' }}</span>
            <b>{{ service.host }}:{{ service.port }}</b>
          </button>
        </div>
        <div class="phone-use-pair-form">
          <label>
            <span>手机地址</span>
            <el-input v-model="pairForm.host" inputmode="url" placeholder="192.168.1.20" />
          </label>
          <label>
            <span>配对端口</span>
            <el-input v-model="pairForm.port" inputmode="numeric" placeholder="无线调试页显示" />
          </label>
          <label>
            <span>调试端口</span>
            <el-input v-model="pairForm.connectPort" inputmode="numeric" placeholder="连接端口" />
          </label>
          <label>
            <span>6 位配对码</span>
            <el-input
              v-model="pairForm.code"
              type="password"
              inputmode="numeric"
              maxlength="6"
              autocomplete="one-time-code"
              show-password
              placeholder="只用于本次配对"
            />
          </label>
          <div class="phone-use-actions">
            <el-button
              class="phone-use-btn"
              type="primary"
              :loading="wireless.pairingInProgress"
              :disabled="!wireless.pairingSupported"
              @click="pairWireless"
            >
              <el-icon><Link /></el-icon>
              安全配对
            </el-button>
            <el-button class="phone-use-btn" :loading="connecting" :disabled="!wireless.paired" @click="connectWireless">
              <el-icon><CircleCheck /></el-icon>
              连接并验证
            </el-button>
            <el-button v-if="wireless.paired" class="phone-use-btn" plain @click="forgetPairing">
              <el-icon><Delete /></el-icon>
              清除本机配对
            </el-button>
          </div>
        </div>
        <p class="phone-use-debug-note">
          配对码只留在本次内存中。只有 ADB shell 身份验证成功后，后台屏 Helper 才会启动。
        </p>
        <div v-if="wireless.adbConnected" class="phone-use-background">
          <div class="phone-use-background-head">
            <div>
              <h4>后台虚拟屏</h4>
              <p>{{ wireless.helperConnected ? `Display #${wireless.helperDisplayId}` : '由已验证的 shell 进程持有，不打断当前前台' }}</p>
            </div>
            <el-button
              v-if="!wireless.helperConnected"
              class="phone-use-btn"
              :loading="startingBackground"
              @click="startBackground"
            >
              <el-icon><Monitor /></el-icon>
              启动后台屏
            </el-button>
            <el-button v-else class="phone-use-btn" plain @click="stopBackground">
              <el-icon><SwitchButton /></el-icon>
              停止后台屏
            </el-button>
          </div>
          <div v-if="wireless.helperConnected" class="phone-use-background-open">
            <el-select
              v-model="backgroundPackage"
              filterable
              placeholder="选择要在后台屏打开的 App"
              :loading="loadingBackgroundApps"
            >
              <el-option
                v-for="app in backgroundApps"
                :key="app.packageName"
                :label="app.name"
                :value="app.packageName"
              />
            </el-select>
            <el-button
              class="phone-use-btn"
              type="primary"
              :disabled="!backgroundPackage"
              :loading="openingBackgroundApp"
              @click="openBackgroundApp"
            >
              在后台屏打开
            </el-button>
            <p v-if="wireless.backgroundPackage">当前：{{ wireless.backgroundPackage }}</p>
          </div>
        </div>
      </section>
    </div>
  </MobilePageShell>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  CircleCheck,
  CircleClose,
  Connection,
  Delete,
  Link,
  Monitor,
  Refresh,
  Search,
  Setting,
  SwitchButton,
  Tools,
  VideoPlay,
} from '@element-plus/icons-vue';
import MobilePageShell from '../components/common/MobilePageShell.vue';
import { getPhoneUseDriver } from '../stores';
import type {
  PhoneUseStatus,
  WirelessDebugService,
  WirelessDebugStatus,
} from '@yan-zhi/shared';

const initialStatus: PhoneUseStatus = {
  supported: false,
  connected: false,
  paused: false,
  packageName: '',
  windowTitle: '',
  reason: '正在检测 Android 手机操作能力',
};

const status = ref<PhoneUseStatus>({ ...initialStatus });
const wireless = ref<WirelessDebugStatus>({
  supported: false,
  stateReadable: false,
  developerOptionsEnabled: false,
  usbDebuggingEnabled: false,
  wirelessDebuggingEnabled: false,
  wirelessPort: '',
  androidVersion: '',
  pairingSupported: false,
  pairingInProgress: false,
  paired: false,
  adbConnected: false,
  shellUid: '',
  deviceGuid: '',
  wirelessHost: '',
  wirelessConnectPort: '',
  discoveryActive: false,
  discoveredServices: [],
  helperConnected: false,
  helperDisplayId: -1,
  backgroundPackage: '',
  reason: '正在检测无线调试状态',
});
const pairForm = reactive({
  host: '',
  port: '',
  connectPort: '',
  code: '',
});
const discovering = ref(false);
const connecting = ref(false);
const startingBackground = ref(false);
const openingBackgroundApp = ref(false);
const loadingBackgroundApps = ref(false);
const backgroundPackage = ref('');
const backgroundApps = ref<Array<{ name: string; packageName: string }>>([]);
let timer: ReturnType<typeof setInterval> | null = null;

const statusLabel = computed(() => {
  if (!status.value.supported) return '当前平台不支持';
  if (status.value.paused) return '手机操作已急停';
  if (!status.value.connected) return '无障碍服务未连接';
  return '手机操作已就绪';
});

async function refresh() {
  const driver = getPhoneUseDriver();
  if (!driver) {
    status.value = { ...initialStatus, reason: '手机操作仅 Android 移动端可用' };
    return;
  }
  try {
    status.value = await driver.status();
    if (driver.wirelessDebugStatus) {
      wireless.value = await driver.wirelessDebugStatus();
      discovering.value = wireless.value.discoveryActive;
      if (!pairForm.host && wireless.value.wirelessHost) {
        pairForm.host = wireless.value.wirelessHost;
      }
      if (!pairForm.connectPort && wireless.value.wirelessConnectPort) {
        pairForm.connectPort = wireless.value.wirelessConnectPort;
      }
      if (!pairForm.host && wireless.value.discoveredServices.length) {
        useDiscoveredService(wireless.value.discoveredServices[0]);
      }
      if (wireless.value.backgroundPackage) {
        backgroundPackage.value = wireless.value.backgroundPackage;
      }
    }
  } catch (error) {
    status.value = {
      ...initialStatus,
      reason: (error as Error)?.message || '读取手机操作状态失败',
    };
  }
}

async function openDeveloperOptions() {
  const driver = getPhoneUseDriver();
  if (!driver?.openDeveloperOptions) return;
  await driver.openDeveloperOptions();
}

async function openWirelessDebugging() {
  const driver = getPhoneUseDriver();
  if (!driver?.openWirelessDebugging) return;
  await driver.openWirelessDebugging();
}

function useDiscoveredService(service: WirelessDebugService) {
  pairForm.host = service.host;
  if (service.kind === 'pairing') pairForm.port = String(service.port);
  if (service.kind === 'connect') pairForm.connectPort = String(service.port);
}

async function toggleDiscovery() {
  const driver = getPhoneUseDriver();
  if (!driver) return;
  try {
    if (discovering.value) {
      await driver.stopWirelessDebugDiscovery?.();
      discovering.value = false;
    } else {
      const result = await driver.startWirelessDebugDiscovery?.();
      discovering.value = true;
      if (result?.reason) ElMessage.warning(result.reason);
    }
    await refresh();
  } catch (error) {
    ElMessage.error((error as Error)?.message || '无线调试服务发现失败');
  }
}

async function pairWireless() {
  const driver = getPhoneUseDriver();
  if (!driver?.pairWirelessDebug) return;
  const host = pairForm.host.trim();
  const port = Number(pairForm.port);
  const connectPort = Number(pairForm.connectPort) || undefined;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    ElMessage.warning('请选择配对服务或填写手机地址和配对端口');
    return;
  }
  if (!/^\d{6}$/.test(pairForm.code)) {
    ElMessage.warning('请输入系统显示的 6 位配对码');
    return;
  }
  try {
    const result = await driver.pairWirelessDebug({
      host,
      port,
      connectPort,
      code: pairForm.code,
    });
    pairForm.code = '';
    await refresh();
    ElMessage.success(result.message || '无线配对成功');
  } catch (error) {
    pairForm.code = '';
    await refresh();
    ElMessage.error((error as Error)?.message || '无线配对失败');
  }
}

async function connectWireless() {
  const driver = getPhoneUseDriver();
  if (!driver?.connectWirelessDebug) return;
  const host = pairForm.host.trim();
  const port = Number(pairForm.connectPort) || Number(wireless.value.wirelessPort);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    ElMessage.warning('请填写调试端口；无线调试页会显示该端口');
    return;
  }
  connecting.value = true;
  try {
    const result = await driver.connectWirelessDebug({ host, port });
    await refresh();
    ElMessage.success(result.message || `ADB shell 已验证 UID ${result.shellUid || ''}`);
  } catch (error) {
    await refresh();
    ElMessage.error((error as Error)?.message || 'ADB shell 验证失败');
  } finally {
    connecting.value = false;
  }
}

async function forgetPairing() {
  const driver = getPhoneUseDriver();
  if (!driver?.forgetWirelessDebugPairing) return;
  try {
    await ElMessageBox.confirm(
      '这只会清除本机保存的 ADB 身份和配对凭据。手机端已有的调试授权可在系统无线调试页撤销。',
      '清除本机配对',
      { confirmButtonText: '清除', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  await driver.forgetWirelessDebugPairing();
  pairForm.code = '';
  pairForm.host = '';
  pairForm.port = '';
  pairForm.connectPort = '';
  await refresh();
  ElMessage.success('本机无线调试配对凭据已清除');
}

async function loadBackgroundApps() {
  const driver = getPhoneUseDriver();
  if (!driver || backgroundApps.value.length || loadingBackgroundApps.value) return;
  loadingBackgroundApps.value = true;
  try {
    backgroundApps.value = await driver.listApps();
  } catch (error) {
    ElMessage.error((error as Error)?.message || '读取应用列表失败');
  } finally {
    loadingBackgroundApps.value = false;
  }
}

async function startBackground() {
  const driver = getPhoneUseDriver();
  if (!driver?.startBackgroundDisplay) return;
  const port = Number(pairForm.connectPort) || Number(wireless.value.wirelessPort);
  if (!pairForm.host || !Number.isInteger(port) || port < 1) {
    ElMessage.warning('请先填写无线调试连接地址和端口');
    return;
  }
  startingBackground.value = true;
  try {
    const result = await driver.startBackgroundDisplay({
      host: pairForm.host,
      port,
    });
    await refresh();
    await loadBackgroundApps();
    ElMessage.success(result.message || '后台虚拟屏已启动');
  } catch (error) {
    await refresh();
    ElMessage.error((error as Error)?.message || '后台虚拟屏启动失败');
  } finally {
    startingBackground.value = false;
  }
}

async function stopBackground() {
  const driver = getPhoneUseDriver();
  if (!driver?.stopBackgroundDisplay) return;
  await driver.stopBackgroundDisplay();
  backgroundPackage.value = '';
  await refresh();
  ElMessage.success('后台虚拟屏已停止');
}

async function openBackgroundApp() {
  const driver = getPhoneUseDriver();
  if (!driver?.openBackgroundApp || !backgroundPackage.value) return;
  openingBackgroundApp.value = true;
  try {
    const result = await driver.openBackgroundApp(backgroundPackage.value);
    await refresh();
    ElMessage.success(result.message || 'App 已在后台屏打开');
  } catch (error) {
    ElMessage.error((error as Error)?.message || '后台打开 App 失败');
  } finally {
    openingBackgroundApp.value = false;
  }
}

async function openSettings() {
  const driver = getPhoneUseDriver();
  if (!driver) return;
  try {
    await driver.openSettings();
  } catch (error) {
    ElMessage.error((error as Error)?.message || '无法打开无障碍设置');
  }
}

async function stop() {
  const driver = getPhoneUseDriver();
  if (!driver) return;
  await driver.stop();
  await refresh();
  ElMessage.success('手机操作已急停');
}

async function resume() {
  const driver = getPhoneUseDriver();
  if (!driver) return;
  try {
    await ElMessageBox.confirm(
      '恢复后，言智可以继续执行你新发起的手机任务。它仍不能操作密码、验证码或支付页面。',
      '恢复手机操作',
      { confirmButtonText: '确认恢复', cancelButtonText: '保持急停', type: 'warning' },
    );
  } catch {
    return;
  }
  await driver.resume();
  await refresh();
  ElMessage.success('手机操作已恢复');
}

onMounted(() => {
  void refresh();
  timer = setInterval(() => { void refresh(); }, 2500);
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
  timer = null;
});
</script>

<style scoped>
.phone-use-page {
  max-width: 860px;
  margin: 0 auto;
  padding: 20px 16px 40px;
  display: grid;
  gap: 18px;
}
.phone-use-hero {
  border: 1px solid var(--glass-border, rgba(127, 127, 127, 0.22));
  background: var(--glass-bg, rgba(255, 255, 255, 0.74));
  border-radius: 8px;
  padding: 18px;
}
.phone-use-section {
  border-top: 1px solid var(--glass-border, rgba(127, 127, 127, 0.22));
  background: transparent;
  padding: 18px 0;
}
.phone-use-status {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}
.phone-use-status h2,
.phone-use-section h3 {
  margin: 0;
  color: var(--el-text-color-primary);
}
.phone-use-status h2 {
  font-size: 18px;
  line-height: 1.35;
}
.phone-use-status p {
  margin: 6px 0 0;
  line-height: 1.6;
  color: var(--el-text-color-secondary);
}
.phone-use-dot {
  width: 12px;
  height: 12px;
  margin-top: 6px;
  border-radius: 50%;
  background: #b3261e;
  flex: 0 0 auto;
}
.phone-use-status.connected .phone-use-dot { background: #2e7d5b; }
.phone-use-status.paused .phone-use-dot { background: #c98a16; }
.phone-use-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 18px;
}
.phone-use-btn {
  min-height: 48px;
  padding-inline: 18px;
}
.phone-use-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.phone-use-section h3 {
  font-size: 16px;
  margin-bottom: 14px;
}
.phone-use-section-head h3 { margin-bottom: 0; }
.phone-use-refresh {
  width: 48px;
  height: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--glass-border, rgba(127, 127, 127, 0.22));
  border-radius: 8px;
  background: transparent;
  color: var(--el-text-color-primary);
  cursor: pointer;
}
.phone-use-boundary {
  display: grid;
  gap: 12px;
  line-height: 1.55;
  color: var(--el-text-color-regular);
}
.phone-use-boundary > div {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}
.phone-use-mark {
  width: 8px;
  height: 8px;
  margin-top: 7px;
  border-radius: 50%;
  background: #2e7d5b;
  flex: 0 0 auto;
}
.phone-use-mark.no { background: #b3261e; }
.phone-use-steps {
  margin: 0;
  padding-left: 22px;
  display: grid;
  gap: 10px;
  line-height: 1.65;
  color: var(--el-text-color-regular);
}
.phone-use-debug-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.phone-use-debug-grid > div {
  min-height: 48px;
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: center;
  padding: 10px 12px;
  border: 1px solid var(--glass-border, rgba(127, 127, 127, 0.22));
  border-radius: 8px;
}
.phone-use-debug-grid span {
  color: var(--el-text-color-secondary);
}
.phone-use-debug-grid b {
  color: var(--el-text-color-primary);
  font-weight: 600;
}
.phone-use-debug-note {
  margin: 12px 0 0;
  line-height: 1.6;
  color: var(--el-text-color-secondary);
}
.phone-use-service-list {
  display: grid;
  gap: 8px;
  margin-top: 12px;
}
.phone-use-service {
  min-height: 48px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--glass-border, rgba(127, 127, 127, 0.22));
  border-radius: 8px;
  background: transparent;
  color: var(--el-text-color-primary);
  text-align: left;
}
.phone-use-service span {
  color: var(--el-text-color-secondary);
}
.phone-use-pair-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 18px;
}
.phone-use-pair-form label {
  display: grid;
  gap: 7px;
  min-width: 0;
}
.phone-use-pair-form label > span {
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.phone-use-pair-form :deep(.el-input__wrapper) {
  min-height: 48px;
}
.phone-use-pair-form .phone-use-actions {
  grid-column: 1 / -1;
  margin-top: 4px;
}
.phone-use-background {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--glass-border, rgba(127, 127, 127, 0.22));
}
.phone-use-background-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.phone-use-background h4 {
  margin: 0;
  font-size: 15px;
  color: var(--el-text-color-primary);
}
.phone-use-background p {
  margin: 5px 0 0;
  color: var(--el-text-color-secondary);
  line-height: 1.5;
}
.phone-use-background-open {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
  margin-top: 14px;
}
.phone-use-background-open p {
  grid-column: 1 / -1;
}
.phone-use-background-open :deep(.el-select__wrapper) {
  min-height: 48px;
}
@media (max-width: 600px) {
  .phone-use-page { padding: 14px 12px calc(32px + env(safe-area-inset-bottom)); }
  .phone-use-hero { padding: 16px; }
  .phone-use-section { padding: 16px 0; }
  .phone-use-actions > * { flex: 1 1 100%; margin-left: 0; }
  .phone-use-debug-grid { grid-template-columns: 1fr; }
  .phone-use-pair-form { grid-template-columns: 1fr; }
  .phone-use-pair-form .phone-use-actions { grid-column: auto; }
  .phone-use-background-head { align-items: flex-start; flex-direction: column; }
  .phone-use-background-head .phone-use-btn { width: 100%; margin-left: 0; }
  .phone-use-background-open { grid-template-columns: 1fr; }
}
</style>

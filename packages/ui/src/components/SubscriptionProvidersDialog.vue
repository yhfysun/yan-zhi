<template>
  <el-dialog
    :model-value="modelValue"
    title="订阅账号接入"
    width="680px"
    top="6vh"
    destroy-on-close
    @update:model-value="(value: boolean) => emit('update:modelValue', value)"
    @closed="close"
  >
    <div class="providers-dialog">
      <el-alert
        type="warning"
        :closable="false"
        show-icon
        title="非官方兼容能力"
        description="使用你已有的订阅/免费额度接入。凭据加密保存在服务端，不出服务端；上游接口策略变化时可能失效。"
      />

      <!-- ChatGPT 订阅（Codex）：复用既有 OAuth 对话框 -->
      <article class="provider-card">
        <div class="provider-head">
          <div class="provider-name">
            <strong>ChatGPT 订阅（Codex）</strong>
            <span>OAuth 登录 · 账号池 · Responses 流</span>
          </div>
          <el-button size="small" type="primary" plain @click="emit('open-codex')">
            打开登录
          </el-button>
        </div>
      </article>

      <!-- Trae CN：官方授权页 + 每日签到 -->
      <article class="provider-card">
        <div class="provider-head">
          <div class="provider-name">
            <strong>Trae CN</strong>
            <span>官方授权页登录 · SOLO 模型目录 · 每日签到积分</span>
          </div>
          <div class="provider-actions">
            <el-button size="small" type="primary" plain :loading="traeStarting" @click="startTraeAuth">
              授权登录
            </el-button>
            <el-button size="small" :loading="traeRefreshing" @click="refreshTraeModels">刷新模型</el-button>
            <el-button size="small" :loading="traeChecking" @click="traeCheckin">签到</el-button>
          </div>
        </div>
        <div v-if="traePolling" class="polling-line" role="status">
          <span class="polling-dot"></span>
          等待官方授权页完成（127.0.0.1:1458 回调）
        </div>
        <div v-if="traeUsageText" class="provider-meta">{{ traeUsageText }}</div>
      </article>

      <!-- C 类通用 OpenAI 兼容渠道：端点/凭据显式提供 -->
      <article
        v-for="p in providers"
        :key="p.presetKey"
        :ref="(el) => setCardRef(p.presetKey, el)"
        :class="['provider-card', { 'is-focused': props.focusPresetKey === p.presetKey }]"
      >
        <div class="provider-head">
          <div class="provider-name">
            <strong>{{ p.displayName }}</strong>
            <span v-if="p.baseUrl">{{ p.baseUrl }}</span>
            <span v-else>OpenAI 兼容端点 · 接入时提供 baseUrl 与凭据</span>
          </div>
          <div class="provider-actions">
            <el-tag size="small" :type="p.configured ? (p.enabled ? 'success' : 'info') : 'info'">
              {{ p.configured ? (p.enabled ? '已启用' : '未启用') : '未接入' }}
            </el-tag>
            <el-button size="small" type="primary" plain @click="toggleForm(p.presetKey)">
              {{ p.configured ? '编辑' : '接入' }}
            </el-button>
            <el-button
              v-if="isTencent(p.presetKey) && tencentLocal?.found"
              size="small"
              :loading="importing === p.presetKey"
              @click="importTencentLocal(p.presetKey)"
            >
              导入本机登录态
            </el-button>
            <el-button
              v-if="isTencent(p.presetKey) && tencentLocal?.encrypted"
              size="small"
              type="primary"
              :loading="tencentAuthStarting === p.presetKey"
              @click="startTencentDeviceAuth(p.presetKey)"
            >
              官方授权登录
            </el-button>
            <el-button v-if="p.configured" size="small" type="danger" text @click="removeProvider(p)">
              删除
            </el-button>
          </div>
        </div>
        <div
          v-if="isTencent(p.presetKey) && tencentPolling && tencentAuthPlatform === p.presetKey"
          class="polling-line"
          role="status"
        >
          <span class="polling-dot"></span>
          等待官方授权页完成登录，成功后自动同步模型与额度
        </div>
        <div v-if="formFor === p.presetKey" class="provider-form">
          <el-input v-model="formBaseUrl" placeholder="OpenAI 兼容基础地址（如 https://... ，/chat/completions 自动拼接）" />
          <el-input v-model="formApiKey" type="password" show-password placeholder="订阅凭据 / API Key（加密保存）" />
          <div class="form-actions">
            <el-button size="small" type="primary" :loading="saving === p.presetKey" @click="saveProvider(p)">
              保存并同步模型
            </el-button>
            <el-button size="small" text @click="formFor = ''">取消</el-button>
          </div>
        </div>
      </article>

      <div v-if="tencentLocal?.found" class="provider-meta">
        本机检测到腾讯系登录态：{{ tencentLocal.account }}（有效期至 {{ formatTime(tencentLocal.expiresAt) }}）
      </div>
      <div v-else-if="tencentLocal?.encrypted" class="provider-meta">
        {{ tencentLocal.reason }}
      </div>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { nextTick, onUnmounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api/client';
import { usePlatformStore } from '../stores';

const props = defineProps<{
  modelValue: boolean;
  focusPresetKey?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  'open-codex': [];
  saved: [platformId: string];
}>();

const store = usePlatformStore();
const cardRefs = new Map<string, HTMLElement>();

function setCardRef(key: string, el: any): void {
  if (el) cardRefs.set(key, el);
  else cardRefs.delete(key);
}

interface GenericProviderState {
  presetKey: string;
  displayName: string;
  platformId: string | null;
  configured: boolean;
  enabled: boolean;
  baseUrl: string | null;
}

interface TencentLocalStatus {
  found: boolean;
  encrypted?: boolean;
  reason?: string;
  account?: string;
  expiresAt?: number;
}

const providers = ref<GenericProviderState[]>([]);
const tencentLocal = ref<TencentLocalStatus | null>(null);
const importing = ref('');
const tencentAuthStarting = ref('');
const tencentAuthAttempt = ref('');
const tencentAuthPlatform = ref('');
const tencentPolling = ref(false);
let tencentAuthTimer: ReturnType<typeof setTimeout> | null = null;

function stopTencentPolling(): void {
  if (tencentAuthTimer) clearTimeout(tencentAuthTimer);
  tencentAuthTimer = null;
  tencentAuthAttempt.value = '';
  tencentAuthPlatform.value = '';
  tencentPolling.value = false;
}

onUnmounted(stopTencentPolling);

// ── C 类通用渠道：接入表单 ──
const formFor = ref('');
const formBaseUrl = ref('');
const formApiKey = ref('');
const saving = ref('');

function isTencent(presetKey: string): boolean {
  return presetKey === 'codebuddy-subscription' || presetKey === 'workbuddy-subscription';
}

function toggleForm(presetKey: string): void {
  if (formFor.value === presetKey) {
    formFor.value = '';
    return;
  }
  const current = providers.value.find((p) => p.presetKey === presetKey);
  formBaseUrl.value = current?.baseUrl || '';
  formApiKey.value = '';
  formFor.value = presetKey;
}

async function loadProviders(): Promise<void> {
  const result = await api.get<{ providers: GenericProviderState[] }>('/subscriptions/generic/providers');
  if ('data' in result) providers.value = result.data.providers || [];
}

async function loadTencentLocal(): Promise<void> {
  const result = await api.get<TencentLocalStatus>('/subscriptions/generic/tencent/local-status');
  if ('data' in result) tencentLocal.value = result.data;
}

async function saveProvider(p: GenericProviderState): Promise<void> {
  if (!formBaseUrl.value.trim() || !formApiKey.value.trim()) {
    ElMessage.warning('baseUrl 与凭据都必填');
    return;
  }
  saving.value = p.presetKey;
  try {
    const result = await api.post<{ platformId: string; enabled: boolean; models: string[] }>(
      '/subscriptions/generic/platform',
      { presetKey: p.presetKey, baseUrl: formBaseUrl.value.trim(), apiKey: formApiKey.value.trim() },
    );
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    ElMessage.success(`已接入 ${p.displayName}，同步 ${result.data.models.length} 个模型`);
    formFor.value = '';
    formApiKey.value = '';
    await loadProviders();
    await store.loadPlatforms();
    emit('saved', result.data.platformId);
  } finally {
    saving.value = '';
  }
}

async function removeProvider(p: GenericProviderState): Promise<void> {
  try {
    await ElMessageBox.confirm(`删除后需要重新接入才能继续使用 ${p.displayName}。`, '删除订阅渠道', {
      type: 'warning',
      confirmButtonText: '删除',
      confirmButtonClass: 'yz-confirm-danger',
    });
  } catch {
    return;
  }
  const result = await api.delete(`/subscriptions/generic/platform/${p.presetKey}`);
  if ('error' in result) {
    ElMessage.error(result.error);
    return;
  }
  await loadProviders();
  await store.loadPlatforms();
  ElMessage.success('已删除订阅渠道');
}

async function importTencentLocal(presetKey: string): Promise<void> {
  importing.value = presetKey;
  try {
    const result = await api.post<{ platformId: string; models?: string[] }>(
      '/subscriptions/generic/tencent/import-local',
      { presetKey },
    );
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    ElMessage.success(`已从本机登录态接入，同步 ${(result.data.models || []).length} 个模型`);
    await loadProviders();
    await store.loadPlatforms();
    emit('saved', result.data.platformId);
  } finally {
    importing.value = '';
  }
}

// ── Trae CN：官方授权页 + 签到 ──
const traeStarting = ref(false);
const traeRefreshing = ref(false);
const traeChecking = ref(false);
const traePolling = ref(false);
const traeUsageText = ref('');
const traeAttemptId = ref('');
let traePollTimer: ReturnType<typeof setTimeout> | null = null;

function stopTraePolling(): void {
  traePolling.value = false;
  if (traePollTimer) clearTimeout(traePollTimer);
  traePollTimer = null;
}

async function pollTraeAuth(): Promise<void> {
  if (!traeAttemptId.value) return;
  const result = await api.get<{ status: string; error?: string }>(
    `/subscriptions/trae/auth/${traeAttemptId.value}`,
  );
  if ('error' in result) {
    stopTraePolling();
    ElMessage.error(result.error);
    return;
  }
  if (result.data.status === 'pending') {
    if (traePolling.value) traePollTimer = setTimeout(pollTraeAuth, 1500);
    return;
  }
  stopTraePolling();
  traeAttemptId.value = '';
  if (result.data.status === 'success') {
    ElMessage.success('Trae 授权成功，模型目录已同步');
    await loadProviders();
    await store.loadPlatforms();
  } else {
    ElMessage.error(result.data.error || 'Trae 授权失败');
  }
}

async function startTraeAuth(): Promise<void> {
  traeStarting.value = true;
  try {
    const result = await api.post<{ attemptId: string; authUrl: string }>('/subscriptions/trae/auth/start', {});
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    traeAttemptId.value = result.data.attemptId;
    const popup = window.open(result.data.authUrl, '_blank', 'noopener,noreferrer');
    if (!popup) ElMessage.warning('浏览器阻止了授权窗口，请允许弹窗后重试');
    traePolling.value = true;
    void pollTraeAuth();
  } finally {
    traeStarting.value = false;
  }
}

async function startTencentDeviceAuth(presetKey: string): Promise<void> {
  const platform = presetKey === 'codebuddy-subscription' ? 'codebuddy' : 'workbuddy';
  tencentAuthStarting.value = presetKey;
  stopTencentPolling();
  try {
    const result = await api.post<{ attemptId: string; authUrl: string }>(
      '/subscriptions/generic/tencent/auth/start',
      { platform },
    );
    if ('error' in result) { ElMessage.error(result.error); return; }
    const popup = window.open(result.data.authUrl, '_blank', 'noopener,noreferrer');
    if (!popup) ElMessage.warning('浏览器阻止了授权窗口，请允许弹窗后重试');
    tencentAuthAttempt.value = result.data.attemptId;
    tencentAuthPlatform.value = presetKey;
    tencentPolling.value = true;
    void pollTencentDeviceAuth();
  } finally {
    tencentAuthStarting.value = '';
  }
}

async function pollTencentDeviceAuth(): Promise<void> {
  const attempt = tencentAuthAttempt.value;
  if (!attempt) return;
  const result = await api.get<{ status: string; error?: string }>(
    `/subscriptions/generic/tencent/auth/${attempt}`,
  );
  if ('error' in result) {
    stopTencentPolling();
    ElMessage.error(result.error);
    return;
  }
  if (result.data.status === 'pending') {
    if (tencentAuthAttempt.value === attempt && tencentPolling.value) {
      tencentAuthTimer = setTimeout(pollTencentDeviceAuth, 1500);
    }
    return;
  }
  stopTencentPolling();
  if (result.data.status === 'success') {
    ElMessage.success('腾讯官方授权成功，模型目录已同步');
    await loadProviders();
    await loadTencentLocal();
    await store.loadPlatforms();
  } else {
    ElMessage.error(result.data.error || '腾讯官方授权失败');
  }
}

async function refreshTraeModels(): Promise<void> {
  traeRefreshing.value = true;
  try {
    const result = await api.post<{ models: string[] }>('/subscriptions/trae/refresh-models', {});
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    ElMessage.success(`Trae 模型目录已刷新（${result.data.models.length} 个）`);
    await store.loadPlatforms();
  } finally {
    traeRefreshing.value = false;
  }
}

async function traeCheckin(): Promise<void> {
  traeChecking.value = true;
  try {
    const status = await api.get<{ checkedIn?: boolean; [k: string]: unknown }>('/subscriptions/trae/checkin');
    if ('error' in status) {
      ElMessage.error(status.error);
      return;
    }
    if (!status.data.checkedIn) {
      const claim = await api.post<{ [k: string]: unknown }>('/subscriptions/trae/checkin/claim', {});
      if ('error' in claim) {
        ElMessage.error(claim.error);
        return;
      }
      ElMessage.success('Trae 签到成功');
    } else {
      ElMessage.info('今天已签到');
    }
  } finally {
    traeChecking.value = false;
  }
}

function close(): void {
  if (traeAttemptId.value && traePolling.value) {
    void api.delete(`/subscriptions/trae/auth/${traeAttemptId.value}`).catch(() => {});
  }
  stopTraePolling();
  traeAttemptId.value = '';
  formFor.value = '';
  formApiKey.value = '';
}

function formatTime(value?: number): string {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '';
}

watch(() => props.modelValue, async (open) => {
  if (!open) {
    close();
    return;
  }
  await loadProviders();
  void loadTencentLocal();
  if (open && props.focusPresetKey) {
    await nextTick();
    cardRefs.get(props.focusPresetKey || '')?.scrollIntoView({ block: 'nearest' });
  }
}, { immediate: true });
</script>

<style scoped>
.providers-dialog { display: flex; flex-direction: column; gap: 12px; }
.provider-card {
  border: 1px solid var(--color-border); border-radius: 8px;
  background: var(--glass-bg); padding: 12px 14px;
  display: flex; flex-direction: column; gap: 10px;
}
.provider-card.is-focused { border-color: var(--color-primary); }
.provider-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
}
.provider-name { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.provider-name span { font-size: 12px; color: var(--color-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.provider-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.provider-form { display: flex; flex-direction: column; gap: 8px; }
.form-actions { display: flex; justify-content: flex-end; gap: 8px; }
.provider-meta { font-size: 12px; color: var(--color-text-secondary); }
.polling-line {
  display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--color-text-secondary);
}
.polling-dot {
  width: 8px; height: 8px; border-radius: 50%; background: var(--color-primary);
  animation: pulse 1.2s ease-in-out infinite;
}
@keyframes pulse { 50% { opacity: .35; } }
@media (max-width: 560px) {
  .provider-head { align-items: stretch; flex-direction: column; }
}
</style>

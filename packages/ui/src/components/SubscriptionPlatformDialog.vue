<template>
  <el-dialog
    :model-value="modelValue"
    title="ChatGPT 订阅（Codex）"
    width="620px"
    destroy-on-close
    @update:model-value="(value: boolean) => emit('update:modelValue', value)"
    @closed="close"
  >
    <div class="subscription-dialog">
      <el-alert
        type="warning"
        :closable="false"
        show-icon
        title="非官方兼容能力"
        description="使用你已有的 ChatGPT 订阅登录。上游接口策略变化时可能失效，不会获得官方 API 的服务保证。"
      />

      <div v-if="!status?.accounts.length" class="login-state">
        <div class="login-state-copy">
          <strong>尚未登录</strong>
          <span>登录成功后，模型会进入现有模型选择器。</span>
        </div>
        <el-button type="primary" :icon="LogIn" :loading="starting" @click="startLogin">
          登录 ChatGPT
        </el-button>
      </div>
      <div v-else-if="!hasConnected" class="login-state">
        <div class="login-state-copy">
          <strong>登录已失效</strong>
          <span>重新登录后会恢复现有模型入口。</span>
        </div>
        <el-button type="primary" :icon="LogIn" :loading="starting" @click="startLogin">
          重新登录 ChatGPT
        </el-button>
      </div>

      <div v-else class="account-list">
        <article v-for="account in status.accounts" :key="account.id" class="account-row">
          <div class="account-avatar">{{ (account.email || account.accountKey).slice(0, 2).toUpperCase() }}</div>
          <div class="account-main">
            <strong>{{ account.email || account.displayName || account.accountKey }}</strong>
            <span>
              {{ account.planType || '订阅账号' }}
              · {{ account.status === 'connected' ? '已连接' : account.status === 'expired' ? '需重新登录' : '异常' }}
            </span>
            <small v-if="account.usage?.windows?.length">
              {{ account.usage.windows.map((window) => `${window.kind === 'session' ? '5h' : window.kind === 'weekly' ? '周' : '其他'} ${Math.round(window.usedPercent)}%`).join(' · ') }}
            </small>
          </div>
          <el-tag size="small" :type="account.status === 'connected' ? 'success' : 'danger'">
            {{ status.models.length }} 个模型
          </el-tag>
          <div class="account-actions">
            <el-button
              text
              :icon="RefreshCw"
              :loading="refreshing"
              aria-label="刷新订阅模型"
              title="刷新订阅模型"
              @click="refresh(account.id)"
            />
            <el-button
              text
              type="danger"
              :icon="Trash2"
              :loading="removing"
              aria-label="移除订阅账号"
              title="移除订阅账号"
              @click="remove(account.id)"
            />
          </div>
        </article>
        <div class="account-tools">
          <el-button text type="primary" :icon="UserPlus" :loading="starting" @click="startLogin">
            添加账号
          </el-button>
        </div>
      </div>

      <div v-if="status?.models.length" class="model-strip">
        <span v-for="model in status.models.slice(0, 8)" :key="model.id" class="model-chip">
          {{ model.name }}
        </span>
        <span v-if="status.models.length > 8" class="model-chip muted">
          +{{ status.models.length - 8 }}
        </span>
      </div>

      <div v-if="status?.usage?.windows?.length" class="quota-grid">
        <div v-for="window in status.usage.windows" :key="window.kind" class="quota-item">
          <span>{{ window.kind === 'session' ? '5 小时窗口' : window.kind === 'weekly' ? '每周窗口' : '其他窗口' }}</span>
          <strong>{{ Math.round(window.usedPercent) }}%</strong>
          <small v-if="window.resetsAt">重置于 {{ formatTime(window.resetsAt) }}</small>
        </div>
      </div>

      <el-collapse v-if="login?.attemptId" class="manual-callback">
        <el-collapse-item title="自动回调未完成时" name="manual">
          <el-input
            v-model="manualCallback"
            type="textarea"
            :rows="3"
            placeholder="粘贴浏览器地址栏中的完整回调 URL"
          />
          <el-button class="manual-submit" :loading="submittingManual" @click="submitManual">
            提交回调
          </el-button>
        </el-collapse-item>
      </el-collapse>

      <div v-if="polling" class="polling-line" role="status">
        <span class="polling-dot"></span>
        等待浏览器授权完成
      </div>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { LogIn, RefreshCw, Trash2, UserPlus } from 'lucide-vue-next';
import type {
  SubscriptionLoginStart,
  SubscriptionLoginStatus,
  SubscriptionPlatformStatus,
} from '@yan-zhi/shared';
import { api } from '../api/client';
import { usePlatformStore } from '../stores';

const props = defineProps<{
  modelValue: boolean;
  platformId?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  saved: [platformId: string];
}>();

const store = usePlatformStore();
const status = ref<SubscriptionPlatformStatus | null>(null);
const login = ref<SubscriptionLoginStart | null>(null);
const manualCallback = ref('');
const starting = ref(false);
const refreshing = ref(false);
const removing = ref(false);
const submittingManual = ref(false);
const polling = ref(false);
let pollTimer: ReturnType<typeof setTimeout> | null = null;
const hasConnected = computed(() => !!status.value?.accounts.some((account) => account.status === 'connected'));

function stopPolling(): void {
  polling.value = false;
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
}

function formatTime(value: number): string {
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

async function loadStatus(): Promise<void> {
  const query = props.platformId ? `?platformId=${encodeURIComponent(props.platformId)}` : '';
  const result = await api.get<SubscriptionPlatformStatus>(`/subscriptions/codex/status${query}`);
  if ('data' in result) status.value = result.data;
}

function handleLoginStatus(value: SubscriptionLoginStatus): void {
  if (value.status === 'pending') return;
  stopPolling();
  if (value.status === 'success') {
    const platformId = login.value?.platformId || props.platformId || '';
    login.value = null;
    manualCallback.value = '';
    ElMessage.success(`ChatGPT 已连接，同步 ${value.modelCount} 个模型`);
    emit('saved', platformId);
    void store.loadPlatforms();
    void loadStatus();
  } else {
    ElMessage.error(value.error);
  }
}

async function pollLogin(): Promise<void> {
  if (!login.value) return;
  const result = await api.get<SubscriptionLoginStatus>(`/subscriptions/codex/login/${login.value.attemptId}`);
  if ('error' in result) {
    stopPolling();
    ElMessage.error(result.error);
    return;
  }
  handleLoginStatus(result.data);
  if (polling.value) {
    pollTimer = setTimeout(pollLogin, 1200);
  }
}

async function startLogin(): Promise<void> {
  starting.value = true;
  try {
    const result = await api.post<SubscriptionLoginStart>('/subscriptions/codex/login/start', {});
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    login.value = result.data;
    manualCallback.value = '';
    const popup = window.open(result.data.authUrl, '_blank', 'noopener,noreferrer');
    if (!popup) ElMessage.warning('浏览器阻止了登录窗口，请允许弹窗或使用下方回调地址');
    polling.value = true;
    void pollLogin();
  } finally {
    starting.value = false;
  }
}

async function submitManual(): Promise<void> {
  if (!login.value || !manualCallback.value.trim()) return;
  submittingManual.value = true;
  try {
    const result = await api.post<SubscriptionLoginStatus>(
      `/subscriptions/codex/login/${login.value.attemptId}/complete`,
      { callback: manualCallback.value.trim() },
    );
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    handleLoginStatus(result.data);
  } finally {
    submittingManual.value = false;
  }
}

async function refresh(accountId: string): Promise<void> {
  refreshing.value = true;
  try {
    const result = await api.post(`/subscriptions/codex/refresh`, { accountId });
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    await loadStatus();
    await store.loadPlatforms();
    ElMessage.success('订阅模型与额度已刷新');
  } finally {
    refreshing.value = false;
  }
}

async function remove(accountId: string): Promise<void> {
  try {
    await ElMessageBox.confirm('移除后，需要重新登录才能继续使用该订阅账号。', '移除订阅账号', {
      type: 'warning',
      confirmButtonText: '移除',
      confirmButtonClass: 'yz-confirm-danger',
    });
  } catch {
    return;
  }
  removing.value = true;
  try {
    const result = await api.delete(`/subscriptions/codex/accounts/${accountId}`);
    if ('error' in result) {
      ElMessage.error(result.error);
      return;
    }
    await loadStatus();
    await store.loadPlatforms();
    ElMessage.success('已移除订阅账号');
  } finally {
    removing.value = false;
  }
}

function close(): void {
  if (login.value?.attemptId && polling.value) {
    void api.delete(`/subscriptions/codex/login/${login.value.attemptId}`).catch(() => {});
  }
  stopPolling();
  login.value = null;
  manualCallback.value = '';
}

watch(() => props.modelValue, (open) => {
  if (open) void loadStatus();
  else close();
}, { immediate: true });
</script>

<style scoped>
.subscription-dialog { display: flex; flex-direction: column; gap: 16px; }
.login-state {
  display: flex; align-items: center; justify-content: space-between; gap: 18px;
  padding: 16px; border: 1px solid var(--color-border); border-radius: 8px;
  background: var(--glass-bg);
}
.login-state-copy { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.login-state-copy span { font-size: 12px; color: var(--color-text-secondary); }
.account-list { border: 1px solid var(--color-border); border-radius: 8px; overflow: hidden; }
.account-row {
  display: grid; grid-template-columns: 36px minmax(0, 1fr) auto auto;
  align-items: center; gap: 12px; min-height: 68px; padding: 10px 12px;
  background: var(--glass-bg); border-bottom: 1px solid var(--color-border);
}
.account-row:last-child { border-bottom: 0; }
.account-avatar {
  display: grid; place-items: center; width: 36px; height: 36px; border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
  color: var(--color-primary); font-weight: 700;
}
.account-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.account-main strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.account-main span { font-size: 12px; color: var(--color-text-secondary); }
.account-main small { font-size: 11px; color: var(--color-text-secondary); }
.account-actions { display: flex; align-items: center; gap: 2px; }
.account-tools {
  display: flex; justify-content: flex-end; padding: 8px 12px;
  border-top: 1px solid var(--color-border); background: var(--glass-bg);
}
.model-strip { display: flex; flex-wrap: wrap; gap: 8px; }
.model-chip {
  max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  padding: 5px 8px; border: 1px solid var(--color-border); border-radius: 6px;
  background: var(--glass-bg); font-size: 12px;
}
.model-chip.muted { color: var(--color-text-secondary); }
.quota-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.quota-item {
  display: flex; flex-direction: column; gap: 3px; padding: 12px;
  border: 1px solid var(--color-border); border-radius: 8px; background: var(--glass-bg);
}
.quota-item span, .quota-item small { font-size: 11px; color: var(--color-text-secondary); }
.quota-item strong { font-size: 20px; }
.manual-callback { border-top: 1px solid var(--color-border); }
.manual-submit { margin-top: 10px; }
.polling-line {
  display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--color-text-secondary);
}
.polling-dot {
  width: 8px; height: 8px; border-radius: 50%; background: var(--color-primary);
  animation: pulse 1.2s ease-in-out infinite;
}
@keyframes pulse { 50% { opacity: .35; } }
@media (max-width: 560px) {
  .login-state { align-items: stretch; flex-direction: column; }
  .account-row { grid-template-columns: 36px minmax(0, 1fr) auto; }
  .account-actions { grid-column: 2 / span 2; justify-content: flex-end; }
  .quota-grid { grid-template-columns: 1fr; }
}
</style>

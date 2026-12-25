<template>
  <el-dialog
    :model-value="modelValue"
    :title="platformId ? `编辑网页会话 · ${form.name || '未命名'}` : preset ? `添加 ${preset.name}` : '添加通用网页会话'"
    width="760px"
    top="5vh"
    destroy-on-close
    class="web-session-dialog"
    @update:model-value="(value: boolean) => emit('update:modelValue', value)"
    @closed="reset"
  >
    <el-form label-position="top" @submit.prevent>
      <div class="ws-grid">
        <el-form-item label="平台名称" required>
          <el-input v-model="form.name" maxlength="64" show-word-limit placeholder="如：天材 AI 网页版" />
        </el-form-item>
        <el-form-item label="适配类型">
          <el-select v-model="form.preset" style="width: 100%" :disabled="!!preset || !!platformId" @change="onTemplateChange">
            <el-option v-for="template in WEB_SESSION_PROVIDER_TEMPLATES" :key="template.preset" :label="template.name" :value="template.preset" />
            <el-option label="通用网页会话" value="generic" />
          </el-select>
          <div v-if="selectedTemplate" class="cm-tip">{{ selectedTemplate.note }}</div>
        </el-form-item>
        <el-form-item label="账号池" required class="ws-span-2">
          <div class="ws-account-pool">
            <div v-for="(account, index) in form.accounts" :key="account.id || `new-${index}`" class="ws-account-row">
              <el-input
                v-model="account.username"
                autocomplete="username"
                :aria-label="`账号 ${index + 1}`"
                placeholder="网页登录账号"
              />
              <el-input
                v-model="account.password"
                type="password"
                show-password
                autocomplete="current-password"
                :aria-label="`密码 ${index + 1}`"
                :placeholder="account.id ? '密码（留空保持不变）' : '网页登录密码'"
              />
              <button
                type="button"
                class="ws-account-remove"
                :disabled="form.accounts.length <= 1"
                :title="`移除账号 ${index + 1}`"
                :aria-label="`移除账号 ${index + 1}`"
                @click="removeAccount(index)"
              >
                <Trash2 :size="14" />
              </button>
            </div>
            <el-button class="ws-account-add" @click="addAccount">
              <Plus :size="14" />
              添加账号
            </el-button>
          </div>
        </el-form-item>
        <el-form-item label="站点地址" required>
          <el-input v-model="form.siteUrl" placeholder="https://example.com" />
        </el-form-item>
        <el-form-item label="登录地址" required>
          <el-input v-model="form.loginUrl" placeholder="https://example.com/login" />
        </el-form-item>
        <el-form-item label="聊天地址" required class="ws-span-2">
          <el-input v-model="form.chatUrl" placeholder="https://example.com/" />
        </el-form-item>
      </div>

      <el-collapse v-model="advancedOpen" class="ws-advanced">
        <el-collapse-item name="selectors">
          <template #title>
            <span>页面选择器与超时</span>
          </template>
          <div class="ws-selector-grid">
            <el-form-item label="账号输入框">
              <el-input v-model="form.selectors.username" />
            </el-form-item>
            <el-form-item label="密码输入框">
              <el-input v-model="form.selectors.password" />
            </el-form-item>
            <el-form-item label="登录按钮">
              <el-input v-model="form.selectors.submit" />
            </el-form-item>
            <el-form-item label="聊天输入框">
              <el-input v-model="form.selectors.input" />
            </el-form-item>
            <el-form-item label="发送按钮">
              <el-input v-model="form.selectors.send" />
            </el-form-item>
            <el-form-item label="助手消息">
              <el-input v-model="form.selectors.assistant" />
            </el-form-item>
            <el-form-item label="停止生成按钮">
              <el-input v-model="form.selectors.stop" />
            </el-form-item>
            <el-form-item label="公告确认按钮">
              <el-input v-model="form.selectors.consent" />
            </el-form-item>
            <el-form-item label="新建对话按钮">
              <el-input v-model="form.selectors.newChat" />
            </el-form-item>
            <el-form-item label="进入聊天按钮">
              <el-input v-model="form.selectors.enterApp" />
            </el-form-item>
            <el-form-item label="模型切换按钮">
              <el-input v-model="form.selectors.modelTrigger" />
            </el-form-item>
          </div>
          <el-form-item label="回答超时（毫秒）">
            <el-input-number v-model="form.responseTimeoutMs" :min="15000" :max="600000" :step="15000" controls-position="right" />
          </el-form-item>
          <div class="ws-grid">
            <el-form-item label="每日发送上限">
              <el-input-number v-model="form.quota.dailyLimit" :min="1" :max="500" controls-position="right" />
            </el-form-item>
            <el-form-item label="每小时发送上限">
              <el-input-number v-model="form.quota.hourlyLimit" :min="1" :max="100" controls-position="right" />
            </el-form-item>
          </div>
          <div class="cm-tip">每个账号独立计额度，账号之间按顺序轮询；问题真正发送前原子扣减。</div>
        </el-collapse-item>
      </el-collapse>
    </el-form>

    <div class="ws-note">
      账号池按顺序轮流使用，每个账号有独立浏览器登录态和小时/日额度；登录密码加密保存。
      首次真正请求模型时会自动登录，扫码、短信、滑块和人机验证仍需用户完成。
    </div>
    <div v-if="quotaUsage" class="ws-quota">
      今日已发送 {{ quotaUsage.dailyUsed }} / {{ quotaUsage.dailyLimit }}，本小时
      {{ quotaUsage.hourlyUsed }} / {{ quotaUsage.hourlyLimit }}。
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button v-if="platformId" :loading="testingLogin" @click="testLogin">检测登录</el-button>
      <el-button type="primary" :loading="saving" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { Plus, Trash2 } from 'lucide-vue-next';
import {
  DEFAULT_WEB_SESSION_SELECTORS,
  TIANCAI_WEB_SESSION_SELECTORS,
  WEB_SESSION_PROVIDER_TEMPLATES,
  findWebSessionTemplate,
  type ModelProviderPreset,
  type WebSessionPreset,
  type WebSessionSelectors,
} from '@yan-zhi/shared';
import { api } from '../api/client';

const props = defineProps<{
  modelValue: boolean;
  preset: ModelProviderPreset | null;
  platformId?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  saved: [platformId: string];
}>();

const advancedOpen = ref<string[]>([]);
const saving = ref(false);
const testingLogin = ref(false);
const quotaUsage = ref<{
  dailyUsed: number;
  dailyLimit: number;
  hourlyUsed: number;
  hourlyLimit: number;
} | null>(null);
const selectedTemplate = computed(() => findWebSessionTemplate(form.preset));
const form = reactive({
  name: '',
  preset: 'generic' as WebSessionPreset,
  accounts: [{ id: '', username: '', password: '' }],
  siteUrl: '',
  loginUrl: '',
  chatUrl: '',
  responseTimeoutMs: 180000,
  quota: { dailyLimit: 30, hourlyLimit: 6 },
  selectors: { ...DEFAULT_WEB_SESSION_SELECTORS } as WebSessionSelectors,
});

function applyPreset(): void {
  quotaUsage.value = null;
  form.accounts = [{ id: '', username: '', password: '' }];
  if (props.preset?.protocol === 'web-session' && props.preset.webSessionDefaults) {
    const defaults = props.preset.webSessionDefaults;
    form.preset = props.preset.key === 'tiancai-web' ? 'tiancai' : 'generic';
    form.name = props.preset.name;
    form.siteUrl = defaults.siteUrl;
    form.loginUrl = defaults.loginUrl;
    form.chatUrl = defaults.chatUrl;
    form.responseTimeoutMs = defaults.responseTimeoutMs;
    form.quota = { ...defaults.quota };
    form.selectors = { ...defaults.selectors };
    return;
  }
  form.name = '';
  form.preset = 'generic';
  form.siteUrl = '';
  form.loginUrl = '';
  form.chatUrl = '';
  form.responseTimeoutMs = 180000;
  form.quota = { dailyLimit: 30, hourlyLimit: 6 };
  form.selectors = { ...DEFAULT_WEB_SESSION_SELECTORS };
}

function onTemplateChange(value: WebSessionPreset): void {
  const template = findWebSessionTemplate(value);
  if (!template) return;
  form.name = template.name;
  form.siteUrl = template.siteUrl;
  form.loginUrl = template.loginUrl;
  form.chatUrl = template.chatUrl;
  form.responseTimeoutMs = template.responseTimeoutMs;
  form.quota = { ...template.quota };
  form.selectors = { ...template.selectors };
}

function addAccount(): void {
  form.accounts.push({ id: '', username: '', password: '' });
}

function removeAccount(index: number): void {
  if (form.accounts.length <= 1) return;
  form.accounts.splice(index, 1);
}

async function loadPlatform(): Promise<void> {
  if (!props.platformId) return;
  try {
    const response = await api.get<any>(`/platforms/${props.platformId}/web-session`);
    const data = ('data' in response ? response.data : response) as any;
    const config = data?.config;
    if (!config) throw new Error('网页会话配置为空');
    form.name = String(data.name || '');
    form.preset = config.preset === 'tiancai' ? 'tiancai' : 'generic';
    const savedAccounts = Array.isArray(data.accounts) ? data.accounts : [];
    form.accounts = savedAccounts.length
      ? savedAccounts.map((account: any) => ({
          id: String(account.id || ''),
          username: String(account.username || ''),
          password: '',
        }))
      : [{ id: '', username: String(data.username || ''), password: '' }];
    form.siteUrl = String(config.siteUrl || '');
    form.loginUrl = String(config.loginUrl || '');
    form.chatUrl = String(config.chatUrl || '');
    form.responseTimeoutMs = Number(config.responseTimeoutMs) || 180000;
    form.quota = {
      dailyLimit: Number(config.quota?.dailyLimit) || 30,
      hourlyLimit: Number(config.quota?.hourlyLimit) || 6,
    };
    form.selectors = {
      ...DEFAULT_WEB_SESSION_SELECTORS,
      ...(config.selectors || {}),
    };
    quotaUsage.value = data?.quotaUsage || null;
  } catch (error: any) {
    ElMessage.error(error?.message || '读取网页会话配置失败');
  }
}

watch(
  () => [props.modelValue, props.preset?.key, props.platformId],
  () => {
    if (!props.modelValue) return;
    if (props.platformId) {
      void loadPlatform();
    } else {
      applyPreset();
    }
  },
  { immediate: true },
);

function reset(): void {
  form.accounts = [{ id: '', username: '', password: '' }];
  quotaUsage.value = null;
}

async function save(): Promise<void> {
  if (!form.name.trim()) { ElMessage.warning('请填写平台名称'); return; }
  if (!form.accounts.length) { ElMessage.warning('账号池至少需要一个账号'); return; }
  for (let index = 0; index < form.accounts.length; index += 1) {
    const account = form.accounts[index];
    if (!account.username.trim()) {
      ElMessage.warning(`请填写第 ${index + 1} 个账号`);
      return;
    }
    if (!account.id && !account.password) {
      ElMessage.warning(`请填写第 ${index + 1} 个账号的密码`);
      return;
    }
  }
  if (!form.siteUrl.trim() || !form.loginUrl.trim() || !form.chatUrl.trim()) {
    ElMessage.warning('请填写站点、登录和聊天地址');
    return;
  }
  saving.value = true;
  try {
    const accounts = form.accounts.map((account) => ({
      ...(account.id ? { id: account.id } : {}),
      username: account.username.trim(),
      password: account.password,
    }));
    const body = {
      name: form.name.trim(),
      preset: form.preset,
      siteUrl: form.siteUrl.trim(),
      loginUrl: form.loginUrl.trim(),
      chatUrl: form.chatUrl.trim(),
      accounts,
      username: accounts[0]?.username || '',
      password: accounts[0]?.password || '',
      responseTimeoutMs: form.responseTimeoutMs,
      quota: form.quota,
      selectors: form.selectors,
    };
    const response = props.platformId
      ? await api.patch<any>(`/platforms/${props.platformId}/web-session`, body)
      : await api.post<any>('/platforms/web-session', body);
    const data = ('data' in response ? response.data : response) as any;
    const platformId = String(data?.id || props.platformId || '');
    if (!platformId) throw new Error('保存后未返回平台 ID');
    ElMessage.success(props.platformId ? '网页会话配置已更新' : '网页会话平台已创建');
    emit('saved', platformId);
    emit('update:modelValue', false);
    ElMessage.info('配置已保存，正在检测自动登录…');
    void runLoginTest(platformId);
  } catch (error: any) {
    ElMessage.error(error?.message || '保存网页会话配置失败');
  } finally {
    saving.value = false;
  }
}

async function testLogin(): Promise<void> {
  if (!props.platformId) return;
  await runLoginTest(props.platformId);
}

async function runLoginTest(platformId: string): Promise<void> {
  testingLogin.value = true;
  try {
    const response = await api.post<any>(`/platforms/${platformId}/web-session/login-test`);
    const data = ('data' in response ? response.data : response) as any;
    if (data?.ok) {
      ElMessage.success(`${data.msg || '登录成功'}（${data.durationMs || 0}ms）`);
    } else {
      ElMessage.error(data?.msg || '登录检测失败');
    }
  } catch (error: any) {
    const detail = error?.response?.data?.data?.msg || error?.response?.data?.error || error?.message;
    ElMessage.error(detail || '登录检测失败，请检查账号、密码和页面选择器');
  } finally {
    testingLogin.value = false;
  }
}

if (props.preset?.key === 'tiancai-web') {
  form.selectors = { ...TIANCAI_WEB_SESSION_SELECTORS };
}
</script>

<style scoped>
.ws-grid,
.ws-selector-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}
.ws-span-2 { grid-column: 1 / -1; }
.ws-account-pool {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ws-account-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 34px;
  gap: 8px;
  align-items: center;
}
.ws-account-remove {
  width: 34px;
  height: 32px;
  display: grid;
  place-items: center;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color-blank);
  cursor: pointer;
}
.ws-account-remove:hover:not(:disabled) {
  color: var(--el-color-danger);
  border-color: var(--el-color-danger);
}
.ws-account-remove:disabled {
  opacity: .45;
  cursor: not-allowed;
}
.ws-account-add {
  align-self: flex-start;
}
.ws-advanced { margin-top: 4px; }
.ws-note {
  margin-top: 12px;
  padding: 10px 12px;
  border-left: 3px solid var(--el-color-primary);
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.5;
}
.ws-quota {
  margin-top: 8px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.web-session-dialog :deep(.el-dialog__body) {
  max-height: 72vh;
  overflow-y: auto;
}
@media (max-width: 760px) {
  .ws-grid,
  .ws-selector-grid { grid-template-columns: minmax(0, 1fr); }
  .ws-span-2 { grid-column: auto; }
  .ws-account-row { grid-template-columns: minmax(0, 1fr) 34px; }
  .ws-account-row > :first-child { grid-column: 1 / -1; }
}
</style>

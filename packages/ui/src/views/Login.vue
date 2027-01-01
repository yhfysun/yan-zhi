<template>
  <div v-if="authReady" class="auth-page" :style="pageStyle">
    <!-- 返回上一页（桌面端无侧栏可点，进入登录页后需手动返回入口） -->
    <button v-if="!isElectron" class="auth-back" type="button" @click="goBack" aria-label="返回">
      <el-icon :size="18"><ArrowLeft /></el-icon>
      <span>返回</span>
    </button>
    <div class="auth-card" :class="{ 'is-register': !isLogin && step !== 'changePwd' }">
      <div class="auth-inner">
      <div class="auth-header">
        <div v-if="isLogin && step !== 'changePwd'" class="auth-logo">
          <img :src="brandLogo" :alt="branding?.name || '言智'" draggable="false" />
        </div>
        <div v-if="isLogin && showTenantBrandLine" class="tenant-brand-line">
          <div>
            <strong>{{ branding?.name || '选择企业' }}</strong>
          </div>
          <button
            v-if="isLogin && step !== 'changePwd' && canSwitchTenant"
            type="button"
            class="tenant-switch-btn"
            @click="tenantSwitching = !tenantSwitching"
          >
            {{ tenantSwitching ? '收起' : '切换企业' }}
          </button>
        </div>
        <template v-if="!isElectron && step !== 'changePwd'">
          <h2>{{ isLogin ? (branding?.loginTitle || (showTenantBrandLine ? '登录企业' : '登录言智')) : '注册企业成员' }}</h2>
          <p v-if="isLogin ? !!branding?.loginSubtitle : true">{{ isLogin ? branding?.loginSubtitle : '创建账号以使用当前企业' }}</p>
        </template>
        <template v-else-if="step === 'changePwd'">
          <h2>设置新密码</h2>
          <p>账号 <b>{{ authStore.user?.username || authStore.pendingSetupUsername }}</b> 尚未设置密码，设置后即可进入</p>
        </template>
      </div>

      <div v-if="step !== 'changePwd' && authStore.registrationEnabled" class="auth-mode-switch" role="tablist" aria-label="账号入口">
        <button type="button" role="tab" :aria-selected="isLogin" :class="{ active: isLogin }" @click="switchMode(true)">登录</button>
        <button type="button" role="tab" :aria-selected="!isLogin" :class="{ active: !isLogin }" @click="switchMode(false)">注册</button>
      </div>

      <div class="auth-body">
      <div v-if="isLogin && step !== 'changePwd' && showDemoAccounts && demoAccounts.length" class="demo-login-picker">
        <span class="demo-login-label">体验账号</span>
        <el-select
          v-model="selectedDemoKey"
          size="large"
          placeholder="选择账号，自动填入"
          style="width: 100%"
          @change="applyDemoAccount"
        >
          <el-option
            v-for="account in demoAccounts"
            :key="account.key"
            :label="`${account.label} · ${account.username}`"
            :value="account.key"
          />
        </el-select>
      </div>
      <!-- 二段式步骤指示：仅「已登录但强制改密」显示；空密码账号直达改密不自动登录，不显示登录验证 ✓ -->
      <div v-if="step === 'changePwd' && !authStore.loginPasswordUnset" class="step-indicator" aria-label="进度">
        <span class="step-item done"><i class="step-dot"><el-icon><Check /></el-icon></i><span>登录验证</span></span>
        <span class="step-bar" />
        <span class="step-item active"><i class="step-dot">2</i><span>设置密码</span></span>
      </div>

      <el-form
        v-if="step !== 'changePwd'"
        label-position="top"
        @submit.prevent="submit"
        class="auth-form"
        :class="{ 'is-register': !isLogin }"
      >
        <el-form-item v-if="isLogin && tenantSwitching">
          <el-select
            v-model="enterpriseCode"
            class="tenant-select"
            placeholder="选择企业，或按账号自动识别"
            size="large"
            :loading="tenantLoading"
            @change="applyEnterpriseSelection"
          >
            <el-option label="按账号自动识别" value="">
              <div class="tenant-option"><span>按账号自动识别</span></div>
            </el-option>
            <el-option
              v-for="workspace in workspaceOptions"
              :key="workspace.slug"
              :label="workspace.name"
              :value="workspace.slug"
            >
              <div class="tenant-option"><span>{{ workspace.name }}</span></div>
            </el-option>
          </el-select>
        </el-form-item>
        <el-form-item
          label="账号"
          :class="{ 'auth-field--half': !isLogin }"
        >
          <el-input
            v-model="username"
            :placeholder="isLogin ? '请输入账号' : '3-32 位'"
            autocomplete="username"
            size="large"
            clearable
            :prefix-icon="User"
          />
        </el-form-item>
        <el-form-item v-if="!isLogin" label="显示名称" class="auth-field--half">
          <el-input
            v-model="displayName"
            placeholder="显示名称"
            autocomplete="name"
            size="large"
            clearable
            :prefix-icon="User"
          />
        </el-form-item>
        <el-form-item
          :label="isLogin ? '密码' : '设置密码'"
          :class="{ 'auth-field--half': !isLogin }"
        >
          <el-input
            v-model="password"
            type="password"
            :placeholder="isLogin ? '请输入密码' : '至少 6 位'"
            :autocomplete="isLogin ? 'current-password' : 'new-password'"
            size="large"
            show-password
            :prefix-icon="Lock"
          />
        </el-form-item>
        <el-form-item v-if="!isLogin" label="确认密码" class="auth-field--half">
          <el-input
            v-model="password2"
            type="password"
            placeholder="再次输入"
            autocomplete="new-password"
            size="large"
            show-password
            :prefix-icon="Lock"
          />
        </el-form-item>
        <el-form-item v-if="!isLogin" label="企业邀请码（可选）" class="auth-field--full">
          <el-input
            v-model="inviteCode"
            placeholder="企业邀请码（可选，不填则加入默认企业）"
            autocomplete="off"
            size="large"
            clearable
            :prefix-icon="Key"
          />
        </el-form-item>

        <template v-if="!isLogin">
          <div class="verify-switch" role="tablist" aria-label="验证方式">
            <button type="button" role="tab" :aria-selected="verifyMethod === 'email'" :class="{ active: verifyMethod === 'email' }" @click="setVerifyMethod('email')">
              <el-icon><Message /></el-icon><span>邮箱验证</span>
            </button>
            <button type="button" role="tab" :aria-selected="verifyMethod === 'phone'" :class="{ active: verifyMethod === 'phone' }" @click="setVerifyMethod('phone')">
              <el-icon><Iphone /></el-icon><span>手机号</span>
            </button>
          </div>
          <template v-if="verifyMethod === 'email'">
            <el-form-item>
              <div class="code-row">
                <el-input
                  v-model="email"
                  placeholder="邮箱地址"
                  autocomplete="email"
                  size="large"
                  clearable
                  :prefix-icon="Message"
                />
                <el-button
                  class="code-btn"
                  size="large"
                  :loading="sendingCode"
                  :disabled="codeCountdown > 0"
                  @click="sendEmailCode"
                >
                  {{ codeCountdown > 0 ? `${codeCountdown}s` : '获取验证码' }}
                </el-button>
              </div>
            </el-form-item>
            <el-form-item>
              <el-input
                v-model="emailCode"
                placeholder="6 位邮箱验证码"
                inputmode="numeric"
                maxlength="6"
                autocomplete="one-time-code"
                size="large"
                clearable
                :prefix-icon="Check"
              />
            </el-form-item>
          </template>
          <el-form-item v-else>
            <el-input
              v-model="phone"
              placeholder="手机号（暂不发送短信，本次不校验）"
              inputmode="tel"
              autocomplete="tel"
              size="large"
              clearable
              :prefix-icon="Iphone"
            />
          </el-form-item>
        </template>

        <transition name="form-fade">
          <el-alert v-if="authStore.error" :title="authStore.error" type="error" show-icon :closable="false" />
        </transition>
        <div v-if="authStore.statusError" class="retry-connection-row">
          <el-button size="small" text @click="retryConnection">重试连接</el-button>
        </div>
        <el-form-item>
          <el-button class="submit-btn" type="primary" size="large" native-type="submit" :loading="authStore.loading">
            <span>{{ isLogin ? '登录' : '完成注册' }}</span>
            <el-icon v-if="!authStore.loading"><ArrowRight /></el-icon>
          </el-button>
        </el-form-item>
      </el-form>

      <!-- Task 6：企业 OIDC 单点登录（仅在服务端启用时出现，内置账号登录保持不变） -->
      <div v-if="step !== 'changePwd' && oidcEnabled" v-show="isLogin" class="oidc-entry">
        <el-divider>或</el-divider>
        <el-button class="oidc-btn" size="large" @click="startOidcLogin">企业账号单点登录</el-button>
        <p v-if="oidcError" class="oidc-error">{{ oidcError }}</p>
      </div>

      <!-- 二段式第二步：改密时整卡切换，登录表单/服务器地址全部隐藏 -->
      <el-form v-if="step === 'changePwd'" @submit.prevent="submitChangePwd" class="auth-form change-form">
        <div class="account-chip">
          <el-icon><User /></el-icon>
          <span>{{ authStore.user?.username || authStore.pendingSetupUsername }}</span>
          <span class="chip-tag">首次登录</span>
        </div>
        <el-form-item>
          <el-input v-model="newPwd" type="password" placeholder="设置新密码（至少 6 位）" size="large" show-password :prefix-icon="Lock" />
        </el-form-item>
        <el-form-item>
          <el-input ref="confirmPwdInput" v-model="newPwd2" type="password" placeholder="再次输入新密码" size="large" show-password :prefix-icon="Lock" @keyup.enter="submitChangePwd" />
        </el-form-item>
        <transition name="form-fade">
          <el-alert v-if="changePwdError" :title="changePwdError" type="error" show-icon :closable="false"></el-alert>
        </transition>
        <p class="pwd-tip">至少 6 位，建议包含字母和数字。设置后下次登录使用新密码。</p>
        <el-form-item>
          <el-button class="submit-btn" type="primary" size="large" native-type="submit" :loading="changingPwd">
            完成并进入
          </el-button>
        </el-form-item>
        <el-button text size="small" class="back-login-link" @click="backToLogin">返回重新登录</el-button>
      </el-form>

      <template v-else>
      <!-- 服务器地址：轻量壳/移动端连远程后端（打包内置地址在此显示，可修改；保存后刷新生效） -->
      <div v-if="showServerBase" class="server-field">
        <el-divider content-position="left">{{ isCapacitor ? '后端地址' : '服务器地址' }}</el-divider>
        <div class="server-row">
          <el-input
            v-model="serverBase"
            :placeholder="isCapacitor ? '留空 = 本机内嵌后端；云端填 https://vigorduovex.xyz' : 'http://192.168.1.100:3001'"
            clearable size="small"
          />
          <el-button size="small" @click="saveServerBase">保存</el-button>
        </div>
        <template v-if="isCapacitor">
          <p class="server-hint">当前：{{ getMobileApiBase() || '本机内嵌后端' }}。清空保存，或点下方按钮，即可恢复本机模式（无需登录）。</p>
          <el-button
            v-if="getMobileApiBase()" size="small" text class="restore-local-btn"
            @click="restoreLocalBackend"
          >恢复本机内嵌后端</el-button>
        </template>
        <p v-else-if="bakedBase" class="server-hint">出厂默认：{{ bakedBase }}（如需恢复，清空此处保存）</p>
      </div>
      </template>
      </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { User, Lock, Message, ArrowLeft, ArrowRight, Check, Iphone, Key } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { useAuthStore } from '../stores/auth';
import defaultLogo from '../assets/login-logo.png';
import {
  resolveWorkspaceAssetUrl,
  workspaceApi,
  type PublicWorkspaceOption,
  type WorkspaceBranding,
} from '../api/workspace';
import {
  getEffectiveServerBase,
  getBakedServerBase,
  setServerBase,
  getMobileApiBase,
  setMobileApiBase,
  setToken,
  setWorkspaceId,
  API_BASE,
  isElectron,
  isShellMode,
  isCapacitor,
  hasLocalBackend,
  hasRemoteBackendConfigured,
} from '../api/client';
import { api } from '../api/client';

const router = useRouter();
const authStore = useAuthStore();
// 显示"生效地址"（打包内置的或用户改过的），可直接改成新地址保存
// 2026-12-27：移动端也要能在登录页切换/恢复后端——配了云端地址后若想回本机内嵌模式，
// 原先只能登录后进设置清，停在登录页会「退出登录也没用」。移动端读写 mobile_api_base。
const serverBase = ref(isCapacitor ? getMobileApiBase() : getEffectiveServerBase());
const bakedBase = getBakedServerBase();
const showServerBase = isShellMode || isCapacitor;
const authReady = ref(false);
const oidcEnabled = ref(false);
const oidcError = ref('');
type DemoAccountOption = {
  key: string;
  label: string;
  username: string;
  password: string;
  workspaceName: string;
};
const demoAccounts = ref<DemoAccountOption[]>([]);
// ★ 体验账号只属于网络版（线上 Web / 连远程后端的壳与移动版）；
//   本地内嵌后端（桌面完整包 / 移动本机模式）不需要体验账号下拉。
const showDemoAccounts = !hasLocalBackend && !(isCapacitor && !hasRemoteBackendConfigured());
const selectedDemoKey = ref('');
const branding = ref<WorkspaceBranding | null>(null);
const brandLogo = computed(() => resolveWorkspaceAssetUrl(branding.value?.logoUrl) || defaultLogo);
const enterpriseCode = ref('');
const workspaceOptions = ref<PublicWorkspaceOption[]>([]);
const tenantSwitching = ref(false);
const tenantLoading = ref(false);
const canSwitchTenant = computed(() => (
  workspaceOptions.value.length > 1 || (workspaceOptions.value.length > 0 && !!branding.value?.slug)
));
const showTenantBrandLine = computed(() => canSwitchTenant.value || !!branding.value?.slug);

const pageStyle = computed(() => ({
  ...(branding.value?.primaryColor ? { '--tenant-color': branding.value.primaryColor } : {}),
  ...(branding.value?.backgroundUrl ? { '--tenant-bg': `url("${branding.value.backgroundUrl}")` } : {}),
}));

function slugFromLocation(): string {
  const params = new URLSearchParams(window.location.search);
  const querySlug = String(params.get('w') || params.get('workspace') || '').trim().toLowerCase();
  if (querySlug) return querySlug;
  const hash = String(window.location.hash || '');
  const hashQueryIndex = hash.indexOf('?');
  if (hashQueryIndex >= 0) {
    const hashParams = new URLSearchParams(hash.slice(hashQueryIndex + 1));
    const hashSlug = String(hashParams.get('w') || hashParams.get('workspace') || '').trim().toLowerCase();
    if (hashSlug) return hashSlug;
  }
  const pathMatch = /^\/w\/([a-z0-9-]+)/i.exec(window.location.pathname || '');
  if (pathMatch?.[1]) return pathMatch[1].toLowerCase();
  return '';
}

function syncEnterpriseLoginUrl(slug: string): void {
  if (window.location.protocol === 'file:') return;
  const nextUrl = new URL(window.location.href);
  const currentHash = String(nextUrl.hash || '');
  const keepHash = currentHash && !currentHash.startsWith('#/login') ? currentHash : '';
  nextUrl.searchParams.delete('w');
  nextUrl.searchParams.delete('workspace');

  if (slug) {
    nextUrl.pathname = `/${slug}/login`;
    nextUrl.hash = keepHash;
  } else {
    const isTenantPath = /^\/[a-z0-9][a-z0-9-]{1,39}\/login\/?$/i.test(nextUrl.pathname)
      || /^\/w\/[a-z0-9-]+/i.test(nextUrl.pathname);
    if (isTenantPath) nextUrl.pathname = '/index.html';
    if (isTenantPath || currentHash.startsWith('#/login')) {
      const loginQuery = new URLSearchParams(currentHash.split('?')[1] || '');
      loginQuery.delete('w');
      loginQuery.delete('workspace');
      const query = loginQuery.toString();
      nextUrl.hash = `#/login${query ? `?${query}` : ''}`;
    }
  }

  const next = `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== current) window.history.replaceState(window.history.state, '', next);
}

async function loadBranding(slug: string, silent = false): Promise<boolean> {
  const normalized = String(slug || '').trim().toLowerCase();
  if (!normalized) return false;
  tenantLoading.value = true;
  try {
    const result = await workspaceApi.publicBranding(normalized);
    if ('error' in result) {
      if (!silent) ElMessage.error(result.error);
      return false;
    }
    branding.value = result.data;
    enterpriseCode.value = result.data.slug;
    setWorkspaceId(result.data.id);
    syncEnterpriseLoginUrl(result.data.slug);
    tenantSwitching.value = false;
    return true;
  } finally {
    tenantLoading.value = false;
  }
}

function clearEnterpriseSelection(syncUrl = true): void {
  branding.value = null;
  enterpriseCode.value = '';
  setWorkspaceId(null);
  tenantSwitching.value = false;
  if (syncUrl) syncEnterpriseLoginUrl('');
}

async function loadWorkspaceOptions(): Promise<void> {
  const result = await workspaceApi.publicList();
  if ('data' in result) {
    workspaceOptions.value = result.data.workspaces || [];
  }
}

async function applyEnterpriseSelection(): Promise<void> {
  authStore.error = '';
  const slug = String(enterpriseCode.value || '').trim().toLowerCase();
  if (!slug) {
    clearEnterpriseSelection();
    return;
  }
  const ok = await loadBranding(slug);
  if (ok) {
    ElMessage.success(`已切换到 ${branding.value?.name || slug}`);
  } else {
    enterpriseCode.value = branding.value?.slug || '';
  }
}

onMounted(async () => {
  // 从主界面被改密闸弹回 /login（或刷新页面仍带 token0）时直接进入设置密码步骤，
  // 空密码首次登录时继续沿用登录框里填过的密码预填，用户只需填确认密码。
  if (authStore.mustChangePassword) {
    newPwd.value = authStore.loginPasswordUnset ? authStore.pendingPassword : '';
    newPwd2.value = '';
    changePwdError.value = '';
    step.value = 'changePwd';
    if (newPwd.value) nextTick(() => confirmPwdInput.value?.focus());
  }
  await loadWorkspaceOptions();
  const slug = slugFromLocation();
  if (slug) {
    const ok = await loadBranding(slug, true);
    if (!ok) {
      clearEnterpriseSelection();
      ElMessage.warning('该企业不存在或已停用，请直接按账号登录');
    }
  } else {
    // 未指定企业入口时清掉旧工作区，让后端按账号自动判定所属企业。
    clearEnterpriseSelection();
  }
  // OIDC 回调 302 回 /login?oidc_token=：存本地令牌后整页刷新，让 authStore 用新身份初始化。
  const params = new URLSearchParams(window.location.search);
  const oidcToken = params.get('oidc_token');
  if (oidcToken) {
    setToken(oidcToken);
    window.location.replace(window.location.pathname + window.location.hash);
    return;
  }
  if (!authStore.statusLoaded) await authStore.fetchStatus();
  // 远程/线上后端探测失败时 authStore 已按「需要登录」封口；把原因显示出来，
  // 用户可在下方改后端地址或一键恢复本机内嵌后端。
  if (authStore.statusError && !authStore.error) {
    authStore.error = authStore.statusError === 'NETWORK_UNREACHABLE'
      ? '无法连接后端服务，请检查网络或后端地址（移动端可点下方「恢复本机内嵌后端」）'
      : `无法连接后端服务：${authStore.statusError}`;
  }
  // 路由守卫已经拦 guest；组件内再兜底，避免 HMR/直接挂载时闪现登录表单。
  if (!authStore.authRequired) {
    await router.replace('/chat');
    return;
  }
  authReady.value = true;
  if (showDemoAccounts) {
    try {
      const demo = await api.get<{ accounts: DemoAccountOption[] }>('/promo/demo-accounts');
      if ('data' in demo) {
        demoAccounts.value = demo.data?.accounts || [];
        const requested = String(router.currentRoute.value.query.demo || '').trim();
        if (requested) {
          const account = demoAccounts.value.find((item) => item.key === requested || item.username === requested);
          if (account) applyDemoAccount(account.key);
        }
      }
    } catch {
      /* 体验账号接口不可用时不阻塞正常登录 */
    }
  }
  try {
    const r = await api.get<{ enabled: boolean }>('/auth/oidc/config');
    if ('data' in r) oidcEnabled.value = !!r.data?.enabled;
  } catch {
    // 配置端点不可用不阻塞内置账号登录（该模式本来就不需要 OIDC）。
  }
});

/**
 * Task 7 补：popup + postMessage 通道 —— 前端可能在 file://（轻量壳）或 Capacitor 上，
 * 302 到服务端域的 /login 拿不到 token。弹独立窗口走授权，回调页把 token postMessage
 * 回来；弹窗被拦时整页跳转兜底（Web 同域场景仍可用旧 302 处理）。
 */
function startOidcLogin() {
  oidcError.value = '';
  const backendOrigin = new URL(API_BASE, window.location.href).origin;
  let settled = false;
  const win = window.open(`${API_BASE}/auth/oidc/login?popup=1`, 'oidc-login', 'width=520,height=640');
  if (!win) {
    window.location.href = `${API_BASE}/auth/oidc/login`;
    return;
  }
  const cleanup = () => { window.removeEventListener('message', onMessage); clearInterval(poll); };
  const onMessage = (event: MessageEvent) => {
    // ★ 只信任后端源：token 不能被任意源的窗口塞进来，也不能泄露给别的窗口。
    if (event.origin !== backendOrigin) return;
    const data = event.data as { type?: string; token?: string; message?: string } | null;
    if (data?.type === 'oidc-error') { oidcError.value = data.message || '企业登录失败'; return; }
    if (data?.type !== 'oidc-token' || !data.token) return;
    settled = true;
    cleanup();
    try { win.close(); } catch { /* ignore */ }
    setToken(data.token);
    window.location.reload();
  };
  window.addEventListener('message', onMessage);
  const poll = setInterval(() => {
    if (settled) { cleanup(); return; }
    if (win.closed) {
      cleanup();
      if (!settled) oidcError.value = '登录窗口已关闭，未完成授权';
    }
  }, 400);
}

function saveServerBase() {
  try {
    if (isCapacitor) {
      const v = setMobileApiBase(serverBase.value);
      ElMessage.success(v ? '已保存，即将刷新生效' : '已切回本机内嵌后端，即将刷新生效');
      setTimeout(() => window.location.reload(), 600);
      return;
    }
    const v = setServerBase(serverBase.value);
    ElMessage.success(v ? '已保存，即将刷新生效' : '已清除，即将刷新生效');
    setTimeout(() => window.location.reload(), 600);
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '地址格式不正确');
  }
}

/** 移动端一键恢复本机内嵌后端：清掉 mobile_api_base 并重载，回到免登录的本机模式 */
function restoreLocalBackend() {
  try {
    setMobileApiBase('');
    serverBase.value = '';
    ElMessage.success('已恢复本机内嵌后端，即将刷新生效');
    setTimeout(() => window.location.reload(), 300);
  } catch {
    ElMessage.error('恢复失败：本地存储不可用');
  }
}

/** 后端状态探测失败后重试；网络恢复后免登录形态直接回主页，登录形态刷新为正常表单。 */
async function retryConnection() {
  authStore.error = '';
  const ok = await authStore.fetchStatus();
  if (!ok) {
    authStore.error = '仍无法连接后端服务，请检查网络/后端地址，或刷新页面后重试';
    return;
  }
  if (!authStore.authRequired) {
    await router.replace('/chat');
    return;
  }
  ElMessage.success('后端服务已连接');
}

// 返回上一页；若无历史则回到聊天主页
function goBack() {
  if (window.history.length > 1) router.back();
  else router.replace('/chat');
}

function applyDemoAccount(key: string) {
  const account = demoAccounts.value.find((item) => item.key === key);
  if (!account) return;
  isLogin.value = true;
  step.value = 'account';
  selectedDemoKey.value = account.key;
  username.value = account.username;
  password.value = account.password;
  authStore.error = '';
}

const isLogin = ref(true);
const username = ref('');
const displayName = ref('');
const password = ref('');
const password2 = ref('');
const inviteCode = ref('');
const email = ref('');
const emailCode = ref('');
const phone = ref('');
const verifyMethod = ref<'email' | 'phone'>('email');
const sendingCode = ref(false);
const codeCountdown = ref(0);
let countdownTimer: ReturnType<typeof setInterval> | null = null;

function switchMode(login: boolean) {
  isLogin.value = login;
  if (!login) tenantSwitching.value = false;
  authStore.error = '';
}

function setVerifyMethod(method: 'email' | 'phone') {
  verifyMethod.value = method;
  authStore.error = '';
}

function startCodeCountdown(seconds: number) {
  if (countdownTimer) clearInterval(countdownTimer);
  codeCountdown.value = Math.max(1, Math.floor(seconds || 60));
  countdownTimer = setInterval(() => {
    codeCountdown.value -= 1;
    if (codeCountdown.value <= 0 && countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
      codeCountdown.value = 0;
    }
  }, 1000);
}

async function sendEmailCode() {
  authStore.error = '';
  const target = email.value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(target)) {
    authStore.error = '请输入正确的邮箱地址';
    return;
  }
  sendingCode.value = true;
  const r = await api.post<{ expiresInSec: number; retryAfterSec: number }>('/auth/send-email-code', { email: target });
  sendingCode.value = false;
  if ('error' in r) {
    authStore.error = r.error;
    return;
  }
  ElMessage.success('验证码已发送，请查收邮箱');
  startCodeCountdown(r.data?.retryAfterSec || 60);
}

onUnmounted(() => {
  if (countdownTimer) clearInterval(countdownTimer);
});

// ===== 首次登录强制改密（二段式：登录验证 → 设置密码）=====
const step = ref<'account' | 'changePwd'>('account');
const newPwd = ref('');
const newPwd2 = ref('');
const confirmPwdInput = ref<{ focus: () => void } | null>(null);
const changingPwd = ref(false);
const changePwdError = ref('');
function backToLogin() {
  // 返回第一步：清掉半程登录态，重新走登录
  authStore.logout();
  step.value = 'account';
  newPwd.value = '';
  newPwd2.value = '';
  changePwdError.value = '';
}
async function submitChangePwd() {
  changePwdError.value = '';
  if (newPwd.value.length < 6) { changePwdError.value = '新密码至少 6 位'; return; }
  if (newPwd.value !== newPwd2.value) { changePwdError.value = '两次输入的密码不一致'; return; }
  changingPwd.value = true;
  // 空密码账号跳过来不自动登录：用账号 + 新密码一次性设置，成功后才签发正式 token。
  const ok = authStore.loginPasswordUnset
    ? await authStore.setInitialPassword(authStore.user?.username || authStore.pendingSetupUsername, newPwd.value)
    : await (async () => {
        const r = await api.post('/auth/change-password', { newPassword: newPwd.value });
        if ('error' in r) { changePwdError.value = r.error; return false; }
        return true;
      })();
  changingPwd.value = false;
  if (!ok) {
    if (authStore.loginPasswordUnset) changePwdError.value = authStore.error || '设置密码失败';
    return;
  }
  ElMessage.success('密码已设置，欢迎回来');
  authStore.mustChangePassword = false;
  authStore.loginPasswordUnset = false;
  authStore.pendingPassword = '';
  // 同 submit：身份切换后整页重载，确保各 store 以已设密码的真实账号重新初始化。
  window.location.hash = '#/chat';
  window.location.reload();
}

async function submit() {
  // ★ 服务器地址草稿先落袋（2026-11-01）：API 基址在页面加载时确定，改了地址不保存
  //   就点登录会打到旧后端（看着像"账号密码错误"）。检测到差异 → 保存并刷新重进。
  const activeBase = isCapacitor ? getMobileApiBase() : getEffectiveServerBase();
  if (serverBase.value.trim().replace(/\/+$/, '') !== activeBase) {
    try {
      if (isCapacitor) setMobileApiBase(serverBase.value);
      else setServerBase(serverBase.value);
      ElMessage.success('服务器地址已切换，页面刷新后请再次登录');
      setTimeout(() => window.location.reload(), 600);
      return;
    } catch (e: any) {
      ElMessage.error(e?.message || '地址格式不正确');
      return;
    }
  }
  if (!isLogin.value) {
    authStore.error = '';
    if (username.value.trim().length < 3) {
      authStore.error = '登录账号至少 3 位';
      return;
    }
    if (!displayName.value.trim()) {
      authStore.error = '请输入用户名';
      return;
    }
    if (password.value.length < 6) {
      authStore.error = '密码至少 6 位';
      return;
    }
    if (password.value !== password2.value) {
      authStore.error = '两次输入的密码不一致';
      return;
    }
    if (verifyMethod.value === 'email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) {
        authStore.error = '请输入正确的邮箱地址';
        return;
      }
      if (!/^\d{6}$/.test(emailCode.value.trim())) {
        authStore.error = '请输入 6 位邮箱验证码';
        return;
      }
    } else if (!/^\+?\d{7,20}$/.test(phone.value.trim().replace(/[\s-]+/g, ''))) {
      authStore.error = '请输入正确的手机号';
      return;
    }
  }
  const ok = isLogin.value
    ? await authStore.login(username.value, password.value)
    : await authStore.register({
        username: username.value.trim(),
        displayName: displayName.value.trim(),
        password: password.value,
        method: verifyMethod.value,
        email: verifyMethod.value === 'email' ? email.value.trim() : undefined,
        code: verifyMethod.value === 'email' ? emailCode.value.trim() : undefined,
        phone: verifyMethod.value === 'phone' ? phone.value.trim() : undefined,
        inviteCode: inviteCode.value.trim() || undefined,
      });
  if (ok && authStore.mustChangePassword) {
    // 首次登录（默认管理员密码为空）：直接进设置密码页；
    // 登录时填的密码预填到「新密码」，用户只需再填一次确认密码。
    const prefill = authStore.loginPasswordUnset ? password.value : '';
    newPwd.value = prefill;
    newPwd2.value = '';
    changePwdError.value = '';
    password.value = '';
    step.value = 'changePwd';
    if (prefill) nextTick(() => confirmPwdInput.value?.focus());
    return;
  }
  if (ok) {
    // ★ 身份已切换 → 整页重载，让所有依赖登录身份的 store（会话/智能体/模型/技能/记忆…）
    //   以新账号重新初始化。此前内置登录只 `router.replace`（软导航，store 不重建），
    //   会停在「登录前按 guest 回环回落拉到的旧列表」上 → 用户报「登录了却看不到自己的数据」。
    //   与 OIDC 登录（setToken + window.location.reload）同口径。见 docs/开发启动规范.md §1。
    const redirect = typeof router.currentRoute.value.query.redirect === 'string'
      ? router.currentRoute.value.query.redirect
      : '/chat';
    window.location.hash = '#' + redirect;
    window.location.reload();
  }
}
</script>

<style scoped>
.auth-page {
  --auth-accent: var(--tenant-color, var(--color-primary, #2563eb));
  --auth-base: var(--skin-surface, var(--color-bg));
  --auth-ink: var(--skin-text, var(--color-text));
  --auth-ink-muted: var(--skin-text-secondary, var(--color-text-secondary));
  --auth-surface: var(--skin-surface-raised, var(--color-bg-elevated));
  --auth-accent-strong: color-mix(in srgb, var(--auth-accent) 84%, #0b1220 16%);
  --auth-on-accent: var(--skin-on-primary, #fff);
  --auth-line: color-mix(in srgb, var(--auth-ink) 15%, transparent);
  --auth-input-bg: color-mix(in srgb, var(--skin-input-bg, var(--auth-surface)) 50%, transparent);
  --auth-input-border: var(--skin-input-border, var(--auth-line));
  --auth-panel-bg: color-mix(in srgb, var(--auth-surface) 42%, transparent);
  --auth-scene:
    linear-gradient(120deg, transparent 18%, color-mix(in srgb, var(--auth-accent) 14%, transparent) 50%, transparent 80%),
    linear-gradient(180deg, color-mix(in srgb, var(--auth-base) 72%, transparent), transparent 52%, color-mix(in srgb, var(--auth-base) 70%, transparent)),
    repeating-linear-gradient(90deg, color-mix(in srgb, var(--auth-ink) 4%, transparent) 0 1px, transparent 1px 48px),
    repeating-linear-gradient(0deg, color-mix(in srgb, var(--auth-ink) 4%, transparent) 0 1px, transparent 1px 48px),
    var(--tenant-bg, var(--app-wallpaper, var(--auth-base))) center / cover no-repeat;
  display: flex; flex-direction: column; align-items: center; justify-content: flex-start;
  /* 整窗铺满，不再露出外层页面底色/灰边 */
  width: 100%; height: 100%; min-height: 100%;
  overflow-y: auto;
  padding: 0;
  position: relative;
  background: var(--auth-scene);
  color: var(--auth-ink);
  --el-color-primary: var(--auth-accent);
}
.auth-page::before {
  position: fixed;
  inset: 0;
  background:
    linear-gradient(90deg, transparent 18%, color-mix(in srgb, var(--auth-accent) 9%, transparent) 50%, transparent 82%),
    linear-gradient(0deg, transparent 20%, color-mix(in srgb, var(--auth-ink) 5%, transparent) 55%, transparent 82%);
  mask-image: linear-gradient(160deg, #000 0%, transparent 72%);
  -webkit-mask-image: linear-gradient(160deg, #000 0%, transparent 72%);
  content: '';
  pointer-events: none;
}
.auth-page::after {
  position: fixed;
  inset: auto -18% -26%;
  height: 54%;
  background:
    linear-gradient(90deg, transparent 18%, color-mix(in srgb, var(--auth-accent) 10%, transparent) 52%, transparent 82%);
  filter: blur(24px);
  content: '';
  pointer-events: none;
}
/* 返回按钮：固定在登录页左上角 */
.auth-back {
  position: absolute;
  top: 16px;
  left: 16px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border: none;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;
  border-radius: 8px;
  transition: background-color 0.18s ease, color 0.18s ease;
  z-index: 2;
}
.auth-back:hover {
  background: color-mix(in srgb, var(--auth-accent) 10%, transparent);
  color: var(--auth-ink);
}

.auth-card {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  flex: none;
  margin: auto 0;
  width: 100%; max-width: 440px;
  background: transparent;
  border: 0;
  border-radius: 0;
  padding: 34px 38px;
  box-shadow: none;
  animation: cardEnter 0.5s cubic-bezier(0.16, 1, 0.3, 1);
}
.auth-inner {
  width: 100%;
  margin: auto 0;
}
.auth-body { width: 100%; }

@media (max-width: 767px) {
  .auth-page { padding: 0; }
  .auth-card {
    max-width: none; border-radius: 0; padding: 58px 20px 28px;
    min-height: 100vh; min-height: 100dvh; box-shadow: none; border: none;
  }
  .auth-header { margin-bottom: 22px; }
  .auth-header h2 { font-size: 26px; }
  .auth-logo { width: 40px; height: 40px; margin-bottom: 10px; }
  .auth-logo img { width: 40px; height: 40px; }
}

/* 登录页输入/告警在深色场景里使用发光玻璃；只影响 auth-page 而不改全局皮肤。 */
.auth-page :deep(.el-input__wrapper) {
  border-radius: 10px;
  background: color-mix(in srgb, var(--auth-surface) 88%, transparent) !important;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--auth-ink) 16%, transparent) inset, 0 10px 28px color-mix(in srgb, var(--auth-base) 24%, transparent) !important;
  backdrop-filter: blur(18px) saturate(150%);
  -webkit-backdrop-filter: blur(18px) saturate(150%);
  transition: border-color .18s ease, box-shadow .18s ease, background-color .18s ease;
}
.auth-page :deep(.el-input__wrapper.is-focus) {
  background: color-mix(in srgb, var(--auth-surface) 92%, transparent);
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--auth-accent) 62%, transparent) inset,
    0 0 0 2px color-mix(in srgb, var(--auth-accent) 16%, transparent),
    0 12px 34px color-mix(in srgb, var(--auth-accent) 13%, transparent);
}
.auth-page :deep(.el-input__inner) {
  color: var(--auth-ink) !important;
  caret-color: var(--auth-accent);
}
.auth-page :deep(.el-input__inner::placeholder) { color: color-mix(in srgb, var(--auth-ink) 52%, transparent); }
.auth-page :deep(.el-input__inner::placeholder) { color: color-mix(in srgb, var(--auth-ink) 52%, transparent) !important; }
.auth-page :deep(.el-input__prefix),
.auth-page :deep(.el-input__suffix) { color: var(--auth-ink-muted); }
.auth-page :deep(.el-alert--error) {
  border: 0;
  border-radius: 11px;
  background: color-mix(in srgb, var(--color-danger) 18%, var(--auth-input-bg));
  color: var(--auth-ink);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
}

@keyframes cardEnter {
  from { opacity: 0; transform: translateY(24px) scale(0.96); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

.auth-header { text-align: center; margin-bottom: 26px; }

.tenant-brand-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 20px;
  padding: 9px 10px 9px 12px;
  border: 1px solid var(--auth-input-border);
  border-radius: 11px;
  background: var(--auth-panel-bg);
  text-align: left;
}
.tenant-brand-line > div { min-width: 0; }
.tenant-brand-line strong { display: block; }
.tenant-brand-line strong {
  overflow: hidden;
  color: var(--auth-ink);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tenant-switch-btn {
  flex: none;
  min-height: 32px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  background: color-mix(in srgb, var(--auth-accent) 12%, transparent);
  color: var(--auth-ink-muted);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.tenant-select { width: 100%; }
.tenant-option { display: flex; align-items: center; width: 100%; }

.auth-logo {
  width: 44px; height: 44px;
  display: inline-flex; align-items: center; justify-content: center;
  margin: 0 auto 12px;
  filter: drop-shadow(0 0 12px color-mix(in srgb, var(--auth-accent) 24%, transparent));
}
.auth-logo img {
  width: 44px; height: 44px;
  object-fit: contain;
  display: block;
}
.demo-login-picker {
  width: 100%;
  max-width: 360px;
  margin: 0 auto 18px;
}
.demo-login-label {
  display: block;
  margin-bottom: 6px;
  color: var(--auth-ink);
  font-size: 13px;
  font-weight: 600;
}

.auth-header h2 {
  font-size: 27px;
  font-weight: 750;
  margin: 0 0 8px;
  color: var(--auth-ink);
  letter-spacing: 0;
}
.auth-header p { font-size: 14px; color: var(--auth-ink-muted); margin: 0; }

.auth-form {
  width: 100%;
  margin: 0 auto 8px;
}
.auth-form:not(.is-register) { max-width: 360px; }
.auth-form.is-register { max-width: 410px; }
.auth-page :deep(.el-form-item) { margin-bottom: 18px; }
.auth-page :deep(.el-form-item__label) {
  width: 100%;
  justify-content: flex-start;
  margin-bottom: 6px;
  color: var(--auth-ink);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
}
.auth-page :deep(.el-form-item__content) { width: 100%; }

.auth-form.is-register {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 12px;
}
.auth-form.is-register > :deep(.el-form-item),
.auth-form.is-register > .verify-switch,
.auth-form.is-register > :deep(.el-alert) {
  grid-column: 1 / -1;
}
.auth-form.is-register > :deep(.auth-field--half) {
  grid-column: span 1;
}
.auth-form.is-register > :deep(.el-form-item) { margin-bottom: 12px; }
.auth-form.is-register > .auth-field--half :deep(.el-form-item__label) { font-size: 12.5px; }
.auth-card.is-register { padding-top: 34px; padding-bottom: 34px; }
.auth-card.is-register .auth-mode-switch { margin-bottom: 14px; }

.auth-mode-switch,
.verify-switch {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  margin-bottom: 18px;
  border-radius: 12px;
  background: var(--auth-panel-bg);
  box-shadow: 0 0 0 1px var(--auth-input-border) inset;
}

.auth-mode-switch button,
.verify-switch button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 36px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--auth-ink-muted);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.auth-mode-switch button.active,
.verify-switch button.active {
  background: color-mix(in srgb, var(--auth-accent) 16%, var(--auth-panel-bg));
  color: var(--auth-ink);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--auth-accent) 28%, transparent) inset;
}

.auth-mode-switch {
  gap: 0;
  padding: 0;
  margin-bottom: 16px;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  border-bottom: 1px solid var(--auth-line);
}
.auth-mode-switch button {
  min-height: 38px;
  border-radius: 8px 8px 0 0;
  background: transparent;
  color: var(--auth-ink-muted);
  position: relative;
}
.auth-mode-switch button:hover { color: var(--auth-ink); }
.auth-mode-switch button.active {
  background: color-mix(in srgb, var(--auth-accent) 8%, transparent);
  color: var(--auth-ink);
  box-shadow: none;
}
.auth-mode-switch button.active::after {
  content: '';
  position: absolute;
  left: 22%;
  right: 22%;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: var(--auth-accent);
}

.verify-switch {
  margin-bottom: 14px;
  padding: 3px;
  border: 0;
  border-radius: 10px;
  background: color-mix(in srgb, var(--auth-surface) 42%, transparent);
  box-shadow: 0 0 0 1px var(--auth-line) inset;
}
.verify-switch button {
  min-height: 34px;
  border-radius: 7px;
}
.verify-switch button.active {
  background: color-mix(in srgb, var(--auth-accent) 12%, var(--auth-surface));
  color: var(--auth-ink);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--auth-accent) 22%, transparent) inset;
}

.code-row {
  display: flex;
  width: 100%;
  gap: 8px;
}

.code-row :deep(.el-input) { min-width: 0; }
.code-btn { flex: none; min-width: 104px; padding-inline: 12px; }

.submit-btn {
  width: 100%; height: 44px;
  /* !important：覆盖 App.vue 全局 .el-button:not(--primary) 透明背景规则（优先级 0,6,0）
     及 Element Plus --primary 默认实色背景，确保品牌渐变可见 */
  border-color: transparent !important;
  background: linear-gradient(120deg, var(--color-primary, var(--auth-accent)), var(--auth-accent-strong)) !important;
  color: var(--auth-on-accent) !important;
  font-weight: 600; font-size: 15px;
  border-radius: 12px;
  box-shadow: 0 12px 34px color-mix(in srgb, var(--auth-accent) 20%, transparent);
  transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.submit-btn:hover { filter: brightness(1.08); }

.auth-footer {
  text-align: center; font-size: 13px; color: var(--color-text-secondary);
  color: var(--auth-ink-muted);
}

/* ===== 二段式：第二步「设置新密码」 ===== */
/* 步骤指示条：登录验证 ✓ —— 设置密码 */
.step-indicator {
  display: flex; align-items: center; justify-content: center;
  gap: 10px; margin: -8px 0 20px;
}
.step-item {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 12.5px; color: var(--auth-ink-muted);
}
.step-dot {
  width: 20px; height: 20px; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; font-style: normal; font-weight: 600;
  background: var(--auth-panel-bg); color: var(--auth-ink-muted);
}
.step-item.done { color: var(--el-color-success); }
.step-item.done .step-dot { background: var(--el-color-success); color: #fff; }
.step-item.active { color: var(--el-color-primary); font-weight: 600; }
.step-item.active .step-dot { background: var(--el-color-primary); color: #fff; }
.step-bar {
  width: 42px; height: 2px; border-radius: 1px;
  background: linear-gradient(90deg, var(--el-color-success), var(--el-color-primary));
}
/* 已登录账号徽标：让用户明确知道在给哪个账号设密码 */
.account-chip {
  display: inline-flex; align-items: center; gap: 7px;
  align-self: center; margin-bottom: 16px;
  padding: 5px 14px; border-radius: 999px;
  background: color-mix(in srgb, var(--auth-accent) 12%, transparent);
  color: var(--auth-ink); font-size: 13px; font-weight: 600;
}
.chip-tag {
  font-size: 11px; font-weight: 500; padding: 1px 8px; border-radius: 999px;
  background: color-mix(in srgb, var(--color-warning) 14%, transparent);
  color: var(--auth-ink-muted);
}
.change-form { gap: 2px; }
.change-form .el-form-item { margin-bottom: 16px; }
.pwd-tip {
  font-size: 12px; color: var(--auth-ink-muted);
  text-align: center; margin: 0 0 14px;
}
.back-login-link { align-self: center; color: var(--auth-ink-muted); }

.toggle-link {
  position: relative; font-weight: 600; padding: 0;
}
.toggle-link::after {
  content: ''; position: absolute; bottom: 0; left: 0; width: 0; height: 1.5px;
  background: var(--auth-accent); transition: width 0.25s ease;
}
.toggle-link:hover::after { width: 100%; }

.server-field { margin-top: 16px; }
.server-row { display: flex; gap: 8px; }
.retry-connection-row { margin: -8px 0 12px; text-align: center; }

/* Form transitions */
.form-expand-enter-active { transition: all 0.3s ease; }
.form-expand-leave-active { transition: all 0.2s ease; }
.form-expand-enter-from { opacity: 0; transform: translateY(-8px); max-height: 0; }
.form-expand-leave-to { opacity: 0; transform: translateY(-8px); max-height: 0; }
.form-expand-enter-to, .form-expand-leave-from { max-height: 60px; }

.form-fade-enter-active { transition: all 0.25s ease; }
.form-fade-leave-active { transition: all 0.15s ease; }
.form-fade-enter-from, .form-fade-leave-to { opacity: 0; transform: translateY(-4px); }

</style>

<style>
/* 桌面登录小窗同样整窗铺满，不保留页面外边距和卡片边界。 */
html.yz-auth-window-compact .auth-page {
  padding: 0;
  overflow: hidden;
  background: var(--auth-scene);
}
html.yz-auth-window-compact .auth-page::before { display: none; }
html.yz-auth-window-compact .auth-page .auth-card {
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: 100%;
  min-height: 0;
  margin: 0;
  padding: 34px 28px;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  overflow-y: auto;
  scrollbar-width: none;
  overscroll-behavior: contain;
}
html.yz-auth-window-compact .auth-page .auth-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  margin: 0;
}
html.yz-auth-window-compact .auth-page .auth-body {
  display: flex;
  flex: 1 1 0;
  min-height: 0;
  flex-direction: column;
  justify-content: center;
}
html.yz-auth-window-compact .auth-page .auth-card.is-register { padding: 34px 28px; }
html.yz-auth-window-compact .auth-page .auth-card::-webkit-scrollbar {
  width: 0;
  height: 0;
}
html.yz-auth-window-compact .auth-page .auth-header .auth-logo,
html.yz-auth-window-compact .auth-page .auth-header h2,
html.yz-auth-window-compact .auth-page .auth-header p {
  display: none;
}
html.yz-auth-window-compact .auth-page .auth-header { margin-bottom: 0; }

/* 皮肤模式下登录页走自己的壁纸场景；标题栏保持透明，避免截出一块浅色顶条。 */
html[data-skin="on"] .auth-page {
  background: var(--auth-scene) !important;
}
html[data-skin="on"] .title-bar.is-auth {
  background: transparent !important;
  border-bottom: 0 !important;
}

/* 皮肤会按 74% 主色混出灰蒙按钮；登录主按钮改回直接吃皮肤主色。 */
html[data-skin="on"] .auth-page .submit-btn {
  background-image: none !important;
  background-color: var(--color-primary) !important;
  border-color: transparent !important;
  color: var(--skin-btn-text, #fff) !important;
  box-shadow: 0 10px 28px color-mix(in srgb, var(--color-primary) 22%, transparent) !important;
}
</style>

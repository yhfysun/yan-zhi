<template>
  <div class="mow-card">
    <div class="mow-head">
      <div>
        <div class="mow-title">选择一种方式接入大模型</div>
        <div class="mow-sub">按本机实际状态推荐，最后扫码或登录一次即可</div>
      </div>
      <div class="mow-steps">
        <span class="mow-step" :class="{ active: step === 1, done: step > 1 }"><b>1</b>选方式</span>
        <span class="mow-step-line"></span>
        <span class="mow-step" :class="{ active: step === 2, done: step > 2 }"><b>2</b>接入 / 登录</span>
        <span class="mow-step-line"></span>
        <span class="mow-step" :class="{ active: step === 3 }"><b>3</b>设为默认</span>
      </div>
    </div>

    <div class="mow-grid">
      <!-- 左侧：接入方式列表，头部固定、列表独立滚动 -->
      <aside class="mow-methods">
        <div class="mow-methods-head"><span>接入方式</span><small>5 种 · 实时预检</small></div>
        <div class="mow-methods-list">
          <button
            v-for="ch in orderedChannels"
            :key="ch"
            type="button"
            class="mow-method"
            :class="{ active: active === ch }"
            @click="setChannel(ch)"
          >
            <span class="mow-m-icon">{{ channelIcon(ch) }}</span>
            <span class="mow-m-body">
              <span class="mow-m-name">{{ channelLabel(ch) }}<span v-if="ch === 'quick' && isRecommended(ch)" class="mow-badge rec">推荐</span></span>
              <span class="mow-m-note">{{ channelNote(ch) }}</span>
            </span>
            <span class="mow-badge" :class="channelBadge(ch).kind">{{ channelBadge(ch).text }}</span>
          </button>
        </div>
        <div class="mow-methods-foot">不调用大模型 · 凭据仅加密存本机服务端</div>
      </aside>

      <!-- 右侧：分步面板 -->
      <section class="mow-pane">
        <div v-if="errorText || preflightError || reason" class="mow-inline-error">{{ errorText || preflightError || reason }}</div>

        <!-- ① 一键登录：复用 SubscriptionProvidersDialog 既有能力 -->
        <template v-if="active === 'quick'">
          <div class="mow-pane-title">选一个已登录的客户端，直接导入</div>
          <div class="mow-pane-sub">只读本机客户端自己的登录文件，或打开官方授权页人工登录；不碰密码、不绕过验证码。</div>
          <div class="mow-content">
            <div class="mow-options">
              <button
                v-for="item in quickOptions"
                :key="item.key"
                type="button"
                class="mow-option"
                :class="{ selected: quickChoice === item.key, disabled: item.disabled }"
                :disabled="item.disabled"
                @click="quickChoice = item.key"
              >
                <div class="mow-opt-head">
                  <span class="mow-opt-mark" :style="{ background: item.color }">{{ item.tag }}</span>
                  <span class="mow-opt-name">{{ item.name }}</span>
                  <span class="mow-badge" :class="item.badgeKind">{{ item.badge }}</span>
                </div>
                <div class="mow-opt-desc">{{ item.desc }}</div>
              </button>
            </div>
            <div v-if="preflight?.tencentLocal.found" class="mow-state good">
              <div class="mow-state-icon">✓</div>
              <div>
                <div class="mow-state-title">本机已检测到腾讯系登录态：{{ preflight.tencentLocal.account }}</div>
                <div class="mow-state-desc">无需填写 API Key，导入后自动同步模型目录与额度。</div>
              </div>
            </div>
            <div v-else-if="preflight?.tencentLocal.encrypted" class="mow-state warn">
              <div class="mow-state-icon">!</div>
              <div>
                <div class="mow-state-title">本机 WorkBuddy 登录态已加密，改用官方授权登录</div>
                <div class="mow-state-desc">{{ preflight.tencentLocal.reason }}</div>
              </div>
            </div>
          </div>
          <div class="mow-actions">
            <button type="button" class="mow-btn ghost" @click="showSubscriptionProviders = true">更多订阅渠道</button>
            <button type="button" class="mow-btn primary" :disabled="busy || traeWaiting" @click="runQuick">
              {{ busy || traeWaiting ? '正在接入…' : (quickChoice === 'codex' ? '打开 Codex 登录' : '导入并同步模型') }}
            </button>
          </div>
          <div v-if="traeWaiting" class="mow-polling"><span class="mow-dot"></span>等待 Trae 官方授权页完成（127.0.0.1:1458 回调）</div>
        </template>

        <!-- ② 免费 Token：6 家官方免费 API + 主线省钱账 -->
        <template v-else-if="active === 'free'">
          <div class="mow-pane-title">先薅官方免费 Token，零成本开始</div>
          <div class="mow-pane-sub">官方免费渠道 · 一键写入模型池并计入省钱账 · 额度以官网为准</div>
          <div class="mow-content">
            <div class="mow-savings">
              <div>
                <div class="mow-savings-label">本月已省（按刊例价折算）</div>
                <div class="mow-savings-num">¥ {{ savings.savedCny.toFixed(2) }}</div>
              </div>
              <div class="mow-savings-meta">
                免费调用 {{ savings.calls }} 次 · 覆盖 {{ savings.byPlatform.length }} 个渠道<br>
                <button type="button" class="mow-link" @click="emit('open-free-center')">打开免费 Token 中心 →</button>
              </div>
            </div>
            <div class="mow-options">
              <button
                v-for="p in freePresets"
                :key="p.key"
                type="button"
                class="mow-option"
                :class="{ selected: selectedPresetKey === p.key }"
                @click="pickPreset(p)"
              >
                <div class="mow-opt-head">
                  <span class="mow-opt-mark" :style="{ background: p.brandColor }">{{ p.iconText }}</span>
                  <span class="mow-opt-name">{{ p.name }}</span>
                  <span class="mow-badge free">免费</span>
                </div>
                <div class="mow-opt-desc">{{ p.freeTier?.note }}</div>
              </button>
            </div>
            <div v-if="selectedPreset" class="mow-form">
              <div class="mow-field">
                <label>API Key（{{ selectedPreset.name }}）</label>
                <div class="mow-input-row">
                  <input
                    v-model="apiKey"
                    class="mow-input"
                    type="password"
                    autocomplete="new-password"
                    placeholder="粘贴控制台创建的 Key"
                    name="yz-platform-api-key"
                  />
                  <a v-if="selectedPreset.keyUrl" :href="selectedPreset.keyUrl" target="_blank" rel="noopener noreferrer" class="mow-btn sm">去官网领取 ↗</a>
                </div>
              </div>
              <div class="mow-hint">{{ selectedPreset.freeTier?.verifiedAt }} 核验 · {{ savings.disclaimer }}</div>
            </div>
          </div>
          <div class="mow-actions">
            <button type="button" class="mow-btn ghost" @click="emit('open-free-center')">签到 / 网页版额度</button>
            <button type="button" class="mow-btn primary" :disabled="busy || !selectedPreset || !apiKey.trim()" @click="runApiConnect(true)">
              {{ busy ? '正在接入…' : '一键接入并设为默认' }}
            </button>
          </div>
        </template>

        <!-- ③ API Token 直连 -->
        <template v-else-if="active === 'api'">
          <div class="mow-pane-title">{{ apiStep === 1 ? '选厂商，或填自定义兼容端点' : '填入 API Key，测试连接后即完成' }}</div>
          <div class="mow-pane-sub">协议与 Base URL 按厂商文档自动预填；不需要手抄地址。</div>
          <div class="mow-content">
            <template v-if="apiStep === 1">
              <div class="mow-options">
                <button
                  v-for="p in apiPresets"
                  :key="p.key"
                  type="button"
                  class="mow-option"
                  :class="{ selected: selectedPresetKey === p.key }"
                  @click="pickPreset(p)"
                >
                  <div class="mow-opt-head">
                    <span class="mow-opt-mark" :style="{ background: p.brandColor }">{{ p.iconText }}</span>
                    <span class="mow-opt-name">{{ p.name }}</span>
                    <span v-if="p.freeTier" class="mow-badge free">免费</span>
                  </div>
                  <div class="mow-opt-desc mow-mono">{{ p.baseUrl || '中转站 / 私有部署 / 任意兼容端点' }}</div>
                </button>
              </div>
              <div class="mow-toggle">
                <button type="button" class="mow-link" @click="showManual = !showManual">
                  {{ showManual ? '收起完整表单' : '高级：手动填写完整表单' }}
                </button>
              </div>
              <PlatformConfigCard
                v-if="showManual"
                mode="create"
                @saved="onManualSaved"
              />
            </template>
            <template v-else>
              <div class="mow-form">
                <div class="mow-field">
                  <label>API Key</label>
                  <div class="mow-input-row">
                    <input
                      v-model="apiKey"
                      class="mow-input"
                      type="password"
                      autocomplete="new-password"
                      placeholder="sk-..."
                      name="yz-platform-api-key"
                    />
                    <a v-if="selectedPreset?.keyUrl" :href="selectedPreset.keyUrl" target="_blank" rel="noopener noreferrer" class="mow-btn sm">去官网获取 ↗</a>
                  </div>
                </div>
                <div class="mow-field">
                  <label>协议 / 地址（已按厂商文档预填）</label>
                  <input v-model="apiUrl" class="mow-input" :readonly="!!selectedPreset && !selectedPreset.key.startsWith('custom')" />
                </div>
                <div class="mow-hint">密钥只写入本机服务端加密存储，不进入对话上下文与日志。</div>
              </div>
              <div v-if="testResult" class="mow-state" :class="testResult.ok ? 'good' : 'err'">
                <div class="mow-state-icon">{{ testResult.ok ? '✓' : '!' }}</div>
                <div>
                  <div class="mow-state-title">{{ testResult.ok ? '连通性正常' : '测试连接失败' }}</div>
                  <div class="mow-state-desc">{{ testResult.msg }}</div>
                </div>
              </div>
            </template>
          </div>
          <div class="mow-actions">
            <button v-if="apiStep === 2" type="button" class="mow-btn ghost" @click="apiStep = 1">返回选厂商</button>
            <span v-else class="mow-hint" style="margin:0">协议与地址自动预填，不需要手抄</span>
            <button
              v-if="apiStep === 1"
              type="button"
              class="mow-btn primary"
              :disabled="!selectedPreset"
              @click="apiStep = 2"
            >下一步：填 Token</button>
            <button
              v-else
              type="button"
              class="mow-btn primary"
              :disabled="busy || !apiKey.trim() || !apiUrl.trim()"
              @click="runApiConnect(false)"
            >{{ busy ? '正在接入…' : '测试连接并设为默认' }}</button>
          </div>
        </template>

        <!-- ④ 网页版登录：复用 WebSessionPlatformDialog -->
        <template v-else-if="active === 'web'">
          <div class="mow-pane-title">选一个网页版，扫码登录一次</div>
          <div class="mow-pane-sub">登录后 Cookie 持久化在本机；仅网页连接器使用，按日 / 时额度扣减，不进普通模型池。</div>
          <div class="mow-content">
            <div class="mow-options">
              <button
                v-for="p in webPresets"
                :key="p.key"
                type="button"
                class="mow-option"
                :class="{ selected: webChoice === p.key }"
                @click="webChoice = p.key"
              >
                <div class="mow-opt-head">
                  <span class="mow-opt-mark" :style="{ background: p.brandColor }">{{ p.iconText }}</span>
                  <span class="mow-opt-name">{{ p.name }}</span>
                </div>
                <div class="mow-opt-desc">扫码 / 验证码由本人完成，不自动化绕过验证</div>
              </button>
            </div>
            <div v-if="webPlatforms.length" class="mow-state good">
              <div class="mow-state-icon">✓</div>
              <div>
                <div class="mow-state-title">已绑定 {{ webPlatforms.length }} 个网页会话平台</div>
                <div class="mow-state-desc">{{ webPlatforms.map((p) => p.name).join(' · ') }}</div>
              </div>
            </div>
          </div>
          <div class="mow-actions">
            <button type="button" class="mow-btn ghost" @click="setChannel('free')">改用免费 API</button>
            <button type="button" class="mow-btn primary" :disabled="!webPreset" @click="showWebDialog = true">打开登录配置</button>
          </div>
        </template>

        <!-- ⑤ 本地模型：复用 ensure-local 与本地模型商城 -->
        <template v-else>
          <div class="mow-pane-title">本地模型：离线可用，零 Token</div>
          <div class="mow-pane-sub">通过本机 Ollama 运行，不依赖网络与账号。</div>
          <div class="mow-content">
            <div class="mow-state" :class="ollamaAvailable ? 'good' : 'warn'">
              <div class="mow-state-icon">{{ ollamaAvailable ? '✓' : '!' }}</div>
              <div>
                <div class="mow-state-title">
                  {{ ollamaAvailable ? '已检测到本机 Ollama · http://127.0.0.1:11434' : '未检测到本机 Ollama' }}
                </div>
                <div class="mow-state-desc">
                  {{ ollamaAvailable
                    ? (ollamaModels.length ? `已拉取 ${ollamaModels.length} 个模型：${ollamaModels.slice(0, 4).join(' · ')}` : '可直接一键接入并到商城拉取轻量模型。')
                    : '到 ollama.com/download 安装（Windows 安装后自动后台运行），完成后点「重新检测」。' }}
                </div>
              </div>
            </div>
          </div>
          <div class="mow-actions">
            <button type="button" class="mow-btn ghost" @click="loadPreflight">重新检测</button>
            <button type="button" class="mow-btn" @click="showLocalMarket = true">本地模型商城</button>
            <button type="button" class="mow-btn primary" :disabled="busy || !ollamaAvailable" @click="runLocalConnect">
              {{ busy ? '正在接入…' : '一键接入 Ollama' }}
            </button>
          </div>
        </template>

        <!-- 完成态 -->
        <div v-if="doneText" class="mow-done">
          <span class="mow-done-check">✓</span>
          <span>{{ doneText }}</span>
          <button type="button" class="mow-btn primary sm" @click="emit('resend')">继续发送刚才的消息</button>
        </div>
      </section>
    </div>

    <!-- 复用既有对话框，保持单一实现出口 -->
    <SubscriptionProvidersDialog
      v-model="showSubscriptionProviders"
      @open-codex="showCodexDialog = true"
      @saved="onSubSaved"
    />
    <SubscriptionPlatformDialog
      v-model="showCodexDialog"
      :platform-id="codexPlatformId"
      @saved="onSubSaved"
    />
    <WebSessionPlatformDialog
      v-model="showWebDialog"
      :preset="webPreset"
      @saved="onSubSaved"
    />
    <LocalModelMarket v-model="showLocalMarket" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  MODEL_PROVIDER_PRESETS,
  type ModelProviderPreset,
  type Platform,
  type Protocol,
} from '@yan-zhi/shared';
import { api } from '../../api/client';
import { usePlatformStore } from '../../stores';
import PlatformConfigCard from '../PlatformConfigCard.vue';
import SubscriptionProvidersDialog from '../SubscriptionProvidersDialog.vue';
import SubscriptionPlatformDialog from '../SubscriptionPlatformDialog.vue';
import WebSessionPlatformDialog from '../WebSessionPlatformDialog.vue';
import LocalModelMarket from '../LocalModelMarket.vue';

type Channel = 'quick' | 'free' | 'api' | 'web' | 'local';

interface Preflight {
  tencentLocal: { found: boolean; encrypted?: boolean; reason?: string; account?: string; expiresAt?: number; nearExpiry?: boolean };
  ollama: { available: boolean; models: string[] };
  subscriptionProviders: Array<{ presetKey: string; displayName: string; configured: boolean; enabled: boolean; isTencent: boolean }>;
  platforms: Array<{ id: string; name: string; protocol: string; status: string; llmEnabled: boolean; presetKey: string | null; modelCount: number }>;
  freeTierSavings: { calls: number; totalTokens: number; savedCny: number; unpricedCalls: number; byPlatform: Array<{ presetKey: string; platformName: string; calls: number; savedCny: number }>; disclaimer: string };
  recommended: Channel[];
}

const props = withDefaults(defineProps<{
  mode?: 'create' | 'edit';
  platform?: Platform;
  reason?: string;
  initialChannel?: Channel;
}>(), { mode: 'create', initialChannel: 'quick' });

const emit = defineEmits<{
  saved: [payload: { platformId: string; modelId?: string }];
  resend: [];
  'open-free-center': [];
}>();

const platformStore = usePlatformStore();
const DEFAULT_ORDER: Channel[] = ['quick', 'free', 'api', 'web', 'local'];

const preflight = ref<Preflight | null>(null);
const preflightError = ref('');
const active = ref<Channel>('quick');
const step = ref(1);
const busy = ref(false);
const errorText = ref('');
const doneText = ref('');
const savings = ref<Preflight['freeTierSavings']>({
  calls: 0, totalTokens: 0, savedCny: 0, unpricedCalls: 0, byPlatform: [], disclaimer: '',
});

const quickChoice = ref<'workbuddy' | 'codebuddy' | 'trae' | 'codex'>('trae');
const traeWaiting = ref(false);
const showSubscriptionProviders = ref(false);
const showCodexDialog = ref(false);
const codexPlatformId = ref('');
const showWebDialog = ref(false);
const showLocalMarket = ref(false);

const selectedPresetKey = ref('');
const apiKey = ref('');
const apiUrl = ref('');
const apiStep = ref(1);
const testResult = ref<{ ok: boolean; msg: string } | null>(null);
const showManual = ref(false);
const webChoice = ref('');

const orderedChannels = computed(() => preflight.value?.recommended?.length ? preflight.value.recommended : DEFAULT_ORDER);
const freePresets = computed(() => MODEL_PROVIDER_PRESETS.filter((p) => !!p.freeTier));
const apiPresets = computed(() => MODEL_PROVIDER_PRESETS.filter((p) => !p.webSessionDefaults));
const webPresets = computed(() => MODEL_PROVIDER_PRESETS.filter((p) => !!p.webSessionDefaults));
const selectedPreset = computed(() => MODEL_PROVIDER_PRESETS.find((p) => p.key === selectedPresetKey.value) || null);
const webPreset = computed(() => webPresets.value.find((p) => p.key === webChoice.value) || null);
const ollamaAvailable = computed(() => !!preflight.value?.ollama.available);
const ollamaModels = computed(() => preflight.value?.ollama.models || []);
const webPlatforms = computed(() => (preflight.value?.platforms || []).filter((p) => p.protocol === 'web-session'));
const quickOptions = computed(() => {
  const localFound = !!preflight.value?.tencentLocal.found;
  const localEncrypted = !!preflight.value?.tencentLocal.encrypted;
  const localDesc = localFound
    ? '检测到本机登录态，只读导入，约 30 秒'
    : (localEncrypted ? '打开官方登录页授权一次，自动同步模型与额度' : '读本机客户端登录态，或官方授权登录');
  const localBadge = localFound ? '已检出' : (localEncrypted ? '可授权' : '需登录');
  const configured = (key: string) => preflight.value?.subscriptionProviders.some((p) => p.presetKey === key && p.configured);
  return [
    { key: 'workbuddy' as const, name: 'WorkBuddy', tag: 'W', color: '#0ea5e9',
      desc: localDesc,
      badge: localFound || configured('workbuddy-subscription') ? '已检出' : localBadge,
      badgeKind: localFound || configured('workbuddy-subscription') ? 'ready' : 'free',
      disabled: false },
    { key: 'codebuddy' as const, name: 'CodeBuddy', tag: 'C', color: '#2563eb',
      desc: localDesc,
      badge: localFound || configured('codebuddy-subscription') ? '已检出' : localBadge,
      badgeKind: localFound || configured('codebuddy-subscription') ? 'ready' : 'free',
      disabled: false },
    { key: 'trae' as const, name: 'Trae CN', tag: 'T', color: '#7c3aed',
      desc: '打开官方授权页人工扫码，附每日签到积分', badge: '可授权', badgeKind: 'free', disabled: false },
    { key: 'codex' as const, name: 'ChatGPT 订阅', tag: 'X', color: '#111827',
      desc: 'OAuth 登录 · 账号池 · Responses 流', badge: '需登录', badgeKind: 'need', disabled: false },
  ];
});

function channelLabel(ch: Channel): string {
  return { quick: '一键登录', free: '免费 Token', api: 'API Token 直连', web: '网页版登录', local: '本地模型' }[ch];
}
function channelIcon(ch: Channel): string {
  return { quick: '一', free: '免', api: 'K', web: '网', local: '本' }[ch];
}
function channelNote(ch: Channel): string {
  return {
    quick: 'WorkBuddy / CodeBuddy / Trae',
    free: '官方免费 API · 省钱账',
    api: '厂商预设 / 兼容端点',
    web: '豆包 / 千问 / ChatGPT / Claude',
    local: 'Ollama · 离线零 Token',
  }[ch];
}
function isRecommended(ch: Channel): boolean {
  return orderedChannels.value[0] === ch;
}
function channelBadge(ch: Channel): { text: string; kind: string } {
  if (ch === 'quick') {
    if (preflight.value?.tencentLocal.found) return { text: '已检出', kind: 'ready' };
    if (preflight.value?.tencentLocal.encrypted) return { text: '可授权', kind: 'free' };
    return { text: '需登录', kind: 'need' };
  }
  if (ch === 'free') return { text: '免费', kind: 'free' };
  if (ch === 'api') return { text: '3 步', kind: 'need' };
  if (ch === 'web') return { text: '扫码', kind: 'need' };
  return ollamaAvailable.value ? { text: '已就绪', kind: 'ready' } : { text: '未安装', kind: 'need' };
}

function setChannel(ch: Channel) {
  active.value = ch;
  errorText.value = '';
  doneText.value = '';
  step.value = 1;
  testResult.value = null;
  apiStep.value = 1;
  showManual.value = false;
}

function pickPreset(p: ModelProviderPreset) {
  selectedPresetKey.value = p.key;
  apiUrl.value = p.baseUrl;
  testResult.value = null;
}

async function loadPreflight() {
  preflightError.value = '';
  const r = await api.get<Preflight>('/model-onboarding/preflight').catch((e: any) => ({ error: e?.message || '预检失败' })) as any;
  if ('error' in r || !r?.data) {
    preflightError.value = r?.error || '无法读取本机预检状态';
    return;
  }
  preflight.value = r.data;
  savings.value = r.data.freeTierSavings || savings.value;
  // 省钱账单独刷新，确保与主线只读路由同口径
  const s = await api.get<Preflight['freeTierSavings']>('/cost-budget/free-tier-savings').catch(() => null) as any;
  if (s && 'data' in s && s.data) savings.value = s.data;
  if (!selectedPresetKey.value) pickPreset(freePresets.value[0]);
}

function formatError(e: any): string {
  const raw = String(e?.message || e || '未知错误');
  if (/PASSWORD_CHANGE_REQUIRED|首次登录请先修改密码/.test(raw)) return '首次登录请先设置管理员密码，完成后即可接入模型。';
  if (/LOCAL_AUTH_ENCRYPTED|登录态已加密/.test(raw)) return raw;
  if (/401|invalid_api_key|unauthorized/i.test(raw)) return '密钥无效或已过期，请重新填写 Key，或改用本机登录 / 免费渠道。';
  if (/403|insufficient_quota|余额不足|额度/i.test(raw)) return '额度已用尽或 Key 无权限，可改用免费 Token 或本地模型。';
  if (/429|rate limit/i.test(raw)) return '上游限频，稍后重试；免费源已支持按重置时间错峰调度。';
  return raw;
}

async function finishWithPlatform(platformId: string, label: string) {
  await platformStore.loadPlatforms();
  await platformStore.fetchRemoteModels(platformId).catch(() => undefined);
  await platformStore.loadModels(platformId).catch(() => undefined);
  const model = platformStore.models.find(
    (m) => m.platformId === platformId && m.enabled && (m.type === 'llm' || m.type === ('chat' as any)),
  );
  step.value = 3;
  doneText.value = model
    ? `${label} 已接入，已选中默认模型，可继续刚才的对话`
    : `${label} 已接入，请到模型页选择具体模型`;
  emit('saved', { platformId, modelId: model?.id });
}

async function runQuick() {
  errorText.value = '';
  busy.value = true;
  try {
    if (quickChoice.value === 'workbuddy' || quickChoice.value === 'codebuddy') {
      const platform = quickChoice.value;
      const label = platform === 'workbuddy' ? 'WorkBuddy' : 'CodeBuddy';
      // 新版客户端登录态静态加密：不解密本机文件，改走腾讯官方设备码授权（用户在浏览器登录一次）
      if (preflight.value?.tencentLocal.encrypted && !preflight.value?.tencentLocal.found) {
        const start = await api.post<{ attemptId: string; authUrl: string }>(
          '/subscriptions/generic/tencent/auth/start',
          { platform },
        ) as any;
        if ('error' in start) { errorText.value = formatError(start.error); return; }
        window.open(start.data.authUrl, '_blank', 'noopener,noreferrer');
        traeWaiting.value = true;
        for (let i = 0; i < 40; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          const poll = await api.get<{ status: string; error?: string; platformId?: string }>(
            `/subscriptions/generic/tencent/auth/${start.data.attemptId}`,
          ) as any;
          if ('error' in poll) { errorText.value = formatError(poll.error); return; }
          if (poll.data.status === 'success') {
            await finishWithPlatform(poll.data.platformId || '', label);
            return;
          }
          if (poll.data.status !== 'pending') { errorText.value = poll.data.error || `${label} 授权失败`; return; }
        }
        errorText.value = '授权等待超时，请重新点「导入并同步模型」并先在浏览器完成登录。';
        return;
      }
      const presetKey = platform === 'workbuddy' ? 'workbuddy-subscription' : 'codebuddy-subscription';
      const r = await api.post<{ platformId: string; models?: string[] }>(
        '/subscriptions/generic/tencent/import-local',
        { presetKey },
      ) as any;
      if ('error' in r) { errorText.value = formatError(r.error); return; }
      await finishWithPlatform(r.data.platformId, label);
      return;
    }
    if (quickChoice.value === 'codex') {
      const row = preflight.value?.platforms.find((p) => p.presetKey === 'codex-subscription');
      codexPlatformId.value = row?.id || '';
      showCodexDialog.value = true;
      return;
    }
    if (quickChoice.value === 'trae') {
      const start = await api.post<{ attemptId: string; authUrl: string }>('/subscriptions/trae/auth/start', {}) as any;
      if ('error' in start) { errorText.value = formatError(start.error); return; }
      window.open(start.data.authUrl, '_blank', 'noopener,noreferrer');
      traeWaiting.value = true;
      for (let i = 0; i < 40; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const poll = await api.get<{ status: string; error?: string }>(`/subscriptions/trae/auth/${start.data.attemptId}`) as any;
        if ('error' in poll) { errorText.value = formatError(poll.error); return; }
        if (poll.data.status === 'success') {
          const row = preflight.value?.platforms.find((p) => p.presetKey === 'trae-subscription');
          await loadPreflight();
          const trae = preflight.value?.platforms.find((p) => p.presetKey === 'trae-subscription');
          await finishWithPlatform(trae?.id || row?.id || '', 'Trae CN');
          return;
        }
        if (poll.data.status !== 'pending') { errorText.value = poll.data.error || 'Trae 授权失败'; return; }
      }
      errorText.value = '授权等待超时，请重新点「导入并同步模型」并先在浏览器完成登录。';
      return;
    }
  } catch (e: any) {
    errorText.value = formatError(e);
  } finally {
    traeWaiting.value = false;
    busy.value = false;
  }
}

async function runApiConnect(fromFree: boolean) {
  if (!apiKey.value.trim()) { errorText.value = '请先填写 API Key'; return; }
  errorText.value = '';
  busy.value = true;
  testResult.value = null;
  try {
    const p = selectedPreset.value;
    const protocol: Protocol = p?.protocol || 'openai';
    const url = apiUrl.value.trim();
    const name = p?.name || '自定义平台';
    const probe = await platformStore.testPlatformConfig({ apiUrl: url, apiKey: apiKey.value.trim(), protocol });
    testResult.value = { ok: probe.ok, msg: probe.msg };
    if (!probe.ok) { errorText.value = formatError(new Error(probe.msg)); return; }
    const platformId = await platformStore.addPlatform({
      name,
      protocol,
      apiUrl: url,
      apiKeyEnc: apiKey.value.trim(),
      headers: {},
      status: 'unknown',
      pauseMinMs: 0,
      pauseMaxMs: 0,
    });
    await finishWithPlatform(platformId, fromFree ? `${name}（免费额度）` : name);
  } catch (e: any) {
    errorText.value = formatError(e);
  } finally {
    busy.value = false;
  }
}

async function runLocalConnect() {
  errorText.value = '';
  busy.value = true;
  try {
    const r = await api.post<{ id: string }>('/platforms/ensure-local', {}) as any;
    if ('error' in r || !r?.data?.id) { errorText.value = formatError(r?.error || '本地平台接入失败'); return; }
    await finishWithPlatform(r.data.id, '本地模型（Ollama）');
  } catch (e: any) {
    errorText.value = formatError(e);
  } finally {
    busy.value = false;
  }
}

function onManualSaved(payload: { platformId: string; modelId?: string }) {
  void finishWithPlatform(payload.platformId, '手动配置平台');
}
function onSubSaved(platformId: string) {
  showSubscriptionProviders.value = false;
  showCodexDialog.value = false;
  showWebDialog.value = false;
  void loadPreflight();
  void finishWithPlatform(platformId, '订阅 / 网页会话渠道');
}

onMounted(() => {
  active.value = props.initialChannel;
  void loadPreflight();
});
</script>

<style scoped>
.mow-card {
  border: 1px solid var(--color-border, rgba(128, 128, 128, .2));
  border-radius: 16px;
  background: var(--glass-bg, var(--color-bg-secondary, #fff));
  overflow: hidden;
  margin-top: 10px;
  max-width: 100%;
  box-sizing: border-box;
}
.mow-inline-error {
  font-size: 12px; line-height: 1.5; color: #dc2626;
  padding: 6px 0 2px; overflow-wrap: anywhere;
}
.mow-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 16px 20px 12px; border-bottom: 1px solid var(--color-border, rgba(128,128,128,.16));
}
.mow-title { font-size: 16px; font-weight: 650; }
.mow-sub { font-size: 12px; color: var(--color-text-secondary, #6b7280); margin-top: 2px; }
.mow-steps { display: flex; align-items: center; gap: 6px; }
.mow-step { display: flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--color-text-secondary, #6b7280); }
.mow-step b {
  width: 19px; height: 19px; border-radius: 50%; display: grid; place-items: center; font-size: 11px;
  border: 1px solid var(--color-border, rgba(128,128,128,.3));
}
.mow-step.active { color: var(--color-text-primary, #162033); font-weight: 600; }
.mow-step.active b { background: var(--color-primary, #3b5bdb); border-color: var(--color-primary, #3b5bdb); color: #fff; }
.mow-step.done { color: #0ca678; }
.mow-step.done b { background: rgba(12,166,120,.12); border-color: #0ca678; color: #0ca678; }
.mow-step-line { width: 16px; height: 1px; background: var(--color-border, rgba(128,128,128,.3)); }

.mow-grid { display: grid; grid-template-columns: 250px minmax(0, 1fr); min-height: 360px; }
.mow-methods { border-right: 1px solid var(--color-border, rgba(128,128,128,.16)); display: flex; flex-direction: column; }
.mow-methods-head {
  display: flex; align-items: center; justify-content: space-between; flex: 0 0 auto;
  padding: 12px 14px 8px; border-bottom: 1px solid var(--color-border, rgba(128,128,128,.12));
  font-size: 12px; font-weight: 620; color: var(--color-text-secondary, #6b7280);
}
.mow-methods-head small { font-size: 11px; font-weight: 400; opacity: .8; }
.mow-methods-list { padding: 8px; display: flex; flex-direction: column; gap: 4px; overflow-y: auto; max-height: 380px; }
.mow-method {
  display: flex; align-items: center; gap: 9px; width: 100%; text-align: left;
  padding: 9px 10px; border: 1px solid transparent; border-radius: 10px;
  background: transparent; color: var(--color-text-primary, #162033); transition: all .15s;
}
.mow-method:hover { background: rgba(128,128,128,.06); }
.mow-method.active { background: rgba(59,91,219,.09); border-color: rgba(59,91,219,.28); }
.mow-m-icon {
  flex: 0 0 30px; height: 30px; border-radius: 8px; display: grid; place-items: center;
  background: rgba(128,128,128,.12); font-size: 12px; font-weight: 700;
}
.mow-method.active .mow-m-icon { background: var(--color-primary, #3b5bdb); color: #fff; }
.mow-m-body { flex: 1; min-width: 0; }
.mow-m-name { font-size: 12.5px; font-weight: 600; display: flex; align-items: center; gap: 5px; }
.mow-m-note {
  display: block; font-size: 11px; color: var(--color-text-secondary, #6b7280);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.mow-badge { font-size: 10px; padding: 1px 6px; border-radius: 5px; font-weight: 600; white-space: nowrap; }
.mow-badge.rec { background: rgba(59,91,219,.12); color: var(--color-primary, #3b5bdb); }
.mow-badge.ready { background: rgba(12,166,120,.12); color: #0ca678; }
.mow-badge.free { background: rgba(217,119,6,.12); color: #d97706; }
.mow-badge.need { background: rgba(128,128,128,.12); color: var(--color-text-secondary, #6b7280); }
.mow-methods-foot {
  padding: 9px 12px; border-top: 1px solid var(--color-border, rgba(128,128,128,.12));
  font-size: 11px; color: var(--color-text-secondary, #6b7280);
}

.mow-pane { padding: 18px 22px; display: flex; flex-direction: column; min-width: 0; }
.mow-pane-title { font-size: 15px; font-weight: 650; }
.mow-pane-sub { font-size: 12px; color: var(--color-text-secondary, #6b7280); margin-top: 3px; }
.mow-content { flex: 1; margin-top: 15px; }
.mow-actions {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding-top: 14px; margin-top: 14px; border-top: 1px solid var(--color-border, rgba(128,128,128,.14));
}
.mow-options { display: grid; grid-template-columns: repeat(auto-fill, minmax(195px, 1fr)); gap: 9px; }
.mow-option {
  border: 1px solid var(--color-border, rgba(128,128,128,.2)); border-radius: 11px;
  background: var(--color-bg-secondary, rgba(255,255,255,.7)); padding: 11px 12px;
  text-align: left; color: var(--color-text-primary, #162033); transition: all .15s;
}
.mow-option:hover:not(:disabled) { border-color: var(--color-primary, #3b5bdb); }
.mow-option.selected { border-color: var(--color-primary, #3b5bdb); box-shadow: 0 0 0 3px rgba(59,91,219,.10); }
.mow-option.disabled { opacity: .55; cursor: not-allowed; }
.mow-opt-head { display: flex; align-items: center; gap: 8px; }
.mow-opt-mark {
  width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center;
  color: #fff; font-size: 11px; font-weight: 700; flex: 0 0 auto;
}
.mow-opt-name { font-size: 12.5px; font-weight: 620; flex: 1; min-width: 0; }
.mow-opt-head .mow-badge { margin-left: auto; }
.mow-opt-desc { font-size: 11.5px; color: var(--color-text-secondary, #6b7280); margin-top: 7px; line-height: 1.45; }
.mow-mono { font-family: ui-monospace, Consolas, monospace; font-size: 10.5px; word-break: break-all; }
.mow-btn {
  border: 1px solid var(--color-border, rgba(128,128,128,.3));
  background: var(--color-bg-secondary, rgba(255,255,255,.7));
  color: var(--color-text-primary, #162033); padding: 7px 14px; border-radius: 8px;
  font-size: 12.5px; font-weight: 550; text-decoration: none; display: inline-flex; align-items: center;
}
.mow-btn:hover { border-color: var(--color-primary, #3b5bdb); color: var(--color-primary, #3b5bdb); }
.mow-btn.primary { background: var(--color-primary, #3b5bdb); border-color: var(--color-primary, #3b5bdb); color: #fff; }
.mow-btn.primary:hover { color: #fff; opacity: .9; }
.mow-btn.ghost { border-color: transparent; background: transparent; color: var(--color-text-secondary, #6b7280); }
.mow-btn.sm { padding: 5px 10px; font-size: 11.5px; }
.mow-btn:disabled { opacity: .45; cursor: not-allowed; }
.mow-link { border: 0; background: none; padding: 0; color: var(--color-primary, #3b5bdb); font-size: 12px; cursor: pointer; }
.mow-link:hover { text-decoration: underline; }
.mow-hint { font-size: 11.5px; color: var(--color-text-secondary, #6b7280); margin-top: 6px; }
.mow-form { margin-top: 13px; }
.mow-field label { display: block; font-size: 12px; font-weight: 600; margin-bottom: 5px; color: var(--color-text-secondary, #6b7280); }
.mow-input-row { display: grid; grid-template-columns: 1fr auto; gap: 8px; align-items: center; }
.mow-input {
  width: 100%; padding: 8px 11px; border: 1px solid var(--color-border, rgba(128,128,128,.3));
  border-radius: 8px; background: var(--color-bg-secondary, #fff);
  color: var(--color-text-primary, #162033); font: inherit; font-size: 12.5px; outline: none;
}
.mow-input:focus { border-color: var(--color-primary, #3b5bdb); }
.mow-toggle { margin-top: 11px; }
.mow-state {
  display: flex; align-items: flex-start; gap: 10px; padding: 12px 14px; border-radius: 10px;
  border: 1px solid var(--color-border, rgba(128,128,128,.2)); margin-bottom: 12px;
}
.mow-state.good { border-color: rgba(12,166,120,.3); background: rgba(12,166,120,.09); }
.mow-state.warn { border-color: rgba(217,119,6,.3); background: rgba(217,119,6,.09); }
.mow-state-icon {
  flex: 0 0 28px; height: 28px; border-radius: 8px; display: grid; place-items: center;
  background: var(--color-bg-secondary, #fff); color: var(--color-primary, #3b5bdb); font-weight: 700; border: 1px solid var(--color-border, rgba(128,128,128,.18));
}
.mow-state.good .mow-state-icon { color: #0ca678; }
.mow-state.warn .mow-state-icon { color: #d97706; }
.mow-state-title { font-size: 12.5px; font-weight: 620; }
.mow-state-desc { font-size: 12px; color: var(--color-text-secondary, #6b7280); margin-top: 2px; }
.mow-savings {
  display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 12px 15px; border-radius: 10px; margin-bottom: 12px;
  background: linear-gradient(105deg, rgba(217,119,6,.12), rgba(59,91,219,.07));
  border: 1px solid rgba(217,119,6,.2);
}
.mow-savings-label { font-size: 11.5px; color: var(--color-text-secondary, #6b7280); }
.mow-savings-num { font-size: 23px; font-weight: 720; color: #d97706; }
.mow-savings-meta { font-size: 11.5px; color: var(--color-text-secondary, #6b7280); text-align: right; }
.mow-polling { display: flex; align-items: center; gap: 7px; margin-top: 10px; font-size: 11.5px; color: var(--color-text-secondary, #6b7280); }
.mow-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--color-primary, #3b5bdb); animation: mow-pulse 1.2s infinite; }
@keyframes mow-pulse { 50% { opacity: .3; } }
.mow-done {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 12px 20px; border-top: 1px solid rgba(12,166,120,.25); background: rgba(12,166,120,.09);
  font-size: 12.5px;
}
.mow-done-check { width: 20px; height: 20px; border-radius: 50%; background: #0ca678; color: #fff; display: grid; place-items: center; font-size: 12px; }
.mow-done .mow-btn { margin-left: auto; }

@media (max-width: 820px) {
  .mow-grid { grid-template-columns: 1fr; }
  .mow-methods { border-right: 0; border-bottom: 1px solid var(--color-border, rgba(128,128,128,.16)); }
  .mow-methods-list { max-height: 180px; }
  .mow-pane { padding: 14px; }
  .mow-steps { display: none; }
}
</style>

<template>
  <PageFrame
    compact
    title="免费 Token 中心"
    subtitle="官方免费额度 · 订阅赠送与签到 · 网页版免费入口 · 免费源错峰调度"
  >
    <div class="ftc-body">
      <!-- 省钱账：主线只读真实汇总，不依赖可选插件 -->
      <div class="ftc-savings">
        <div>
          <div class="ftc-savings-label">本月已省（按刊例价折算）</div>
          <div class="ftc-savings-num">¥ {{ savings.savedCny.toFixed(2) }}</div>
          <div class="ftc-savings-sub">免费调用 {{ savings.calls }} 次 · {{ savings.totalTokens.toLocaleString() }} tokens</div>
        </div>
        <div class="ftc-savings-side">
          <div class="ftc-savings-meta">{{ savings.disclaimer }}</div>
          <button type="button" class="ftc-btn sm" @click="loadSavings">刷新账本</button>
        </div>
      </div>

      <div class="ftc-grid">
        <div class="ftc-main">
          <div class="ftc-section-head">
            <span>官方免费 API 渠道</span>
            <small>以官网额度为准 · 填入密钥后写入模型池</small>
          </div>
          <div class="ftc-channels">
            <article v-for="p in freePresets" :key="p.key" class="ftc-channel">
              <div class="ftc-channel-head">
                <span class="ftc-mark" :style="{ background: p.brandColor }">{{ p.iconText }}</span>
                <div class="ftc-channel-name">
                  <div>{{ p.name }}</div>
                  <small>{{ p.freeTier?.verifiedAt }} 核验</small>
                </div>
                <span class="ftc-tag free">免费</span>
              </div>
              <div class="ftc-channel-note">{{ p.freeTier?.note || p.note }}</div>
              <div class="ftc-channel-foot">
                <a v-if="p.keyUrl" :href="p.keyUrl" target="_blank" rel="noopener noreferrer" class="ftc-link">去官网领额度 ↗</a>
                <button type="button" class="ftc-btn primary sm" @click="startOnboarding('free', p.key)">填入密钥接入</button>
              </div>
            </article>
          </div>

          <div class="ftc-section-head" style="margin-top: 20px">
            <span>订阅赠送与签到</span>
            <small>仅本人账号 · 显式点击 · 凭据加密存本机</small>
          </div>
          <div class="ftc-sub-row">
            <button type="button" class="ftc-btn" @click="showSubscriptionProviders = true">WorkBuddy / CodeBuddy / Trae 订阅接入</button>
            <button type="button" class="ftc-btn" :disabled="checkinBusy" @click="traeCheckin">
              {{ checkinBusy ? '处理中…' : 'Trae CN 每日签到' }}
            </button>
            <button type="button" class="ftc-btn" @click="showWebDialog = true">豆包 / 千问网页版连接器</button>
          </div>
        </div>

        <!-- 右侧：直接在同源复用向导的免费接入流程，零重复实现 -->
        <aside class="ftc-side">
          <ModelOnboardingWizard
            :key="wizardKey"
            initial-channel="free"
            :preset-key="wizardPresetKey"
            @saved="onSaved"
            @open-free-center="loadSavings"
          />
        </aside>
      </div>
    </div>

    <SubscriptionProvidersDialog v-model="showSubscriptionProviders" @saved="onSaved" />
    <WebSessionPlatformDialog v-model="showWebDialog" :preset="webPreset" @saved="onSaved" />
  </PageFrame>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { MODEL_PROVIDER_PRESETS, type ModelProviderPreset } from '@yan-zhi/shared';
import { api } from '../api/client';
import PageFrame from '../components/common/PageFrame.vue';
import ModelOnboardingWizard from '../components/model-onboarding/ModelOnboardingWizard.vue';
import SubscriptionProvidersDialog from '../components/SubscriptionProvidersDialog.vue';
import WebSessionPlatformDialog from '../components/WebSessionPlatformDialog.vue';

interface Savings {
  calls: number;
  totalTokens: number;
  savedCny: number;
  unpricedCalls: number;
  byPlatform: Array<{ presetKey: string; platformName: string; calls: number; savedCny: number }>;
  disclaimer: string;
}

const freePresets = computed(() => MODEL_PROVIDER_PRESETS.filter((p) => !!p.freeTier));
const webPreset = computed(() => MODEL_PROVIDER_PRESETS.find((p) => p.key === 'doubao-web') || null);

const savings = ref<Savings>({
  calls: 0, totalTokens: 0, savedCny: 0, unpricedCalls: 0, byPlatform: [], disclaimer: '',
});
const showSubscriptionProviders = ref(false);
const showWebDialog = ref(false);
const checkinBusy = ref(false);
const wizardKey = ref(0);
const wizardPresetKey = ref('');

async function loadSavings() {
  const r = await api.get<Savings>('/cost-budget/free-tier-savings').catch(() => null) as any;
  if (r && 'data' in r && r.data) savings.value = r.data;
}

async function traeCheckin() {
  checkinBusy.value = true;
  try {
    const status = await api.get<{ checkedIn?: boolean }>('/subscriptions/trae/checkin') as any;
    if ('error' in status) { ElMessage.error(status.error); return; }
    if (status.data?.checkedIn) { ElMessage.info('今天已签到'); return; }
    const claim = await api.post('/subscriptions/trae/checkin/claim', {}) as any;
    if ('error' in claim) { ElMessage.error(claim.error); return; }
    ElMessage.success('Trae 签到成功');
  } finally {
    checkinBusy.value = false;
  }
}

function startOnboarding(_channel: string, presetKey: string) {
  // 右侧向导常驻：预选对应渠道并滚动到表单，用户填 Key 后真实写入平台池
  wizardPresetKey.value = presetKey;
  wizardKey.value += 1;
  document.querySelector('.ftc-side')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function onSaved() {
  void loadSavings();
}

onMounted(() => {
  void loadSavings();
});
</script>

<style scoped>
.ftc-body { display: flex; flex-direction: column; }
.ftc-savings {
  display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
  padding: 18px 22px; border-radius: 14px; margin-bottom: 18px;
  background: linear-gradient(105deg, rgba(217,119,6,.13), rgba(59,91,219,.08));
  border: 1px solid rgba(217,119,6,.22);
}
.ftc-savings-label { font-size: 12px; color: var(--color-text-secondary, #6b7280); }
.ftc-savings-num { font-size: 28px; font-weight: 720; color: #d97706; line-height: 1.25; }
.ftc-savings-sub { font-size: 12px; color: var(--color-text-secondary, #6b7280); }
.ftc-savings-side { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; max-width: 360px; }
.ftc-savings-meta { font-size: 11.5px; color: var(--color-text-secondary, #6b7280); text-align: right; }
.ftc-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(380px, .85fr); gap: 18px; align-items: start; }
.ftc-section-head { display: flex; align-items: baseline; gap: 10px; margin-bottom: 10px; }
.ftc-section-head span { font-size: 13px; font-weight: 650; }
.ftc-section-head small { font-size: 11.5px; color: var(--color-text-secondary, #6b7280); }
.ftc-channels { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px; }
.ftc-channel {
  border: 1px solid var(--color-border, rgba(128,128,128,.2)); border-radius: 12px;
  background: var(--glass-bg, var(--color-bg-secondary, #fff)); padding: 13px 14px;
}
.ftc-channel-head { display: flex; align-items: center; gap: 9px; }
.ftc-mark {
  width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center;
  color: #fff; font-size: 11px; font-weight: 700; flex: 0 0 auto;
}
.ftc-channel-name { flex: 1; min-width: 0; font-size: 13px; font-weight: 620; }
.ftc-channel-name small { display: block; font-size: 11px; font-weight: 400; color: var(--color-text-secondary, #6b7280); }
.ftc-tag { font-size: 10px; padding: 1px 6px; border-radius: 5px; font-weight: 600; }
.ftc-tag.free { background: rgba(217,119,6,.12); color: #d97706; }
.ftc-channel-note { font-size: 11.5px; color: var(--color-text-secondary, #6b7280); margin-top: 8px; line-height: 1.5; }
.ftc-channel-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; }
.ftc-sub-row { display: flex; gap: 8px; flex-wrap: wrap; }
.ftc-btn {
  border: 1px solid var(--color-border, rgba(128,128,128,.3));
  background: var(--color-bg-secondary, rgba(255,255,255,.7));
  color: var(--color-text-primary, #162033); padding: 7px 13px; border-radius: 8px;
  font-size: 12.5px; font-weight: 550; cursor: pointer;
}
.ftc-btn:hover { border-color: var(--color-primary, #3b5bdb); color: var(--color-primary, #3b5bdb); }
.ftc-btn.primary { background: var(--color-primary, #3b5bdb); border-color: var(--color-primary, #3b5bdb); color: #fff; }
.ftc-btn.primary:hover { color: #fff; opacity: .9; }
.ftc-btn.sm { padding: 4px 10px; font-size: 11.5px; }
.ftc-btn:disabled { opacity: .45; cursor: not-allowed; }
.ftc-link { font-size: 11.5px; color: var(--color-primary, #3b5bdb); text-decoration: none; }
.ftc-link:hover { text-decoration: underline; }
@media (max-width: 1100px) {
  .ftc-grid { grid-template-columns: 1fr; }
}
</style>

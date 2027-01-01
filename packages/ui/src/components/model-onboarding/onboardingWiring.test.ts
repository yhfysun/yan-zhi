import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const UI = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(UI, rel), 'utf8');

describe('模型接入向导 · 接线守门（2027-01-01 方案）', () => {
  it('对话流裸表单卡片已被向导替换，并保留续发与免费中心联动', () => {
    const src = read('components/chat/ChatMessageList.vue');
    expect(src).toContain("import ModelOnboardingWizard from '../model-onboarding/ModelOnboardingWizard.vue'");
    expect(src).toContain('<ModelOnboardingWizard');
    expect(src).toContain('@resend="onConfigResend"');
    expect(src).toContain('@open-free-center="openFreeTokenCenter"');
    expect(src).toContain("router.push('/free-token-center')");
    expect(src).not.toContain('<PlatformConfigCard');
  });

  it('主动配置弹窗默认进向导，手动表单仍保留作高级分支（哨兵不回退）', () => {
    const src = read('components/chat/ChatDialogs.vue');
    expect(src).toContain('<ModelOnboardingWizard');
    expect(src).toContain('const useWizard = ref(!platformConfigEditId.value)');
    expect(src).toMatch(/name="yz-platform-api-url"[\s\S]{0,120}autocomplete="off"/);
    expect(src).toMatch(/type="password"[\s\S]{0,180}autocomplete="new-password"/);
    expect(src).toMatch(/protocol:\s*f\.protocol/);
  });

  it('免费 Token 中心主线入口已注册并从模型平台页可达', () => {
    expect(read('router/index.ts')).toContain("path: '/free-token-center'");
    expect(read('views/Models.vue')).toContain("router.push('/free-token-center')");
    expect(read('views/FreeTokenCenter.vue')).toContain("'/cost-budget/free-tier-savings'");
    expect(read('views/FreeTokenCenter.vue')).toContain('<ModelOnboardingWizard');
  });

  it('向导复用既有订阅 / 网页 / 本地对话框，不重写凭据写入链路', () => {
    const src = read('components/model-onboarding/ModelOnboardingWizard.vue');
    expect(src).toContain("'/model-onboarding/preflight'");
    expect(src).toContain("'/subscriptions/generic/tencent/import-local'");
    expect(src).toContain("'/subscriptions/trae/auth/start'");
    expect(src).toContain("'/platforms/ensure-local'");
    expect(src).toContain('<SubscriptionProvidersDialog');
    expect(src).toContain('<WebSessionPlatformDialog');
    expect(src).toContain('<LocalModelMarket');
    expect(src).not.toContain('<PlatformConfigCard');
    expect(src).not.toContain('手动填写完整表单');
  });

  it('配置保存后自动移除内嵌向导引导消息，不误删用户提问', () => {
    const src = read('composables/chat/useChat.ts')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/^[ \t]*\/\/.*$/gm, ' ');
    const i = src.indexOf('async function onConfigSaved');
    expect(i).toBeGreaterThan(-1);
    const fn = src.slice(i, i + 1200);
    expect(fn).toMatch(/m\.role === 'assistant'/);
    expect(fn).toMatch(/\[\[PLATFORM_CONFIG:/);
    expect(fn).toMatch(/await delMsg\(guide\)/);
  });

  it('本机 WorkBuddy 加密登录态改走腾讯官方设备码授权，不再禁用或留死路', () => {
    const src = read('components/model-onboarding/ModelOnboardingWizard.vue');
    expect(src).toContain('preflight?.tencentLocal.encrypted');
    expect(src).toContain("'/subscriptions/generic/tencent/auth/start'");
    expect(src).toContain('/subscriptions/generic/tencent/auth/${start.data.attemptId}');
    expect(src).toContain('window.open(start.data.authUrl');
    expect(src).toContain("text: '可授权'");
    expect(src).not.toContain('不可用');
    expect(src).not.toContain('disabled: localEncrypted');
    expect(src).toContain('PASSWORD_CHANGE_REQUIRED');
    const dialog = read('components/SubscriptionProvidersDialog.vue');
    expect(dialog).toContain('startTencentDeviceAuth');
    expect(dialog).toContain('官方授权登录');
  });
});

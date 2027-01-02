import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.join(here, 'SubscriptionPlatformDialog.vue'), 'utf8');
const providers = readFileSync(path.join(here, 'SubscriptionProvidersDialog.vue'), 'utf8');
const models = readFileSync(path.resolve(here, '../views/Models.vue'), 'utf8');

describe('SubscriptionPlatformDialog', () => {
  it('通过后端发起 OAuth 并轮询登录状态', () => {
    expect(source).toContain("'/subscriptions/codex/login/start'");
    expect(source).toContain('/subscriptions/codex/login/${login.value.attemptId}');
    expect(source).toContain('window.open(result.data.authUrl');
  });

  it('支持手动回调和账号移除', () => {
    expect(source).toContain('/complete');
    expect(source).toContain('/subscriptions/codex/accounts/${accountId}');
    expect(source).toContain('api.delete');
  });

  it('模型平台页提供订阅入口，并按 presetKey 分派对话框（非 Codex 不弹 ChatGPT 登录）', () => {
    expect(models).toContain('SubscriptionPlatformDialog');
    expect(models).toContain("p.presetKey === 'codex-subscription'");
    expect(models).toContain('openSubscriptionFor(');
    expect(models).toContain('providersFocusKey.value = p.presetKey');
    expect(models).toContain(':focus-preset-key="providersFocusKey"');
    expect(providers).toContain('focusPresetKey?: string');
  });
});

describe('SubscriptionProvidersDialog（订阅账号专区，2026-12-31 方案 §3.3）', () => {
  it('C 类通用渠道：拉 provider 清单 + 保存凭据 + 删除', () => {
    expect(providers).toContain("'/subscriptions/generic/providers'");
    expect(providers).toContain("'/subscriptions/generic/platform'");
    expect(providers).toContain('/subscriptions/generic/platform/${p.presetKey}');
    expect(providers).toContain('api.delete');
  });

  it('腾讯系：本机登录态探测 + 一键导入', () => {
    expect(providers).toContain("'/subscriptions/generic/tencent/local-status'");
    expect(providers).toContain("'/subscriptions/generic/tencent/import-local'");
    expect(providers).toContain('codebuddy-subscription');
    expect(providers).toContain('workbuddy-subscription');
  });

  it('Trae CN：授权页登录 + 轮询 + 刷新模型 + 签到', () => {
    expect(providers).toContain("'/subscriptions/trae/auth/start'");
    expect(providers).toContain('/subscriptions/trae/auth/${traeAttemptId.value}');
    expect(providers).toContain("'/subscriptions/trae/refresh-models'");
    expect(providers).toContain("'/subscriptions/trae/checkin'");
    expect(providers).toContain("'/subscriptions/trae/checkin/claim'");
  });

  it('模型平台页以单一入口进订阅专区，并保留 Codex 对话框跳转', () => {
    expect(models).toContain('订阅账号接入（Codex / CodeBuddy / WorkBuddy / Trae CN）');
    expect(models).toContain('SubscriptionProvidersDialog');
    expect(models).toContain('@open-codex="openSubscriptionPlatform"');
  });

  it('关闭弹窗时取消进行中的 Trae 授权轮询', () => {
    expect(providers).toContain("api.delete(`/subscriptions/trae/auth/${traeAttemptId.value}`)");
  });
});

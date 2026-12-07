import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.join(here, 'SubscriptionPlatformDialog.vue'), 'utf8');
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

  it('模型平台页提供订阅入口，并对订阅平台打开专用对话框', () => {
    expect(models).toContain('ChatGPT 订阅（Codex OAuth）');
    expect(models).toContain('SubscriptionPlatformDialog');
    expect(models).toContain("if (platform?.protocol === 'subscription')");
  });
});

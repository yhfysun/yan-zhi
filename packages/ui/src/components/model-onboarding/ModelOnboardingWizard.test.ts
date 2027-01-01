// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import ElementPlus from 'element-plus';
import ModelOnboardingWizard from './ModelOnboardingWizard.vue';

const { apiGet, apiPost, storeMock } = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  storeMock: {
    platforms: [] as any[],
    models: [] as any[],
    loadPlatforms: vi.fn(async () => {}),
    loadModels: vi.fn(async () => {}),
    fetchRemoteModels: vi.fn(async () => [] as string[]),
    addPlatform: vi.fn(async () => 'plat_new'),
    testPlatformConfig: vi.fn(async () => ({ ok: true, msg: 'ok', durationMs: 10 })),
  },
}));

vi.mock('../../api/client', () => ({ api: { get: (...a: any[]) => apiGet(...a), post: (...a: any[]) => apiPost(...a) } }));
vi.mock('../../stores', () => ({ usePlatformStore: () => storeMock }));
vi.mock('../SubscriptionProvidersDialog.vue', () => ({ default: { template: '<div />' } }));
vi.mock('../SubscriptionPlatformDialog.vue', () => ({ default: { template: '<div />' } }));
vi.mock('../WebSessionPlatformDialog.vue', () => ({ default: { template: '<div />' } }));
vi.mock('../LocalModelMarket.vue', () => ({ default: { template: '<div />' } }));

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
};

const PREFLIGHT = {
  tencentLocal: { found: true, account: 'yhfy', expiresAt: Date.now() + 3600_000, nearExpiry: false },
  ollama: { available: true, models: ['qwen2.5:1.5b'] },
  subscriptionProviders: [
    { presetKey: 'workbuddy-subscription', displayName: 'WorkBuddy', configured: true, enabled: true, isTencent: true },
  ],
  platforms: [{ id: 'p1', name: 'WorkBuddy', protocol: 'subscription', status: 'healthy', llmEnabled: true, presetKey: 'workbuddy-subscription', modelCount: 3 }],
  freeTierSavings: { calls: 9, totalTokens: 12345, savedCny: 12.34, unpricedCalls: 0, byPlatform: [], disclaimer: '以官网为准' },
  recommended: ['quick', 'local', 'free', 'api', 'web'],
};

function mountWizard(props: Record<string, any> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const saved: any[] = [];
  const resent: any[] = [];
  const app = createApp({
    render: () => h(ModelOnboardingWizard as never, {
      ...props,
      onSaved: (p: any) => saved.push(p),
      onResend: () => resent.push(true),
    }),
  });
  app.use(ElementPlus);
  app.mount(host);
  return { host, app, saved, resent };
}

function clickText(host: HTMLElement, selector: string, text: string) {
  const el = [...host.querySelectorAll(selector)].find((n) => (n.textContent || '').includes(text)) as HTMLElement | undefined;
  if (!el) throw new Error(`未找到 ${selector} 含「${text}」`);
  el.click();
}

describe('ModelOnboardingWizard · 程序化模型接入向导', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storeMock.platforms = [];
    storeMock.models = [];
    apiGet.mockImplementation((url: string) => {
      if (url === '/model-onboarding/preflight') return Promise.resolve({ data: PREFLIGHT });
      if (url === '/cost-budget/free-tier-savings') return Promise.resolve({ data: PREFLIGHT.freeTierSavings });
      return Promise.resolve({ data: {} });
    });
    apiPost.mockResolvedValue({ data: {} });
  });

  it('按真实预检排序通道，并显示本机登录态与 Ollama 状态', async () => {
    const { host, app } = mountWizard({ reason: '平台额度已用尽（HTTP 403）' });
    await flush();
    const methods = [...host.querySelectorAll('.mow-method')].map((n) => n.textContent || '');
    expect(methods[0]).toContain('一键登录');
    expect(methods[0]).toContain('推荐');
    expect(methods[0]).toContain('已检出');
    expect(methods.find((m) => m.includes('本地模型'))).toContain('已就绪');
    expect(host.querySelector('.mow-inline-error')?.textContent).toContain('HTTP 403');
    expect(host.querySelector('.mow-diag')).toBeNull();
    expect(host.textContent).toContain('yhfy');
    app.unmount();
    host.remove();
  });

  it('免费通道展示主线省钱账真实数字与渠道', async () => {
    const { host, app } = mountWizard({ initialChannel: 'free' });
    await flush();
    expect(host.textContent).toContain('¥ 12.34');
    expect(host.textContent).toContain('免费调用 9 次');
    expect(host.textContent).toContain('以官网为准');
    expect(host.querySelectorAll('.mow-option').length).toBeGreaterThanOrEqual(4);
    app.unmount();
    host.remove();
  });

  it('预检失败时展示真实错误并降级默认顺序，不吞错', async () => {
    apiGet.mockImplementation((url: string) => {
      if (url === '/model-onboarding/preflight') return Promise.resolve({ error: '后端 500' });
      return Promise.resolve({ data: {} });
    });
    const { host, app } = mountWizard();
    await flush();
    expect(host.textContent).toContain('后端 500');
    expect(host.querySelector('.mow-diag')).toBeNull();
    expect((host.querySelector('.mow-method') as HTMLElement)?.textContent).toContain('一键登录');
    app.unmount();
    host.remove();
  });

  it('401 连接失败给可行动跳转，而不是只丢一句报错', async () => {
    storeMock.testPlatformConfig.mockResolvedValueOnce({ ok: false, msg: 'HTTP 401 invalid_api_key', durationMs: 12 });
    const { host, app } = mountWizard();
    await flush();
    clickText(host, '.mow-method', 'API Token 直连');
    await flush();
    clickText(host, '.mow-option', 'OpenAI');
    await flush();
    clickText(host, '.mow-btn', '下一步：填 Token');
    await flush();
    const input = host.querySelector('input[name="yz-platform-api-key"]') as HTMLInputElement;
    input.value = 'sk-invalid';
    input.dispatchEvent(new Event('input'));
    await flush();
    clickText(host, '.mow-btn', '测试连接并设为默认');
    await flush();
    expect(host.textContent).toContain('密钥无效或已过期');
    expect(host.textContent).toContain('用本机登录 / 免费渠道');
    expect(host.textContent).not.toContain('接入未完成 · 可直接换一条路');
    app.unmount();
    host.remove();
  });

  it('API 直连通道只走向导，不再嵌旧手动表单', async () => {
    const { host, app } = mountWizard();
    await flush();
    clickText(host, '.mow-method', 'API Token 直连');
    await flush();
    expect(host.textContent).not.toContain('手动填写完整表单');
    expect(host.querySelector('.mow-toggle')).toBeNull();
    app.unmount();
    host.remove();
  });
});

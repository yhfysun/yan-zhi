// @vitest-environment jsdom
// 桌面设置分组导航守门（2027-01-01）：19 个平铺 tab 合并为 7 个一级分组 + 组内子分段，
// 真挂载验证分组切换、?pane 深链反查分组，以及 pane/embedded 模式不被分组栏污染。
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';

const { routerState } = vi.hoisted(() => ({ routerState: { query: {} as Record<string, string> } }));
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: routerState.query, path: '/settings' }),
  useRouter: () => ({ push: vi.fn(async () => {}), replace: vi.fn(async () => {}) }),
}));

// ── 白名单 mock（与 Settings.sharedPane.mount.test.ts 同一批，主链路加导出必须同步） ──
vi.mock('../stores', () => {
  const settings = {
    settings: {
      darkMode: false, liteMode: false, palette: 'cinnabar', skin: '', layout: '默认布局',
      defaultPlatformId: '', defaultModelId: '', keepRecent: 20, enableCompression: true,
      memoryExtractPlatformId: '', memoryExtractModelId: '', sendKeyMode: 'enter',
      screenshotAccelerator: 'Control+Alt+A', screenshotHideApp: true, panicAccelerator: '',
      defaultLanIp: '', workspaceDir: '', browserTrustScriptCommands: false, appGuide: true,
    },
    loaded: true,
    load: vi.fn(async () => {}), save: vi.fn(async () => {}), update: vi.fn(async () => {}),
    applyPalette: vi.fn(), applySkin: vi.fn(), applyDarkMode: vi.fn(), applyLiteMode: vi.fn(),
    THEMES: {},
  };
  const platform = {
    platforms: [], models: [], apiKeys: [], loading: false,
    platformsLoaded: true, modelsLoaded: true,
    loadPlatforms: vi.fn(async () => {}), loadModels: vi.fn(async () => {}),
  };
  const pool = {
    globalPools: { llm: [], vision: [], image: [], video: [] },
    platformPools: {}, agentPlatformPools: {}, effectivePools: {},
    loaded: true, allModels: [], modelsLoaded: true,
    load: vi.fn(async () => {}), ensureModels: vi.fn(async () => {}), loadHealth: vi.fn(async () => {}),
    saveGlobal: vi.fn(async () => null), savePlatform: vi.fn(async () => null),
    loadPlatform: vi.fn(async () => ({ llm: [], vision: [], image: [], video: [] })),
    platformPoolOf: () => ({ llm: [], vision: [], image: [], video: [] }),
  };
  const cost = {
    budget: null, usageByConv: {}, noticesByConv: {}, usageLoading: {},
    loadBudget: vi.fn(async () => {}), saveBudget: vi.fn(async () => true),
    loadUsage: vi.fn(async () => {}),
    usageOf: () => ({ costCny: 0, unpricedCalls: 0, byModel: [], bySource: [], recent: [], limitCny: 5 }),
    costOf: () => 0, applyCostEvent: vi.fn(), applyNoticeEvent: vi.fn(),
    dismissNotice: vi.fn(), activeNotice: () => null, resetNoticeView: vi.fn(),
  };
  const taskBudget = {
    globalConfig: null,
    loadGlobal: vi.fn(async () => {}),
    saveGlobal: vi.fn(async () => true),
  };
  return {
    useSettingsStore: () => settings, usePlatformStore: () => platform, useModelPoolStore: () => pool,
    useCostStore: () => cost, useTaskBudgetStore: () => taskBudget,
  };
});
vi.mock('../stores/plugin', () => ({
  usePluginStore: () => ({ plugins: [], loaded: true, layouts: [], themes: [], settingsTabs: [] }),
}));
vi.mock('../stores/tools', () => ({
  useToolsStore: () => ({
    builtinTools: [], customTools: [], remoteSources: [], remoteItems: [], loading: false,
    marketplaceEnabled: false, marketplaceAuth: { authType: 'none', token: '' }, marketplacePort: 3001,
    loadMarketplaceConfig: vi.fn(async () => {}), setMarketplaceConfig: vi.fn(async () => ({})),
  }),
}));
vi.mock('../stores/verification', () => ({
  useVerificationStore: () => ({
    latest: null, list: [], pairToken: '', loading: false,
    startPolling: vi.fn(), stopPolling: vi.fn(),
    refresh: vi.fn(async () => {}), resetPairToken: vi.fn(async () => ({})), clear: vi.fn(async () => {}),
  }),
}));
vi.mock('../stores/pet', () => ({
  usePetStore: () => ({
    settings: {
      enabled: false, renderer: '2d', pack: '', scale: 1, walk: true, bubble: true,
      notifyMode: 'toast', vrmMode: 'builtin', vrmBuiltin: '', vrmPath: '', slots: [],
    },
    init: vi.fn(), update: vi.fn(),
  }),
  PET_SLOT_DEFS: { chat: '对话', tasks: '任务', browser: '浏览器', clip: '剪辑', settings: '设置' },
  PET_SLOT_DEFAULTS: ['chat', 'tasks', 'browser', 'clip', 'settings'],
  setPetSlot: (slots: string[], i: number, key: string) => slots.map((s, j) => (j === i ? key : s)),
}));
vi.mock('../api/client', () => ({
  api: { get: vi.fn(async () => ({ data: { ips: [], port: 3001 } })) },
  API_BASE: '', isCapacitor: false, isElectron: false, isShellMode: false,
  getMobileApiBase: () => '', setMobileApiBase: () => {},
  getBakedServerBase: () => '', getEffectiveServerBase: () => '',
  getServerBase: () => '', setServerBase: () => '',
}));
vi.mock('@yan-zhi/core', () => ({
  getPlatformAdapter: () => ({ platform: 'web', smsForward: undefined }),
}));

let Settings: any;
let app: App | null = null;

if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

beforeAll(async () => {
  Settings = (await import('./Settings.vue')).default;
}, 60_000);

afterEach(() => {
  delete (window as any).electronAPI;
  routerState.query = {};
  app?.unmount();
  app = null;
});

async function mount(props: { embedded?: boolean; pane?: string } = {}): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp({ render: () => h(Settings, props) });
  for (const [k, c] of Object.entries(Icons)) app.component(k, c as any);
  app.use(ElementPlus);
  app.use(createPinia());
  app.mount(host);
  await nextTick(); await nextTick();
  return host;
}
const labels = (host: HTMLElement, selector: string) =>
  [...host.querySelectorAll(selector)].map((el) => el.textContent?.trim());

describe('桌面设置分组导航 · 19 tab 合并为 7 组', () => {
  it('完整桌面态只显示 7 个一级分组，el-tabs 原生平铺头被隐藏', async () => {
    (window as any).electronAPI = {
      hasLocalBackend: true, isShellMode: false,
      sharedServer: {
        info: vi.fn(async () => ({ ok: true, authMode: 'guest', apiPort: 3001 })),
        firewallStatus: vi.fn(async () => ({ ok: true, exists: true })),
      },
    };
    const host = await mount();
    const groups = labels(host, '.settings-group-tab');
    expect(groups).toEqual([
      '通用与快捷键', '工具与扩展', '数据与记忆', '服务与网络', '本地能力', '外观', '关于',
    ]);
    expect(groups).not.toContain('外观与宠物');
    expect(host.querySelector('.glass-tabs.is-grouped')).toBeTruthy();
    expect(labels(host, '.settings-sub-bar .settings-sub-tab')).toEqual(['通用', '快捷键']);
  });

  it('点击「服务与网络」展开 5 个子分段，且不显示原生 tab 头内容串页', async () => {
    (window as any).electronAPI = { hasLocalBackend: true, isShellMode: false };
    const host = await mount();
    const btn = [...host.querySelectorAll<HTMLButtonElement>('.settings-group-tab')]
      .find((b) => b.textContent?.trim() === '服务与网络');
    btn?.click();
    await nextTick(); await nextTick();
    expect(labels(host, '.settings-sub-bar .settings-sub-tab')).toEqual([
      '本机 IP', '商城服务端', '局域网访问', '共享服务', '短信验证码',
    ]);
    const lanBtn = [...host.querySelectorAll<HTMLButtonElement>('.settings-sub-bar .settings-sub-tab')]
      .find((b) => b.textContent?.trim() === '局域网访问');
    lanBtn?.click();
    await nextTick(); await nextTick();
    expect(lanBtn?.classList.contains('active')).toBe(true);
  });

  it('深链 ?pane=lan 自动高亮「服务与网络」，分组跟随 tab', async () => {
    (window as any).electronAPI = { hasLocalBackend: true, isShellMode: false };
    routerState.query = { pane: 'lan' };
    const host = await mount();
    expect(host.querySelector('.settings-group-tab.active')?.textContent?.trim()).toBe('服务与网络');
    expect(host.querySelector('.settings-sub-tab.active')?.textContent?.trim()).toBe('局域网访问');
  });

  it('深链 ?pane=pet（「更多 → 宠物伴星 → 宠物设置」）直达宠物配置，不显示设置分组栏', async () => {
    (window as any).electronAPI = { hasLocalBackend: true, isShellMode: false };
    routerState.query = { pane: 'pet' };
    const host = await mount();
    expect(host.querySelector('.settings-group-bar')).toBeNull();
    expect(host.querySelector('.settings-sub-bar')).toBeNull();
    expect(host.textContent).toContain('显示桌面宠物');
  });

  it('pane / embedded 模式不渲染桌面分组栏，保持原导航形态', async () => {
    const host = await mount({ embedded: true, pane: 'general' });
    expect(host.querySelector('.settings-group-bar')).toBeNull();
    expect(host.querySelector('.glass-tabs.is-grouped')).toBeNull();
  });
});

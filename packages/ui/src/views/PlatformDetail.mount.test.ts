// @vitest-environment jsdom
/**
 * PlatformDetail（模型管理弹窗）**真挂载**测试 —— 搜索 / 分类筛选端到端验证
 *
 * ★ 为什么还要这一层（前面已有两层）：
 *   ① utils/modelFilter.test.ts       → 过滤**语义**对不对（真跑，但不碰 UI）
 *   ② manageListSearchWiring.test.ts  → 接线**在不在**（读源码静态断言）
 *   两者加起来仍有一条缝：**UI 是否真的把过滤结果画出来**。
 *   用户实报的正是"页面难用"，所以这里把组件真挂进 jsdom、
 *   真敲关键字、真数卡片 DOM —— 证明「输入 → 过滤 → 渲染」整条链通。
 *
 * 依赖只 mock 掉数据源（pinia store）与路由（组件用不到跳转），
 * Element Plus / SearchToolbar / FormDialog 一律走**真组件**。
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';

// 只 mock 数据源：组件其余依赖全部用真实现
// ★ 白名单式 mock：**主链路每加一个 store 导出都必须同步**，否则组件 setup 时
//   拿到 undefined 直接抛错（本例：新增的 useModelPoolStore 漏了 → 10 个挂载用例全崩）。
vi.mock('../stores', () => {
  /** 假数据：刻意混入不同类型、大小写、空别名，贴近真实库 */
  const MODELS = [
    { id: 'm1', platformId: 'p1', modelId: 'qwen3.8-omni-flash-realtime', alias: '通义实时语音', type: 'llm', description: '实时语音对话', enabled: true, contextWindow: 1048576, priority: 80 },
    { id: 'm2', platformId: 'p1', modelId: 'deepseek-v4.1-flash', alias: 'DeepSeek', type: 'llm', description: '通用对话', enabled: true, contextWindow: null, priority: -20 },
    { id: 'm3', platformId: 'p1', modelId: 'text-embedding-v3', alias: '向量', type: 'embedding', description: '文本向量化', enabled: true, contextWindow: 8192 },
    { id: 'm4', platformId: 'p1', modelId: 'cosyvoice-v2', alias: 'CosyVoice', type: 'tts', description: '语音合成', enabled: true, contextWindow: 4096 },
  ];
  /** 可变平台行：内置 preset 平台按钮可见性用例通过 __setPlatformRow 切换后重新 mount */
  const platformRow: Record<string, any> = { id: 'p1', name: '百炼大模型', apiUrl: 'https://dashscope.aliyuncs.com', protocol: 'openai', status: 'healthy' };
  const store = {
    platforms: [platformRow],
    models: MODELS,
    apiKeys: [],
    loading: false,
    platformsLoaded: true,
    modelsLoaded: true,
    loadPlatforms: vi.fn(async () => {}),
    loadModels: vi.fn(async () => {}),
    updateModel: vi.fn(async () => {}),
    updatePlatform: vi.fn(async () => {}),
    deleteModel: vi.fn(async () => {}),
    addModel: vi.fn(async () => {}),
    testModel: vi.fn(),
    testModelCapability: vi.fn(),
    fetchRemoteModels: vi.fn(async () => []),
  };
  // 候选池 store（model-candidate-pools）：跨平台候选池走自己的**独立全量清单**，
  // 这里给同批假数据，供 `.pool-bar` 入口渲染 + 弹窗选项取数。
  const poolStore = {
    globalPools: { llm: [], vision: [], image: [], video: [] },
    platformPools: {},
    loaded: false,
    allModels: MODELS,
    modelsLoaded: true,
    load: vi.fn(async () => {}),
    loadPlatform: vi.fn(async () => ({ llm: [], vision: [], image: [], video: [] })),
    saveGlobal: vi.fn(async () => null),
    savePlatform: vi.fn(async () => null),
    ensureModels: vi.fn(async () => {}),
    platformPoolOf: () => ({ llm: [], vision: [], image: [], video: [] }),
  };
  return {
    usePlatformStore: () => store,
    useModelPoolStore: () => poolStore,
    /** 测试专用：整体替换平台行（切换 isBuiltin / presetKey），下次 mount 生效 */
    __setPlatformRow: (row: Record<string, any>) => {
      for (const k of Object.keys(platformRow)) delete platformRow[k];
      Object.assign(platformRow, row);
    },
  };
});

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { platformId: 'p1' } }),
  useRouter: () => ({ push: vi.fn() }),
}));

let PlatformDetail: any;
let app: App | null = null;

beforeAll(async () => {
  PlatformDetail = (await import('./PlatformDetail.vue')).default;
});

/** 挂载组件到真实 DOM，返回容器（每个用例独立挂载，避免互相污染） */
async function mount(extraProps: Record<string, any> = {}): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(PlatformDetail, { platformId: 'p1', embedded: true, ...extraProps });
  for (const [k, c] of Object.entries(Icons)) app.component(k, c as any);
  app.use(ElementPlus);
  app.use(createPinia());
  app.mount(host);
  await nextTick();
  await nextTick();
  return host;
}

/** 数**模型卡片**（排除末尾那张"添加模型"虚线卡，它是 .add-card） */
function cards(host: HTMLElement): HTMLElement[] {
  return [...host.querySelectorAll('.model-card:not(.add-card)')] as HTMLElement[];
}
function cardNames(host: HTMLElement): string[] {
  return cards(host).map((c) => c.querySelector('.model-card-name')?.textContent?.trim() || '');
}
/** 真实输入：改 value 并派发 input 事件（Vue 靠它同步 v-model） */
async function type(host: HTMLElement, text: string) {
  const input = host.querySelector('.st-input') as HTMLInputElement;
  expect(input, '搜索框必须真渲染出来').toBeTruthy();
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
  await nextTick();
}

describe('PlatformDetail 真挂载 · 搜索条真的画出来了', () => {
  it('搜索框 + 类型下拉 + 计数都渲染', async () => {
    const host = await mount();
    expect(host.querySelector('.st-input')).toBeTruthy();
    expect(host.querySelector('.model-filter-type')).toBeTruthy();
    // 全量时 4 张卡（外加 add-card）
    expect(cards(host)).toHaveLength(4);
  });

  it('模型卡片只保留测试与更多操作两枚按钮', async () => {
    const host = await mount();
    const actions = host.querySelector('.model-card-actions') as HTMLElement;
    expect(actions).toBeTruthy();
    expect(actions.querySelectorAll('button')).toHaveLength(2);
    expect(actions.querySelector('[aria-label="更多模型操作"]')).toBeTruthy();
  });

  it('模型卡片直接展示调度优先级', async () => {
    const host = await mount();
    expect(cards(host)[0].textContent).toContain('优先级 80');
    expect(cards(host)[1].textContent).toContain('优先级 -20');
  });

  it('模型卡片显示输入/输出价格；内置参考价带“参考”标记', async () => {
    const host = await mount();
    const priceCells = host.querySelectorAll('.price-stat');
    expect(priceCells).toHaveLength(4);
    expect(cards(host)[1].textContent).toContain('参考 ¥');
    expect(cards(host)[1].textContent).toContain('1M');
  });
});

describe('PlatformDetail 真挂载 · 输入关键字 → 卡片真的被筛掉', () => {
  it('按 modelId 搜：只剩 1 张卡', async () => {
    const host = await mount();
    await type(host, 'deepseek');
    expect(cardNames(host)).toEqual(['DeepSeek']);
  });

  it('按别名（中文）搜也命中', async () => {
    const host = await mount();
    await type(host, '向量');
    expect(cardNames(host)).toEqual(['向量']);
  });

  it('按描述搜也命中', async () => {
    const host = await mount();
    await type(host, '语音合成');
    expect(cardNames(host)).toEqual(['CosyVoice']);
  });

  it('大小写不敏感', async () => {
    const host = await mount();
    await type(host, 'COSYVOICE');
    expect(cardNames(host)).toEqual(['CosyVoice']);
  });

  it('搜不到时卡片清空并显示空态（不是留一片空白）', async () => {
    const host = await mount();
    await type(host, '不存在的模型zzz');
    expect(cards(host)).toHaveLength(0);
    expect(host.textContent).toContain('没有匹配的模型');
  });

  it('清空关键字后恢复全量', async () => {
    const host = await mount();
    await type(host, 'deepseek');
    expect(cards(host)).toHaveLength(1);
    await type(host, '');
    expect(cards(host)).toHaveLength(4);
  });
});

describe('PlatformDetail 真挂载 · 类型筛选真的生效', () => {
  it('类型下拉只列本平台真实出现的类型', async () => {
    const host = await mount();
    // 打开下拉，读选项文本
    const trigger = host.querySelector('.model-filter-type') as HTMLElement;
    trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    await nextTick();
    const opts = [...document.querySelectorAll('.el-select-dropdown__item')].map((o) => o.textContent?.trim());
    expect(opts).toContain('Embedding');
    expect(opts).toContain('语音合成(TTS)');
    // 不该出现平台里没有的类型
    expect(opts).not.toContain('图片生成');
  });
});

describe('PlatformDetail 真挂载 · 卸干净（不给下一个用例留 DOM）', () => {
  it('组件卸载后宿主清空', async () => {
    const host = await mount();
    app?.unmount();
    app = null;
    expect(host.innerHTML).toBe('');
  });
});

/**
 * ★ 2026-10-18 用户实报：管理模型弹窗里，DeepSeek / Z.ai 这类**内置目录平台**
 *   （is_builtin=1 且 preset_key 非空）没有「拉取远程模型 / 批量 / 手动添加」按钮，
 *   而自建平台（如 agnes）有。根因：模板 v-if 只按 `!platform?.isBuiltin` 一刀切，
 *   与数据层守卫（`isBuiltin && !presetKey` 才禁，见 stores/platform.ts）不一致。
 *   这三个用例钉住修好后的口径：preset 内置平台开放入口，非目录内置平台仍隐藏。
 */
describe('PlatformDetail 真挂载 · 管理入口可见性（内置 preset 平台不再被一刀切）', () => {
  const DEFAULT_ROW = { id: 'p1', name: '百炼大模型', apiUrl: 'https://dashscope.aliyuncs.com', protocol: 'openai', status: 'healthy' };

  it('DeepSeek 这类 isBuiltin + presetKey 目录平台：三按钮与「添加模型」卡片都在', async () => {
    (await import('../stores') as any).__setPlatformRow({ ...DEFAULT_ROW, name: 'DeepSeek', isBuiltin: true, presetKey: 'deepseek' });
    const host = await mount();
    const btnTexts = [...host.querySelectorAll('.header-actions-desktop .el-button')].map((b) => b.textContent?.trim());
    expect(btnTexts).toContain('拉取远程模型');
    expect(btnTexts).toContain('批量');
    expect(btnTexts).toContain('手动添加');
    expect(host.querySelector('.add-card')).toBeTruthy();
  });

  it('非目录内置平台（isBuiltin 且无 presetKey）：入口仍然隐藏', async () => {
    (await import('../stores') as any).__setPlatformRow({ ...DEFAULT_ROW, name: '本地模型', isBuiltin: true });
    const host = await mount();
    expect(host.querySelector('.header-actions-desktop')).toBeFalsy();
    expect(host.querySelector('.add-card')).toBeFalsy();
  });

  it('普通自建平台（isBuiltin=false）：入口显示', async () => {
    (await import('../stores') as any).__setPlatformRow({ ...DEFAULT_ROW, isBuiltin: false });
    const host = await mount();
    expect(host.querySelector('.header-actions-desktop')).toBeTruthy();
    expect(host.querySelector('.add-card')).toBeTruthy();
  });
});

describe('PlatformDetail 真挂载 · 拉取后同步外层平台计数', () => {
  it('拉取远程模型成功会发出 models-changed', async () => {
    const onModelsChanged = vi.fn();
    const host = await mount({ onModelsChanged });
    const button = [...host.querySelectorAll('.header-actions-desktop button')]
      .find((node) => node.textContent?.includes('拉取远程模型')) as HTMLButtonElement | undefined;
    expect(button).toBeTruthy();

    button!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    expect(onModelsChanged).toHaveBeenCalledTimes(1);
  });
});

describe('PlatformDetail 真挂载 · 模型编辑弹窗分类与操作栏', () => {
  async function openEditor(): Promise<{ host: HTMLElement; dialog: HTMLElement }> {
    const host = await mount();
    (cards(host)[0] as HTMLElement).click();
    await nextTick();
    await nextTick();
    const dialog = (host.querySelector('.model-edit-dialog') || document.querySelector('.model-edit-dialog')) as HTMLElement;
    expect(dialog, '点击模型卡片后应打开编辑模型弹窗').toBeTruthy();
    return { host, dialog };
  }
  function cleanup(host: HTMLElement): void {
    app?.unmount();
    app = null;
    host.remove();
  }

  it('默认打开「常用」Tab，弹窗自适应高度且带四个分类 Tab', async () => {
    const { host, dialog } = await openEditor();
    expect(dialog.className).toContain('compact-dialog');
    const tabs = [...dialog.querySelectorAll('.model-dialog-tab')] as HTMLElement[];
    expect(tabs.map((tab) => tab.textContent?.replace(/\d+/g, '').trim())).toEqual(['常用', '能力', '调度', '价格']);
    expect(tabs[0].classList.contains('active')).toBe(true);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    const basic = dialog.querySelector('[aria-label="常用信息"]') as HTMLElement;
    const capabilities = dialog.querySelector('[aria-label="能力测试"]') as HTMLElement;
    expect(basic.style.display).not.toBe('none');
    expect(capabilities.style.display).toBe('none');
    expect(dialog.textContent).toContain('模型 ID');
    expect(dialog.textContent).toContain('显示别名');
    expect(dialog.textContent).toContain('上下文窗口');
    cleanup(host);
  });

  it('能力 Tab 用双列能力卡展示，测试按钮可点且与复选框对齐', async () => {
    const { host, dialog } = await openEditor();
    const tabs = [...dialog.querySelectorAll('.model-dialog-tab')] as HTMLElement[];
    tabs[1].click();
    await nextTick();
    await nextTick();
    expect(tabs[1].classList.contains('active')).toBe(true);
    const rows = [...dialog.querySelectorAll('.cap-row')] as HTMLElement[];
    expect(rows).toHaveLength(5);
    const testButtons = [...dialog.querySelectorAll('.cap-row .cap-test-btn')] as HTMLButtonElement[];
    expect(testButtons).toHaveLength(5);
    expect(testButtons[0].disabled).toBe(false);
    expect(dialog.querySelector('.cap-row-main .el-checkbox')).toBeTruthy();
    expect(dialog.textContent).toContain('工具 / MCP 调用');
    cleanup(host);
  });

  it('调度 Tab 五个优先级单选一行排布，价格 Tab 四栏与币种分组展示', async () => {
    const { host, dialog } = await openEditor();
    const tabs = [...dialog.querySelectorAll('.model-dialog-tab')] as HTMLElement[];
    tabs[2].click();
    await nextTick();
    await nextTick();
    expect(dialog.querySelectorAll('.priority-options .priority-option')).toHaveLength(5);
    expect(dialog.querySelectorAll('.priority-options .priority-option.active')).toHaveLength(0);
    expect((dialog.querySelector('.priority-custom input') as HTMLInputElement)?.value).toBe('80');
    tabs[3].click();
    await nextTick();
    await nextTick();
    expect(dialog.querySelectorAll('.price-grid .price-item')).toHaveLength(4);
    expect(dialog.querySelector('.price-currency-select')).toBeTruthy();
    expect(tabs[3].classList.contains('active')).toBe(true);
    cleanup(host);
  });

  it('底部状态提示与操作按钮分区对齐，新增模型时测试按钮禁用', async () => {
    const { host, dialog } = await openEditor();
    const footer = dialog.querySelector('.model-dialog-footer') as HTMLElement;
    expect(footer).toBeTruthy();
    expect(footer.querySelector('.model-dialog-footer-info')?.textContent).toContain('保存后会立即应用到后续调用');
    const buttons = [...footer.querySelectorAll('.model-dialog-footer-actions .el-button')] as HTMLButtonElement[];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['取消', '保存修改']);
    cleanup(host);

    const addHost = await mount();
    (addHost.querySelector('.add-card') as HTMLElement).click();
    await nextTick();
    await nextTick();
    const addDialog = (addHost.querySelector('.model-edit-dialog') || document.querySelector('.model-edit-dialog')) as HTMLElement;
    expect(addDialog.textContent).toContain('添加模型');
    const addCapTab = [...addDialog.querySelectorAll('.model-dialog-tab')][1] as HTMLElement;
    addCapTab.click();
    await nextTick();
    const addTestButtons = [...addDialog.querySelectorAll('.cap-row .cap-test-btn')] as HTMLButtonElement[];
    expect(addTestButtons.every((button) => button.disabled)).toBe(true);
    cleanup(addHost);
  });
});

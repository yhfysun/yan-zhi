// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import CncStudioWorkbench from './CncStudioWorkbench.vue';
import { activeMode, setLead } from '../stores/mode';
import { createDefaultCadDocument } from '../components/cnc-studio/cad/cadDocument';

vi.mock('../components/cnc-studio/CncModelStage.vue', () => ({
  default: {
    name: 'CncModelStage',
    props: ['params', 'printer', 'previewMode'],
    template: '<div data-test="model-stage">3D 模型视口 {{ params.template }} · {{ previewMode }}</div>',
  },
}));

vi.mock('../components/cnc-studio/CncAssistant.vue', () => ({
  default: {
    name: 'CncAssistant',
    props: {
      params: Object,
      printer: Object,
      checks: Array,
      estimate: Object,
      main: { type: Boolean, default: false },
    },
    template: '<div data-test="assistant">AI 打印工程师 {{ main ? "工作形态" : "审查形态" }}</div>',
  },
}));

vi.mock('../components/cnc-studio/CncDevicePanel.vue', () => ({
  default: {
    name: 'CncDevicePanel',
    props: {
      modelName: String,
      stlBase64: String,
    },
    emits: ['close', 'notice'],
    template: '<div data-test="device-panel">设备与制造文件 {{ modelName }} {{ stlBase64 ? "含STL" : "无STL" }}</div>',
  },
}));

vi.mock('../components/cnc-studio/cad/CadManualWorkbench.vue', () => ({
  default: {
    name: 'CadManualWorkbench',
    props: {
      document: Object,
      printer: Object,
    },
    emits: ['update:document', 'metrics', 'notice'],
    template: '<div data-test="cad-manual">手动建模特征树 · {{ document.features.length }}</div>',
    methods: {
      replaceDocument() {},
      resetDocument() {},
      exportStl: async () => new Uint8Array(),
      exportStepBytes: async () => new Uint8Array(),
      rebuild: async () => undefined,
    },
  },
}));

vi.mock('../components/free-modeling/FreeModelWorkbench.vue', () => ({
  default: {
    name: 'FreeModelWorkbench',
    props: {
      document: Object,
      context: String,
    },
    emits: ['update:document', 'metrics', 'notice'],
    template: '<div data-test="free-model">自由建模工作台 · {{ document.objects.length }} 对象 · {{ context }}</div>',
  },
}));

let app: App | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
  activeMode.value = 'cnc-studio';
  setLead('cnc-studio', 'human');
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
  vi.restoreAllMocks();
});

async function mountWorkbench(): Promise<HTMLElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(CncStudioWorkbench);
  app.use(createPinia());
  app.use(ElementPlus);
  app.mount(host);
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
  return host;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('CncStudioWorkbench 挂载', () => {
  it('渲染参数、三维视口、检查与可审阅提案', async () => {
    const el = await mountWorkbench();
    expect(el.textContent).toContain('数控工作室');
    expect(el.textContent).toContain('模型参数');
    expect(el.textContent).toContain('打印前检查');
    expect(el.textContent).toContain('花瓶');
    expect(el.textContent).toContain('桌面收纳盒');
    expect(el.querySelector('[data-test="model-stage"]')).toBeTruthy();
    expect(el.querySelector('[data-test="assistant"]')).toBeTruthy();
    expect(el.textContent).toContain('可审阅提案');
    expect(el.textContent).toContain('打印提效提案');
    expect(el.textContent).not.toContain('非打印');
  });

  it('接受提案后写入层高并推进 revision', async () => {
    const el = await mountWorkbench();
    const accept = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('接受变更')) as HTMLButtonElement;
    expect(accept).toBeTruthy();
    accept.click();
    await nextTick();
    const layerInput = el.querySelector('#cnc-layer') as HTMLInputElement;
    expect(Number(layerInput.value)).toBeCloseTo(0.24, 2);
    expect(el.textContent).toMatch(/rev [2-9]/);
  });

  it('薄壁阻断时禁用 STL 导出并显示复核提示', async () => {
    const el = await mountWorkbench();
    const wallInput = el.querySelector('input[aria-label="壁厚数值"]') as HTMLInputElement;
    setInputValue(wallInput, '0.6');
    await nextTick();
    const exportButton = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('导出 STL')) as HTMLButtonElement;
    expect(exportButton.disabled).toBe(true);
    expect(el.textContent).toContain('先处理阻断项');
    expect(el.textContent).toContain('可打印性修复提案');
  });

  it('切到 AI 形态时显示工作形态助手与当前打印上下文', async () => {
    const el = await mountWorkbench();
    setLead('cnc-studio', 'ai');
    await nextTick();
    await nextTick();
    expect(el.querySelector('[data-test="assistant"]')?.textContent).toContain('工作形态');
    expect(el.textContent).toContain('当前打印上下文');
    expect(el.textContent).toContain('风险分');
  });

  it('切到精确零件后显示真实 B-Rep 特征工作面，并可返回模板', async () => {
    const el = await mountWorkbench();
    const manual = [...el.querySelectorAll('button')].find((button) => button.textContent?.trim() === '精确零件') as HTMLButtonElement;
    expect(manual).toBeTruthy();
    manual.click();
    await nextTick();
    expect(el.querySelector('[data-test="cad-manual"]')?.textContent).toContain('手动建模特征树');
    expect(el.textContent).toContain('真实 B-Rep · 特征树重算');
    const template = [...el.querySelectorAll('button')].find((button) => button.textContent?.trim() === '模板') as HTMLButtonElement;
    template.click();
    await nextTick();
    expect(el.querySelector('[data-test="model-stage"]')).toBeTruthy();
  });

  it('切到自由建模后复用共享建模工作台并进入打印链路', async () => {
    const el = await mountWorkbench();
    const free = [...el.querySelectorAll('button')].find((button) => button.textContent?.trim() === '自由建模') as HTMLButtonElement;
    expect(free).toBeTruthy();
    free.click();
    await nextTick();
    expect(el.querySelector('[data-test="free-model"]')?.textContent).toContain('自由建模工作台');
    expect(el.querySelector('[data-test="free-model"]')?.textContent).toContain('print');
    expect(el.textContent).toContain('点线面 · 细分修改器 · 打印链路');
  });

  it('接收获模工作室工程零件交接并进入精确零件工作面', async () => {
    localStorage.setItem('yz.cnc-studio.free-handoff.v1', JSON.stringify({
      domain: 'cad',
      title: '工程支架',
      cad: createDefaultCadDocument(),
    }));
    window.location.hash = '#/cnc-studio?from=modeling-studio';
    const el = await mountWorkbench();
    expect(el.querySelector('[data-test="cad-manual"]')?.textContent).toContain('1');
    expect(el.textContent).toContain('真实 B-Rep · 特征树重算');
    const titleInput = el.querySelector('input[aria-label="项目名称"]') as HTMLInputElement;
    expect(titleInput.value).toBe('工程支架');
  });

  it('打开设备与发送面板时把当前模型 STL 交给面板', async () => {
    const el = await mountWorkbench();
    const open = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('设备与发送')) as HTMLButtonElement;
    expect(open).toBeTruthy();
    open.click();
    await nextTick();
    const panel = el.querySelector('[data-test="device-panel"]');
    expect(panel?.textContent).toContain('桌面收纳盒');
    expect(panel?.textContent).toContain('含STL');
  });
});

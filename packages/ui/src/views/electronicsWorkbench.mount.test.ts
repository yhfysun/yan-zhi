// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import ElectronicsWorkbench from './ElectronicsWorkbench.vue';
import { activeMode, setLead } from '../stores/mode';

vi.mock('../components/electronics/ElectronicsCircuitStudio.vue', () => ({
  default: { name: 'CircuitStudio', template: '<div data-test="board-studio">自由电路设计</div>' },
}));
vi.mock('../components/electronics/ElectronicsRobotLab.vue', () => ({
  default: { name: 'RobotLab', template: '<div data-test="robot-lab">机器人工坊</div>' },
}));
vi.mock('../components/electronics/ElectronicsSmartSwitch.vue', () => ({
  default: { name: 'SmartSwitch', template: '<div data-test="smart-switch">懒人开关</div>' },
}));
vi.mock('../components/electronics/ElectronicsAssistant.vue', () => ({
  default: {
    name: 'ElectronicsAssistant',
    props: {
      tab: String,
      title: String,
      stats: String,
      detail: String,
      ready: Boolean,
      context: String,
      main: { type: Boolean, default: false },
      compact: { type: Boolean, default: false },
    },
    template: '<div data-test="electronics-assistant">AI 硬件工程师 {{ main ? "工作形态" : "审查形态" }}</div>',
  },
}));

let app: App | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  localStorage.clear();
  activeMode.value = 'electronics-studio';
  setLead('electronics-studio', 'human');
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
});

async function mount(): Promise<HTMLElement> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/electronics-studio', component: { template: '<div />' } },
      { path: '/cnc-studio', component: { template: '<div />' } },
      { path: '/embedded', component: { template: '<div />' } },
    ],
  });
  await router.push('/electronics-studio');
  await router.isReady();
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(ElectronicsWorkbench);
  app.use(router);
  app.mount(host);
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
  return host;
}

describe('ElectronicsWorkbench 挂载', () => {
  it('三块工作面同时挂载并按页签切换', async () => {
    const el = await mount();
    expect(el.querySelector('[data-test="board-studio"]')).toBeTruthy();
    expect(el.querySelector('[data-test="robot-lab"]')).toBeTruthy();
    expect(el.querySelector('[data-test="smart-switch"]')).toBeTruthy();
    expect(el.textContent).toContain('电路设计');
    expect(el.textContent).toContain('机器人工坊');
    expect(el.textContent).toContain('懒人开关');
    const smartTab = [...el.querySelectorAll('.elab-tabs button')].find((button) => button.textContent?.includes('懒人开关')) as HTMLButtonElement;
    smartTab.click();
    await nextTick();
    expect(smartTab.getAttribute('aria-selected')).toBe('true');
  });

  it('AI 形态使用工作形态助手，并提供跨模式入口', async () => {
    const el = await mount();
    setLead('electronics-studio', 'ai');
    await nextTick();
    expect(el.querySelector('[data-test="electronics-assistant"]')?.textContent).toContain('工作形态');
    expect(el.textContent).toContain('创客项目上下文');
    expect(el.textContent).toContain('去 CNC 做结构件');
  });
});

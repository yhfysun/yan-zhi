// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import ModelingStudioWorkbench from './ModelingStudioWorkbench.vue';

vi.mock('../components/free-modeling/FreeModelWorkbench.vue', () => ({
  default: {
    name: 'FreeModelWorkbench',
    props: ['document', 'context'],
    emits: ['update:document', 'metrics', 'send-to-cnc', 'notice'],
    template: '<div data-test="modeling-workbench">{{ context }} · {{ document.name }} · {{ document.objects.length }}</div>',
    methods: {
      resetDocument() {},
      replaceDocument() {},
    },
  },
}));

vi.mock('../components/cnc-studio/cad/CadManualWorkbench.vue', () => ({
  default: {
    name: 'CadManualWorkbench',
    props: ['document', 'printer'],
    emits: ['update:document', 'metrics', 'notice', 'save', 'export-stl'],
    template: '<div data-test="cad-workbench">工程零件 · {{ document.features.length }} 特征 · {{ printer.key }}</div>',
    methods: {
      resetDocument() {},
      replaceDocument() {},
      exportStl: async () => new Uint8Array(),
      exportStepBytes: async () => new Uint8Array(),
      rebuild: async () => undefined,
    },
  },
}));

let app: App | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  localStorage.clear();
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
      { path: '/modeling-studio', component: { template: '<div />' } },
      { path: '/cnc-studio', component: { template: '<div />' } },
    ],
  });
  await router.push('/modeling-studio');
  await router.isReady();
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(ModelingStudioWorkbench);
  app.use(router);
  app.mount(host);
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
  return host;
}

describe('ModelingStudioWorkbench', () => {
  it('默认进入人物体块模板并显示完整建模工作台', async () => {
    const el = await mount();
    expect(el.textContent).toContain('建模工作室');
    expect(el.querySelector('[data-test="modeling-workbench"]')?.textContent).toContain('studio');
    expect(el.querySelector('[data-test="modeling-workbench"]')?.textContent).toContain('Q 版人物体块');
  });

  it('提供项目导入、导出和送入数控入口', async () => {
    const el = await mount();
    expect([...el.querySelectorAll('button')].some((button) => button.textContent?.includes('送入数控'))).toBe(true);
    expect([...el.querySelectorAll('button')].some((button) => button.textContent?.includes('项目'))).toBe(true);
  });

  it('可在自由建模与工程零件之间切换并复用 OCCT 精确建模工作面', async () => {
    const el = await mount();
    const cad = [...el.querySelectorAll('button')].find((button) => button.textContent?.trim() === '工程零件') as HTMLButtonElement;
    expect(cad).toBeTruthy();
    cad.click();
    await nextTick();
    expect(el.querySelector('[data-test="cad-workbench"]')?.textContent).toContain('工程零件');
    expect(el.querySelector('[data-test="cad-workbench"]')?.textContent).toContain('desktop-256');
    expect(el.textContent).toContain('STEP');
    expect(el.textContent).toContain('STL');
  });
});

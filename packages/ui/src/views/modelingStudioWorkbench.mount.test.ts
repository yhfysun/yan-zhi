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

vi.mock('../components/cnc-studio/cad/CadSketchWorkbench.vue', () => ({
  default: {
    name: 'CadSketchWorkbench',
    props: ['entry'],
    emits: ['update:entry'],
    template: '<div data-test="sketch-workbench">草图 · {{ entry.name }}</div>',
  },
}));

vi.mock('../components/cnc-studio/cad/CadAssemblyWorkbench.vue', () => ({
  default: {
    name: 'CadAssemblyWorkbench',
    props: ['assembly', 'parts', 'documents'],
    emits: ['update:assembly'],
    template: '<div data-test="assembly-workbench">装配 · {{ assembly.components.length }} 实例</div>',
  },
}));

vi.mock('../components/cnc-studio/cad/CadDrawingWorkbench.vue', () => ({
  default: {
    name: 'CadDrawingWorkbench',
    props: ['entry', 'parts', 'documents'],
    emits: ['update:drawing'],
    template: '<div data-test="drawing-workbench">工程图 · {{ entry.sheet.views.length }} 视图</div>',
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

  it('可切换草图约束、装配和工程图工作面，并维护项目配置', async () => {
    const el = await mount();
    const clickLabel = async (label: string) => {
      const button = [...el.querySelectorAll('button')]
        .find((item) => item.textContent?.trim() === label) as HTMLButtonElement;
      expect(button, `找不到按钮 ${label}`).toBeTruthy();
      button.click();
      await nextTick();
    };

    await clickLabel('草图约束');
    expect(el.querySelector('[data-test="sketch-workbench"]')?.textContent).toContain('矩形草图');
    await clickLabel('装配');
    expect(el.querySelector('[data-test="assembly-workbench"]')?.textContent).toContain('1 实例');
    await clickLabel('工程图');
    expect(el.querySelector('[data-test="drawing-workbench"]')?.textContent).toContain('4 视图');

    const configSelect = el.querySelector('.msw-config-select') as HTMLSelectElement;
    expect(configSelect).toBeTruthy();
    expect(configSelect.options).toHaveLength(1);
    const configButton = [...el.querySelectorAll('button')]
      .find((item) => item.textContent?.trim() === '配置') as HTMLButtonElement;
    configButton.click();
    await nextTick();
    expect((el.querySelector('.msw-config-select') as HTMLSelectElement).options).toHaveLength(2);
  });
});

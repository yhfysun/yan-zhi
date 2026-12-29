// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import FreeModelWorkbench from './FreeModelWorkbench.vue';
import { createFreeModelDocument } from './freeModelDocument';

vi.mock('./FreeModelViewport.vue', () => ({
  default: {
    name: 'FreeModelViewport',
    props: ['document', 'selectedObjectId', 'componentMode', 'transformMode', 'selectedIndices'],
    emits: ['select-object', 'select-component', 'commit-object', 'commit-components'],
    template: '<div data-test="free-viewport">{{ componentMode }} {{ document.objects.length }}</div>',
    methods: { fit() {} },
  },
}));

let app: App | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
  vi.restoreAllMocks();
});

function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(FreeModelWorkbench, {
    document: createFreeModelDocument('general'),
    context: 'studio',
  });
  app.mount(host);
  return host;
}

describe('FreeModelWorkbench', () => {
  it('添加基础体并实时更新对象栈和视口文档', async () => {
    const el = mount();
    expect(el.textContent).toContain('1 个对象');
    const addSphere = el.querySelector('button[title="添加球体"]') as HTMLButtonElement;
    expect(addSphere).toBeTruthy();
    addSphere.click();
    await nextTick();
    expect(el.textContent).toContain('2 个对象');
    expect(el.querySelector('[data-test="free-viewport"]')?.textContent).toContain('2');
  });

  it('把生成器烘焙为可编辑多边形并添加非破坏修改器', async () => {
    const el = mount();
    const convert = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('转为多边形')) as HTMLButtonElement;
    convert.click();
    await nextTick();
    expect(el.textContent).toContain('可编辑多边形');
    const subdivide = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('细分曲面')) as HTMLButtonElement;
    expect(subdivide).toBeTruthy();
    subdivide.click();
    await nextTick();
    expect(el.querySelector('.fmw-modifier-row')?.textContent).toContain('细分曲面');
  });

  it('切换点线面模式并把快捷键状态传给共享视口', async () => {
    const el = mount();
    const face = [...el.querySelectorAll('button')].find((button) => button.textContent?.trim() === '面') as HTMLButtonElement;
    face.click();
    await nextTick();
    expect(el.querySelector('[data-test="free-viewport"]')?.textContent).toContain('face');
    expect(el.querySelector('.fmw-stage-chip.is-accent')).toBeTruthy();
  });
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import FreeModelWorkbench from './FreeModelWorkbench.vue';
import { createFreeModelDocument } from './freeModelDocument';

vi.mock('./FreeModelViewport.vue', () => ({
  default: {
    name: 'FreeModelViewport',
    props: ['document', 'selectedObjectId', 'componentMode', 'transformMode', 'selectedIndices', 'paintBrush', 'seamEdges', 'seamMode'],
    emits: ['select-object', 'select-component', 'commit-object', 'commit-components', 'toggle-seam', 'paint-commit'],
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

  it('启用材质后渲染 C4D 投射、表面属性与 UV 展开面板', async () => {
    const el = mount();
    expect(el.textContent).toContain('材质与纹理');
    const enable = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('启用材质')) as HTMLButtonElement;
    expect(enable).toBeTruthy();
    enable.click();
    await nextTick();
    // 投射分段按钮 + 纹理色板 + 表面滑块 + UV 展开区块应出现
    const cyl = el.querySelector('[data-projection="cylindrical"]') as HTMLButtonElement;
    expect(cyl).toBeTruthy();
    expect(el.querySelector('[data-projection="uvw"]')).toBeTruthy();
    expect(el.querySelectorAll('.fmw-tex-chip').length).toBe(6);
    expect(el.textContent).toContain('UV 展开');
    expect(el.textContent).toContain('基础色纹理');
    const ranges = [...el.querySelectorAll('.fmw-slider-list input[type="range"]')];
    expect(ranges.length).toBeGreaterThanOrEqual(5);
    cyl.click();
    await nextTick();
    expect(el.querySelector('[data-projection="cylindrical"]')?.classList.contains('active')).toBe(true);
  });

  it('选择程序纹理色板后出现双色拾取器', async () => {
    const el = mount();
    const enable = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('启用材质')) as HTMLButtonElement;
    enable.click();
    await nextTick();
    const noise = el.querySelector('[data-texture="noise"]') as HTMLButtonElement;
    expect(noise).toBeTruthy();
    noise.click();
    await nextTick();
    const colors = [...el.querySelectorAll('.fmw-texture-colors input[type="color"]')];
    expect(colors.length).toBeGreaterThanOrEqual(2);
    // 密度/种子参数出现，且色板 active
    expect(el.querySelector('[data-texture="noise"]')?.classList.contains('active')).toBe(true);
    expect((el.querySelector('.fmw-texture-grid input[type="number"]') as HTMLInputElement).value).toBeTruthy();
  });

  it('切回纯色移除纹理参数区', async () => {
    const el = mount();
    const enable = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('启用材质')) as HTMLButtonElement;
    enable.click();
    await nextTick();
    (el.querySelector('[data-texture="checker"]') as HTMLButtonElement).click();
    await nextTick();
    expect(el.querySelector('.fmw-texture-grid')).toBeTruthy();
    (el.querySelector('[data-texture="none"]') as HTMLButtonElement).click();
    await nextTick();
    expect(el.querySelector('.fmw-texture-grid')).toBeFalsy();
  });

  it('绘制模式向视口传入笔刷参数', async () => {
    const el = mount();
    const paint = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('绘制')) as HTMLButtonElement;
    paint.click();
    await nextTick();
    expect([...el.querySelectorAll('button')].some((b) => b.textContent?.includes('退出绘制'))).toBe(true);
    expect(el.querySelector('.fmw-brush-row')).toBeTruthy();
  });
});

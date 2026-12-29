// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import ElectronicsSchematicStudio from './ElectronicsSchematicStudio.vue';

vi.mock('./ElectronicsSchematicCanvas.vue', () => ({
  default: {
    name: 'ElectronicsSchematicCanvas',
    props: ['document', 'selectedComponentId', 'selectedWireId', 'activeTool', 'focusedIds'],
    emits: ['select-component', 'select-wire', 'move-component', 'connect', 'clear-selection'],
    template: '<div data-test="schematic-canvas">{{ document.components.length }} 器件 · {{ activeTool }}</div>',
    methods: { fit() {} },
  },
}));

let app: App | null = null;
let host: HTMLElement | null = null;

beforeEach(() => localStorage.clear());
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
  app = createApp(ElectronicsSchematicStudio);
  app.mount(host);
  return host;
}

describe('ElectronicsSchematicStudio', () => {
  it('默认载入可连接的开关原理图并显示确定性 ERC', async () => {
    const el = mount();
    await nextTick();
    expect(el.querySelector('[data-test="schematic-canvas"]')?.textContent).toContain('7 器件');
    expect(el.textContent).toContain('0 错误');
    expect(el.textContent).toContain('引脚连接');
    expect(el.textContent).toContain('LED 均有电阻');
  });

  it('空白图添加器件后立即产生悬空引脚错误', async () => {
    const el = mount();
    const blank = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('空白图')) as HTMLButtonElement;
    blank.click();
    await nextTick();
    expect(el.querySelector('[data-test="schematic-canvas"]')?.textContent).toContain('0 器件');
    const resistor = el.querySelector('button[title="添加电阻"]') as HTMLButtonElement;
    resistor.click();
    await nextTick();
    expect(el.querySelector('[data-test="schematic-canvas"]')?.textContent).toContain('1 器件');
    expect(el.textContent).toContain('2 处悬空');
  });

  it('ERC 通过后可转换到 PCB 原型并写入现有布局存储', async () => {
    const el = mount();
    const sync = [...el.querySelectorAll('button')].find((button) => button.textContent?.includes('同步 PCB')) as HTMLButtonElement;
    expect(sync.disabled).toBe(false);
    sync.click();
    await nextTick();
    const saved = JSON.parse(localStorage.getItem('yz.electronics-studio.board.v1') || 'null');
    expect(saved?.format).toBeUndefined();
    expect(saved?.parts?.length).toBe(7);
    expect(saved?.nets?.length).toBeGreaterThanOrEqual(3);
  });
});

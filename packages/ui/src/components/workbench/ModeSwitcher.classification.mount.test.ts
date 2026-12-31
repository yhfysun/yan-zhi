// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computed, createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import * as Icons from '@element-plus/icons-vue';

const source = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'ModeSwitcher.vue'),
  'utf8',
);

const push = vi.fn(async () => true);
const setMode = vi.fn();
const requestModeReset = vi.fn();
const activeMode = ref('office');
const modes = [
  { key: 'office', label: '办公模式', icon: 'ChatDotRound', desc: '文档 · 表格', route: '/chat' },
  { key: 'dev', label: '开发模式', icon: 'Monitor', desc: '写代码 · 改 Bug', route: '/code', pluginId: 'dev-mode' },
  { key: 'learning', label: '学习模式', icon: 'Reading', desc: '课程 · 图书馆', route: '/learning-v2', pluginId: 'learning-mode' },
  { key: 'novel', label: '小说工作室', icon: 'EditPen', desc: '章节写作', route: '/novel', pluginId: 'novel-studio' },
];

vi.mock('../../stores/mode', () => ({
  activeMode,
  allModeDefs: computed(() => modes),
  visibleModeDefs: computed(() => modes),
  formOf: () => 'work',
  requestModeReset,
  setMode,
  modeRoute: (key: string) => modes.find((mode) => mode.key === key)?.route || '/chat',
}));

vi.mock('../../stores/plugin', () => ({
  usePluginStore: () => ({
    loaded: true,
    plugins: modes.filter((mode) => mode.pluginId).map((mode) => ({
      manifest: { id: mode.pluginId },
      state: 'enabled',
    })),
    refresh: vi.fn(async () => undefined),
  }),
}));

vi.mock('../../api/client', () => ({ isCapacitor: false }));
vi.mock('../../utils/modeWindow', () => ({ isModeWindow: () => false }));
vi.mock('../../composables/useTitleBarOverlay', () => ({
  setTitleBarOverlayOpen: vi.fn(),
}));
vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/chat' }),
  useRouter: () => ({ push }),
}));

const PopoverStub = defineComponent({
  name: 'ElPopover',
  props: ['visible', 'disabled', 'trigger', 'placement', 'showArrow', 'showAfter', 'hideAfter', 'width', 'popperClass'],
  emits: ['update:visible'],
  setup(_props, { slots }) {
    return () => h('div', { class: 'popover-stub' }, [slots.reference?.(), slots.default?.()]);
  },
});

const IconStub = defineComponent({
  name: 'ElIcon',
  setup(_props, { slots }) {
    return () => h('span', { class: 'icon-stub' }, slots.default?.());
  },
});

let Component: any;
let app: App | null = null;

beforeAll(async () => {
  Component = (await import('./ModeSwitcher.vue')).default;
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  activeMode.value = 'office';
  push.mockClear();
  setMode.mockClear();
  requestModeReset.mockClear();
});

describe('ModeSwitcher · 分类面板', () => {
  it('分类与模式卡同源，切分类后只展示该组模式', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(Component);
    app.component('ElPopover', PopoverStub);
    app.component('ElIcon', IconStub);
    for (const [key, component] of Object.entries(Icons)) app.component(key, component as any);
    app.mount(host);
    await nextTick();

    const tabs = [...host.querySelectorAll<HTMLButtonElement>('.mode-group-tab')];
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      '办公与运营1 个模式',
      '专业工作1 个模式',
      '学习与职业1 个模式',
      '创意与娱乐1 个模式',
    ]);
    expect(host.querySelectorAll('.mode-card')).toHaveLength(1);
    expect(host.querySelector('.mode-card')?.textContent).toContain('办公');

    tabs[1].click();
    await nextTick();
    expect(host.querySelectorAll('.mode-card')).toHaveLength(1);
    expect(host.querySelector('.mode-card')?.textContent).toContain('开发');

    host.querySelector<HTMLButtonElement>('.mode-card')?.click();
    await nextTick();
    expect(setMode).toHaveBeenCalledWith('dev');
    expect(push).toHaveBeenCalledWith('/code');
  });

  it('再次点击当前模式会请求工作台回到模式根视图', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(Component);
    app.component('ElPopover', PopoverStub);
    app.component('ElIcon', IconStub);
    for (const [key, component] of Object.entries(Icons)) app.component(key, component as any);
    app.mount(host);
    await nextTick();

    (host.querySelector('.mode-card') as HTMLButtonElement).click();
    expect(requestModeReset).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });
});

describe('ModeSwitcher · 分类面板固定高度（2026-12-31 用户实报 hover 换分类跳高）', () => {
  it('少模式组（≤4）退单列铺满，is-single 类生效', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(Component);
    app.component('ElPopover', PopoverStub);
    app.component('ElIcon', IconStub);
    for (const [key, component] of Object.entries(Icons)) app.component(key, component as any);
    app.mount(host);
    await nextTick();

    const grid = host.querySelector('.mode-card-grid');
    expect(grid).toBeTruthy();
    expect(grid?.classList.contains('is-single')).toBe(true);
  });

  it('网格固定 6 行、单列阈值 4、弹层上限放宽到 624px（源码口径）', () => {
    expect(source).toContain('grid-template-rows: repeat(6, 66px)');
    expect(source).toContain('SINGLE_COLUMN_MAX = 4');
    expect(source).toContain('.mode-card-grid.is-single');
    expect(source).toContain('max-height: min(624px, calc(100vh - 48px))');
    // 小屏恢复自然高度
    expect(source).toContain('grid-template-rows: none');
  });
});

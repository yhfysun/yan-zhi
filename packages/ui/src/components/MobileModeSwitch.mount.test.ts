// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { computed, createApp, nextTick, ref, type App } from 'vue';
import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';

const push = vi.fn(async () => true);
const setMode = vi.fn();
const modes = [
  { key: 'office', label: '办公模式', icon: 'ChatDotRound', desc: '文档 · 表格', route: '/chat' },
  { key: 'qa', label: '测试模式', icon: 'Aim', desc: 'HTTP · 断言', route: '/qa', pluginId: 'qa-mode' },
  { key: 'novel', label: '小说工作室', icon: 'EditPen', desc: '章节写作', route: '/novel', pluginId: 'novel-studio' },
];

vi.mock('../stores/mode', () => ({
  activeMode: ref('office'),
  visibleModeDefs: computed(() => modes),
  formOf: () => 'work',
  setMode,
  modeRoute: (key: string) => modes.find((mode) => mode.key === key)?.route || '/chat',
}));

vi.mock('../stores/plugin', () => ({
  usePluginStore: () => ({
    loaded: true,
    plugins: [
      { manifest: { id: 'qa-mode' }, state: 'enabled' },
      { manifest: { id: 'novel-studio' }, state: 'disabled' },
    ],
    refresh: vi.fn(async () => undefined),
  }),
}));

vi.mock('../api/client', () => ({ isCapacitor: false }));
vi.mock('../router', () => ({ default: { push } }));

let Component: any;
let app: App | null = null;

beforeAll(async () => {
  Component = (await import('./MobileModeSwitch.vue')).default;
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  push.mockClear();
  setMode.mockClear();
});

describe('MobileModeSwitch · 分类选择', () => {
  it('按统一分类展示，点分类可过滤，禁用插件给出明确原因', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp(Component);
    for (const [key, component] of Object.entries(Icons)) app.component(key, component as any);
    app.use(ElementPlus);
    app.mount(host);
    await nextTick();

    host.querySelector<HTMLButtonElement>('.mode-pill')?.click();
    await nextTick();
    await nextTick();

    const sheet = document.body.querySelector('.mode-sheet');
    expect(sheet).toBeTruthy();
    expect(sheet?.textContent).toContain('全部');
    expect(sheet?.textContent).toContain('办公与运营');
    expect(sheet?.textContent).toContain('专业工作');
    expect(sheet?.textContent).toContain('创意与娱乐');

    const workTab = [...document.body.querySelectorAll<HTMLButtonElement>('.mode-sheet-tab')]
      .find((button) => button.textContent?.includes('专业工作'));
    workTab?.click();
    await nextTick();
    expect(document.body.querySelectorAll('.mode-option')).toHaveLength(1);
    expect(document.body.querySelector('.mode-option')?.textContent).toContain('测试');

    document.body.querySelector<HTMLButtonElement>('.mode-option')?.click();
    await nextTick();
    expect(setMode).toHaveBeenCalledWith('qa');
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith('/qa'));

    host.querySelector<HTMLButtonElement>('.mode-pill')?.click();
    await nextTick();
    const novel = [...document.body.querySelectorAll<HTMLButtonElement>('.mode-option')]
      .find((button) => button.textContent?.includes('小说工作室'));
    expect(novel?.disabled).toBe(true);
    expect(novel?.textContent).toContain('对应插件未启用');
  });
});

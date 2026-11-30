// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';

const routerPush = vi.fn();

vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/chat' }),
  useRouter: () => ({ push: routerPush }),
}));

vi.mock('../../composables/chat/useChat', async () => {
  const { ref } = await import('vue');
  const conversations = [
    { id: 'conv-current', title: '当前任务', updatedAt: 20 },
    { id: 'conv-running', title: '正在运行的任务', updatedAt: 10 },
  ];
  const store = {
    conversations,
    currentConvId: 'conv-current',
    runningConvIds: new Set(['conv-running']),
  };
  return {
    useChat: () => ({
      store,
      sideTab: ref('chat'),
      selectConv: vi.fn(),
    }),
  };
});

vi.mock('../../stores/officeWorkbench', () => ({
  setOfficePanel: vi.fn(),
}));

vi.mock('../../stores/mode', () => ({
  setMode: vi.fn(),
}));

vi.mock('../chat/ChatSidebar.vue', () => ({
  default: { template: '<div class="chat-sidebar-stub"></div>' },
}));

import OfficeAiSidebar from './OfficeAiSidebar.vue';

let app: App | null = null;
let host: HTMLElement;

async function mountSidebar(): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(OfficeAiSidebar);
  app.mount(host);
  await nextTick();
}

describe('OfficeAiSidebar 交互', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    host?.remove();
    vi.clearAllMocks();
  });

  it('删除六个快捷入口，并渲染当前任务与运行任务状态', async () => {
    await mountSidebar();

    expect(host.querySelector('.oai-nav')).toBeNull();
    expect(host.querySelector('.chat-sidebar-stub')).not.toBeNull();
    expect(host.querySelector('.oai-current-dot')).not.toBeNull();
    expect(host.querySelector('.oai-running-ring')).not.toBeNull();
    expect(host.querySelector('.oai-recent-resize')).not.toBeNull();

    const current = host.querySelector('[aria-current="page"]');
    const running = host.querySelector('[aria-label="正在运行的任务，运行中"]');
    expect(current?.textContent).toContain('当前任务');
    expect(running?.textContent).toContain('正在运行的任务');
  });

  it('上下拖动分隔条会调整高度并持久化', async () => {
    localStorage.setItem('yz.office.ai.recent-height', '120');
    await mountSidebar();

    const recent = host.querySelector('.oai-recent') as HTMLElement;
    const handle = host.querySelector('.oai-recent-resize') as HTMLElement;
    expect(recent.style.height).toBe('120px');

    handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientY: 100 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientY: 160 }));
    await nextTick();

    expect(recent.style.height).toBe('180px');
    window.dispatchEvent(new MouseEvent('pointerup', { clientY: 160 }));
    expect(localStorage.getItem('yz.office.ai.recent-height')).toBe('180');
  });
});

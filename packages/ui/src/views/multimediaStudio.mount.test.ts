// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { setLead } from '../stores/mode';
import DramaWorkbench from './DramaWorkbench.vue';

const chatMock = vi.hoisted(() => ({
  input: { value: '' },
  chatModels: {
    value: [{ id: 'm1', platformId: 'p1', modelId: 'test-model', alias: 'TestModel', type: 'llm', enabled: true }],
  },
  platformStore: { platforms: [], models: [] },
  store: { createConversation: vi.fn(async () => 'conv_quick') },
  selectConv: vi.fn(async () => {}),
  send: vi.fn(async () => {}),
}));
const routerPush = vi.hoisted(() => vi.fn());

vi.mock('../composables/chat/useChat', () => ({ useChat: () => chatMock }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: routerPush }) }));
vi.mock('../components/drama/DramaProductionStudio.vue', () => ({
  default: {
    template: '<div data-test="drama-studio">短剧制片台</div>',
    methods: { startProduction() {}, focusShot() {}, backToLibrary() {} },
  },
}));
vi.mock('../components/drama/DirectorAssistantPanel.vue', () => ({
  default: { props: ['context'], template: '<aside data-test="media-team">媒体团队</aside>' },
}));
vi.mock('../components/drama/DirectorRunCanvas.vue', () => ({
  default: { props: ['context', 'dispatching'], template: '<div data-test="director-run">制作运行</div>' },
}));
vi.mock('../components/chat/ChatMessageList.vue', () => ({
  default: { template: '<div data-test="quick-messages"></div>' },
}));
vi.mock('../components/chat/ChatInputArea.vue', () => ({
  default: { props: ['hideAgentBar'], template: '<div data-test="quick-input"></div>' },
}));

let app: App | null = null;
let host: HTMLElement | null = null;

async function settle(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
  }
}

async function mountStudio(): Promise<HTMLElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(DramaWorkbench);
  app.mount(host);
  await settle();
  return host;
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
  chatMock.input.value = '';
  chatMock.store.createConversation.mockReset();
  chatMock.store.createConversation.mockResolvedValue('conv_quick');
  chatMock.selectConv.mockReset();
  chatMock.selectConv.mockResolvedValue(undefined);
  chatMock.send.mockReset();
  chatMock.send.mockResolvedValue(undefined);
  routerPush.mockReset();
  setLead('director', 'human');
});

afterEach(() => {
  setLead('director', 'human');
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
  vi.restoreAllMocks();
});

describe('多媒体工作室挂载', () => {
  it('默认展示短剧/漫剧制片台与多种创作类型，主智能体是多媒体制作人', async () => {
    const el = await mountStudio();
    expect(el.querySelector('.ms-topbar')?.textContent).toContain('多媒体工作室');
    expect(el.querySelector('.ms-topbar')?.textContent).toContain('多媒体制作人');
    for (const label of ['短剧 / 漫剧', '口播 / 解说', '图片 / 海报', '音频 / 配音', '视频 / 混剪']) {
      expect(el.textContent).toContain(label);
    }
    expect(el.querySelector('[data-test="drama-studio"]')).toBeTruthy();
    expect(el.querySelector('[data-test="media-team"]')).toBeTruthy();
  });

  it('口播类型交给多媒体制作人创建真实会话，并切换到工作形态', async () => {
    const el = await mountStudio();
    const tab = Array.from(el.querySelectorAll('.ms-types button'))
      .find((button) => button.textContent?.includes('口播 / 解说')) as HTMLButtonElement;
    expect(tab).toBeTruthy();
    tab.click();
    await nextTick();

    expect(el.querySelector('.ms-quick')?.textContent).toContain('口播 / 解说');
    const textarea = el.querySelector('#ms-quick-goal') as HTMLTextAreaElement;
    textarea.value = '写一条 60 秒口播，讲清产品三个卖点';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    const start = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.includes('交给制作人开始')) as HTMLButtonElement;
    expect(start).toBeTruthy();
    start.click();
    await settle(8);

    expect(chatMock.store.createConversation).toHaveBeenCalledWith(
      expect.stringContaining('多媒体工作室｜口播 / 解说'),
      expect.objectContaining({
        agentId: 'a_builtin_media_producer',
        source: 'media-studio',
        sourceMeta: expect.objectContaining({ scope: 'multimedia-quick', creationType: 'script' }),
      }),
    );
    expect(chatMock.selectConv).toHaveBeenCalledWith('conv_quick');
    expect(chatMock.input.value).toContain('【多媒体工作室｜口播 / 解说】');
    expect(chatMock.send).toHaveBeenCalledTimes(1);
    expect(el.querySelector('.ms-quick-run')?.textContent).toContain('回到配置');
  });

  it('视频类型保留进入独立剪辑模式的出口', async () => {
    const el = await mountStudio();
    const tab = Array.from(el.querySelectorAll('.ms-types button'))
      .find((button) => button.textContent?.includes('视频 / 混剪')) as HTMLButtonElement;
    tab.click();
    await nextTick();
    const clip = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.includes('进入剪辑模式')) as HTMLButtonElement;
    expect(clip).toBeTruthy();
    clip.click();
    expect(routerPush).toHaveBeenCalledWith('/clip');
  });
});

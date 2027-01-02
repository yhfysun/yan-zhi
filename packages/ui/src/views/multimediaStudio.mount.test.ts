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
    emits: ['context-change', 'start-production', 'open-production', 'close'],
    template: '<div data-test="drama-studio">短剧制片台<button data-test="emit-context" type="button" @click="emitContext">选择镜头</button></div>',
    methods: {
      startProduction() {},
      focusShot() {},
      backToLibrary() {},
      emitContext(this: { $emit: (event: string, payload: unknown) => void }) {
        this.$emit('context-change', {
          projectId: 'p1',
          projectTitle: '雾隐镇的来客',
          posteredAt: 1,
          stage: 'episodes',
          progress: 0.2,
          episodeId: 'e1',
          episodeTitle: '第1集 雾中的车票',
          shotId: 's1',
          shotTitle: '末班车驶入浓雾',
          shotStatus: 'review',
          shotDuration: 5,
          characterNames: ['沈砚'],
          characterCount: 1,
          sceneCount: 1,
          shotCount: 5,
          pendingShotCount: 4,
          previsCount: 1,
          approvedShotCount: 1,
          proposalLocked: true,
          productionStatus: '',
          shots: [],
        });
      },
    },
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
const mediaApiMock = vi.hoisted(() => ({
  create: vi.fn(async (payload: any) => ({ id: 'mc_new', category: payload.category, name: payload.name, status: 'draft', meta: '', updatedAt: 1, conversationId: 'mc_new' })),
  detail: vi.fn(async (id: string) => ({ id, category: 'script', name: '口播项目', status: 'draft', meta: '', goal: '', brief: {}, updatedAt: 1, conversationId: id })),
  list: vi.fn(async () => []),
}));
vi.mock('../api/visual-studio', () => ({
  mediaProjectsApi: mediaApiMock,
  visualStudioApi: {
    capabilities: vi.fn(async () => ({ capabilities: { hasImageModel: false, supportsImageToImage: false }, comfyui: { status: 'not_connected', detail: '未连接' } })),
    templates: vi.fn(async () => []),
    projects: vi.fn(async () => []),
    brandKits: vi.fn(async () => []),
    getProject: vi.fn(async () => ({ project: null, plan: null, planStatus: null, assets: [], brandKit: null })),
  },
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
    // 页头按空间收敛口径隐藏大字标题，标题保留在 aria-label 上
    expect(el.querySelector('.ms-topbar')?.getAttribute('aria-label')).toBe('多媒体工作室');
    expect(el.querySelector('.ms-topbar')?.textContent).toContain('多媒体制作人');
    for (const label of ['短剧 / 漫剧', '口播 / 解说', '视觉创作', '音频 / 配音', '视频 / 混剪']) {
      expect(el.textContent).toContain(label);
    }
    expect(el.querySelector('[data-test="drama-studio"]')).toBeTruthy();
    // 作品库阶段没有当前镜头，不应常驻一列禁用的媒体团队面板。
    expect(el.querySelector('[data-test="media-team"]')).toBeNull();
  });

  it('打开作品并拿到当前镜头上下文后，媒体团队面板才跟随出现', async () => {
    const el = await mountStudio();
    (el.querySelector('[data-test="emit-context"]') as HTMLButtonElement).click();
    await nextTick();
    expect(el.querySelector('[data-test="media-team"]')).toBeTruthy();
  });

  it('口播类型展示分类项目台与新建向导，创建后进入分类工作区', async () => {
    const el = await mountStudio();
    const tab = Array.from(el.querySelectorAll('.ms-types button'))
      .find((button) => button.textContent?.includes('口播 / 解说')) as HTMLButtonElement;
    expect(tab).toBeTruthy();
    tab.click();
    await nextTick();
    await settle(3);

    expect(el.querySelector('.mpr')?.textContent).toContain('口播 / 解说');
    expect(el.querySelector('.mpr-new')?.textContent).toContain('新建项目');
    (el.querySelector('.mpr-new') as HTMLButtonElement).click();
    await nextTick();
    const nameInput = el.querySelector('.mpw input') as HTMLInputElement;
    nameInput.value = '60 秒咖啡口播';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    const create = Array.from(el.querySelectorAll('.mpw-foot button'))
      .find((button) => button.textContent?.includes('创建项目')) as HTMLButtonElement;
    create.click();
    await settle(8);

    expect(mediaApiMock.create).toHaveBeenCalledWith(expect.objectContaining({ category: 'script', name: '60 秒咖啡口播' }));
    expect(chatMock.selectConv).toHaveBeenCalledWith('mc_new');
  });

  it('视频类型在分类工作区保留进入独立剪辑模式的出口', async () => {
    const el = await mountStudio();
    const tab = Array.from(el.querySelectorAll('.ms-types button'))
      .find((button) => button.textContent?.includes('视频 / 混剪')) as HTMLButtonElement;
    tab.click();
    await nextTick();
    expect(el.querySelector('.mcw')?.textContent).toContain('进入剪辑模式');
    const clip = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.includes('进入剪辑模式')) as HTMLButtonElement;
    expect(clip).toBeTruthy();
    clip.click();
    expect(routerPush).toHaveBeenCalledWith('/clip');
  });
});

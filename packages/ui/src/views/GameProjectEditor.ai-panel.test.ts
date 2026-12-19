// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import GameProjectEditor, { type GameProjectSummary } from './GameProjectEditor.vue';
import { setLead, setMode } from '../stores/mode';
import { useChatStore } from '../stores/chat';
import { useAgentStore } from '../stores/agent';

const PROJECT: GameProjectSummary = {
  id: 'gp_test',
  title: '测试工程',
  runtime: 'canvas2d',
  orientation: 'landscape',
  status: 'draft',
  currentRevision: 1,
  createdAt: 0,
  updatedAt: 0,
};

const state = vi.hoisted(() => ({
  get: vi.fn(async (_url: string): Promise<any> => ({ data: {} })),
  post: vi.fn(async (_url: string, _body?: unknown): Promise<any> => ({ data: {} })),
  warning: vi.fn(),
}));

vi.mock('../api/client', () => ({ api: { get: state.get, post: state.post } }));
vi.mock('element-plus', () => ({
  ElMessage: { warning: state.warning, error: vi.fn(), success: vi.fn() },
}));
vi.mock('../components/code/CodeEditorPane.vue', () => ({
  default: {
    name: 'CodeEditorPane',
    props: ['value', 'fileName'],
    emits: ['update:value', 'save'],
    template: '<div data-test="editor" @click="$emit(\'update:value\', \'changed\')"></div>',
  },
}));
vi.mock('../components/chat/ChatMessageList.vue', () => ({
  default: { name: 'ChatMessageList', template: '<div data-test="chat-messages"></div>' },
}));
vi.mock('../components/chat/ChatInputArea.vue', () => ({
  default: { name: 'ChatInputArea', template: '<div data-test="chat-input"></div>' },
}));

let app: App | null = null;

function mountEditor(onClose = vi.fn()) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp({ render: () => h(GameProjectEditor, { project: PROJECT, onClose }) });
  const pinia = createPinia();
  app.use(pinia);
  app.component('ElButton', { template: '<button><slot /></button>' });
  app.component('ElIcon', { template: '<span><slot /></span>' });
  app.mount(host);
  return { host, onClose, pinia };
}

function gridColumns(): string[] {
  const grid = document.querySelector('.gs-editor-body') as HTMLElement | null;
  return (grid?.style.gridTemplateColumns || '')
    .replace('minmax(0, 1fr)', 'minmax(0,1fr)')
    .split(/\s+/).filter(Boolean);
}

function aiPane(): HTMLElement | null {
  return document.querySelector('.gs-ai-pane');
}

function aiButton(): HTMLElement | null {
  return document.querySelector('[data-test="ai-trigger"]');
}

beforeEach(() => {
  setMode('game-studio');
  setLead('game-studio', 'human');
  state.get.mockClear();
  state.post.mockClear();
  state.warning.mockClear();
  state.get.mockImplementation(async (url: string) => {
    if (url === `/plugin/game-studio/projects/${PROJECT.id}`) {
      return {
        data: {
          project: { currentRevision: 1 },
          files: [
            { path: 'index.html', size: 10, updatedAt: 0 },
            { path: 'game.json', size: 20, updatedAt: 0 },
          ],
          recentEvidence: [],
        },
      };
    }
    if (url.endsWith('/files/game.json')) return { data: { content: '{"runtime":"canvas2d"}' } };
    return { data: { content: '' } };
  });
});

afterEach(() => {
  setLead('game-studio', 'human');
  setMode('office');
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('GameProjectEditor 内嵌 AI 对话面板', () => {
  it('默认进入制作台：文件树 + 代码 + 舞台，AI 面板用 v-show 保活', async () => {
    mountEditor();
    await nextTick();
    expect(gridColumns()).toHaveLength(5);
    expect(aiPane()?.style.display).toBe('none');
    expect(document.querySelector('[data-test="chat-messages"]')).not.toBeNull();
  });

  it('点 AI 切到树 + 对话工作区，不关闭编辑器、不切走', async () => {
    const { onClose } = mountEditor();
    await nextTick();
    aiButton()?.click();
    await nextTick();
    expect(gridColumns()).toHaveLength(3);
    expect(aiPane()?.style.display).not.toBe('none');
    expect(onClose).not.toHaveBeenCalled();
    expect(document.body.classList.contains('yz-game-editor-open')).toBe(false);
  });

  it('未保存修改时拦截：警告且不展开面板', async () => {
    mountEditor();
    await vi.waitFor(() => expect(document.querySelector('[data-test="editor"]')).not.toBeNull());
    (document.querySelector('[data-test="editor"]') as HTMLElement).click();
    await nextTick();
    aiButton()?.click();
    await nextTick();
    expect(state.warning).toHaveBeenCalledWith('有未保存修改，先保存再让 AI 接手');
    expect(gridColumns()).toHaveLength(5);
  });

  it('再点按钮或面板收起键返回制作台', async () => {
    mountEditor();
    await nextTick();
    aiButton()?.click();
    await nextTick();
    expect(gridColumns()).toHaveLength(3);
    aiButton()?.click();
    await nextTick();
    expect(gridColumns()).toHaveLength(5);
    aiButton()?.click();
    await nextTick();
    expect(gridColumns()).toHaveLength(3);
    (document.querySelector('.gs-ai-btn') as HTMLElement).click();
    await nextTick();
    expect(gridColumns()).toHaveLength(5);
  });

  it('当前选中别的模式会话时退回草稿态，保证 game-studio 场景', async () => {
    const { pinia } = mountEditor();
    const chat = useChatStore(pinia);
    chat.conversations = [{ id: 'old-clip-conv', title: '短剧制片', mode: 'clip' } as any];
    chat.currentConvId = 'old-clip-conv';
    await nextTick();
    aiButton()?.click();
    await nextTick();
    expect(chat.currentConvId).toBe('');
    expect(gridColumns()).toHaveLength(3);
  });

  it('展开 AI 面板时预置游戏制作人智能体', async () => {
    const { pinia } = mountEditor();
    const agents = useAgentStore(pinia);
    agents.agents = [{ id: 'a_builtin_game_designer', name: '游戏制作人' } as any];
    agents.selectedId = 'a_builtin_clip_agent';
    await nextTick();
    aiButton()?.click();
    await nextTick();
    expect(agents.selectedId).toBe('a_builtin_game_designer');
  });

  it('多文件 tab：打开两个文件可切换，未保存修改留在各自 tab', async () => {
    mountEditor();
    await vi.waitFor(() => expect(document.querySelector('[data-test="editor"]')).not.toBeNull());
    expect(document.querySelectorAll('.gs-file-tab')).toHaveLength(1);
    const gameFile = [...document.querySelectorAll('.gs-tree-file')]
      .find((b) => b.textContent === 'game.json') as HTMLElement;
    gameFile.click();
    await vi.waitFor(() => expect(document.querySelectorAll('.gs-file-tab')).toHaveLength(2));
    expect(document.querySelector('.gs-file-tab.is-active .gs-tab-name')?.textContent).toBe('game.json');

    (document.querySelector('[data-test="editor"]') as HTMLElement).click();
    await nextTick();
    expect(document.querySelectorAll('.gs-tab-dot')).toHaveLength(1);

    (document.querySelectorAll('.gs-file-tab')[0] as HTMLElement).click();
    await nextTick();
    expect(document.querySelector('.gs-file-tab.is-active .gs-tab-name')?.textContent).toBe('index.html');
    expect(document.querySelectorAll('.gs-tab-dot')).toHaveLength(1);
  });

  it('试玩 / 制作 / 素材 / 发布 / AI 五种工作模式切换', async () => {
    mountEditor();
    await nextTick();
    const toggles = document.querySelectorAll('.gs-editor-pane-toggles button') as NodeListOf<HTMLElement>;
    expect(toggles).toHaveLength(5);
    // 默认制作：文件树 + 代码 + 舞台
    expect(gridColumns()).toHaveLength(5);
    // 制作：文件树 + 代码 + 舞台
    toggles[1].click();
    await nextTick();
    expect(gridColumns()).toHaveLength(5);
    // 素材：文件树 + 舞台
    toggles[2].click();
    await nextTick();
    expect(gridColumns()).toHaveLength(3);
    expect((document.querySelector('.gs-editor-main') as HTMLElement).style.display).toBe('none');
    // 发布：独占主区域
    toggles[3].click();
    await nextTick();
    expect(gridColumns()).toHaveLength(1);
    expect((document.querySelector('.gs-release-main') as HTMLElement).style.display).not.toBe('none');
    // AI：文件树 + 对话
    toggles[4].click();
    await nextTick();
    expect(gridColumns()).toHaveLength(3);
    // 回到试玩
    toggles[0].click();
    await nextTick();
    expect(gridColumns()).toHaveLength(1);
  });

  it('服务端 revision 前进（AI 写盘）后自动同步文件树与当前文件', async () => {
    mountEditor();
    await vi.waitFor(() => expect(document.querySelector('[data-test="editor"]')).not.toBeNull());
    expect(document.querySelectorAll('.gs-file-tab')).toHaveLength(1);

    // 模拟 AI 新增一个文件并把 revision 推到 2
    let remoteRev = 1;
    let indexContent = '';
    state.get.mockImplementation(async (url: string) => {
      if (url === `/plugin/game-studio/projects/${PROJECT.id}`) {
        return {
          data: {
            project: { currentRevision: remoteRev },
            files: [
              { path: 'index.html', size: 10, updatedAt: 0 },
              ...(remoteRev > 1 ? [{ path: 'assets/ai.png', size: 5, updatedAt: 0 }] : []),
            ],
            recentEvidence: [],
          },
        };
      }
      if (url.endsWith('/files/index.html')) return { data: { content: indexContent } };
      return { data: { content: '' } };
    });
    remoteRev = 2;
    indexContent = '<h1>AI 改过了</h1>';
    await vi.waitFor(
      () => expect(document.querySelector('.gs-editor-rev')?.textContent).toContain('rev 2'),
      { timeout: 6000 },
    );
    expect(document.querySelectorAll('.gs-tree-file')).toHaveLength(2);
  });

  it('本地有未保存改动时不覆盖用户内容', async () => {
    mountEditor();
    await vi.waitFor(() => expect(document.querySelector('[data-test="editor"]')).not.toBeNull());
    (document.querySelector('[data-test="editor"]') as HTMLElement).click();
    await nextTick();
    expect(document.querySelectorAll('.gs-tab-dot')).toHaveLength(1);

    let remoteRev = 1;
    state.get.mockImplementation(async (url: string) => {
      if (url === `/plugin/game-studio/projects/${PROJECT.id}`) {
        return { data: { project: { currentRevision: remoteRev }, files: [{ path: 'index.html', size: 10, updatedAt: 0 }], recentEvidence: [] } };
      }
      if (url.endsWith('/files/index.html')) return { data: { content: 'REMOTE' } };
      return { data: { content: '' } };
    });
    remoteRev = 3;
    await vi.waitFor(() => expect(document.querySelector('.gs-editor-rev')?.textContent).toContain('rev 3'), { timeout: 6000 });
    // 草稿还在：脏点仍在，内容是用户改过的值
    expect(document.querySelectorAll('.gs-tab-dot')).toHaveLength(1);
  });

  it('AI 栏分隔条拖拽边界：300–560px', async () => {
    mountEditor();
    await nextTick();
    aiButton()?.click();
    await nextTick();
    const resizers = document.querySelectorAll('.gs-resizer');
    expect(resizers).toHaveLength(3);
    const chatResizer = resizers[2] as HTMLElement;
    chatResizer.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 0 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 10000 }));
    await nextTick();
    expect(gridColumns()[2]).toBe('300px');
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: -10000 }));
    await nextTick();
    expect(gridColumns()[2]).toBe('560px');
    window.dispatchEvent(new MouseEvent('pointerup'));
  });
});

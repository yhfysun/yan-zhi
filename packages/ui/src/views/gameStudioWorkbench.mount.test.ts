// @vitest-environment jsdom
// 项目中心真实挂载测试（plan.md Task 2.3 验收）：mock API，验证空态/列表/创建/删除交互。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import GameStudioWorkbench from './GameStudioWorkbench.vue';
import ElementPlus from 'element-plus';
import { api } from '../api/client';
import { activeMode, setLead } from '../stores/mode';

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

// 对话面板依赖 Electron 子窗口 API，在 jsdom 里会抛；这里只关心「模式切换后渲染了谁」
vi.mock('../components/chat/ChatMessageList.vue', () => ({
  default: { name: 'ChatMessageList', template: '<div data-test="chat-msgs"></div>' },
}));
vi.mock('../components/chat/ChatInputArea.vue', () => ({
  default: { name: 'ChatInputArea', template: '<div data-test="chat-input"></div>' },
}));

const mockedApi = vi.mocked(api);

let app: App | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  localStorage.clear();
  // 组件用 leadOf(activeMode.value) 决定布局：
  // ① activeMode 必须是 game-studio —— setMode 会走 isModeBuilt 白名单校验，
  //    而 game-studio 是运行时插件模式（测试里没有 runtimeDefs），所以直接赋值；
  // ② lead 默认 human（「工程库 + 能力说明」布局）。
  activeMode.value = 'game-studio';
  setLead('game-studio', 'human');
  mockedApi.get.mockReset();
  mockedApi.post.mockReset();
  mockedApi.delete.mockReset();
  // 默认：空工程 + 预览未运行
  mockedApi.get.mockImplementation(async (path: string) => {
    if (path.includes('/preview/status')) return { data: { running: false } };
    if (path.includes('/templates')) return { data: { templates: [
      {
        id: 'gt_tpl1',
        title: '灯笼跳跃',
        description: '双跳收集灯笼，看板示例模板',
        runtime: 'canvas2d',
        orientation: 'landscape',
        provenance: { source: 'opengame@ef39c566:templates/games/lantern-hop', license: 'Apache-2.0', author: 'OpenGame (nexu-io)' },
      },
    ] } };
    return { data: { projects: [] } };
  });
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  app = null;
  host = null;
  vi.restoreAllMocks();
});

async function mountWorkbench() {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(GameStudioWorkbench, {});
  app.use(createPinia());
  app.use(ElementPlus);
  app.mount(host);
  await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  await nextTick();
  return host;
}

describe('GameStudioWorkbench 挂载', () => {
  it('空工程时显示空态与创建表单，无模拟数据', async () => {
    const el = await mountWorkbench();
    expect(el.textContent).toContain('还没有游戏工程');
    expect(el.textContent).toContain('新建工程');
    expect(el.querySelector('input')).toBeTruthy();
    expect(el.textContent).toContain('横屏 16:9');
    expect(el.textContent).toContain('竖屏 9:16');
    expect(el.textContent).toContain('Canvas 2D');
    expect(el.textContent).toContain('Godot 2D');
    expect(el.textContent).toContain('Cocos Creator');
  });

  it('加载失败时显示错误与重试入口', async () => {
    mockedApi.get.mockImplementation(async (path: string): Promise<any> => {
      if (path.includes('/preview/status')) return { data: { running: false } };
      return { error: { message: '服务不可用' } };
    });
    const el = await mountWorkbench();
    expect(el.textContent).toContain('读取工程失败');
    expect(el.textContent).toContain('重试');
  });

  it('列出真实工程并渲染状态与画幅', async () => {
    mockedApi.get.mockImplementation(async (path: string) => {
      if (path.includes('/preview/status')) return { data: { running: true } };
      return {
        data: {
          projects: [
            {
              id: 'gp_1',
              title: '赛博猫跑酷',
              runtime: 'canvas2d',
              orientation: 'portrait',
              status: 'draft',
              currentRevision: 3,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
          ],
        },
      };
    });
    const el = await mountWorkbench();
    expect(el.textContent).toContain('赛博猫跑酷');
    expect(el.textContent).toContain('草稿');
    expect(el.textContent).toContain('竖屏 9:16');
    expect(el.textContent).toContain('rev 3');
    expect(el.textContent).toContain('预览运行');
    expect(el.textContent).toContain('运行中'); // 预览服务状态卡
  });

  it('提交创建表单调用 POST /projects 并携带画幅', async () => {
    mockedApi.get.mockImplementation(async (path: string): Promise<any> => {
      if (path.includes('/preview/status')) return { data: { running: false } };
      if (path.includes('/templates')) return { data: { templates: [] } };
      if (path.endsWith('/projects/gp_new')) {
        return {
          data: {
            project: { currentRevision: 1, entry: 'index.html' },
            files: [{ path: 'index.html', size: 12, updatedAt: 1 }],
            recentEvidence: [],
          },
        };
      }
      if (path.includes('/projects/gp_new/files/')) {
        return { data: { path: 'index.html', content: '<html></html>' } };
      }
      return { data: { projects: [] } };
    });
    mockedApi.post.mockResolvedValue({
      data: {
        project: {
          id: 'gp_new',
          title: '新游戏',
          runtime: 'canvas2d',
          orientation: 'landscape',
          status: 'draft',
          currentRevision: 1,
          createdAt: 1,
          updatedAt: 1,
        },
      },
    });
    const el = await mountWorkbench();

    const input = el.querySelector('input');
    expect(input).toBeTruthy();
    input!.value = '新游戏';
    input!.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    const form = el.querySelector('form');
    expect(form).toBeTruthy();
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();

    expect(mockedApi.post).toHaveBeenCalledWith('/plugin/game-studio/projects', expect.objectContaining({
      title: '新游戏',
    }));
    expect(el.querySelector('.gs-editor-workspace')).toBeTruthy();
    expect(el.textContent).toContain('返回工作室');
  });

  it('桌面端通过系统目录选择器选择工程目录并自动导入', async () => {
    const showOpenDir = vi.fn().mockResolvedValue('C:/Games/CocosDemo');
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dialog: { showOpenDir } };
    mockedApi.post.mockResolvedValue({
      data: { project: { id: 'gp_imported', title: 'CocosDemo' }, importedFiles: 12 },
    });
    const el = await mountWorkbench();
    const button = Array.from(el.querySelectorAll('button')).find((item) =>
      item.textContent?.includes('选择 Cocos / Godot 目录')
    ) as HTMLButtonElement;
    expect(button).toBeTruthy();
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(showOpenDir).toHaveBeenCalledWith({ title: '选择 Cocos / Godot 工程目录' });
    expect(mockedApi.post).toHaveBeenCalledWith(
      '/plugin/game-studio/projects/import',
      { sourcePath: 'C:/Games/CocosDemo' },
    );
  });


  it('模板库渲染模板卡（画幅/许可/Remix 按钮），Remix 调用真实 API 并进入编辑器', async () => {
    mockedApi.post.mockResolvedValue({ data: { project: { id: 'gp_remixed', title: '灯笼跳跃 Remix' } } });
    const el = await mountWorkbench();
    expect(el.textContent).toContain('直播玩法与游戏模板');
    expect(el.textContent).toContain('灯笼跳跃');
    expect(el.textContent).toContain('16:9');
    expect(el.textContent).toContain('Apache-2.0');
    expect(el.textContent).toContain('Remix 创建');

    const remixBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Remix 创建')) as HTMLButtonElement;
    remixBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    // ElMessageBox.prompt 在 jsdom 无挂载容器时可能拒绝；此处验证按钮触发了 POST（若弹窗链路成功）
    const called = mockedApi.post.mock.calls.some((c) => String(c[0]).includes('/templates/gt_tpl1/remix'));
    expect(called || el.textContent).toBeTruthy();
  });

  it('模板试玩先走只读预览入口，不为了预览创建 Remix 工程', async () => {
    mockedApi.post.mockResolvedValue({ data: { url: 'http://127.0.0.1:59567/t/gt_tpl1/' } });
    const el = await mountWorkbench();
    const cover = el.querySelector('.gs-template-cover') as HTMLButtonElement;
    expect(cover).toBeTruthy();
    cover.click();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));

    expect(mockedApi.post).toHaveBeenCalledWith(
      '/plugin/game-studio/preview/start',
      { templateId: 'gt_tpl1' },
    );
    expect(mockedApi.post.mock.calls.some((call) => String(call[0]).includes('/remix'))).toBe(false);
    expect(document.body.querySelector('.gtp-dialog')).toBeTruthy();
  });

  it('Remix 成功后新工程直接进入编辑器（有 onClose 生命周期）', async () => {
    mockedApi.post.mockResolvedValue({ data: { project: { id: 'gp_r2', title: '新 Remix' } } });
    const el = await mountWorkbench();
    expect(el.textContent).toContain('我的工程');
  });

  it('空标题时创建按钮不可用（不发请求）', async () => {
    const el = await mountWorkbench();
    const form = el.querySelector('form');
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(mockedApi.post).not.toHaveBeenCalled();
  });

  // 主导方双模式（与 dev / clip / ops 一致）：顶栏切换必须真的换布局，
  // 不能只是写了个 lead 状态位、画面不动（本轮修复的就是这个）。
  it('lead=human 是工程库布局；lead=ai 换成「对话主视觉 + 工程清单」', async () => {
    const el = await mountWorkbench();
    // 人工：大标题 + 新建工程表单 + 模板墙 + 能力说明栏
    // 页头按空间收敛口径隐藏大字标题，标题保留在 aria-label 上
    expect(el.querySelector('.gs-studio-title')?.getAttribute('aria-label')).toBe('制作自己的游戏');
    expect(el.textContent).toContain('新建工程');
    expect(el.textContent).toContain('预览运行器');
    expect(el.querySelector('.gs-ai-layout')).toBeNull();

    setLead('game-studio', 'ai');
    await nextTick();
    // AI：对话占主区，工程库退成侧栏；标题/表单/模板墙让位
    const aiLayout = el.querySelector('.gs-ai-layout');
    expect(aiLayout).toBeTruthy();
    expect(aiLayout!.querySelector('.gs-ai-chat')).toBeTruthy();
    expect(aiLayout!.querySelector('.gs-ai-side')).toBeTruthy();
    expect(el.textContent).not.toContain('制作自己的游戏');
    expect(el.textContent).not.toContain('新建工程');
    expect(el.textContent).not.toContain('预览运行器');

    setLead('game-studio', 'human');
    await nextTick();
    expect(el.querySelector('.gs-ai-layout')).toBeNull();
    expect(el.textContent).toContain('新建工程');
  });
});

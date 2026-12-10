// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import ElementPlus from 'element-plus';
import { createMemoryHistory, createRouter } from 'vue-router';
import ComputerUsePanel from './ComputerUsePanel.vue';
import { useComputerUseStore } from '../../stores/computer-use';
import type { ComputerUseGroup } from './computer-use-ui';

const apps: App[] = [];
const tick = async () => { for (let i = 0; i < 5; i++) await nextTick(); };

function group(overrides: Partial<ComputerUseGroup> = {}): ComputerUseGroup {
  return {
    key: 'ctrl-1',
    sessionId: 'ctrl-1',
    deviceId: 'local',
    phase: 'observing',
    status: 'running',
    statusLabel: '后台执行',
    aiPaused: false,
    approvalRequired: false,
    needsConfirmation: false,
    appName: 'notepad.exe',
    windowTitle: '周报.txt - 记事本',
    window: { appName: 'notepad.exe', appPath: 'C:\\Windows\\notepad.exe', title: '周报.txt - 记事本', pid: 42 },
    screenshotUrl: '/api/plugin/computer-use/screenshots/shot-1.png',
    actionCount: 2,
    currentAction: {
      id: 'act-2',
      index: 2,
      action: 'type',
      effect: 'local_write',
      label: '输入文本',
      status: 'ok',
      highRisk: false,
      detail: '输入文本 · 本地写入 · 周报内容',
      at: 1000,
    },
    actions: [],
    events: [],
    verification: null,
    recording: null,
    draft: null,
    error: '',
    lastActivityAt: 1000,
    ...overrides,
  };
}

function mount(groups: ComputerUseGroup[], convId = 'conv-1') {
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { render: () => h('div') } },
      { path: '/automation', component: { render: () => h('div') } },
    ],
  });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render: () => h(ComputerUsePanel as never, { groups, conversationId: convId }),
  });
  app.use(pinia);
  app.use(router);
  app.use(ElementPlus);
  app.mount(host);
  apps.push(app);
  return { host, app, store: useComputerUseStore() };
}

afterEach(() => {
  while (apps.length) apps.pop()?.unmount();
  document.body.innerHTML = '';
});

describe('ComputerUsePanel', () => {
  it('显示应用、窗口、动作序号、状态与当前截图', async () => {
    const { host } = mount([group()]);
    await tick();

    expect(host.textContent).toContain('电脑操作');
    expect(host.textContent).toContain('notepad.exe');
    expect(host.textContent).toContain('周报.txt - 记事本');
    expect(host.textContent).toContain('动作 2');
    expect(host.textContent).toContain('输入文本');
    expect(host.textContent).toContain('后台执行');
    expect(host.querySelector('img')?.getAttribute('src')).toContain('/api/plugin/computer-use/screenshots/shot-1.png');
  });

  it('接管期持续显示 AI 已暂停，且只给交还控制与停止', async () => {
    const { host, store } = mount([group({
      phase: 'handoff',
      status: 'paused',
      statusLabel: '用户接管 · AI 已暂停',
      aiPaused: true,
      screenshotUrl: '',
    })]);
    await tick();
    const returnSpy = vi.spyOn(store, 'returnControl').mockResolvedValue();

    expect(host.textContent).toContain('AI 已暂停');
    const buttons = [...host.querySelectorAll('button')];
    expect(buttons.some(button => button.textContent?.includes('我来操作'))).toBe(false);
    const returnButton = buttons.find(button => button.textContent?.includes('交还控制')) as HTMLButtonElement;
    expect(returnButton).toBeTruthy();
    returnButton.click();
    await tick();
    expect(returnSpy).toHaveBeenCalledWith('conv-1', 'ctrl-1');
  });

  it('未知验收与证据文件明确展示，不把 unknown 当成功', async () => {
    const { host } = mount([group({
      status: 'paused',
      statusLabel: '用户接管 · AI 已暂停',
      aiPaused: true,
      verification: {
        status: 'unknown',
        label: '无法判定',
        message: '无法判定完成（unknown），必须补充证据或转人工。',
        satisfied: false,
        predicates: [{ index: 0, status: 'unknown', unknownReason: 'untrusted_source' }],
        evidence: [],
      },
      recording: {
        dir: 'C:\\work\\record',
        actionsFile: 'C:\\work\\record\\actions.json',
        videoFile: '',
        actionCount: 3,
        redacted: true,
        warning: '截图与视频不会自动脱敏',
      },
    })]);
    await tick();

    expect(host.textContent).toContain('无法判定');
    expect(host.textContent).toContain('untrusted_source');
    expect(host.textContent).toContain('actions.json');
    expect(host.textContent).toContain('截图与视频不会自动脱敏');
  });

  it('应用授权只提示去确认，不直接调用 allow；草稿入口不包含发布', async () => {
    const { host } = mount([group({
      key: 'approval:notepad.exe',
      sessionId: '',
      status: 'waiting-app',
      statusLabel: '等待应用授权',
      approvalRequired: true,
      appName: 'notepad.exe',
      windowTitle: '',
      screenshotUrl: '',
    })]);
    await tick();
    expect(host.textContent).toContain('等待应用授权');
    expect(host.textContent).toContain('下方确认卡');
    expect(host.textContent).not.toContain('直接允许');

    const draftHost = mount([group({
      draft: {
        draftId: 'draft-1',
        name: '录入周报',
        steps: 4,
        risky: 2,
        draft: { schemaVersion: 1, name: '录入周报', kind: 'desktop', params: [], steps: [] },
        notes: [],
        canPublishDirectly: false,
      },
    })]).host;
    await tick();
    expect(draftHost.textContent).toContain('打开自动化草稿');
    expect(draftHost.textContent).not.toContain('发布草稿');
  });

  it('停止按钮与全局急停提示使用同一状态文案', async () => {
    const { host, store } = mount([group()]);
    await tick();
    vi.spyOn(store, 'stopControl').mockResolvedValue(1);
    const stop = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('停止')) as HTMLButtonElement;
    expect(stop).toBeTruthy();
    stop.click();
    await tick();
    expect(host.textContent).toContain('Ctrl+Alt+Esc');
    expect(host.textContent).toContain('全局急停');
  });

  it('全局急停后会话卡片同步变为已停止，不继续显示执行中', async () => {
    const { host, store } = mount([group()]);
    await tick();
    store.markStopped('conv-1', 'ctrl-1', 'panic');
    await tick();

    expect(host.textContent).toContain('已停止 · 全局急停已生效');
    expect(host.textContent).not.toContain('后台执行');
  });
});

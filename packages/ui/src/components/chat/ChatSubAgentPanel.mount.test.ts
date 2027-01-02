// @vitest-environment jsdom
// 子智能体右侧栏契约（2027-01-02 用户截图需求）：
//   ① 点击右侧栏条目能看见「干了啥」（下发任务 / 步骤 / 工具 / 产出）；
//   ② 点条目时才按需拉子智能体内部步骤（不首屏预载 193 步）；
//   ③ Esc 关闭详情回到列表。
import { describe, it, expect, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ElementPlus from 'element-plus';

const state = vi.hoisted(() => ({
  rounds: [] as any[],
  requested: [] as string[],
  running: new Set<string>(),
}));

vi.mock('../../composables/chat/useChat', () => ({
  useChat: () => ({
    messageRounds: { value: state.rounds },
    requestSubAgentDetails: (id: string) => { state.requested.push(id); },
  }),
}));
vi.mock('../../stores', () => ({
  useChatStore: () => ({ runningToolCallIds: state.running }),
}));

import ChatSubAgentPanel from './ChatSubAgentPanel.vue';

const tick = async () => { for (let i = 0; i < 4; i++) await nextTick(); };

function mountPanel(): { host: HTMLElement; app: App } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({ render: () => h(ChatSubAgentPanel) });
  app.use(ElementPlus);
  app.mount(host);
  return { host, app };
}

function seedRounds() {
  state.rounds = [{
    user: null,
    steps: [{
      toolCalls: [{ id: 'call-1', function: { name: 'call_agent', arguments: '{"task":"把页头替换为 PageHeader"}' } }],
      toolResults: [],
      subAgentRounds: [{
        toolCallId: 'call-1',
        subAgentId: 'a_gp2',
        subAgentName: 'general-purpose-2',
        depth: 1,
        steps: [{
          reasoningContent: '先读 OfficeWorkbench.vue',
          toolCalls: [{ id: 'c1', function: { name: 'read_file', arguments: '{"path":"a.vue"}' } }],
          toolResults: [{ callId: 'c1', content: 'ok', isError: false }],
        }],
        finalContent: '任务完成。改动文件 2 个。',
      }],
    }],
    allToolCalls: [],
    finalContent: null,
  }];
}

describe('ChatSubAgentPanel 右侧栏', () => {
  it('列表展示子智能体，点条目才按需拉详情并呈现干了啥', async () => {
    seedRounds();
    state.requested = [];
    const { host, app } = mountPanel();
    expect(host.querySelector('[data-tool-call-id="call-1"]')?.textContent).toContain('general-purpose-2');
    expect(state.requested, '★ 首屏不应预载子智能体内部步骤').toEqual([]);

    (host.querySelector('[data-tool-call-id="call-1"]') as HTMLButtonElement).click();
    await tick();
    expect(state.requested, '★ 点右侧栏条目必须按需拉详情').toEqual(['call-1']);
    const detail = host.querySelector('.sap-detail')?.textContent || '';
    expect(detail).toContain('下发任务详情');
    expect(detail).toContain('把页头替换为 PageHeader');
    expect(detail).toContain('先读 OfficeWorkbench.vue');
    expect(detail).toContain('任务完成。改动文件 2 个。');
    app.unmount();
    host.remove();
  });

  it('Esc 关闭详情返回列表', async () => {
    seedRounds();
    const { host, app } = mountPanel();
    (host.querySelector('[data-tool-call-id="call-1"]') as HTMLButtonElement).click();
    await tick();
    expect(host.querySelector('.sap-detail')).toBeTruthy();

    const root = host.querySelector('.sub-agent-panel') as HTMLElement;
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await tick();
    expect(host.querySelector('.sap-detail')).toBeNull();
    expect(host.querySelector('[data-tool-call-id="call-1"]')).toBeTruthy();
    app.unmount();
    host.remove();
  });
});

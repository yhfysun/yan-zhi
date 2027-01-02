// @vitest-environment jsdom
// 目标追踪页契约（2027-01-02 用户截图反馈）：
//   ① 零数据时不出现大图标 el-empty，改为带真实下一步动作的紧凑引导条；
//   ② 「去开启目标模式」真实打开聊天目标模式并跳转 /chat；
//   ③ 搜索无结果与接口失败有独立反馈，不把加载失败伪装成空数据。
import { describe, it, expect, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';

const state = vi.hoisted(() => ({
  payload: { data: { goals: [], watches: [] } } as any,
  reject: false,
  pushed: [] as string[],
  goalMode: false,
}));

vi.mock('../../api/client', () => ({
  api: {
    get: vi.fn(async () => {
      if (state.reject) throw new Error('服务暂不可用');
      return state.payload;
    }),
    post: vi.fn(async () => ({ data: { ok: true } })),
    delete: vi.fn(async () => ({})),
  },
}));

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: (p: string) => { state.pushed.push(p); return Promise.resolve(); } }),
}));

vi.mock('../../stores/chat', () => ({
  useChatStore: () => ({
    get goalMode() { return state.goalMode; },
    set goalMode(v: boolean) { state.goalMode = v; },
  }),
}));

import GoalTrackPanel from './GoalTrackPanel.vue';

const tick = async () => { for (let i = 0; i < 5; i++) await nextTick(); };

function mountPanel(): { host: HTMLElement; app: App } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({ render: () => h(GoalTrackPanel) });
  app.use(createPinia());
  app.use(ElementPlus);
  app.mount(host);
  return { host, app };
}

describe('GoalTrackPanel 目标追踪', () => {
  it('零数据时用紧凑引导条替代大图标空态，且按钮落地真实动作', async () => {
    state.payload = { data: { goals: [], watches: [] } };
    state.reject = false;
    state.goalMode = false;
    state.pushed = [];
    const { host, app } = mountPanel();
    await tick();

    expect(host.querySelectorAll('.el-empty').length, '不应再用大图标 el-empty 撑满整页').toBe(0);
    expect(host.querySelectorAll('.gtp-guide').length).toBe(2);
    expect(host.querySelector('.gtp-guide')?.textContent).toContain('去开启目标模式');
    expect(host.querySelectorAll('.gtp-guide')[1]?.textContent).toContain('新增网页监控');

    const goalBtn = [...host.querySelectorAll('.gtp-guide button')]
      .find((b) => b.textContent?.includes('去开启目标模式')) as HTMLButtonElement;
    goalBtn.click();
    await tick();
    expect(state.goalMode, '★ 必须真实打开聊天目标模式').toBe(true);
    expect(state.pushed).toContain('/chat');

    const watchBtn = [...host.querySelectorAll('.gtp-guide button')]
      .find((b) => b.textContent?.includes('新增网页监控')) as HTMLButtonElement;
    watchBtn.click();
    await tick();
    expect(document.body.textContent).toContain('新增网页变化监控');
    app.unmount();
    host.remove();
  });

  it('搜索无结果提示清空搜索，与真正零数据区分', async () => {
    state.payload = { data: { goals: [{ id: 'g1', objective: '季度复盘', status: 'running', currentBatch: 2, lastError: null, nextRunAt: null, updatedAt: 1 }], watches: [] } };
    state.reject = false;
    const { host, app } = mountPanel();
    await tick();
    expect(host.querySelector('.gtp-banner')).toBeNull();

    const input = host.querySelector('.gtp-toolbar input') as HTMLInputElement;
    input.value = '不存在的关键词';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    expect(host.querySelector('.gtp-banner')?.textContent).toContain('清空搜索');
    expect(host.querySelectorAll('.gtp-guide').length, '有目标只是被筛掉时不应显示「去开启目标模式」').toBe(0);

    (host.querySelector('.gtp-banner button') as HTMLButtonElement).click();
    await tick();
    expect(host.querySelector('.gtp-item')?.textContent).toContain('季度复盘');
    app.unmount();
    host.remove();
  });

  it('接口失败显示真实错误与重试，不吞成空列表', async () => {
    state.reject = true;
    const { host, app } = mountPanel();
    await tick();
    expect(host.querySelector('.gtp-banner--error')?.textContent).toContain('服务暂不可用');
    expect(host.querySelector('.gtp-banner--error')?.textContent).toContain('重试');
    app.unmount();
    host.remove();
  });
});

// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// 轨迹接口：返回一条含 用户/工具(带结果配对)/助手 的会话轨迹
vi.mock('../api/client', () => {
  const get = vi.fn(async (url: string) => {
    if (url.includes('/trajectory')) {
      return {
        data: {
          conversation: { id: 'c1', title: '测试会话', username: 'guest', model_name: 'deepseek', platform_name: 'DS' },
          steps: [
            { id: 's1', type: 'user', text: '打开项目', createdAt: 1000, tokens: 0 },
            {
              id: 's2', type: 'tool', text: '先看目录', reasoning: 'r1', createdAt: 1100,
              tokens: 100, durationMs: 2000, subAgent: null,
              toolCalls: [{ id: 'c1', name: 'pwsh', args: '{"command":"ls"}', result: 'file1\nfile2' }],
            },
            { id: 's4', type: 'assistant', text: '子结论', createdAt: 1500, tokens: 30, durationMs: 500, subAgent: { id: 'sa1', name: 'explore', depth: 1, parentToolCallId: 'c1' } },
            { id: 's3', type: 'assistant', text: '完成', createdAt: 2300, tokens: 40 },
          ],
          summary: { turns: 1, calls: 3, toolCalls: 1, totalTokens: 170, promptTokens: 80, completionTokens: 90, cachedTokens: 40, subAgents: [{ id: 'sa1', name: 'explore', calls: 1, tokens: 30 }], firstAt: 1000, lastAt: 2300 },
        },
      };
    }
    return { data: {} };
  });
  return { api: { get, post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() } };
});

import { createApp, h, nextTick, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';
import TrajectoryView from './TrajectoryView.vue';

async function settle(times = 8): Promise<void> {
  for (let i = 0; i < times; i++) await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < times; i++) await nextTick();
}

describe('TrajectoryView', () => {
  it('渲染类型徽标 / 工具调用摘要 / 状态栏指标', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({
      render: () => h(TrajectoryView as never, { conversationId: 'c1' }),
    });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    const text = document.body.textContent || '';
    // 类型徽标
    expect(text).toContain('用户');
    expect(text).toContain('工具');
    expect(text).toContain('助手');
    // 工具调用名（折叠态摘要里可见）
    expect(text).toContain('pwsh');
    // 状态栏：轮 / 步 / 调用 / tokens / 缓存命中
    expect(text).toContain('1 轮');
    expect(text).toContain('4 步');
    expect(text).toContain('3 次调用');
    expect(text).toContain('170 tok');
    expect(text).toContain('缓存命中 50%');
    // 子智能体下钻条 + 导出按钮
    expect(text).toContain('explore');
    // 树形默认：子智能体流程作为可折叠分组挂在父调用下（完整流程）
    expect(document.querySelector('.sub-group')).toBeTruthy();
    expect(text).toContain('子智能体 · explore');
    // 双向链接 + 子流程耗时占比（子步 500ms / 全程 1300ms → 38%）
    expect(text).toContain('↗ 父调用');
    expect(text).toContain('占全程 38%');
    app.unmount();
  });

  it('live 模式显示实时跟随指示', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({
      render: () => h(TrajectoryView as never, { conversationId: 'c1', live: true, streamingText: '正在分析日志…' }),
    });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();
    const t = document.body.textContent || '';
    expect(t).toContain('实时跟随');
    expect(t).toContain('正在输出');
    expect(t).toContain('正在分析日志');
    app.unmount();
  });

  it('refreshSignal 自增触发事件式刷新（去抖后重新拉取）', async () => {
    document.body.innerHTML = '';
    const { api } = await import('../api/client');
    const getSpy = api.get as ReturnType<typeof vi.fn>;
    const { ref: vref } = await import('vue');
    const pinia = createPinia();
    setActivePinia(pinia);
    const sig = vref(0);
    const app: App = createApp({
      setup: () => () => h(TrajectoryView as never, { conversationId: 'c1', live: true, refreshSignal: sig.value }),
    });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();
    const before = getSpy.mock.calls.length;
    sig.value++;
    await nextTick();
    await new Promise((r) => setTimeout(r, 600)); // 覆盖 400ms 去抖
    expect(getSpy.mock.calls.length).toBeGreaterThan(before);
    app.unmount();
  });

  it('点击子智能体步骤徽标 → 下钻只看该子智能体', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c1' }) });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    const sub = document.querySelector('.step-sub') as HTMLElement | null;
    expect(sub).toBeTruthy();
    sub!.click();
    await settle();
    const text = document.body.textContent || '';
    // 只剩子智能体的 1 步
    expect(text).toContain('正在查看子智能体');
    expect(document.querySelectorAll('.step').length).toBe(1);
    app.unmount();
  });

  it('导出轨迹生成 Markdown 文件', async () => {
    document.body.innerHTML = '';
    let downloaded = '';
    (globalThis as any).URL.createObjectURL = vi.fn((b: Blob) => { downloaded = 'ok'; return 'blob:x'; });
    (globalThis as any).URL.revokeObjectURL = vi.fn();
    HTMLAnchorElement.prototype.click = vi.fn();
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c1' }) });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    const btns = Array.from(document.querySelectorAll('.th-right button')) as HTMLElement[];
    const exportBtn = btns.find((b) => (b.textContent || '').includes('导出'));
    expect(exportBtn).toBeTruthy();
    exportBtn!.click();
    await settle();
    expect(downloaded).toBe('ok');
    app.unmount();
  });

  it('展开步骤后显示配对的工具结果', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({
      render: () => h(TrajectoryView as never, { conversationId: 'c1' }),
    });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    // 点击工具步骤头部展开
    const head = document.querySelector('.step.type-tool .step-head') as HTMLElement | null;
    expect(head).toBeTruthy();
    head!.click();
    await settle();

    const text = document.body.textContent || '';
    expect(text).toContain('file1');
    expect(text).toContain('结果');
    app.unmount();
  });
});

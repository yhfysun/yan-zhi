// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// 轨迹接口：返回一条含 用户/工具(带结果配对)/助手 的会话轨迹
vi.mock('../api/client', () => {
  const get = vi.fn(async (url: string) => {
    if (url.includes('/trajectory')) {
      // 无效会话 id（如误传用户 id / 会话已删）→ 接口报错，验证不再静默留白
      if (url.includes('conversationId=c_bad')) throw new Error('HTTP 404 Not Found');
      // 旧会话（无耗时埋点）：整段 durationMs 缺失，用于验证时间轴退化保护
      if (url.includes('conversationId=c_nodur')) {
        return {
          data: {
            conversation: { id: 'c_nodur', title: '旧会话', username: 'guest', model_name: 'deepseek', platform_name: 'DS' },
            steps: [
              { id: 'n1', type: 'user', text: '第一条', createdAt: 1000, tokens: 10 },
              { id: 'n2', type: 'tool', text: '查目录', createdAt: 1100, tokens: 20, subAgent: null, toolCalls: [{ id: 'x1', name: 'file_list', args: '{}', result: 'a' }] },
              { id: 'n3', type: 'tool', text: '读文件', createdAt: 1200, tokens: 20, subAgent: null, toolCalls: [{ id: 'x2', name: 'file_read', args: '{}', result: 'b' }] },
              { id: 'n4', type: 'assistant', text: '完成', createdAt: 1300, tokens: 20 },
            ],
            summary: { turns: 1, calls: 4, toolCalls: 2, totalTokens: 70, promptTokens: 30, completionTokens: 40, cachedTokens: 0, subAgents: [], firstAt: 1000, lastAt: 1300 },
          },
        };
      }
      // 千步级大会话：验证时间轴按密度聚合，不会渲染上千个 1px 块
      if (url.includes('conversationId=c_big')) {
        const big: any[] = [];
        for (let i = 0; i < 300; i++) {
          big.push(i === 0
            ? { id: 'b0', type: 'user', text: '开始', createdAt: 1000, tokens: 5 }
            : { id: 'b' + i, type: 'tool', text: 'step' + i, createdAt: 1000 + i * 10, tokens: 5, durationMs: 8, subAgent: null, toolCalls: [{ id: 'bc' + i, name: 'pwsh', args: '{}', result: 'r' }] });
        }
        return {
          data: {
            conversation: { id: 'c_big', title: '大会话', username: 'guest', model_name: 'deepseek', platform_name: 'DS' },
            steps: big,
            summary: { turns: 1, calls: 300, toolCalls: 299, totalTokens: 1500, promptTokens: 700, completionTokens: 800, cachedTokens: 0, subAgents: [], firstAt: 1000, lastAt: 4000 },
          },
        };
      }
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

const btnByText = (t: string): HTMLElement | undefined =>
  Array.from(document.querySelectorAll<HTMLElement>('.dim-row button')).find((b) => (b.textContent || '').trim() === t);
const tlGeom = (): { left: number; width: number }[] =>
  Array.from(document.querySelectorAll<HTMLElement>('.tl-blk'))
    .map((e) => ({ left: parseFloat(e.style.left), width: parseFloat(e.style.width) }))
    .filter((g) => Number.isFinite(g.left) && Number.isFinite(g.width));

const laneGeom = (): { left: number; width: number }[][] =>
  Array.from(document.querySelectorAll<HTMLElement>('.tl-lane')).map((lane) =>
    Array.from(lane.querySelectorAll<HTMLElement>('.tl-blk')).map((e) => ({ left: parseFloat(e.style.left), width: parseFloat(e.style.width) })),
  ).filter((l) => l.length > 1 && l.every((b) => Number.isFinite(b.left) && Number.isFinite(b.width)));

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

  // 真实应用实测发现的两个时间轴缺陷的回归锁（2026-12-11）：
  //   ① 时长维度必须“块宽随耗时变化”，不能退化成等宽条形码；
  //   ② 轮次维度同一步不能叠在同一 left（实测曾 146 块全同位）。
  it('时间轴几何：时长维度块宽随耗时变化、轮次维度块位不重叠', async () => {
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

    const geom = tlGeom;

    // 有耗时数据 → 停留在「时长」维度
    expect(btnByText('时长')?.className).toContain('on');
    const gDur = geom();
    expect(gDur.length).toBeGreaterThan(0);
    expect(new Set(gDur.map((g) => g.width)).size).toBeGreaterThan(1); // 非等宽
    // 同泳道内色块不得互相覆盖（否则泳道糊成一坨）
    const lanes = laneGeom();
    expect(lanes.length).toBeGreaterThan(0);
    for (const ls of lanes) {
      const sorted = ls.slice().sort((a, b) => a.left - b.left);
      for (let i = 1; i < sorted.length; i++) {
        expect(sorted[i].left).toBeGreaterThanOrEqual(sorted[i - 1].left + sorted[i - 1].width - 0.01);
      }
    }

    // 切「轮次」→ 同一条泳道内 left 互不相同（不叠块）。
    // 注意：工具步会同时进「模型」与「工具」两条泳道，跨泳道同位是正常的，必须逐泳道看。
    const turnBtn = btnByText('轮次');
    expect(turnBtn).toBeTruthy();
    turnBtn!.click();
    await settle();
    const gTurn = geom();
    expect(gTurn.length).toBeGreaterThan(0);
    const laneLefts = Array.from(document.querySelectorAll<HTMLElement>('.tl-lane')).map((lane) =>
      Array.from(lane.querySelectorAll<HTMLElement>('.tl-blk')).map((e) => parseFloat(e.style.left)),
    ).filter((ls) => ls.length > 1);
    expect(laneLefts.length).toBeGreaterThan(0);
    for (const ls of laneLefts) expect(new Set(ls).size).toBe(ls.length);
    app.unmount();
  });

  it('旧会话无耗时埋点 → 自动切轮次维度并给出提示（不再呈现等宽条形码）', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c_nodur' }) });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    const text = document.body.textContent || '';
    expect(text).toContain('无耗时埋点');
    expect(btnByText('轮次')?.className).toContain('on');
    // 「时长」按钮标灰并带说明
    const durBtn = btnByText('时长');
    expect(durBtn?.className).toContain('dis');
    expect(durBtn?.title).toContain('耗时');
    app.unmount();
  });

  it('千步级大会话：时间轴按密度聚合，不再渲染上千个 1px 块', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c_big' }) });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    const counts = Array.from(document.querySelectorAll<HTMLElement>('.tl-lane')).map((l) => l.querySelectorAll('.tl-blk').length);
    expect(Math.max(...counts)).toBeLessThanOrEqual(140); // 聚合上限
    const text = document.body.textContent || '';
    expect(text).toContain('按密度聚合');
    // 聚合块的透明度应随密度变化（不是全部一样）
    const ops = Array.from(document.querySelectorAll<HTMLElement>('.tl-lane:nth-child(2) .tl-blk'))
      .map((e) => e.style.opacity).filter(Boolean);
    expect(new Set(ops).size).toBeGreaterThan(1);
    app.unmount();
  });

  it('embedded（内嵌聊天页页签）：不渲染自带的视图切换与返回，且切会话会重新拉取', async () => {
    document.body.innerHTML = '';
    const { api } = await import('../api/client');
    const getSpy = api.get as ReturnType<typeof vi.fn>;
    const { ref: vref } = await import('vue');
    const pinia = createPinia();
    setActivePinia(pinia);
    const cid = vref('c1');
    const app: App = createApp({
      render: () => h(TrajectoryView as never, { conversationId: cid.value, embedded: true }),
    });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    // 外层聊天页已有「对话 | 轨迹」页签，内部不能再有一套同名控件
    expect(document.querySelector('.view-switch')).toBeFalsy();
    const btnTexts = Array.from(document.querySelectorAll<HTMLElement>('.traj-header button')).map((b) => (b.textContent || '').trim());
    expect(btnTexts).not.toContain('返回');

    // 切会话 → 必须按新 id 重新拉取，不能停留在上一条会话
    const before = getSpy.mock.calls.length;
    cid.value = 'c_nodur';
    await settle();
    expect(getSpy.mock.calls.length).toBeGreaterThan(before);
    const lastCall = String(getSpy.mock.calls[getSpy.mock.calls.length - 1][0]);
    expect(lastCall).toContain('conversationId=c_nodur');
    expect((document.querySelector('.th-title')?.textContent || '').trim()).toBe('旧会话');
    app.unmount();
  });

  it('接口失败时显式报错并可重试（不再静默显示空白轨迹）', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c_bad' }) });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    const text = document.body.textContent || '';
    expect(text).toContain('轨迹加载失败');
    expect(text).toContain('重试');
    // 出错时不该呈现空的控件条
    expect(document.querySelector('.dim-row')).toBeFalsy();
    app.unmount();
  });
});

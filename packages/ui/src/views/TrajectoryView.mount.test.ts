// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// 轨迹接口：返回一条含 用户/工具(带结果配对)/助手 的会话轨迹
vi.mock('../api/client', () => {
  const get = vi.fn(async (url: string) => {
    if (url.includes('/trajectory')) {
      // 无效会话 id（如误传用户 id / 会话已删）→ 接口报错，验证不再静默留白
      if (url.includes('conversationId=c_bad')) throw new Error('HTTP 404 Not Found');
      // 旧会话（无耗时埋点）：整段 durationMs 缺失，用于验证时间轴退化保护
      // 步数要过「太少就不画泳道」的门槛（≥12），否则时间轴整块隐藏、测不到退化提示
      if (url.includes('conversationId=c_nodur')) {
        const nodur: any[] = [{ id: 'n1', type: 'user', text: '第一条', createdAt: 1000, tokens: 10 }];
        for (let i = 2; i <= 15; i++) {
          nodur.push({
            id: 'n' + i, type: i % 4 === 0 ? 'assistant' : 'tool', text: '步骤' + i, createdAt: 1000 + i * 100, tokens: 20, subAgent: null,
            toolCalls: i % 4 === 0 ? [] : [{ id: 'x' + i, name: 'file_list', args: '{}', result: 'b' }],
          });
        }
        return {
          data: {
            conversation: { id: 'c_nodur', title: '旧会话', username: 'guest', model_name: 'deepseek', platform_name: 'DS' },
            steps: nodur,
            summary: { turns: 1, calls: 15, toolCalls: 11, totalTokens: 290, promptTokens: 120, completionTokens: 170, cachedTokens: 0, subAgents: [], firstAt: 1000, lastAt: 2500 },
          },
        };
      }
      // 千步级大会话：验证时间轴按密度聚合，不会渲染上千个 1px 块
      if (url.includes('conversationId=c_big')) {
        const big: any[] = [];
        for (let i = 0; i < 300; i++) {
          big.push(i === 0
            ? { id: 'b0', type: 'user', text: '开始', createdAt: 1000, tokens: 5 }
            : { id: 'b' + i, type: 'tool', text: 'step' + i, createdAt: 1000 + i * 10, tokens: 5, durationMs: 8 + i * 7, subAgent: null, toolCalls: [{ id: 'bc' + i, name: 'pwsh', args: '{}', result: 'r' }] });
        }
        return {
          data: {
            conversation: { id: 'c_big', title: '大会话', username: 'guest', model_name: 'deepseek', platform_name: 'DS' },
            steps: big,
            summary: { turns: 1, calls: 300, toolCalls: 299, totalTokens: 1500, promptTokens: 700, completionTokens: 800, cachedTokens: 0, subAgents: [], firstAt: 1000, lastAt: 4000 },
          },
        };
      }
      // 中等规模、耗时各异：用于验证「时长」维度块宽真的随耗时变化、且同泳道不互相覆盖
      // （步数要 ≥12 才会画泳道，<140 才不会触发密度聚合）
      if (url.includes('conversationId=c_dur')) {
        const dur: any[] = [{ id: 'd0', type: 'user', text: '开始', createdAt: 1000, tokens: 5 }];
        for (let i = 1; i <= 29; i++) {
          dur.push({
            id: 'd' + i, type: 'tool', text: 'step' + i, createdAt: 1000 + i * 2000, tokens: 6,
            durationMs: 200 + i * 160, subAgent: null,
            toolCalls: [{ id: 'dc' + i, name: 'pwsh', args: '{}', result: 'r' }],
          });
        }
        return {
          data: {
            conversation: { id: 'c_dur', title: '耗时会话', username: 'guest', model_name: 'deepseek', platform_name: 'DS' },
            steps: dur,
            summary: { turns: 1, calls: 30, toolCalls: 29, totalTokens: 185, promptTokens: 80, completionTokens: 105, cachedTokens: 0, subAgents: [], firstAt: 1000, lastAt: 60000, modelMs: 5000, toolMs: 54000, lastPromptTokens: 42000 },
          },
        };
      }
      // 间隙归类会话：工具步带 resultAt（执行窗 6s），结尾等用户 30s（2026-12-31 用户实报回归）
      if (url.includes('conversationId=c_gap')) {
        const gs: any[] = [{ id: 'g0', type: 'user', text: '开始', createdAt: 0, tokens: 1 }];
        let t = 1000;
        for (let i = 1; i <= 12; i++) {
          gs.push({ id: 'g' + i, type: 'tool', text: 't' + i, createdAt: t, durationMs: 500, tokens: 5, subAgent: null, toolCalls: [{ id: 'gc' + i, name: 'pwsh', args: '{}', result: 'r', resultAt: t + 6500 }] });
          t += 7500;
          gs.push({ id: 'ga' + i, type: 'assistant', text: 'a' + i, createdAt: t, durationMs: 500, tokens: 5, subAgent: null, toolCalls: [] });
          t += 1000;
        }
        gs.push({ id: 'gu', type: 'user', text: '继续', createdAt: t + 30000, tokens: 1 });
        return {
          data: {
            conversation: { id: 'c_gap', title: '间隙会话', username: 'guest', model_name: 'deepseek', platform_name: 'DS' },
            steps: gs,
            summary: { turns: 2, calls: 12, toolCalls: 12, totalTokens: 130, promptTokens: 60, completionTokens: 70, cachedTokens: 0, subAgents: [], firstAt: 0, lastAt: 133000 },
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

  // 对标 DSH 的信息架构：点步骤不再行内展开，而是选中该行并打开右侧详情栏
  it('点击工具步骤行 → 右侧详情栏出现，页签含 概述/参数/结果/计时，结果页签能看到配对结果', async () => {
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

    // 改前：详情靠行内手风琴；改后不该再有展开体
    expect(document.querySelector('.step-body')).toBeFalsy();

    const row = document.querySelector('.step.type-tool') as HTMLElement | null;
    expect(row).toBeTruthy();
    row!.click();
    await settle();

    expect(row!.className).toContain('sel');
    const panel = document.querySelector('.tv-detail');
    expect(panel).toBeTruthy();
    const tabs = Array.from(document.querySelectorAll('.td-tabs button')).map((b) => (b.textContent || '').trim());
    expect(tabs).toEqual(expect.arrayContaining(['概述', '参数', '结果', '计时']));
    // 位置标注：第 N 轮 · 第 M 步
    expect(document.querySelector('.td-pos')?.textContent).toMatch(/第 \d+ 轮 · 第 \d+ 步/);

    // 默认概述页签能看到工具名与状态
    const ov = document.querySelector('.td-body')?.textContent || '';
    expect(ov).toContain('pwsh');
    expect(ov).toContain('已完成');

    // 切到「结果」页签 → 看到配对的工具返回
    const resultTab = Array.from(document.querySelectorAll<HTMLElement>('.td-tabs button'))
      .find((b) => (b.textContent || '').trim() === '结果');
    expect(resultTab).toBeTruthy();
    resultTab!.click();
    await settle();
    expect(document.querySelector('.td-body')?.textContent || '').toContain('file1');
    app.unmount();
  });

  // 真实应用实测发现的两个时间轴缺陷的回归锁（2026-12-11）：
  //   ① 时长维度必须“块宽随耗时变化”，不能退化成等宽条形码；
  //   ② 轮次维度同一步不能叠在同一 left（实测曾 146 块全同位）。
  it('时间轴几何：时长维度块宽随耗时变化、轮次维度块位不重叠', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c_dur' }) });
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
    // 2026-12-14 起：每个类型只进自己的泳道（工具步不再重复进「模型」泳道），
    // 且每条泳道做过消叠排版，块首尾相接拼成一条不重叠的线。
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
    // 聚合块的透明度应随密度变化（不是全部一样）。逐泳道查：哪个泳道聚合看数据构成
    const ops = Array.from(document.querySelectorAll<HTMLElement>('.tl-lane .tl-blk'))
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
    // 内嵌态没有大标题（见上一条用例），改用渲染出的步数证明确实换成了新会话的数据
    expect(document.querySelectorAll('.steps .step').length).toBe(15);
    app.unmount();
  });

  // 用户实反馈“UI 怎么这么丑”的三条根因，各上一把锁
  it('只有几步的会话不画泳道（避免出现两条空轨道 + 一根长条的坏观感）', async () => {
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
    expect(document.querySelector('.timeline')).toBeFalsy();
    // 非内嵌（抽屉）仍应显示会话标题
    expect(document.querySelector('.th-title')).toBeTruthy();
    app.unmount();
  });

  it('内嵌聊天页时头部不再重复会话标题，只留小标签', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c_dur', embedded: true }) });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();
    expect(document.querySelector('.th-title')).toBeFalsy();
    // 内嵌态整行头部去掉，搜索 / 导出并进维度那一行的右端（省出一行高度）
    expect(document.querySelector('.traj-header')).toBeFalsy();
    expect(document.querySelector('.dim-row .th-search')).toBeTruthy();
    expect(document.querySelector('.dim-right')).toBeTruthy();
    // 数据量够 → 泳道该出现
    expect(document.querySelector('.timeline')).toBeTruthy();
    app.unmount();
  });

  it('步骤流是密集单行：每步一行摘要，点选后流里不会塞进详情体、也不会重复显示同一句', async () => {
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

    const rows = Array.from(document.querySelectorAll<HTMLElement>('.steps .step'));
    expect(rows.length).toBe(4);
    // 一行一条：每步恰好一个摘要节点
    for (const r of rows) expect(r.querySelectorAll('.sh-sum').length).toBe(1);

    const row = rows.find((r) => (r.textContent || '').includes('完成'))!;
    expect(row).toBeTruthy();
    row.click();
    await settle();

    // 选中只加类名，不改变流里的行数，也不在流内插入详情体
    expect(document.querySelectorAll('.steps .step').length).toBe(4);
    expect(document.querySelector('.steps .step-body')).toBeFalsy();
    expect(row.className).toContain('sel');
    // 同一句话在「流」里只出现一次（详情栏在另一个容器）
    const inStream = Array.from(document.querySelectorAll('.steps .sh-sum')).filter((e) => (e.textContent || '').includes('完成')).length;
    expect(inStream).toBe(1);
    app.unmount();
  });

  it('内嵌时视图不画自己的统计条，也不再写/清全局 summary（状态栏改由 bridge 拥有，切回对话要常驻）', async () => {
    document.body.innerHTML = '';
    const { trajSummary, setTrajSummary } = await import('../composables/trajectoryBridge');
    // 预置一份“聊天页已拉好”的指标，模拟底部状态栏已有数据
    setTrajSummary({ steps: 77, turns: 3, toolCalls: 40, modelMs: 1234, toolMs: 5678, lastPromptTokens: 9999, completionTokens: 321 });
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c_dur', embedded: true }) });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    // 内嵌态：视图内部不再画 .status-bar（会夹在步骤流与输入框之间）
    expect(document.querySelector('.status-bar')).toBeFalsy();
    // 关键回归：视图既不覆盖也不清空全局 summary —— 两个页签共用同一份、切回对话不丢
    expect(trajSummary.steps).toBe(77);
    expect(trajSummary.turns).toBe(3);
    expect(trajSummary.modelMs).toBe(1234);
    app.unmount();
    // 卸载后全局 summary 仍在（旧实现会 clearTrajSummary → 这就是“只有轨迹才显示”的根因）
    expect(trajSummary.steps).toBe(77);
    setTrajSummary({ steps: 0, turns: 0, toolCalls: 0, modelMs: 0, toolMs: 0, lastPromptTokens: 0, completionTokens: 0 });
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

  // ── 2026-12-31 用户实报回归锁：等待泳道把工具执行时间也画成“等待”（误归类）──
  // 现口径：工具步 [生成结束 → 结果落库] = 工具执行（浅色斜纹，工具泳道）；
  // 等待泳道只剩真正的空闲 / 等待用户输入。
  it('时间轴间隙归类：工具执行窗进工具泳道，等待泳道只剩空闲/等待用户', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c_gap' }) });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    // 12 个工具步各有一个执行窗，挂在工具泳道、带「工具执行」提示
    const execBlks = Array.from(document.querySelectorAll<HTMLElement>('.tl-blk.tool.exec'));
    expect(execBlks.length).toBe(12);
    expect(execBlks[0].title).toContain('工具执行');
    // 等待泳道只剩 1 块（等用户 30s），且里面不该再出现工具执行块
    const gapLane = document.querySelector('.tl-lane.gap-lane') as HTMLElement;
    expect(gapLane).toBeTruthy();
    const gapBlks = Array.from(gapLane.querySelectorAll<HTMLElement>('.tl-blk'));
    expect(gapBlks.length).toBe(1);
    expect(gapBlks[0].title).toContain('等待用户输入');
    expect(gapLane.querySelectorAll('.tl-blk.exec').length).toBe(0);
    app.unmount();
  });

  it('时间轴可收起为一个图标（2026-12-31 定稿：收起后整块消失，不占一行）', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c_gap' }) });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    const tl = document.querySelector('.timeline') as HTMLElement;
    expect(tl).toBeTruthy();
    const toggle = tl.querySelector('.tl-toggle') as HTMLElement;
    expect(toggle).toBeTruthy();
    toggle.click();
    await settle();
    // 收起后整块 .timeline 从 DOM 消失，只剩一个小图标
    expect(document.querySelector('.timeline')).toBeFalsy();
    const mini = document.querySelector('.tl-mini') as HTMLElement;
    expect(mini, '★ 收起后没有留下小图标').toBeTruthy();
    mini.click();
    await settle();
    expect(document.querySelector('.timeline')).toBeTruthy();
    expect(document.querySelector('.tl-mini')).toBeFalsy();
    app.unmount();
  });

  // 2026-12-31 定稿：删掉 −/＋/还原 三个按钮，缩放/平移走底部概览窗（拖边缘=拉宽/拉窄=缩放，
  // 拖窗体=平移，双击=还原 1:1）。守门钉：① 概览窗 1:1 时窗宽 100%；
  // ② 拖右缘向左 10% = 窗窄轴放大；③ 双击还原；④ Ctrl+滚轮仍可缩放；⑤ 轮次维度无概览窗。
  it('时长维度：缩放走概览窗（拖边缘拉宽/拉窄、双击还原、Ctrl+滚轮）；其他维度不给概览窗', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c_gap' }) });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    const tlEl = document.querySelector('.timeline') as HTMLElement;
    const inner = tlEl.querySelector('.tl-inner') as HTMLElement;
    expect(inner.style.width).toBe('100%');
    // ① −/＋/还原 按钮组已删
    expect(tlEl.querySelector('.tl-zoom')).toBeFalsy();
    // ② 概览窗存在，1:1 时窗宽 100%
    const overview = tlEl.querySelector('.tl-overview') as HTMLElement;
    expect(overview, '★ 时长维度没有概览窗').toBeTruthy();
    const win = overview.querySelector('.tl-win') as HTMLElement;
    expect(parseFloat(win.style.width)).toBe(100);

    // ③ 拖右缘向左 10%：窗宽 90%，轴放大到 ~111%
    Object.defineProperty(overview, 'clientWidth', { value: 1000, configurable: true });
    const mkPointer = (type: string, x: number) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'clientX', { get: () => x });
      Object.defineProperty(ev, 'pointerId', { get: () => 1 });
      return ev;
    };
    const gripR = overview.querySelector('.grip-r') as HTMLElement;
    gripR.dispatchEvent(mkPointer('pointerdown', 500));
    gripR.dispatchEvent(mkPointer('pointermove', 400));
    gripR.dispatchEvent(mkPointer('pointerup', 400));
    await settle();
    const winAfter = tlEl.querySelector('.tl-win') as HTMLElement;
    expect(parseFloat(winAfter.style.width)).toBeCloseTo(90, 5);
    expect(parseFloat(inner.style.width)).toBeCloseTo(111.11, 1);

    // ④ 双击窗体还原 1:1
    winAfter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(inner.style.width).toBe('100%');

    // ⑤ Ctrl+滚轮仍可缩放（保留通道）
    const mkWheel = (dy: number) => {
      const ev = new Event('wheel', { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'ctrlKey', { get: () => true });
      Object.defineProperty(ev, 'deltaY', { get: () => dy });
      return ev;
    };
    tlEl.dispatchEvent(mkWheel(-100));
    await settle();
    expect(parseFloat(inner.style.width)).toBeGreaterThan(100);
    (tlEl.querySelector('.tl-win') as HTMLElement).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(inner.style.width).toBe('100%');

    // ⑥ 切到轮次维度 → 概览窗整块隐藏（缩放只对线性时间轴有意义）
    const turnBtn = btnByText('轮次');
    expect(turnBtn).toBeTruthy();
    turnBtn!.click();
    await settle();
    expect(document.querySelector('.tl-overview')).toBeFalsy();
    app.unmount();
  });

  // ── 2026-12-31 用户实报（二次修正）：行内全是「第 1 轮」没有信息量 → 轮号只在轮首
  //    （用户行）标注，工具/助手行改标全局步骤号「第 N 步」，与右侧详情「第 X 轮 · 第 Y 步」同口径
  it('轮号只在用户行标注，工具/助手行改标第N步', async () => {
    document.body.innerHTML = '';
    const pinia = createPinia();
    setActivePinia(pinia);
    const app: App = createApp({ render: () => h(TrajectoryView as never, { conversationId: 'c_gap' }) });
    app.use(pinia);
    app.use(ElementPlus);
    for (const [name, component] of Object.entries(Icons)) app.component(name, component as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    app.mount(host);
    await settle();

    // c_gap：开头 1 条 user + 结尾 1 条 user → 共 2 轮
    const total = document.querySelector('.dim-total');
    expect(total).toBeTruthy();
    expect(total!.textContent).toContain('共 2 轮');

    const rounds = Array.from(document.querySelectorAll<HTMLElement>('.steps .step .sh-round'))
      .map((e) => (e.textContent || '').trim());
    expect(rounds.length).toBe(26);
    // 轮首用户行标轮号：第 1 行第 1 轮，末行（第 2 个用户行）第 2 轮
    expect(rounds[0]).toBe('第 1 轮');
    expect(rounds[25]).toBe('第 2 轮');
    // 工具/助手行标步骤号，不再重复轮号
    expect(rounds[1]).toBe('第 2 步');
    expect(rounds[24]).toBe('第 25 步');
    expect(rounds.filter((t) => t.endsWith('轮'))).toEqual(['第 1 轮', '第 2 轮']);
    app.unmount();
  });
});

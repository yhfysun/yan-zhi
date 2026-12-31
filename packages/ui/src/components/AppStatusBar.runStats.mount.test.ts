// @vitest-environment jsdom
/**
 * 底部状态栏的运行统计段（2026-12-11，对标 DeepSeek Harness）。
 *
 * ★ 钉住的语义（都是"看起来能用、其实是错的"那一类）：
 *   ① 空态干净：新会话没有任何 usage → 不渲染「0 轮 0 步 0 tok/s」这种噪声；
 *   ② 缓存命中率：provider 没回 usage 时**整段不显示**，而不是显示 0%
 *      —— 0% 是"一次都没命中"这个事实，null 是"不知道"，两者混显会误导优化决策；
 *   ③ 估算必须可见：后端标 precise=false 时挂「估算」角标，不冒充精确值；
 *   ④ tok/s 只按模型耗时算（把工具等待算进速度，慢工具会把它压成个位数）；
 *   ⑤ 轨迹入口只在聊天页出现（切页签是聊天页内的行为）。
 * 另附一条源码契约：进度段必须**先看任务计划**再看上下文占用（钉 planSteps 优先，
 *   因为 store.planSteps 是 computed、没有公开写入口，无法在此直接注入计划）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp, h, nextTick, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createRouter, createMemoryHistory } from 'vue-router';
import ElementPlus from 'element-plus';
import * as Icons from '@element-plus/icons-vue';

vi.mock('../api/client', () => ({
  isElectron: false, isCapacitor: false, isLocalClient: false,
  LOCAL_API_PORT: 0, LOCAL_API_BASE: 'http://127.0.0.1:0/api', API_BASE: 'http://127.0.0.1:0/api',
  wsUrl: (p: string) => `ws://127.0.0.1:0${p}`,
  getMobileApiBase: () => '', setMobileApiBase: () => '', getLicenseCode: () => null,
  setToken: () => undefined, buildRequestHeaders: () => ({}), mediaAuthQuery: () => '',
  apiFetch: vi.fn(async () => ({ data: null })),
  api: {
    get: vi.fn(async () => ({ data: { items: [] } })),
    post: vi.fn(async () => ({ data: { ok: true } })),
    patch: vi.fn(async () => ({ data: null })),
    put: vi.fn(async () => ({ data: null })),
    delete: vi.fn(async () => ({ data: null })),
  },
}));

import { useChatStore } from '../stores/chat';
import { setWorkbenchContext } from '../stores/workbenchContext';
import AppStatusBar from './AppStatusBar.vue';

const SRC = readFileSync(resolve(__dirname, 'AppStatusBar.vue'), 'utf8');

async function settle(times = 8): Promise<void> {
  for (let i = 0; i < times; i++) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < times; i++) await nextTick();
}

async function mountAt(path: string): Promise<{ app: App; host: HTMLElement }> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({ render: () => h(AppStatusBar) });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/chat', component: { render: () => null }, meta: { title: '对话' } },
      { path: '/chat/:convId', component: { render: () => null }, meta: { title: '对话' } },
      { path: '/office', component: { render: () => null }, meta: { title: '办公' } },
      { path: '/:pathMatch(.*)*', component: { render: () => null }, meta: { title: '测试页面' } },
    ],
  });
  await router.push(path);
  await router.isReady();
  app.use(pinia);
  app.use(router);
  app.use(ElementPlus);
  for (const [name, comp] of Object.entries(Icons)) app.component(name, comp as never);
  app.mount(host);
  await settle();
  return { app, host };
}

/** 注入一轮运行统计（等价于服务端 task:usage 已落进 store） */
function seedRun(over: Record<string, unknown> = {}) {
  const chat = useChatStore();
  chat.conversations = [{ id: 'c1', title: '测试会话' } as never];
  chat.currentConvId = 'c1';
  chat.messagesByConv = {
    c1: [
      { id: 'm1', conversationId: 'c1', role: 'user', content: '第一问', createdAt: 1 } as never,
      { id: 'm2', conversationId: 'c1', role: 'assistant', content: '第一答', createdAt: 2 } as never,
      { id: 'm3', conversationId: 'c1', role: 'user', content: '第二问', createdAt: 3 } as never,
      { id: 'm4', conversationId: 'c1', role: 'assistant', content: '第二答', createdAt: 4 } as never,
    ],
  };
  chat.runStatsByConv = {
    c1: {
      status: 'completed',
      startedAt: Date.now() - 120_000,
      endedAt: Date.now(),
      usage: {
        calls: 5, toolCalls: 3, promptTokens: 20000, completionTokens: 1600,
        cachedTokens: 16000, llmMs: 8000, precise: true, at: Date.now(),
        ...over,
      } as never,
    },
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  setWorkbenchContext('shop', null);
});

describe('AppStatusBar · 运行统计段', () => {
  it('空态：没有任何 usage 时不渲染「轮/步/tok」噪声，但上下文胶囊仍在', async () => {
    const { app, host } = await mountAt('/chat');
    const text = host.textContent || '';
    expect(text).not.toMatch(/轮\s*·\s*\d+\s*步/);
    expect(text).not.toContain('tok/s');
    expect(text).not.toContain('缓存命中');
    // ★ 上下文用量是"常驻"信息（新会话也要能看还剩多少），不能跟着运行统计一起消失。
    //   2026-12-11 从输入框工具条移到底栏时正是把这个约束弄丢了（实测空闲态胶囊整枚不见了）。
    expect(host.querySelector('footer.app-statusbar .ctx-pill'), '★ 空闲态底栏没有上下文用量胶囊').not.toBeNull();
    app.unmount();
  });

  it('有 usage：轮次、步数、工具次数、tok/s、累计 token、缓存命中率都在栏上', async () => {
    const { app, host } = await mountAt('/chat');
    seedRun();
    await settle();
    const text = (host.textContent || '').replace(/\s+/g, ' ');
    // 「轮」= useChat 的 messageRounds.length（会话往返）。这里只钉它渲染的是这个数字
    // 而不是写死：createChat 在挂载时会自行拉会话消息，测试里塞进 store 的消息会被覆盖，
    // 断言具体值就成了测时序而不是测口径。
    expect(text).toMatch(/\d+ 轮/);
    expect(text).toContain('5 步');
    // completionTokens 1600 / llmMs 8s = 200 tok/s
    expect(text).toContain('200 tok/s');
    // 20000 + 1600 = 21.6k
    expect(text).toContain('21.6k tok');
    expect(text).toContain('缓存命中 80%');
    expect(text).not.toContain('估算');
    // ★ 主视图不铺工具次数与墙钟耗时（实测截图被判"一长串读不出重点"）→ 收进 title
    expect(text).not.toContain('3 次工具');
    const runTitle = host.querySelector('.st-run')?.getAttribute('title') || '';
    expect(runTitle).toContain('工具调用 3 次');
    expect(runTitle).toContain('总耗时');
    app.unmount();
  });

  it('★★ provider 没回 usage：标「估算」，且缓存命中整段不显示（不是 0%）', async () => {
    const { app, host } = await mountAt('/chat');
    seedRun({ precise: false, cachedTokens: 0 });
    await settle();
    const text = (host.textContent || '').replace(/\s+/g, ' ');
    expect(text).toContain('估算');
    expect(text).not.toContain('缓存命中');
    app.unmount();
  });

  it('★ 本轮命中率：有 round 数据时同时显示累计命中率与「本轮 x%」（2027-01-01）', async () => {
    const { app, host } = await mountAt('/chat');
    seedRun({ roundPromptTokens: 10000, roundCachedTokens: 8000, cacheReported: true });
    await settle();
    const text = (host.textContent || '').replace(/\s+/g, ' ');
    expect(text).toContain('缓存命中 80%');
    expect(text).toContain('本轮 80%');
    app.unmount();
  });

  it('★★ 上游 usage 没带缓存字段（cacheReported=false）：显示「上游未上报」而不是 0%（2027-01-01）', async () => {
    const { app, host } = await mountAt('/chat');
    seedRun({ cachedTokens: 0, cacheReported: false, roundPromptTokens: 10000, roundCachedTokens: 0 });
    await settle();
    const text = (host.textContent || '').replace(/\s+/g, ' ');
    expect(text).toContain('上游未上报');
    expect(text).not.toContain('缓存命中 0%');
    expect(text).not.toContain('本轮 0%');
    app.unmount();
  });

  it('★★ 模型耗时不足 0.5s 或没有产出：不显示 tok/s（避免把噪声当速度）', async () => {
    const { app, host } = await mountAt('/chat');
    seedRun({ llmMs: 300, completionTokens: 0 });
    await settle();
    expect((host.textContent || '')).not.toContain('tok/s');
    app.unmount();
  });

  it('轨迹入口只在聊天页出现，其它页面不给（切页签是聊天页内的行为）', async () => {
    const a = await mountAt('/chat');
    seedRun();
    await settle();
    expect(a.host.textContent || '').toContain('轨迹');
    a.app.unmount();

    const b = await mountAt('/office');
    seedRun();
    await settle();
    expect(b.host.textContent || '').not.toContain('轨迹');
    b.app.unmount();
  });

  it('源码契约：进度段只表示任务计划完成度，无计划不退回上下文%（用户实报「轨迹旁红色100%是啥」）；完成=绿不是红', () => {
    expect(SRC).toMatch(/const planProgress = computed\(\(\) => \{[\s\S]*?chatStore\.planSteps/);
    expect(SRC).toMatch(/if \(planProgress\.value\) return Math\.min\(100, Math\.round\(\(planProgress\.value\.done \/ planProgress\.value\.total\) \* 100\)\);/);
    // 计划全做完=100% 该是达成（绿），不再套上下文那种「>90=危险红」阈值；无计划返回 null 不显示这段
    expect(SRC).toMatch(/return p >= 100 \? 'done' : 'ok'/);
    expect(SRC).not.toMatch(/p > 90 \? 'danger'/);
  });

  it('源码契约：运行统计来自 store 的 task:usage 落账，不在底栏另算一份账', () => {
    expect(SRC).toMatch(/chatStore\.runStatsByConv\?\.\[chatStore\.currentConvId\]/);
    // 上下文口径必须复用 useChat（另写一份 estimateTokens 必然与输入区漂移）
    expect(SRC).toMatch(/const chat = useChat\(\);/);
    expect(SRC).toMatch(/tokenCount, contextLimit, tokenPercent, declaredContextWindow/);
    // 「轮」取会话往返，不能拿本次运行的模型调用次数冒充（两者语义不同）
    expect(SRC).toMatch(/const rounds = computed\(\(\) => messageRounds\.value\.length\);/);
    // 聊天页不再重复显示模型名（输入框工具条已有模型胶囊 + 切换，同屏两处一样的是冗余）
    expect(SRC).toMatch(/v-if="modelLabel && !onChatPage"/);
  });
});

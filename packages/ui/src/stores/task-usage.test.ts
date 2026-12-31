// @vitest-environment jsdom
/**
 * `task:usage` → runStatsByConv.usage 的落账口径（2026-12-11，底部状态栏运行统计）。
 *
 * ★ 为什么钉这个而不是只测组件：服务端下发的是**累计值**，而断线重连会重放 `task.events`
 *   缓冲（见 llm-task-manager.ts emitNow / retainReplayEvents）。若前端按"增量累加"实现，
 *   一次重连就会把已统计的 token 再算一遍 → 状态栏数字凭空翻倍，且只在"网络抖过"之后出现，
 *   极难复现。这里把「取最大值覆盖、旧事件不回退」钉成契约。
 * ★ 另一条钉住的语义：运行记录不存在时**不凭空建** —— `status:'running'` 由开跑路径写，
 *   一个迟到的 usage 事件不该让已结束的会话重新有数据。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

vi.mock('../api/client', () => ({
  api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  API_BASE: 'http://localhost:3001/api',
  buildRequestHeaders: () => ({}),
}));
vi.mock('./platform', () => ({
  getWithRetry: vi.fn(async () => ({ data: [] })),
  usePlatformStore: () => ({ platforms: [], models: [], resolveModel: () => null }),
}));

import { useChatStore } from './chat';

beforeEach(() => {
  vi.clearAllMocks();
  setActivePinia(createPinia());
  localStorage.clear();
});

const EV = (over: Record<string, unknown> = {}) => ({
  type: 'task:usage',
  calls: 1, toolCalls: 0, promptTokens: 1000, completionTokens: 200,
  cachedTokens: 800, llmMs: 900, roundMs: 900, precise: true,
  ...over,
});

describe('applyUsageEvent', () => {
  it('没有运行记录时不凭空建（迟到事件不该让已结束会话重新有数据）', () => {
    const store = useChatStore();
    store.applyUsageEvent('c-none', EV());
    expect(store.runStatsByConv['c-none']).toBeUndefined();
  });

  it('有运行记录时落 usage 全字段，precise 透传', () => {
    const store = useChatStore();
    store.runStatsByConv.c1 = { status: 'running', startedAt: Date.now() - 5000 };
    store.applyUsageEvent('c1', EV({ precise: false }));
    const u = store.runStatsByConv.c1.usage!;
    expect(u.calls).toBe(1);
    expect(u.promptTokens).toBe(1000);
    expect(u.completionTokens).toBe(200);
    expect(u.cachedTokens).toBe(800);
    expect(u.llmMs).toBe(900);
    expect(u.precise).toBe(false);
  });

  it('★★★ 重放幂等：同一累计值送达两次，数字不回退也不翻倍', () => {
    const store = useChatStore();
    store.runStatsByConv.c1 = { status: 'running', startedAt: Date.now() };
    store.applyUsageEvent('c1', EV({ calls: 4, promptTokens: 9000, completionTokens: 800, cachedTokens: 7000, llmMs: 3300 }));
    const first = { ...store.runStatsByConv.c1.usage! };
    store.applyUsageEvent('c1', EV({ calls: 4, promptTokens: 9000, completionTokens: 800, cachedTokens: 7000, llmMs: 3300 }));
    const after = store.runStatsByConv.c1.usage!;
    expect(after.calls).toBe(first.calls);
    expect(after.promptTokens).toBe(first.promptTokens);
    expect(after.completionTokens).toBe(first.completionTokens);
    expect(after.cachedTokens).toBe(first.cachedTokens);
    expect(after.llmMs).toBe(first.llmMs);
  });

  it('★★★ 乱序（重放先到、新事件后到）：按 calls 取最大，旧事件被忽略', () => {
    const store = useChatStore();
    store.runStatsByConv.c1 = { status: 'running', startedAt: Date.now() };
    store.applyUsageEvent('c1', EV({ calls: 7, promptTokens: 20000, completionTokens: 1500, cachedTokens: 19000, llmMs: 6000 }));
    store.applyUsageEvent('c1', EV({ calls: 3, promptTokens: 8000, completionTokens: 500, cachedTokens: 6000, llmMs: 2000 }));
    const u = store.runStatsByConv.c1.usage!;
    expect(u.calls).toBe(7);
    expect(u.promptTokens).toBe(20000);
    expect(u.cachedTokens).toBe(19000);
    expect(u.llmMs).toBe(6000);
  });

  it('★ 本轮命中与上报标记：round 字段取最新事件，cacheReported=false 透传（2027-01-01）', () => {
    const store = useChatStore();
    store.runStatsByConv.c1 = { status: 'running', startedAt: Date.now() };
    store.applyUsageEvent('c1', EV({ calls: 1, roundPromptTokens: 1000, roundCachedTokens: 600, cacheReported: true }));
    expect(store.runStatsByConv.c1.usage!.roundPromptTokens).toBe(1000);
    expect(store.runStatsByConv.c1.usage!.roundCachedTokens).toBe(600);
    expect(store.runStatsByConv.c1.usage!.cacheReported).toBe(true);

    store.applyUsageEvent('c1', EV({
      calls: 2, promptTokens: 2000, cachedTokens: 600,
      roundPromptTokens: 1000, roundCachedTokens: 0, cacheReported: false,
    }));
    const u = store.runStatsByConv.c1.usage!;
    expect(u.roundPromptTokens).toBe(1000);
    expect(u.roundCachedTokens).toBe(0);
    expect(u.cacheReported).toBe(false);
    // 旧事件重放（calls 更小）不能把本轮数据改回去
    store.applyUsageEvent('c1', EV({ calls: 1, roundPromptTokens: 500, roundCachedTokens: 500, cacheReported: true }));
    expect(store.runStatsByConv.c1.usage!.roundPromptTokens).toBe(1000);
    expect(store.runStatsByConv.c1.usage!.cacheReported).toBe(false);
  });

  it('脏数据兜底：非数字/负数按 0，缺字段不炸', () => {
    const store = useChatStore();
    store.runStatsByConv.c1 = { status: 'running', startedAt: Date.now() };
    store.applyUsageEvent('c1', { type: 'task:usage', calls: 'x', promptTokens: -5 });
    const u = store.runStatsByConv.c1.usage!;
    expect(u.calls).toBe(0);
    expect(u.promptTokens).toBe(0);
    expect(u.precise).toBe(false);
    store.applyUsageEvent('c1', null);
    store.applyUsageEvent('', EV());
  });
});

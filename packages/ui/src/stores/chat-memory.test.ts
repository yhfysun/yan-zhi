// @vitest-environment jsdom
/**
 * 长运行内存回收回归：
 *   ① 切到新会话后释放不再运行的旧会话消息；
 *   ② 后台运行会话也只保留尾部 200 条；
 *   ③ 删除/清理会话时同步退订会话事件并清空各类运行态；
 *   ④ 会话级 WS 订阅总量受控，旧的非运行会话会被淘汰。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const apiGet = vi.hoisted(() => vi.fn());
const wsMocks = vi.hoisted(() => ({
  requestChatWs: vi.fn(async () => ({ type: 'ok', data: {} })),
  sendChatWs: vi.fn(),
  onTaskEvent: vi.fn(() => () => {}),
  onConvEvent: vi.fn(() => () => {}),
  onChatWsClose: vi.fn(() => () => {}),
}));

vi.mock('../api/client', () => ({
  api: {
    get: apiGet,
    post: vi.fn(async () => ({ data: {} })),
    patch: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  },
  API_BASE: 'http://localhost:3001/api',
  buildRequestHeaders: () => ({}),
}));
vi.mock('../utils/chat-ws', () => wsMocks);
vi.mock('./platform', () => ({
  getWithRetry: vi.fn(async () => ({ data: [] })),
  usePlatformStore: () => ({ platforms: [], models: [], resolveModel: () => null }),
}));

import { useChatStore } from './chat';

function makeMessages(convId: string, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `${convId}-${i}`,
    conversationId: convId,
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `message ${i}`,
    createdAt: i + 1,
  })) as any[];
}

beforeEach(() => {
  vi.clearAllMocks();
  setActivePinia(createPinia());
  localStorage.clear();
  apiGet.mockImplementation(async (url: string) => {
    if (url.includes('/messages')) return { data: [], hasMore: false, oldestCursor: null };
    return { data: [] };
  });
});

describe('chat store memory residency', () => {
  it('切到新会话时释放冷会话消息，后台运行会话只裁到 200 条', async () => {
    const store = useChatStore();
    store.messagesByConv.old = makeMessages('old', 80);
    store.messagesByConv.live = makeMessages('live', 260);
    store.historyPagingByConv.old = {
      hasMore: true,
      loading: false,
      cursor: { createdAt: 1, id: 'old-0' },
    };
    store.runningConvIds = new Set(['live']);

    await store.loadMessages('fresh');

    expect(store.messagesByConv.old, '非运行旧会话不应继续驻留 200 条消息').toBeUndefined();
    expect(store.historyPagingByConv.old, '冷会话翻页状态随消息缓存一起释放').toBeUndefined();
    expect(store.messagesByConv.live.length, '后台流式会话仍需保留尾部窗口').toBeLessThanOrEqual(200);
    expect(store.messagesByConv.live.length).toBeGreaterThan(0);
  });

  it('dropConvRuntime 清空消息、队列、运行态、目标与待答卡，并允许之后重新订阅', async () => {
    const store = useChatStore();
    const resolve = vi.fn();
    store.currentConvId = 'conv-clean';
    store.messagesByConv['conv-clean'] = makeMessages('conv-clean', 3);
    store.queuedByConv['conv-clean'] = [{ id: 'q1', content: 'later', createdAt: 1 }];
    store.pendingQuestion = { question: 'continue?', resolve };
    store.runStatsByConv['conv-clean'] = { status: 'completed', startedAt: 1, endedAt: 2 };
    store.goalByConv['conv-clean'] = { id: 'g1', status: 'running' } as any;
    store.pausedConvIds = new Set(['conv-clean']);
    store.markBrowserTaskActive('conv-clean');
    store.setBrowserExecution('conv-clean', 'bridge');
    store.markAgentOpenedTab('conv-clean', 'tab-1');
    await store.subscribeConversationEvents('conv-clean');

    store.dropConvRuntime('conv-clean');

    expect(store.currentConvId).toBe('');
    expect(store.messagesByConv['conv-clean']).toBeUndefined();
    expect(store.queuedByConv['conv-clean']).toBeUndefined();
    expect(store.runStatsByConv['conv-clean']).toBeUndefined();
    expect(store.goalByConv['conv-clean']).toBeUndefined();
    expect(store.pausedConvIds.has('conv-clean')).toBe(false);
    expect(store.browserTaskActive).toBe(false);
    expect(store.browserExecutionByConv.has('conv-clean')).toBe(false);
    expect(store.remainingAgentOpenedTabs('conv-clean')).toEqual([]);
    expect(resolve).toHaveBeenCalledWith('[会话已删除]');
    expect(wsMocks.sendChatWs).toHaveBeenCalledWith('unsubscribe_conversation', { conversationId: 'conv-clean' });

    await store.subscribeConversationEvents('conv-clean');
    expect(wsMocks.requestChatWs).toHaveBeenCalledTimes(2);
  });

  it('访问很多会话时，会话级订阅只保留最近 24 个非运行订阅', async () => {
    const store = useChatStore();
    for (let i = 0; i < 30; i++) {
      await store.subscribeConversationEvents(`conv-${i}`);
    }
    const unsubscribed = wsMocks.sendChatWs.mock.calls
      .filter(([type]) => type === 'unsubscribe_conversation')
      .map(([, payload]) => payload.conversationId);
    expect(unsubscribed).toHaveLength(6);
    expect(unsubscribed[0]).toBe('conv-0');
    expect(unsubscribed.at(-1)).toBe('conv-5');
  });
});

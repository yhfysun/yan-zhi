// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, reactive, ref, type App } from 'vue';
import ElementPlus from 'element-plus';

const memoryStore: any = reactive({
  governanceStats: { active: 1, pending: 1, autoThisWeek: 0, restoreAvailable: 0 },
  governanceConfig: { restoreDays: 30 },
  candidates: [{
    id: 'c_mobile',
    user_id: 'u1',
    agent_id: null,
    conversation_id: 'conv1',
    action: 'add',
    memory_type: 'agent',
    kind: 'preference',
    scope_type: 'user',
    scope_id: 'u1',
    title: '移动详情测试记忆',
    content: '以后正式报告优先使用 Word。',
    target_ids_json: '[]',
    source_json: JSON.stringify({ sourceType: 'user_statement', evidence: '以后正式报告优先使用 Word。' }),
    reasons_json: JSON.stringify(['用户直接陈述。']),
    confidence: 0.95,
    risk: 'low',
    status: 'pending',
    created_at: Date.now(),
    reviewed_at: null,
    reviewed_by: null,
    decision_note: null,
  }],
  candidateTotal: 1,
  candidatesLoading: false,
  loadCandidates: vi.fn(async () => ({ rows: memoryStore.candidates, total: 1 })),
  loadGovernanceStats: vi.fn(async () => memoryStore.governanceStats),
  decideCandidate: vi.fn(async () => ({})),
  decideCandidates: vi.fn(async () => ({ processed: 1 })),
});

vi.mock('../../stores/memory', () => ({
  useMemoryStore: () => memoryStore,
}));

vi.mock('../../composables/useIsMobile', () => ({
  useIsMobile: () => ref(true),
}));

let app: App | null = null;

beforeEach(() => {
  history.replaceState({}, '', '/');
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

function mountPanel() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  return { host, promise: import('./MemoryReviewPanel.vue') };
}

describe('移动端记忆详情可访问性', () => {
  it('打开后进入 dialog、聚焦关闭按钮，ESC 可关闭', async () => {
    const { host, promise } = mountPanel();
    const Panel = (await promise).default;
    app = createApp({ render: () => h(Panel) });
    app.use(ElementPlus);
    app.mount(host);
    await nextTick();

    host.querySelector<HTMLElement>('.review-card')!.click();
    await nextTick();
    await nextTick();

    const detail = document.querySelector<HTMLElement>('.review-detail.mobile-open')!;
    expect(detail).toBeTruthy();
    expect(detail.getAttribute('role')).toBe('dialog');
    expect(detail.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('返回列表');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(document.querySelector('.review-detail.mobile-open')).toBeNull();
  });

  it('返回手势通过 popstate 关闭详情', async () => {
    const { host, promise } = mountPanel();
    const Panel = (await promise).default;
    app = createApp({ render: () => h(Panel) });
    app.use(ElementPlus);
    app.mount(host);
    await nextTick();

    host.querySelector<HTMLElement>('.review-card')!.click();
    await nextTick();
    expect(document.querySelector('.review-detail.mobile-open')).toBeTruthy();

    history.replaceState({ yzMemoryDetail: 'c_mobile' }, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    await nextTick();
    expect(document.querySelector('.review-detail.mobile-open')).toBeNull();
  });
});

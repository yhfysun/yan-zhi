// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, reactive, type App } from 'vue';
import ElementPlus from 'element-plus';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const memoryStore: any = reactive({
  rows: [],
  total: 0,
  loading: false,
  page: 1,
  pageSize: 20,
  dimension: 'profile',
  agentId: '',
  keyword: '',
  governanceStats: { active: 86, pending: 1, autoThisWeek: 14, restoreAvailable: 2 },
  governanceConfig: {
    mode: 'effortless',
    notifyThreshold: 3,
    candidateExpireDays: 30,
    restoreDays: 30,
  },
  candidates: [{
    id: 'c1',
    user_id: 'u1',
    agent_id: 'a1',
    conversation_id: 'conv1',
    action: 'supersede',
    memory_type: 'agent',
    kind: 'decision',
    scope_type: 'workspace',
    scope_id: 'space1',
    title: '项目目录偏好发生变化',
    content: '当前代码项目的默认工作目录是 D:\\Projects\\ai-assistant。',
    target_ids_json: '[]',
    source_json: JSON.stringify({
      sourceType: 'user_statement',
      conflictsWith: '默认工作目录是 Desktop',
      evidence: '把项目继续放在 D:\\Projects\\ai-assistant。',
    }),
    reasons_json: JSON.stringify(['旧记忆与当前目录冲突。']),
    confidence: 0.96,
    risk: 'high',
    status: 'pending',
    created_at: Date.now(),
    reviewed_at: null,
    reviewed_by: null,
    decision_note: null,
  }],
  candidateTotal: 1,
  candidatesLoading: false,
  decisions: [],
  decisionTotal: 0,
  tombstones: [],
  governanceLoading: false,
  dreamLog: [],
  dreamTotal: 0,
  dreamRunning: false,
  dreamConfig: { enabled: true, hour: 2.5 },
  observability: {
    generatedAt: Date.now(),
    windowDays: 7,
    queue: { pending: 1, running: 0, completed: 3, failed: 1, due: 0, oldestPendingAt: null, completed24h: 2, failed24h: 1, maxAttempts: 5, failedJobs: [] },
    vector: { enabled: true, dimension: 1536, embedded: 10, indexed: 9, missing: 1, coverage: 0.9 },
    recall: { total: 4, withResults: 3, zeroResults: 1, resultRate: 0.75, vectorCalls: 3, fallbackCalls: 1, fallbackRate: 0.25, avgCandidates: 8, avgDurationMs: 42, p95DurationMs: 80 },
    promptCache: { calls: 5, cachedCalls: 3, cachedCallRate: 0.6, inputTokens: 1000, cacheReadTokens: 3000, cacheWriteTokens: 200, hitRate: 0.75, costCny: 0.25 },
    retention: { retentionDays: 90, rows: 25, oldestAt: Date.now() - 86400000, lastPrunedAt: Date.now(), lastPrunedRows: 3, nextPruneAt: Date.now() + 21600000 },
    alerts: {
      status: 'ticket',
      firing: [{ id: 'extract_dead_letters', title: '抽取死信待处理', severity: 'ticket', firing: true, summary: '当前死信 1 个', runbook: '检查失败原因后重试。', value: '1 个死信', threshold: '死信 ≥1' }],
      rules: [{ id: 'extract_dead_letters', title: '抽取死信待处理', severity: 'ticket', firing: true, summary: '当前死信 1 个', runbook: '检查失败原因后重试。', value: '1 个死信', threshold: '死信 ≥1' }],
    },
  },
  observabilityLoading: false,
  loadGovernanceStats: vi.fn(async () => memoryStore.governanceStats),
  loadGovernanceConfig: vi.fn(async () => memoryStore.governanceConfig),
  loadCandidates: vi.fn(async () => ({ rows: memoryStore.candidates, total: 1 })),
  loadMemories: vi.fn(async () => ({ rows: [], total: 0, page: 1, pageSize: 20 })),
  loadDecisions: vi.fn(async () => {}),
  loadTombstones: vi.fn(async () => {}),
  loadDreamConfig: vi.fn(async () => {}),
  loadDreamLog: vi.fn(async () => {}),
  loadObservability: vi.fn(async () => memoryStore.observability),
  retryExtractJob: vi.fn(async () => {}),
  createMemory: vi.fn(async () => ({})),
  updateMemory: vi.fn(async () => ({})),
  deleteMemory: vi.fn(async () => ({ id: 'm1', deleted: true })),
  decideCandidate: vi.fn(async () => ({})),
  decideCandidates: vi.fn(async () => ({ processed: 1 })),
  undoDecision: vi.fn(async () => {}),
  restoreTombstone: vi.fn(async () => {}),
  runDreaming: vi.fn(async () => ({ scanned: 0 })),
  updateGovernanceConfig: vi.fn(async () => memoryStore.governanceConfig),
  updateDreamConfig: vi.fn(async () => {}),
});

vi.mock('../../stores', () => ({
  useMemoryStore: () => memoryStore,
  useAgentStore: () => ({
    agents: [{ id: 'a1', name: '默认助手' }],
    loadAgents: vi.fn(async () => {}),
  }),
}));

vi.mock('../../stores/memory', () => ({
  useMemoryStore: () => memoryStore,
}));

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

describe('记忆中心挂载', () => {
  it('不继承办公任务/回收站侧栏', () => {
    const appSource = readFileSync(resolve(__dirname, '../../App.vue'), 'utf8');
    const topbarSource = readFileSync(resolve(__dirname, '../../components/WebTopBar.vue'), 'utf8');
    expect(appSource).toContain("['/chat', '/scheduled-tasks', '/publish-queue', '/pet-settings']");
    expect(appSource).not.toContain("['/chat', '/memory', '/scheduled-tasks'");
    expect(topbarSource).not.toContain("['/chat', '/memory', '/scheduled-tasks'");
  });

  it('默认打开待确认，展示省心模式和高风险建议', async () => {
    const MemoryManage = (await import('./MemoryManage.vue')).default;
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp({ render: () => h(MemoryManage) });
    app.use(ElementPlus);
    app.mount(host);
    await nextTick();
    await nextTick();

    expect(host.textContent).toContain('省心模式');
    expect(host.textContent).toContain('项目目录偏好发生变化');
    expect(host.textContent).toContain('需要你决定');
    expect(host.textContent).toContain('确认采用');
  });

  it('可以进入自动化设置并看到三种模式', async () => {
    const MemoryManage = (await import('./MemoryManage.vue')).default;
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp({ render: () => h(MemoryManage) });
    app.use(ElementPlus);
    app.mount(host);
    await nextTick();
    const automation = [...host.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('自动化设置'));
    expect(automation).toBeTruthy();
    automation?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    await nextTick();

    expect(host.textContent).toContain('严格');
    expect(host.textContent).toContain('平衡');
    expect(host.textContent).toContain('省心');
    expect(host.textContent).toContain('冲突、删除和敏感内容仍会拦截');
    expect(host.textContent).toContain('运行观测');
    expect(host.textContent).toContain('治理告警');
    expect(host.textContent).toContain('指标保留 90 天');
    expect(host.textContent).toContain('抽取队列');
    expect(host.textContent).toContain('提示词缓存');
  });
});
